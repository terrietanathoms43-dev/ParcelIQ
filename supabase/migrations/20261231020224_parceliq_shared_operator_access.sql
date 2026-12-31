begin;
-- Temporary shared operator access for verified accounts; not administrator access.
-- At commercial launch replace automatic enrolment with explicit staff provisioning.
alter table parcel_core.staff drop constraint staff_role_check;
alter table parcel_core.staff drop constraint staff_check;
alter table parcel_core.staff add constraint staff_role_check check(role in('staff','admin','operator'));
alter table parcel_core.staff add constraint staff_check check(role in('admin','operator') or branch is not null);
alter table parcel_core.notification_preferences add column delivery_allowed boolean not null default true;
create function public.parcel_enroll_operator(p_actor uuid) returns jsonb language plpgsql security invoker set search_path='' as $$
declare s parcel_core.staff%rowtype;
begin
  -- HTTP layer verifies the current Supabase user before calling. Existing revoked roles stay revoked.
  insert into parcel_core.staff(user_id,role,branch,active) values(p_actor,'operator',null,true) on conflict(user_id) do nothing;
  select * into s from parcel_core.staff where user_id=p_actor and active;
  if not found then raise exception using errcode='42501',message='STAFF_REQUIRED'; end if;
  return jsonb_build_object('role',s.role,'branch',s.branch);
