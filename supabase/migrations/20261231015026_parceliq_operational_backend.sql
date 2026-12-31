-- ParcelIQ: private operational data and server-only RPCs. Existing saved parcels are retained.
begin;
create extension if not exists pgcrypto with schema extensions;
create schema parcel_core;
revoke all on schema parcel_core from public, anon, authenticated;
grant usage on schema parcel_core to service_role;

create table parcel_core.branches (
  name text primary key
);
insert into parcel_core.branches(name) values ('Kingston'), ('Mandeville'), ('Montego Bay');
create table parcel_core.staff (
  user_id uuid primary key references auth.users(id) on delete restrict,
  role text not null check (role in ('staff','admin')),
  branch text references parcel_core.branches(name),
  active boolean not null default true,
  check (role = 'admin' or branch is not null)
);
create table parcel_core.parcels (
  id uuid primary key default gen_random_uuid(),
  tracking text not null unique default ('PQ-' || upper(encode(extensions.gen_random_bytes(12),'hex'))) check (tracking ~ '^PQ-[A-F0-9]{24}$'),
  sender text not null check (length(btrim(sender)) between 1 and 100),
  recipient text not null check (length(btrim(recipient)) between 1 and 100),
  recipient_phone text not null check (recipient_phone ~ '^[+0-9][0-9 ()-]{6,24}$' and length(regexp_replace(recipient_phone,'[^0-9]','','g')) between 7 and 15),
  origin text not null references parcel_core.branches(name),
  destination text not null references parcel_core.branches(name),
  description text not null check (length(btrim(description)) between 1 and 250),
  weight numeric(6,2) check (weight between 0.01 and 1000),
  status text not null default 'Registered' check (status in ('Registered','In transit','At destination branch','Out for delivery','Delivered')),
  created_by uuid not null references parcel_core.staff(user_id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index parcels_origin_idx on parcel_core.parcels(origin,created_at desc);
create index parcels_destination_idx on parcel_core.parcels(destination,created_at desc);
create index parcels_created_by_idx on parcel_core.parcels(created_by);
create table parcel_core.movements (
  id bigint generated always as identity primary key,
  parcel_id uuid not null references parcel_core.parcels(id) on delete restrict,
  status text not null check (status in ('Registered','In transit','At destination branch','Out for delivery','Delivered')),
  location text not null references parcel_core.branches(name),
  actor uuid not null references parcel_core.staff(user_id),
  recorded_at timestamptz not null default clock_timestamp(),
  unique(parcel_id,status)
);
create index movements_actor_idx on parcel_core.movements(actor);
create index movements_location_idx on parcel_core.movements(location);
create table parcel_core.delivery_proofs (
  parcel_id uuid primary key references parcel_core.parcels(id) on delete restrict,
  received_by text not null check(length(btrim(received_by)) between 1 and 100),
  signature_png text not null check(length(signature_png) between 40 and 2000000 and signature_png ~ '^data:image/png;base64,[A-Za-z0-9+/]+={0,2}$'),
  actor uuid not null references parcel_core.staff(user_id),
  received_at timestamptz not null default clock_timestamp()
);
create index delivery_proofs_actor_idx on parcel_core.delivery_proofs(actor);
create table parcel_core.requests (
  actor uuid not null references parcel_core.staff(user_id),
  request_key uuid not null,
  fingerprint bytea not null,
  parcel_id uuid not null references parcel_core.parcels(id) on delete restrict,
  created_at timestamptz not null default now(),
  primary key(actor,request_key)
);
create index requests_parcel_idx on parcel_core.requests(parcel_id);

alter table parcel_core.branches enable row level security;
alter table parcel_core.staff enable row level security;
alter table parcel_core.parcels enable row level security;
alter table parcel_core.movements enable row level security;
alter table parcel_core.delivery_proofs enable row level security;
alter table parcel_core.requests enable row level security;
revoke all on all tables in schema parcel_core from public, anon, authenticated;
revoke all on all sequences in schema parcel_core from public, anon, authenticated;
grant select,insert,update,delete on all tables in schema parcel_core to service_role;
grant usage, select on all sequences in schema parcel_core to service_role;

-- Keep customer bookmark compatibility; clients may only access their own rows.
create table if not exists public.saved_parcels (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  tracking text not null check (tracking ~ '^PQ-[A-F0-9]{24}$'),
  saved_at timestamptz not null default now(),
  primary key(user_id,tracking)
);
alter table public.saved_parcels enable row level security;
do $$
begin
  if not exists(select 1 from pg_policies where schemaname='public' and tablename='saved_parcels' and policyname='read_own_parcels') then
    create policy read_own_parcels on public.saved_parcels for select to authenticated using ((select auth.uid())=user_id);
  end if;
  if not exists(select 1 from pg_policies where schemaname='public' and tablename='saved_parcels' and policyname='save_own_parcels') then
    create policy save_own_parcels on public.saved_parcels for insert to authenticated with check ((select auth.uid())=user_id);
  end if;
  if not exists(select 1 from pg_policies where schemaname='public' and tablename='saved_parcels' and policyname='forget_own_parcels') then
    create policy forget_own_parcels on public.saved_parcels for delete to authenticated using ((select auth.uid())=user_id);
  end if;
end $$;
revoke all on public.saved_parcels from public,anon,authenticated;
grant select,insert,delete on public.saved_parcels to authenticated;

create function parcel_core.snapshot(p_id uuid, p_public boolean) returns jsonb
language sql stable security invoker set search_path = ''
as $$
select case when p_public then
  jsonb_build_object('trackingNumber',p.tracking,'origin',p.origin,'destination',p.destination,
    'status',p.status,'history',coalesce(h.history,'[]'::jsonb))
else
  jsonb_build_object('trackingNumber',p.tracking,'sender',p.sender,'recipient',p.recipient,
    'recipientPhone',p.recipient_phone,'origin',p.origin,'destination',p.destination,
    'description',p.description,'weight',coalesce(p.weight::text,''),'history',coalesce(h.history,'[]'::jsonb))
  || case when d.parcel_id is not null then jsonb_build_object('proof',jsonb_build_object(
    'receivedBy',d.received_by,'signaturePng',d.signature_png,'receivedAt',d.received_at)) else '{}'::jsonb end
end
from parcel_core.parcels p
left join lateral (
  select jsonb_agg(jsonb_build_object('status',m.status,'location',m.location,'recordedAt',m.recorded_at) order by m.id) history
  from parcel_core.movements m where m.parcel_id=p.id
) h on true
left join parcel_core.delivery_proofs d on d.parcel_id=p.id and not p_public
where p.id=p_id
$$;

create function public.parcel_public_tracking(p_tracking text) returns jsonb
language sql stable security invoker set search_path = ''
as $$
select parcel_core.snapshot(p.id,true) from parcel_core.parcels p
where p.tracking = upper(btrim(p_tracking)) and p_tracking ~* '^PQ-[A-F0-9]{24}$'
$$;

create function public.parcel_staff_action(p_actor uuid, p_action text, p_tracking text default null, p_key uuid default null, p_payload jsonb default '{}'::jsonb)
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
        'status',status,'updatedAt',updated_at) summary
      from parcel_core.parcels where (s.role='admin' or s.branch in (origin,destination))
      order by created_at desc,id desc limit 100
    ) x),'[]'::jsonb);
  end if;
  if p_action not in ('register','find','movement','delivery') then
    raise exception using errcode='22023',message='INVALID_ACTION';
  end if;
  if p_action='find' then
    select * into p from parcel_core.parcels where tracking=upper(btrim(p_tracking));
    if not found or (s.role<>'admin' and s.branch not in (p.origin,p.destination)) then return null; end if;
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
    if s.role<>'admin' and s.branch not in (p.origin,p.destination) then raise exception using errcode='42501',message='STAFF_REQUIRED'; end if;
    return parcel_core.snapshot(prior.parcel_id,false);
  end if;
  if p_action='register' then
    if s.role<>'admin' and s.branch is distinct from (p_payload->>'origin') then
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
    if not found or (s.role<>'admin' and s.branch not in(p.origin,p.destination)) then return null; end if;
    at_time:=clock_timestamp();
    if p_action='movement' then
      target_status:=case p.status when 'Registered' then 'In transit' when 'In transit' then 'At destination branch' when 'At destination branch' then 'Out for delivery' else null end;
      target_branch:=case when target_status='In transit' then p.origin else p.destination end;
      if target_status is null or (p_payload->>'status') is distinct from target_status or (p_payload->>'location') is distinct from target_branch then
        raise exception using errcode='23505',message='INVALID_TRANSITION';
      end if;
      if s.role<>'admin' and s.branch is distinct from target_branch then raise exception using errcode='42501',message='BRANCH_SCOPE'; end if;
    else
      if p.status is distinct from 'Out for delivery' then raise exception using errcode='23505',message='INVALID_TRANSITION'; end if;
      target_status:='Delivered'; target_branch:=p.destination;
      if s.role<>'admin' and s.branch is distinct from target_branch then raise exception using errcode='42501',message='BRANCH_SCOPE'; end if;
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

revoke all on function parcel_core.snapshot(uuid,boolean) from public,anon,authenticated;
revoke all on function public.parcel_public_tracking(text) from public,anon,authenticated;
revoke all on function public.parcel_staff_action(uuid,text,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function parcel_core.snapshot(uuid,boolean) to service_role;
grant execute on function public.parcel_public_tracking(text) to service_role;
grant execute on function public.parcel_staff_action(uuid,text,text,uuid,jsonb) to service_role;
commit;
