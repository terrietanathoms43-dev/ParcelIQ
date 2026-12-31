-- Rollback-only database integration test: never leaves test accounts or parcels.
begin;
do $$
declare
  a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid();
  k uuid:=gen_random_uuid(); dkey uuid:=gen_random_uuid();
  r jsonb; public_r jsonb; code text; registration jsonb;
  png text:='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ioAAAAASUVORK5CYII=';
begin
  if has_function_privilege('anon','public.parcel_staff_action(uuid,text,text,uuid,jsonb)','EXECUTE')
     or has_function_privilege('authenticated','public.parcel_staff_action(uuid,text,text,uuid,jsonb)','EXECUTE')
     or has_function_privilege('anon','public.parcel_public_tracking(text)','EXECUTE')
     or has_function_privilege('authenticated','public.parcel_public_tracking(text)','EXECUTE')
     or has_schema_privilege('anon','parcel_core','USAGE') or has_schema_privilege('authenticated','parcel_core','USAGE') then
    raise exception 'Unsafe grants';
  end if;
  insert into auth.users(id,aud,role) values(a,'authenticated','authenticated'),(b,'authenticated','authenticated'),(c,'authenticated','authenticated'),(outsider,'authenticated','authenticated');
  insert into parcel_core.staff(user_id,role,branch) values(a,'staff','Kingston'),(b,'staff','Montego Bay'),(c,'staff','Mandeville');
  registration:='{"sender":"Rollback test sender","recipient":"Rollback test recipient","recipientPhone":"8765550100","origin":"Kingston","destination":"Montego Bay","description":"Rollback test","weight":"1.50"}'::jsonb;
  set local role service_role;
  begin perform public.parcel_staff_action(outsider,'session'); raise exception 'Non-staff was accepted'; exception when insufficient_privilege then null; end;
  r:=public.parcel_staff_action(a,'register',null,k,registration);
  code:=r->>'trackingNumber';
  if code is null or jsonb_array_length(r->'history')<>1 then raise exception 'Registration failed: %',r; end if;
  r:=public.parcel_staff_action(a,'register',null,k,registration);
  if r->>'trackingNumber'<>code then raise exception 'Duplicate registration'; end if;
  begin perform public.parcel_staff_action(a,'register',null,k,registration||'{"weight":"2"}'); raise exception 'Idempotency mismatch accepted'; exception when unique_violation then null; end;
  if public.parcel_staff_action(c,'find',code) is not null then raise exception 'Cross-branch access'; end if;
  begin perform public.parcel_staff_action(a,'movement',code,gen_random_uuid(),'{"status":"Out for delivery","location":"Montego Bay"}'); raise exception 'Skipped status accepted'; exception when unique_violation then null; end;
  r:=public.parcel_staff_action(a,'movement',code,gen_random_uuid(),'{"status":"In transit","location":"Kingston"}');
  begin perform public.parcel_staff_action(a,'movement',code,gen_random_uuid(),'{"status":"At destination branch","location":"Montego Bay"}'); raise exception 'Cross-branch update accepted'; exception when insufficient_privilege then null; end;
  r:=public.parcel_staff_action(b,'movement',code,gen_random_uuid(),'{"status":"At destination branch","location":"Montego Bay"}');
  r:=public.parcel_staff_action(b,'movement',code,gen_random_uuid(),'{"status":"Out for delivery","location":"Montego Bay"}');
  begin perform public.parcel_staff_action(b,'delivery',code,gen_random_uuid(),'{"receivedBy":"Receiver","signaturePng":"invalid"}'); raise exception 'Invalid proof accepted'; exception when invalid_parameter_value then null; end;
  r:=public.parcel_staff_action(b,'delivery',code,dkey,jsonb_build_object('receivedBy','Receiver','signaturePng',png));
  if r->'proof'->>'receivedBy'<>'Receiver' or jsonb_array_length(r->'history')<>5 then raise exception 'Delivery failed'; end if;
  r:=public.parcel_staff_action(b,'delivery',code,dkey,jsonb_build_object('receivedBy','Receiver','signaturePng',png));
  if jsonb_array_length(r->'history')<>5 then raise exception 'Delivery replay duplicated'; end if;
  public_r:=public.parcel_public_tracking(code);
  if public_r->>'status'<>'Delivered' or public_r ?| array['sender','recipient','recipientPhone','description','proof','signaturePng'] then raise exception 'Public result failed privacy test'; end if;
  if public.parcel_public_tracking('PQ-000000000000000000000000') is not null then raise exception 'Unknown tracking returned'; end if;
  reset role;
end $$;
rollback;
select 'PASS: registration, idempotency, branch scope, legal transitions, proof, public privacy, restricted grants; fixtures rolled back' as result;