end $$;
revoke all on function public.parcel_enroll_operator(uuid) from public,anon,authenticated;
grant execute on function public.parcel_enroll_operator(uuid) to service_role;
create or replace function public.parcel_staff_action(p_actor uuid, p_action text, p_tracking text default null, p_key uuid default null, p_payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security invoker set search_path = ''
as $$
declare
  s parcel_core.staff%rowtype;
  p parcel_core.parcels%rowtype;
  prior parcel_core.requests%rowtype;
  fingerprint bytea;
  target_status text;
  target_branch text;
  new_weight text;
  signature text;
  signature_bytes bytea;
  received_by text;
  at_time timestamptz;
begin
  select * into s from parcel_core.staff where user_id=p_actor and active for share;
  if not found then raise exception using errcode='42501',message='STAFF_REQUIRED'; end if;
  if p_action='session' then
    return jsonb_build_object('role',s.role,'branch',s.branch);
  end if;
  if p_action='list' then
    return coalesce((select jsonb_agg(x.summary order by x.created_at desc,x.id desc) from (
      select id,created_at,jsonb_build_object('trackingNumber',tracking,'origin',origin,'destination',destination,
        'status',coalesce(exception_state,status),'updatedAt',updated_at) summary
      from parcel_core.parcels where (s.role in ('admin','operator') or s.branch in (origin,destination))
      order by created_at desc,id desc limit 100
    ) x),'[]'::jsonb);
  end if;
  if p_action not in ('register','find','movement','delivery') then
    raise exception using errcode='22023',message='INVALID_ACTION';
  end if;
  if p_action='find' then
    select * into p from parcel_core.parcels where tracking=upper(btrim(p_tracking));
    if not found or (s.role not in ('admin','operator') and s.branch not in (p.origin,p.destination)) then return null; end if;
    return parcel_core.snapshot(p.id,false);
  end if;
  if p_key is null or jsonb_typeof(p_payload) is distinct from 'object' then
    raise exception using errcode='22023',message='INVALID_REQUEST';
  end if;
  fingerprint:=sha256(convert_to(jsonb_build_array(p_action,p_tracking,p_payload)::text,'UTF8'));
  perform pg_advisory_xact_lock(hashtextextended(p_actor::text||':'||p_key::text,0));
  select * into prior from parcel_core.requests where actor=p_actor and request_key=p_key;
  if found then
    if prior.fingerprint<>fingerprint then raise exception using errcode='23505',message='IDEMPOTENCY_CONFLICT'; end if;
    select * into p from parcel_core.parcels where id=prior.parcel_id;
    if s.role not in ('admin','operator') and s.branch not in (p.origin,p.destination) then raise exception using errcode='42501',message='STAFF_REQUIRED'; end if;
    return parcel_core.snapshot(prior.parcel_id,false);
  end if;
  if p_action='register' then
    if s.role not in ('admin','operator') and s.branch is distinct from (p_payload->>'origin') then
      raise exception using errcode='42501',message='BRANCH_SCOPE';
    end if;
    new_weight:=nullif(btrim(p_payload->>'weight'),'');
    if new_weight is not null and (new_weight !~ '^([0-9]+([.][0-9]{0,2})?|[.][0-9]{1,2})$' or length(new_weight)>10) then
      raise exception using errcode='22023',message='INVALID_WEIGHT';
    end if;
    insert into parcel_core.parcels(sender,recipient,recipient_phone,origin,destination,description,weight,created_by)
    values(btrim(p_payload->>'sender'),btrim(p_payload->>'recipient'),btrim(p_payload->>'recipientPhone'),
      p_payload->>'origin',p_payload->>'destination',btrim(p_payload->>'description'),new_weight::numeric,p_actor) returning * into p;
    insert into parcel_core.movements(parcel_id,status,location,actor) values(p.id,'Registered',p.origin,p_actor);
  else
    select * into p from parcel_core.parcels where tracking=upper(btrim(p_tracking)) for update;
    if not found or (s.role not in ('admin','operator') and s.branch not in(p.origin,p.destination)) then return null; end if;
    at_time:=clock_timestamp();
    if p_action='movement' then
      target_status:=case p.status when 'Registered' then 'In transit' when 'In transit' then 'At destination branch' when 'At destination branch' then 'Out for delivery' else null end;
      target_branch:=case when target_status='In transit' then p.origin else p.destination end;
      if target_status is null or (p_payload->>'status') is distinct from target_status or (p_payload->>'location') is distinct from target_branch then
        raise exception using errcode='23505',message='INVALID_TRANSITION';
      end if;
      if s.role not in ('admin','operator') and s.branch is distinct from target_branch then raise exception using errcode='42501',message='BRANCH_SCOPE'; end if;
    else
      if p.status is distinct from 'Out for delivery' then raise exception using errcode='23505',message='INVALID_TRANSITION'; end if;
      target_status:='Delivered'; target_branch:=p.destination;
      if s.role not in ('admin','operator') and s.branch is distinct from target_branch then raise exception using errcode='42501',message='BRANCH_SCOPE'; end if;
      signature:=p_payload->>'signaturePng';
      received_by:=btrim(p_payload->>'receivedBy');
      if signature is null or length(signature)>2000000 or signature !~ '^data:image/png;base64,[A-Za-z0-9+/]+={0,2}$' or received_by is null or length(received_by) not between 1 and 100 then
        raise exception using errcode='22023',message='INVALID_PROOF';
      end if;
      signature_bytes:=decode(substring(signature from 23),'base64');
      if octet_length(signature_bytes)<45 or substring(signature_bytes from 1 for 8)<>decode('89504e470d0a1a0a','hex') or substring(signature_bytes from 13 for 4)<>convert_to('IHDR','UTF8') or substring(signature_bytes from octet_length(signature_bytes)-11 for 12)<>decode('0000000049454e44ae426082','hex') then
        raise exception using errcode='22023',message='INVALID_PROOF';
      end if;
      insert into parcel_core.delivery_proofs(parcel_id,received_by,signature_png,actor,received_at) values(p.id,received_by,signature,p_actor,at_time);
    end if;
    insert into parcel_core.movements(parcel_id,status,location,actor,recorded_at) values(p.id,target_status,target_branch,p_actor,at_time);
    update parcel_core.parcels set status=target_status, updated_at=at_time where id=p.id;
  end if;
  insert into parcel_core.requests(actor,request_key,fingerprint,parcel_id) values(p_actor,p_key,fingerprint,p.id);
  return parcel_core.snapshot(p.id,false);
end $$;

create or replace function public.parcel_ops_action(p_actor uuid,p_action text,p_tracking text default null,p_key uuid default null,p_payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  s parcel_core.staff%rowtype; p parcel_core.parcels%rowtype; t parcel_core.staff%rowtype;
  prior parcel_core.requests%rowtype; staff_prior parcel_core.staff_changes%rowtype;
  fp bytea; action_name text; old_staff jsonb; new_staff jsonb; target_id uuid; role_name text; branch_name text; active_value boolean;
  event_name text; next_state text; event_branch text; reason_text text;
  query_text text; status_filter text; branch_filter text; cursor_code text; page_limit int;
  cursor_time timestamptz; cursor_id uuid; date_from timestamptz; date_to timestamptz; result jsonb;
begin
  select * into s from parcel_core.staff where user_id=p_actor and active for share;
  if not found then raise exception using errcode='42501',message='STAFF_REQUIRED'; end if;

  if p_action in ('staff_list','staff_upsert') then
    if s.role<>'admin' then raise exception using errcode='42501',message='ADMIN_REQUIRED'; end if;
    if p_action='staff_list' then
      return coalesce((select jsonb_agg(jsonb_build_object('userId',user_id,'role',role,'branch',branch,'active',active) order by user_id) from parcel_core.staff),'[]'::jsonb);
    end if;
    target_id:=(p_payload->>'userId')::uuid; role_name:=p_payload->>'role'; branch_name:=p_payload->>'branch';
    active_value:=(p_payload->>'active')::boolean;
    if target_id is null or target_id=p_actor or p_key is null or role_name is null or role_name not in ('staff','admin') or active_value is null or (role_name='staff' and branch_name is null) then
      raise exception using errcode='22023',message='INVALID_STAFF_CHANGE';
    end if;
    fp:=sha256(convert_to(p_payload::text,'UTF8'));
    perform pg_advisory_xact_lock(hashtextextended('staff:'||p_actor::text||':'||p_key::text,0));
    select * into staff_prior from parcel_core.staff_changes where actor=p_actor and request_key=p_key;
    if found then
      if staff_prior.fingerprint<>fp then raise exception using errcode='23505',message='IDEMPOTENCY_CONFLICT'; end if;
      return staff_prior.after_value;
    end if;
    -- Serialize changes to a target even when it does not yet exist.
    perform pg_advisory_xact_lock(hashtextextended('staff-target:'||target_id::text,0));
    select * into t from parcel_core.staff where user_id=target_id for update;
    if found then old_staff:=jsonb_build_object('userId',t.user_id,'role',t.role,'branch',t.branch,'active',t.active); end if;
    insert into parcel_core.staff(user_id,role,branch,active) values(target_id,role_name,branch_name,active_value)
    on conflict(user_id) do update set role=excluded.role,branch=excluded.branch,active=excluded.active returning * into t;
    new_staff:=jsonb_build_object('userId',t.user_id,'role',t.role,'branch',t.branch,'active',t.active);
    insert into parcel_core.staff_changes(actor,request_key,target,fingerprint,before_value,after_value) values(p_actor,p_key,target_id,fp,old_staff,new_staff);
    return new_staff;
  end if;

  if p_action in ('page','report') then
    query_text:=nullif(btrim(p_payload->>'q'),''); status_filter:=nullif(p_payload->>'status',''); branch_filter:=nullif(p_payload->>'branch','');
    date_from:=nullif(p_payload->>'from','')::timestamptz; date_to:=nullif(p_payload->>'to','')::timestamptz;
    if date_from is not null and date_to is not null and date_from>=date_to then raise exception using errcode='22023',message='INVALID_DATE_RANGE'; end if;
    if length(query_text)>100 or (status_filter is not null and status_filter not in ('Registered','In transit','At destination branch','Out for delivery','Delivered','Delivery failed','Returning','Returned','Cancelled')) or (branch_filter is not null and not exists(select 1 from parcel_core.branches where name=branch_filter)) then raise exception using errcode='22023',message='INVALID_FILTER'; end if;
    if p_action='report' then
      with scoped as (select * from parcel_core.parcels x where (s.role in ('admin','operator') or s.branch in(x.origin,x.destination)) and (branch_filter is null or branch_filter in(x.origin,x.destination)) and (date_from is null or x.created_at>=date_from) and (date_to is null or x.created_at<date_to))
      select jsonb_build_object('total',count(*),'delivered',count(*) filter(where status='Delivered'),
        'active',count(*) filter(where coalesce(exception_state,status) not in('Delivered','Returned','Cancelled')),
        'failedDelivery',count(*) filter(where exception_state='Delivery failed'),'returned',count(*) filter(where exception_state='Returned'),
        'cancelled',count(*) filter(where exception_state='Cancelled'),
        'byStatus',coalesce((select jsonb_object_agg(z.state,z.n) from (select coalesce(exception_state,status) state,count(*) n from scoped group by 1) z),'{}'::jsonb))
      into result from scoped;
      return result;
    end if;
    page_limit:=coalesce((p_payload->>'limit')::int,50);
    if page_limit not between 1 and 100 then raise exception using errcode='22023',message='INVALID_LIMIT'; end if;
    cursor_code:=nullif(p_payload->>'cursor','');
    if cursor_code is not null then
      select created_at,id into cursor_time,cursor_id from parcel_core.parcels x where x.tracking=cursor_code and (s.role in ('admin','operator') or s.branch in(x.origin,x.destination));
      if not found then raise exception using errcode='22023',message='INVALID_CURSOR'; end if;
    end if;
    with matching as (
      select x.id,x.created_at,x.tracking,jsonb_build_object('trackingNumber',x.tracking,'origin',x.origin,'destination',x.destination,
        'status',coalesce(x.exception_state,x.status),'updatedAt',x.updated_at,'createdAt',x.created_at) item
      from parcel_core.parcels x where (s.role in ('admin','operator') or s.branch in(x.origin,x.destination))
      and (branch_filter is null or branch_filter in(x.origin,x.destination))
      and (status_filter is null or coalesce(x.exception_state,x.status)=status_filter)
      and (date_from is null or x.created_at>=date_from) and (date_to is null or x.created_at<date_to)
      and (query_text is null or strpos(lower(x.tracking),lower(query_text))>0 or strpos(lower(x.sender),lower(query_text))>0 or strpos(lower(x.recipient),lower(query_text))>0)
      and (cursor_id is null or (x.created_at,x.id)<(cursor_time,cursor_id))
      order by x.created_at desc,x.id desc limit page_limit+1
    ), page as (select * from matching order by created_at desc,id desc limit page_limit)
    select jsonb_build_object('items',coalesce(jsonb_agg(item order by created_at desc,id desc),'[]'::jsonb),
      'nextCursor',case when (select count(*) from matching)>page_limit then (select tracking from page order by created_at,id limit 1) else null end)
    into result from page;
    return result;
  end if;

  if p_action<>'exception' or p_key is null then raise exception using errcode='22023',message='INVALID_ACTION'; end if;
  fp:=sha256(convert_to(jsonb_build_array(p_action,p_tracking,p_payload)::text,'UTF8'));
  perform pg_advisory_xact_lock(hashtextextended(p_actor::text||':'||p_key::text,0));
  select * into prior from parcel_core.requests where actor=p_actor and request_key=p_key;
  if found then
    if prior.fingerprint<>fp then raise exception using errcode='23505',message='IDEMPOTENCY_CONFLICT'; end if;
    select * into p from parcel_core.parcels where id=prior.parcel_id;
    if s.role not in ('admin','operator') and s.branch not in(p.origin,p.destination) then raise exception using errcode='42501',message='BRANCH_SCOPE'; end if;
    return parcel_core.snapshot(p.id,false);
  end if;
  select * into p from parcel_core.parcels where tracking=upper(btrim(p_tracking)) for update;
  if not found or (s.role not in ('admin','operator') and s.branch not in(p.origin,p.destination)) then return null; end if;
  action_name:=p_payload->>'action'; reason_text:=btrim(p_payload->>'reason');
  if reason_text is null or length(reason_text) not between 1 and 300 then raise exception using errcode='22023',message='REASON_REQUIRED'; end if;
  if action_name='fail_delivery' and p.status='Out for delivery' and p.exception_state is null then event_name:='Delivery failed';next_state:=event_name;event_branch:=p.destination;
  elsif action_name='retry_delivery' and p.exception_state='Delivery failed' then event_name:='Delivery retried';next_state:=null;event_branch:=p.destination;
  elsif action_name='start_return' and p.exception_state='Delivery failed' then event_name:='Returning';next_state:=event_name;event_branch:=p.destination;
  elsif action_name='confirm_return' and p.exception_state='Returning' then event_name:='Returned';next_state:=event_name;event_branch:=p.origin;
  elsif action_name='cancel' and p.status='Registered' and p.exception_state is null then event_name:='Cancelled';next_state:=event_name;event_branch:=p.origin;
  else raise exception using errcode='23505',message='INVALID_EXCEPTION_TRANSITION'; end if;
  if s.role not in ('admin','operator') and s.branch<>event_branch then raise exception using errcode='42501',message='BRANCH_SCOPE'; end if;
  update parcel_core.parcels set exception_state=next_state,updated_at=clock_timestamp() where id=p.id;
  insert into parcel_core.exceptions(parcel_id,event,reason,location,actor) values(p.id,event_name,reason_text,event_branch,p_actor);
  insert into parcel_core.requests(actor,request_key,fingerprint,parcel_id) values(p_actor,p_key,fp,p.id);
  return parcel_core.snapshot(p.id,false);
end $$;

create or replace function public.parcel_register_v2(p_actor uuid,p_key uuid,p_payload jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare result jsonb; pid uuid; new_email text; operator_access boolean;
begin
  if p_payload ? 'notificationEmail' then
    if (p_payload->>'notificationConsent') is distinct from 'true' then raise exception using errcode='22023',message='CONSENT_REQUIRED'; end if;
    new_email:=lower(btrim(p_payload->>'notificationEmail'));
    if new_email is null or length(new_email)>254 or new_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then raise exception using errcode='22023',message='INVALID_EMAIL'; end if;
  end if;
  result:=public.parcel_staff_action(p_actor,'register',null,p_key,p_payload);
  select id into pid from parcel_core.parcels where tracking=result->>'trackingNumber';
  select role='operator' into operator_access from parcel_core.staff where user_id=p_actor;
  if new_email is not null then
    insert into parcel_core.notification_preferences(parcel_id,email,delivery_allowed) values(pid,new_email,not operator_access) on conflict(parcel_id) do nothing;
    if found then insert into parcel_core.notification_outbox(parcel_id,event,status) values(pid,'Registered',case when operator_access then 'suppressed' else 'pending' end); end if;
  end if;
  return parcel_core.snapshot(pid,false);
end $$;

create or replace function parcel_core.enqueue_event() returns trigger language plpgsql security invoker set search_path=''
as $$ declare event_name text; begin
  event_name:=case when TG_TABLE_NAME='movements' then to_jsonb(new)->>'status' else to_jsonb(new)->>'event' end;
  insert into parcel_core.notification_outbox(parcel_id,event,status)
  select new.parcel_id,event_name,case when n.delivery_allowed then 'pending' else 'suppressed' end from parcel_core.notification_preferences n where n.parcel_id=new.parcel_id and n.unsubscribed_at is null;
  return new;
end $$;

create or replace function public.parcel_claim_notifications(p_limit int default 10) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare result jsonb;begin
  update parcel_core.notification_outbox set status='failed',lease_token=null,lease_until=null
  where status='leased' and lease_until<now() and attempts>=5;
  update parcel_core.notification_outbox o set status='suppressed',lease_token=null,lease_until=null from parcel_core.notification_preferences n
  where n.parcel_id=o.parcel_id and n.unsubscribed_at is not null and o.status in('pending','leased');
  with picked as (select o.id from parcel_core.notification_outbox o join parcel_core.notification_preferences n on n.parcel_id=o.parcel_id
    where n.unsubscribed_at is null and n.delivery_allowed and o.attempts<5 and ((o.status='pending' and o.available_at<=now()) or (o.status='leased' and o.lease_until<now()))
    order by o.created_at,o.id limit greatest(1,least(p_limit,20)) for update of o skip locked),
  leased as (update parcel_core.notification_outbox o set status='leased',attempts=o.attempts+1,lease_token=gen_random_uuid(),lease_until=now()+interval '5 minutes'
    from picked where picked.id=o.id returning o.*)
  select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'leaseToken',l.lease_token,'email',n.email,'unsubscribeToken',n.unsubscribe_token,'trackingNumber',p.tracking,'event',l.event,'attempts',l.attempts)),'[]'::jsonb)
  into result from leased l join parcel_core.notification_preferences n on n.parcel_id=l.parcel_id join parcel_core.parcels p on p.id=l.parcel_id;
  return result;
end $$;
commit;
