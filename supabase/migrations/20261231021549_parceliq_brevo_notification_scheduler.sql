begin;
-- Brevo's short deduplication window requires a short retry horizon.
create or replace function public.parcel_claim_notifications(p_limit int default 10) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare result jsonb;begin
  update parcel_core.notification_outbox set status='failed',lease_token=null,lease_until=null
  where (status='leased' and lease_until<now() and attempts>=5)
    or (status in ('pending','leased') and first_attempt_at<now()-interval '12 minutes' and (lease_until is null or lease_until<now()));
  update parcel_core.notification_outbox o set status='suppressed',lease_token=null,lease_until=null from parcel_core.notification_preferences n
  where n.parcel_id=o.parcel_id and n.unsubscribed_at is not null and o.status in('pending','leased');
  with picked as (select o.id from parcel_core.notification_outbox o join parcel_core.notification_preferences n on n.parcel_id=o.parcel_id
    where n.unsubscribed_at is null and n.delivery_allowed and o.attempts<5 and (o.first_attempt_at is null or o.first_attempt_at>=now()-interval '12 minutes') and ((o.status='pending' and o.available_at<=now()) or (o.status='leased' and o.lease_until<now()))
    order by o.created_at,o.id limit greatest(1,least(p_limit,20)) for update of o skip locked),
  leased as (update parcel_core.notification_outbox o set status='leased',attempts=o.attempts+1,lease_token=gen_random_uuid(),lease_until=now()+interval '5 minutes',first_attempt_at=coalesce(o.first_attempt_at,now())
    from picked where picked.id=o.id returning o.*)
  select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'leaseToken',l.lease_token,'email',n.email,'unsubscribeToken',n.unsubscribe_token,'trackingNumber',p.tracking,'event',l.event,'attempts',l.attempts,'firstAttemptAt',l.first_attempt_at)),'[]'::jsonb)
  into result from leased l join parcel_core.notification_preferences n on n.parcel_id=l.parcel_id join parcel_core.parcels p on p.id=l.parcel_id;
  return result;
end $$;

-- A scheduler credential stays in Vault; only its hash is accessible to the Edge API.
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;
create table parcel_core.notification_scheduler (
  singleton boolean primary key default true check(singleton),
  credential_hash bytea not null,
  endpoint text check(endpoint ~ '^https://[a-z0-9-]+[.]supabase[.]co/functions/v1/parcel-api/internal/notifications$')
);
alter table parcel_core.notification_scheduler enable row level security;
revoke all on parcel_core.notification_scheduler from public,anon,authenticated;
grant select on parcel_core.notification_scheduler to service_role;
do $$
declare secret_value text:='parcel-cron-'||encode(extensions.gen_random_bytes(32),'hex');
begin
  perform vault.create_secret(secret_value,'parceliq_notification_cron','ParcelIQ notification scheduler credential');
  insert into parcel_core.notification_scheduler(credential_hash) values(sha256(convert_to(secret_value,'UTF8')));
end $$;

create function public.parcel_verify_scheduler(p_token text) returns boolean
language sql stable security invoker set search_path='' as $$
select exists(select 1 from parcel_core.notification_scheduler where credential_hash=sha256(convert_to(p_token,'UTF8')))
$$;
revoke all on function public.parcel_verify_scheduler(text) from public,anon,authenticated;
grant execute on function public.parcel_verify_scheduler(text) to service_role;

-- Runs as the database job owner; no customer data or secrets are returned/logged.
create function parcel_core.run_notification_scheduler() returns void
language plpgsql security invoker set search_path='' as $$
declare target text; credential text;
begin
  select endpoint into target from parcel_core.notification_scheduler where singleton;
  if target is null or not exists(
    select 1 from parcel_core.notification_outbox o join parcel_core.notification_preferences n on n.parcel_id=o.parcel_id
    where n.delivery_allowed and n.unsubscribed_at is null and
      ((o.status='pending' and o.available_at<=now()) or (o.status='leased' and o.lease_until<=now()))
  ) then return; end if;
  select decrypted_secret into credential from vault.decrypted_secrets where name='parceliq_notification_cron';
  if credential is null then return; end if;
  perform net.http_post(url=>target,headers=>jsonb_build_object('Authorization','Bearer '||credential,'Content-Type','application/json'),body=>'{}'::jsonb,timeout_milliseconds=>120000);
end $$;
revoke all on function parcel_core.run_notification_scheduler() from public,anon,authenticated,service_role;
select cron.schedule('parceliq-notifications','* * * * *','select parcel_core.run_notification_scheduler();');
commit;
