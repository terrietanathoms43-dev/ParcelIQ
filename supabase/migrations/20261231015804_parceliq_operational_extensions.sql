begin;
-- Operational additions preserve the frontend's original normal-movement history contract.
alter table parcel_core.parcels add column exception_state text check(exception_state in ('Delivery failed','Returning','Returned','Cancelled'));
create table parcel_core.exceptions (
  id bigint generated always as identity primary key,
  parcel_id uuid not null references parcel_core.parcels(id),
  event text not null check(event in ('Delivery failed','Delivery retried','Returning','Returned','Cancelled')),
  reason text not null check(length(btrim(reason)) between 1 and 300),
  location text not null references parcel_core.branches(name),
  actor uuid not null references parcel_core.staff(user_id),
  recorded_at timestamptz not null default clock_timestamp()
);
create index exceptions_parcel_idx on parcel_core.exceptions(parcel_id,id);
create index exceptions_actor_idx on parcel_core.exceptions(actor);
create index exceptions_location_idx on parcel_core.exceptions(location);
create index parcels_status_idx on parcel_core.parcels((coalesce(exception_state,status)),created_at desc,id desc);
create index parcels_created_idx on parcel_core.parcels(created_at desc,id desc);
create table parcel_core.staff_changes (
  actor uuid not null references parcel_core.staff(user_id),
  request_key uuid not null,
  target uuid not null references parcel_core.staff(user_id),
  fingerprint bytea not null,
  before_value jsonb,
  after_value jsonb not null,
  recorded_at timestamptz not null default clock_timestamp(),
  primary key(actor,request_key)
);
create index staff_changes_target_idx on parcel_core.staff_changes(target);
create table parcel_core.notification_preferences (
  parcel_id uuid primary key references parcel_core.parcels(id),
  email text not null check(length(email) between 3 and 254 and email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'),
  unsubscribe_token text not null unique default encode(extensions.gen_random_bytes(32),'hex'),
  consented_at timestamptz not null default now(),
  unsubscribed_at timestamptz
);
create table parcel_core.notification_outbox (
  id uuid primary key default gen_random_uuid(),
  parcel_id uuid not null references parcel_core.parcels(id),
  event text not null,
  status text not null default 'pending' check(status in ('pending','leased','sent','failed','suppressed')),
  attempts int not null default 0 check(attempts between 0 and 5),
  available_at timestamptz not null default now(),
  lease_token uuid,
  lease_until timestamptz,
  provider_id text,
  created_at timestamptz not null default clock_timestamp(),
  sent_at timestamptz
);
create index notification_outbox_parcel_idx on parcel_core.notification_outbox(parcel_id);
create index notification_outbox_queue_idx on parcel_core.notification_outbox(status,available_at,lease_until);
create table parcel_core.rate_windows (
  scope text not null,
  fingerprint text not null check(fingerprint ~ '^[a-f0-9]{64}$'),
  window_start timestamptz not null,
  request_count int not null check(request_count>0),
  primary key(scope,fingerprint,window_start)
);
create index rate_windows_expiry_idx on parcel_core.rate_windows(window_start);
alter table parcel_core.exceptions enable row level security;
alter table parcel_core.staff_changes enable row level security;
alter table parcel_core.notification_preferences enable row level security;
alter table parcel_core.notification_outbox enable row level security;
alter table parcel_core.rate_windows enable row level security;
revoke all on parcel_core.exceptions,parcel_core.staff_changes,parcel_core.notification_preferences,parcel_core.notification_outbox,parcel_core.rate_windows from public,anon,authenticated;
grant select,insert,update,delete on parcel_core.exceptions,parcel_core.staff_changes,parcel_core.notification_preferences,parcel_core.notification_outbox,parcel_core.rate_windows to service_role;
grant usage,select on sequence parcel_core.exceptions_id_seq to service_role;

-- The legacy mutation RPC cannot advance a blocked parcel, even if called directly.
create function parcel_core.guard_exception() returns trigger language plpgsql security invoker set search_path=''
as $$ begin
  if old.exception_state is not null and new.status is distinct from old.status then
    raise exception using errcode='23505',message='EXCEPTION_ACTIVE';
  end if;
  return new;
end $$;
create trigger guard_exception before update of status on parcel_core.parcels for each row execute function parcel_core.guard_exception();

create function parcel_core.enqueue_event() returns trigger language plpgsql security invoker set search_path=''
as $$ declare event_name text; begin
  event_name:=case when TG_TABLE_NAME='movements' then to_jsonb(new)->>'status' else to_jsonb(new)->>'event' end;
  insert into parcel_core.notification_outbox(parcel_id,event)
  select new.parcel_id,event_name from parcel_core.notification_preferences n where n.parcel_id=new.parcel_id and n.unsubscribed_at is null;
  return new;
end $$;
create trigger enqueue_movement after insert on parcel_core.movements for each row execute function parcel_core.enqueue_event();
create trigger enqueue_exception after insert on parcel_core.exceptions for each row execute function parcel_core.enqueue_event();

create or replace function parcel_core.snapshot(p_id uuid,p_public boolean) returns jsonb
language sql stable security invoker set search_path='' as $$
select case when p_public then
  jsonb_build_object('trackingNumber',p.tracking,'origin',p.origin,'destination',p.destination,
    'status',coalesce(p.exception_state,p.status),'history',coalesce(h.history,'[]'::jsonb),
    'exceptions',coalesce(e.public_events,'[]'::jsonb))
else
  jsonb_build_object('trackingNumber',p.tracking,'sender',p.sender,'recipient',p.recipient,
    'recipientPhone',p.recipient_phone,'origin',p.origin,'destination',p.destination,'description',p.description,
    'weight',coalesce(p.weight::text,''),'history',coalesce(h.history,'[]'::jsonb),
    'operationalStatus',coalesce(p.exception_state,p.status),'exceptions',coalesce(e.staff_events,'[]'::jsonb),
    'notificationsEnabled',exists(select 1 from parcel_core.notification_preferences n where n.parcel_id=p.id and n.unsubscribed_at is null))
  || case when d.parcel_id is not null then jsonb_build_object('proof',jsonb_build_object(
    'receivedBy',d.received_by,'signaturePng',d.signature_png,'receivedAt',d.received_at)) else '{}'::jsonb end
end
from parcel_core.parcels p
left join lateral(select jsonb_agg(jsonb_build_object('status',m.status,'location',m.location,'recordedAt',m.recorded_at) order by m.id) history from parcel_core.movements m where m.parcel_id=p.id) h on true
left join lateral(select jsonb_agg(jsonb_build_object('status',x.event,'location',x.location,'recordedAt',x.recorded_at) order by x.id) public_events,
  jsonb_agg(jsonb_build_object('status',x.event,'location',x.location,'recordedAt',x.recorded_at,'reason',x.reason) order by x.id) staff_events
  from parcel_core.exceptions x where x.parcel_id=p.id) e on true
left join parcel_core.delivery_proofs d on d.parcel_id=p.id and not p_public
where p.id=p_id $$;

-- Opt-in email registration is atomic with parcel creation and idempotent.
create function public.parcel_register_v2(p_actor uuid,p_key uuid,p_payload jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare result jsonb; pid uuid; new_email text;
begin
  if p_payload ? 'notificationEmail' then
    if (p_payload->>'notificationConsent') is distinct from 'true' then raise exception using errcode='22023',message='CONSENT_REQUIRED'; end if;
    new_email:=lower(btrim(p_payload->>'notificationEmail'));
    if new_email is null or length(new_email)>254 or new_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then raise exception using errcode='22023',message='INVALID_EMAIL'; end if;
  end if;
  result:=public.parcel_staff_action(p_actor,'register',null,p_key,p_payload);
  select id into pid from parcel_core.parcels where tracking=result->>'trackingNumber';
  if new_email is not null then
    insert into parcel_core.notification_preferences(parcel_id,email) values(pid,new_email) on conflict(parcel_id) do nothing;
    if found then insert into parcel_core.notification_outbox(parcel_id,event) values(pid,'Registered'); end if;
  end if;
  return parcel_core.snapshot(pid,false);
end $$;

create function public.parcel_ops_action(p_actor uuid,p_action text,p_tracking text default null,p_key uuid default null,p_payload jsonb default '{}'::jsonb)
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
      with scoped as (select * from parcel_core.parcels x where (s.role='admin' or s.branch in(x.origin,x.destination)) and (branch_filter is null or branch_filter in(x.origin,x.destination)) and (date_from is null or x.created_at>=date_from) and (date_to is null or x.created_at<date_to))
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
      select created_at,id into cursor_time,cursor_id from parcel_core.parcels x where x.tracking=cursor_code and (s.role='admin' or s.branch in(x.origin,x.destination));
      if not found then raise exception using errcode='22023',message='INVALID_CURSOR'; end if;
    end if;
    with matching as (
      select x.id,x.created_at,x.tracking,jsonb_build_object('trackingNumber',x.tracking,'origin',x.origin,'destination',x.destination,
        'status',coalesce(x.exception_state,x.status),'updatedAt',x.updated_at,'createdAt',x.created_at) item
      from parcel_core.parcels x where (s.role='admin' or s.branch in(x.origin,x.destination))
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
    if s.role<>'admin' and s.branch not in(p.origin,p.destination) then raise exception using errcode='42501',message='BRANCH_SCOPE'; end if;
    return parcel_core.snapshot(p.id,false);
  end if;
  select * into p from parcel_core.parcels where tracking=upper(btrim(p_tracking)) for update;
  if not found or (s.role<>'admin' and s.branch not in(p.origin,p.destination)) then return null; end if;
  action_name:=p_payload->>'action'; reason_text:=btrim(p_payload->>'reason');
  if reason_text is null or length(reason_text) not between 1 and 300 then raise exception using errcode='22023',message='REASON_REQUIRED'; end if;
  if action_name='fail_delivery' and p.status='Out for delivery' and p.exception_state is null then event_name:='Delivery failed';next_state:=event_name;event_branch:=p.destination;
  elsif action_name='retry_delivery' and p.exception_state='Delivery failed' then event_name:='Delivery retried';next_state:=null;event_branch:=p.destination;
  elsif action_name='start_return' and p.exception_state='Delivery failed' then event_name:='Returning';next_state:=event_name;event_branch:=p.destination;
  elsif action_name='confirm_return' and p.exception_state='Returning' then event_name:='Returned';next_state:=event_name;event_branch:=p.origin;
  elsif action_name='cancel' and p.status='Registered' and p.exception_state is null then event_name:='Cancelled';next_state:=event_name;event_branch:=p.origin;
  else raise exception using errcode='23505',message='INVALID_EXCEPTION_TRANSITION'; end if;
  if s.role<>'admin' and s.branch<>event_branch then raise exception using errcode='42501',message='BRANCH_SCOPE'; end if;
  update parcel_core.parcels set exception_state=next_state,updated_at=clock_timestamp() where id=p.id;
  insert into parcel_core.exceptions(parcel_id,event,reason,location,actor) values(p.id,event_name,reason_text,event_branch,p_actor);
  insert into parcel_core.requests(actor,request_key,fingerprint,parcel_id) values(p_actor,p_key,fp,p.id);
  return parcel_core.snapshot(p.id,false);
end $$;

create function public.parcel_rate_limit(p_scope text,p_fingerprint text) returns boolean
language plpgsql security invoker set search_path='' as $$
declare cap int; n int; start_at timestamptz:=date_trunc('minute',clock_timestamp());
begin
  cap:=case p_scope when 'public' then 60 when 'auth' then 90 when 'staff' then 120 when 'unsubscribe' then 30 else null end;
  if cap is null or p_fingerprint !~ '^[a-f0-9]{64}$' then raise exception using errcode='22023',message='INVALID_RATE_SCOPE'; end if;
  insert into parcel_core.rate_windows(scope,fingerprint,window_start,request_count) values(p_scope,p_fingerprint,start_at,1)
  on conflict(scope,fingerprint,window_start) do update set request_count=least(parcel_core.rate_windows.request_count+1,cap+1) returning request_count into n;
  if random()<0.02 then delete from parcel_core.rate_windows where window_start<start_at-interval '1 hour'; end if;
  return n<=cap;
end $$;

create function public.parcel_unsubscribe(p_token text) returns boolean language plpgsql security invoker set search_path='' as $$
declare pid uuid;begin
  if p_token is null or p_token !~ '^[a-f0-9]{64}$' then return true; end if;
  update parcel_core.notification_preferences set unsubscribed_at=coalesce(unsubscribed_at,now()) where unsubscribe_token=p_token returning parcel_id into pid;
  if found then update parcel_core.notification_outbox set status='suppressed',lease_token=null,lease_until=null where parcel_id=pid and status in ('pending','leased'); end if;
  return true;
end $$;

-- A worker claims a bounded batch with lease tokens; stale leases can be recovered.
create function public.parcel_claim_notifications(p_limit int default 10) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare result jsonb;begin
  update parcel_core.notification_outbox set status='failed',lease_token=null,lease_until=null
  where status='leased' and lease_until<now() and attempts>=5;
  update parcel_core.notification_outbox o set status='suppressed',lease_token=null,lease_until=null from parcel_core.notification_preferences n
  where n.parcel_id=o.parcel_id and n.unsubscribed_at is not null and o.status in('pending','leased');
  with picked as (select o.id from parcel_core.notification_outbox o join parcel_core.notification_preferences n on n.parcel_id=o.parcel_id
    where n.unsubscribed_at is null and o.attempts<5 and ((o.status='pending' and o.available_at<=now()) or (o.status='leased' and o.lease_until<now()))
    order by o.created_at,o.id limit greatest(1,least(p_limit,20)) for update of o skip locked),
  leased as (update parcel_core.notification_outbox o set status='leased',attempts=o.attempts+1,lease_token=gen_random_uuid(),lease_until=now()+interval '5 minutes'
    from picked where picked.id=o.id returning o.*)
  select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'leaseToken',l.lease_token,'email',n.email,'unsubscribeToken',n.unsubscribe_token,'trackingNumber',p.tracking,'event',l.event,'attempts',l.attempts)),'[]'::jsonb)
  into result from leased l join parcel_core.notification_preferences n on n.parcel_id=l.parcel_id join parcel_core.parcels p on p.id=l.parcel_id;
  return result;
