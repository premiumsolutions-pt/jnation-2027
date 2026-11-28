-- Jnation 2027 booking site schema
create table public.settings (id int primary key default 1 check (id = 1), data jsonb not null, updated_at timestamptz default now());
create table public.hotels (id text primary key, sort int not null default 0, public boolean not null default false, data jsonb not null, updated_at timestamptz default now());
create table public.bookings (
  ref text primary key,
  created_at timestamptz not null default now(),
  hotel_id text not null references public.hotels(id),
  nights date[] not null,
  occ text not null check (occ in ('single','double')),
  rooms int not null check (rooms between 1 and 4),
  extra text not null default 'none',
  guest jsonb not null,
  email text not null,
  method text not null check (method in ('transfer','card')),
  list_total numeric(10,2) not null,
  total numeric(10,2) not null,
  received numeric(10,2) not null default 0,
  status text not null check (status in ('request','pending','proof','paid','cancelled')),
  proof_path text,
  stripe_session text,
  log jsonb not null default '[]'::jsonb
);
create index on public.bookings (hotel_id);
create table public.org_slots (id bigserial primary key, block text not null, label text not null, nights date[] not null, idx int not null, name text not null default '', notes text not null default '', unique (block, idx));
create table public.admins (email text primary key);
create table public.bank_imports (id bigserial primary key, imported_at timestamptz default now(), line text, ref text, amount numeric(10,2), applied boolean default false);

alter table public.settings enable row level security;
alter table public.hotels enable row level security;
alter table public.bookings enable row level security;
alter table public.org_slots enable row level security;
alter table public.admins enable row level security;
alter table public.bank_imports enable row level security;

create or replace function public.is_admin() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins a where lower(a.email) = lower(coalesce(auth.jwt() ->> 'email','')));
$$;

create policy settings_read on public.settings for select using (true);
create policy settings_admin on public.settings for all using (public.is_admin()) with check (public.is_admin());
create policy hotels_read on public.hotels for select using (public or public.is_admin());
create policy hotels_admin on public.hotels for all using (public.is_admin()) with check (public.is_admin());
create policy bookings_admin on public.bookings for all using (public.is_admin()) with check (public.is_admin());
create policy org_admin on public.org_slots for all using (public.is_admin()) with check (public.is_admin());
create policy admins_admin on public.admins for select using (public.is_admin());
create policy imports_admin on public.bank_imports for all using (public.is_admin()) with check (public.is_admin());

-- rooms currently holding stock for a hotel/night
create or replace function public.sold_rooms(p_hotel text, p_night date) returns int language sql stable security definer set search_path = public as $$
  select coalesce(sum(rooms),0)::int from public.bookings
  where hotel_id = p_hotel and p_night = any(nights)
    and (status in ('proof','paid') or (status = 'pending' and (method = 'transfer' or created_at > now() - interval '2 hours')));
$$;

create or replace function public.availability() returns table (hotel_id text, night date, allotment int, sold int, released boolean)
language sql stable security definer set search_path = public as $$
  select h.id, d::date, coalesce((h.data->'stock'->>(d::date)::text)::int,0), public.sold_rooms(h.id, d::date),
         coalesce((h.data->>'release')::date < current_date, false)
  from public.hotels h, public.settings s,
       generate_series((s.data->>'firstNight')::date, (s.data->>'lastNight')::date, interval '1 day') d
  where h.public;
$$;

create or replace function public.new_ref() returns text language plpgsql as $$
declare a text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; r text;
begin
  loop
    r := 'JN27-' || (select string_agg(substr(a, 1 + floor(random()*length(a))::int, 1), '') from generate_series(1,4));
    exit when not exists (select 1 from public.bookings where ref = r);
  end loop;
  return r;
end $$;

