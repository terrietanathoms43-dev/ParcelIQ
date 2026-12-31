-- Run transactionally against the approved ParcelIQ database. No external request or mail.
begin;
do $$
declare v text := 'parcel-cron-'||encode(extensions.gen_random_bytes(32),'hex');
begin
  if has_function_privilege('anon','public.parcel_verify_scheduler(text)','EXECUTE')
     or has_function_privilege('authenticated','public.parcel_verify_scheduler(text)','EXECUTE') then
    raise exception 'Scheduler verification exposed';
  end if;
  update parcel_core.notification_scheduler set credential_hash=sha256(convert_to(v,'UTF8')),
    nonce_expires_at=clock_timestamp()+interval '1 minute' where singleton;
  set local role service_role;
  if not public.parcel_verify_scheduler(v) then raise exception 'Nonce rejected'; end if;
  if public.parcel_verify_scheduler(v) then raise exception 'Replay accepted'; end if;
  reset role;
  update parcel_core.notification_scheduler set credential_hash=sha256(convert_to(v,'UTF8')),
    nonce_expires_at=clock_timestamp()-interval '1 second' where singleton;
  set local role service_role;
  if public.parcel_verify_scheduler(v) then raise exception 'Expired nonce accepted'; end if;
  reset role;
end $$;
rollback;
select 'PASS: scheduler permission, single use and expiry' as result;