end $$;

create function public.parcel_finish_notification(p_id uuid,p_lease uuid,p_result text,p_provider_id text default null) returns boolean
language plpgsql security invoker set search_path='' as $$
begin
  if p_result not in ('sent','retry','failed') then raise exception using errcode='22023',message='INVALID_RESULT'; end if;
  update parcel_core.notification_outbox set status=case when p_result='sent' then 'sent' when p_result='failed' or attempts>=5 then 'failed' else 'pending' end,
    provider_id=case when p_result='sent' then left(p_provider_id,200) else null end,
    sent_at=case when p_result='sent' then now() else null end,
    available_at=now()+make_interval(mins=>least(60, (2^attempts)::int)),lease_token=null,lease_until=null
  where id=p_id and lease_token=p_lease and status='leased' and lease_until>now();
  return found;
end $$;
revoke all on function parcel_core.guard_exception(),parcel_core.enqueue_event() from public,anon,authenticated;
revoke all on function public.parcel_register_v2(uuid,uuid,jsonb),public.parcel_ops_action(uuid,text,text,uuid,jsonb),public.parcel_rate_limit(text,text),public.parcel_unsubscribe(text),public.parcel_claim_notifications(int),public.parcel_finish_notification(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function parcel_core.guard_exception(),parcel_core.enqueue_event() to service_role;
grant execute on function public.parcel_register_v2(uuid,uuid,jsonb),public.parcel_ops_action(uuid,text,text,uuid,jsonb),public.parcel_rate_limit(text,text),public.parcel_unsubscribe(text),public.parcel_claim_notifications(int),public.parcel_finish_notification(uuid,uuid,text,text) to service_role;
commit;
