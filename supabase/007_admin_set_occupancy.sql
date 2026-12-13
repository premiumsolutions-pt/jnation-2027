-- 007: alteração de ocupação (individual <-> duplo) pelo painel da agência (13/12/2026)
-- Só administradores. O preço é revisto no servidor pela diferença entre as tarifas atuais
-- do hotel (individual vs duplo) x noites x quartos, com o desconto de transferência quando
-- se aplica, mais a taxa de alteração (settings.changeFee) se p_fee = true.
-- O estado da reserva NÃO muda (o quarto continua reservado e nenhum email é enviado):
-- a diferença a receber ou a devolver fica visível no painel (total vs received).
create or replace function public.admin_set_occupancy(p_ref text, p_occ text, p_fee boolean default false, p_guest2 text default null, p_expect numeric default null)
returns public.bookings language plpgsql security definer set search_path = public as $$
declare
  b public.bookings; h public.hotels; s jsonb; n int;
  r_old numeric; r_new numeric; d_list numeric; d_tot numeric; fee numeric := 0; new_tot numeric; g jsonb;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  select * into b from public.bookings where ref = upper(p_ref) for update;
  if b.ref is null then raise exception 'not_found'; end if;
  if b.status = 'cancelled' then raise exception 'booking_cancelled'; end if;
  if p_occ is null or p_occ not in ('single','double') or p_occ = b.occ then raise exception 'invalid_occupancy'; end if;
  select * into h from public.hotels where id = b.hotel_id;
  if p_occ = 'double' and not coalesce((h.data->>'allowDouble')::boolean, false) then raise exception 'invalid_occupancy'; end if;
  select data into s from public.settings where id = 1;
  r_old := (h.data->'rates'->>b.occ)::numeric;
  r_new := (h.data->'rates'->>p_occ)::numeric;
  if r_old is null or r_new is null then raise exception 'no_rate'; end if;
  n := array_length(b.nights, 1);
  d_list := round((r_new - r_old) * n * b.rooms, 2);
  d_tot := case when b.method = 'transfer' then round(d_list * (100 - coalesce((s->>'discount')::numeric, 0)) / 100, 2) else d_list end;
  if coalesce(p_fee, false) then fee := coalesce((s->>'changeFee')::numeric, 0); end if;
  new_tot := b.total + d_tot + fee;
  if new_tot < 0 then raise exception 'invalid_total'; end if;
  -- o painel mostra o novo total antes de confirmar: se entretanto os preços mudaram, não aplica
  if p_expect is not null and abs(new_tot - p_expect) > 0.011 then raise exception 'price_changed'; end if;
  g := b.guest;
  if p_occ = 'double' then
    if coalesce(btrim(p_guest2), '') <> '' then g := g || jsonb_build_object('guest2', btrim(p_guest2)); end if;
  else
    g := g - 'guest2';
  end if;
  update public.bookings
     set occ = p_occ, guest = g, list_total = b.list_total + d_list + fee, total = new_tot,
         log = log || jsonb_build_object('at', now(), 'event', 'occupancy', 'from', b.occ, 'to', p_occ,
                 'oldTotal', b.total, 'newTotal', new_tot, 'fee', fee, 'by', lower(coalesce(auth.jwt() ->> 'email', '')))
   where ref = b.ref
   returning * into b;
  return b;
end $$;
revoke execute on function public.admin_set_occupancy(text, text, boolean, text, numeric) from public, anon;
grant execute on function public.admin_set_occupancy(text, text, boolean, text, numeric) to authenticated;
