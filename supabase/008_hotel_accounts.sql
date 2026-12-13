-- Private per-hotel account: NET rates, deposit plan, payments made to the hotel, rooming list dates.
-- Admin only: visitors can never read it (the NET rates and the agency margin are confidential).
-- The real values are entered in the agency panel ("Conta corrente"), never in this public repository.
create table if not exists public.hotel_accounts (
  hotel_id text primary key references public.hotels(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.hotel_accounts enable row level security;
drop policy if exists hotel_accounts_admin on public.hotel_accounts;
create policy hotel_accounts_admin on public.hotel_accounts for all using (public.is_admin()) with check (public.is_admin());
revoke all on public.hotel_accounts from anon;
grant select, insert, update, delete on public.hotel_accounts to authenticated;
