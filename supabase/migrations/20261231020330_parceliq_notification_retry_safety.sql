begin;
alter table parcel_core.notification_outbox add column first_attempt_at timestamptz;
create or replace function public.parcel_claim_notifications(p_limit int default 10) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare result jsonb;begin
  update parcel_core.notification_outbox set status='failed',lease_token=null,lease_until=null
  where (status='leased' and lease_until<now() and attempts>=5)
    or (status in ('pending','leased') and first_attempt_at<now()-interval '23 hours' and (lease_until is null or lease_until<now()));
  update parcel_core.notification_outbox o set status='suppressed',lease_token=null,lease_until=null from parcel_core.notification_preferences n
  where n.parcel_id=o.parcel_id and n.unsubscribed_at is not null and o.status in('pending','leased');
  with picked as (select o.id from parcel_core.notification_outbox o join parcel_core.notification_preferences n on n.parcel_id=o.parcel_id
    where n.unsubscribed_at is null and n.delivery_allowed and o.attempts<5 and (o.first_attempt_at is null or o.first_attempt_at>=now()-interval '23 hours') and ((o.status='pending' and o.available_at<=now()) or (o.status='leased' and o.lease_until<now()))
    order by o.created_at,o.id limit greatest(1,least(p_limit,20)) for update of o skip locked),
  leased as (update parcel_core.notification_outbox o set status='leased',attempts=o.attempts+1,lease_token=gen_random_uuid(),lease_until=now()+interval '5 minutes',first_attempt_at=coalesce(o.first_attempt_at,now())
    from picked where picked.id=o.id returning o.*)
  select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'leaseToken',l.lease_token,'email',n.email,'unsubscribeToken',n.unsubscribe_token,'trackingNumber',p.tracking,'event',l.event,'attempts',l.attempts)),'[]'::jsonb)
  into result from leased l join parcel_core.notification_preferences n on n.parcel_id=l.parcel_id join parcel_core.parcels p on p.id=l.parcel_id;
  return result;
end $$;
commit;