create or replace function public.create_booking(p jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  h public.hotels; s jsonb; v_nights date[]; n int; v_rooms int; v_occ text; v_extra text; v_method text;
  rate numeric; eb numeric := 0; list numeric; tot numeric; on_req boolean := false; d date; g jsonb; r text; st text;
begin
  select data into s from public.settings where id = 1;
  select * into h from public.hotels where id = p->>'hotel' and public;
  if h.id is null then raise exception 'hotel_not_available'; end if;
  select array_agg(x::date order by x::date) into v_nights from jsonb_array_elements_text(p->'nights') x;
  n := coalesce(array_length(v_nights,1),0);
  if n < 1 or n > 14 then raise exception 'invalid_nights'; end if;
  if v_nights[1] < (s->>'firstNight')::date or v_nights[n] > (s->>'lastNight')::date then raise exception 'invalid_nights'; end if;
  if v_nights[n] - v_nights[1] <> n - 1 then raise exception 'nights_not_consecutive'; end if;
  v_rooms := coalesce((p->>'rooms')::int,1); if v_rooms < 1 or v_rooms > 4 then raise exception 'invalid_rooms'; end if;
  v_occ := coalesce(p->>'occ','single');
  if v_occ not in ('single','double') or (v_occ = 'double' and not coalesce((h.data->>'allowDouble')::boolean,false)) then raise exception 'invalid_occupancy'; end if;
  v_method := p->>'method'; if v_method not in ('transfer','card') then raise exception 'invalid_method'; end if;
  g := p->'guest';
  if coalesce(g->>'fname','') = '' or coalesce(g->>'lname','') = '' or coalesce(g->>'phone','') = '' or coalesce(g->>'country','') = ''
     or coalesce(g->>'email','') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or not coalesce((g->>'accept')::boolean,false) then raise exception 'invalid_guest'; end if;
  v_extra := coalesce(p->>'extra','none');
  if v_extra <> 'none' then
    select (x->>'price')::numeric into eb from jsonb_array_elements(coalesce(h.data->'extraBed','[]')) x where x->>'id' = v_extra;
    if eb is null then raise exception 'invalid_extra'; end if;
  end if;
  rate := (h.data->'rates'->>v_occ)::numeric;
  list := round((rate + coalesce(eb,0)) * n * v_rooms, 2);
  tot := case when v_method = 'transfer' then round(list * (100 - (s->>'discount')::numeric) / 100, 2) else list end;
  perform pg_advisory_xact_lock(hashtext(h.id));
  if coalesce((h.data->>'release')::date < current_date, false) then on_req := true; end if;
  foreach d in array v_nights loop
    if coalesce((h.data->'stock'->>d::text)::int,0) - public.sold_rooms(h.id, d) < v_rooms then on_req := true; end if;
  end loop;
  st := case when on_req then 'request' else 'pending' end;
  r := public.new_ref();
  insert into public.bookings (ref, hotel_id, nights, occ, rooms, extra, guest, email, method, list_total, total, status, log)
  values (r, h.id, v_nights, v_occ, v_rooms, v_extra, g - 'accept', lower(g->>'email'), v_method, list, tot, st,
          jsonb_build_array(jsonb_build_object('at', now(), 'event', 'created')));
  return public.booking_public(r);
end $$;

create or replace function public.booking_public(p_ref text) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ref', b.ref, 'hotel', b.hotel_id, 'hotelName', h.data->>'name', 'nights', to_jsonb(b.nights), 'occ', b.occ, 'rooms', b.rooms,
    'method', b.method, 'total', b.total, 'listTotal', b.list_total, 'status', b.status, 'proof', b.proof_path is not null,
    'guest', jsonb_build_object('fname', b.guest->>'fname', 'lname', b.guest->>'lname', 'email', b.email))
  from public.bookings b join public.hotels h on h.id = b.hotel_id where b.ref = p_ref;
$$;
revoke execute on function public.booking_public(text) from public, anon, authenticated;

create or replace function public.get_booking(p_ref text, p_email text) returns jsonb language sql stable security definer set search_path = public as $$
  select public.booking_public(ref) from public.bookings where ref = upper(p_ref) and email = lower(p_email);
$$;

create or replace function public.set_proof(p_ref text, p_email text, p_path text) returns jsonb language plpgsql security definer set search_path = public as $$
begin
  update public.bookings set proof_path = p_path,
    status = case when status = 'pending' then 'proof' else status end,
    log = log || jsonb_build_object('at', now(), 'event', 'proof', 'path', p_path)
  where ref = upper(p_ref) and email = lower(p_email) and method = 'transfer' and status in ('pending','proof')
    and p_path like upper(p_ref) || '/%';
  if not found then raise exception 'not_found'; end if;
  return public.booking_public(upper(p_ref));
end $$;

revoke execute on function public.sold_rooms(text,date) from public, anon, authenticated;
revoke execute on function public.new_ref() from public, anon, authenticated;
grant execute on function public.availability() to anon, authenticated;
grant execute on function public.create_booking(jsonb) to anon, authenticated;
grant execute on function public.get_booking(text,text) to anon, authenticated;
grant execute on function public.set_proof(text,text,text) to anon, authenticated;
grant execute on function public.is_admin() to anon, authenticated;

-- receipts storage: anyone may upload into a folder named after a booking ref; only admins can read
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('proofs','proofs', false, 10485760, array['application/pdf','image/jpeg','image/png','image/heic','image/webp']);
create policy proofs_upload on storage.objects for insert to anon, authenticated with check (bucket_id = 'proofs' and (storage.foldername(name))[1] ~ '^JN27-[A-Z0-9]{4}$');
create policy proofs_admin_read on storage.objects for select using (bucket_id = 'proofs' and public.is_admin());
