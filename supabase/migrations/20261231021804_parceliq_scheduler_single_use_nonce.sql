begin;
-- pg_net's internal objects are extension-owned and can retain PUBLIC ACLs.
-- Never put a reusable credential in its queue: issue consume-once, short-lived authorization.
alter table parcel_core.notification_scheduler add column nonce_expires_at timestamptz;
alter table parcel_core.notification_scheduler alter column credential_hash drop not null;
update parcel_core.notification_scheduler set credential_hash=null,nonce_expires_at=null;
grant update(credential_hash,nonce_expires_at) on parcel_core.notification_scheduler to service_role;
create or replace function public.parcel_verify_scheduler(p_token text) returns boolean
language plpgsql security invoker set search_path='' as $$
begin
  if p_token is null or p_token !~ '^parcel-cron-[a-f0-9]{64}$' then return false; end if;
  update parcel_core.notification_scheduler set credential_hash=null,nonce_expires_at=null
    where singleton and nonce_expires_at>clock_timestamp() and credential_hash=sha256(convert_to(p_token,'UTF8'));
  return found;
end $$;
create or replace function parcel_core.run_notification_scheduler() returns void
language plpgsql security invoker set search_path='' as $$
declare target text; nonce text;
begin
  select endpoint into target from parcel_core.notification_scheduler where singleton;
  if target is null or not exists(
    select 1 from parcel_core.notification_outbox o join parcel_core.notification_preferences n on n.parcel_id=o.parcel_id
    where n.delivery_allowed and n.unsubscribed_at is null and
      ((o.status='pending' and o.available_at<=now()) or (o.status='leased' and o.lease_until<=now()))
  ) then return; end if;
  nonce:='parcel-cron-'||encode(extensions.gen_random_bytes(32),'hex');
  update parcel_core.notification_scheduler set credential_hash=sha256(convert_to(nonce,'UTF8')),nonce_expires_at=clock_timestamp()+interval '1 minute' where singleton;
  perform net.http_post(url=>target,headers=>jsonb_build_object('Authorization','Bearer '||nonce,'Content-Type','application/json'),body=>'{}'::jsonb,timeout_milliseconds=>120000);
end $$;
-- Remove the earlier generated credential; it is no longer accepted.
delete from vault.secrets where name='parceliq_notification_cron';
commit;
