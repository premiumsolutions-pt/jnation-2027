-- 009: pagamentos registados pelo painel (transferência, MB WAY, cartão, numerário, outro) e faturação manual (13/12/2026)
-- Só administradores. Cada pagamento é acrescentado ao registo (log) da reserva de forma atómica, no servidor,
-- para nunca apagar entradas recentes (ex.: emails já enviados) como acontecia ao aplicar o extrato a partir do browser.
-- Quando o recebido cobre o total, uma reserva "Aguarda pagamento" ou "Comprovativo recebido" passa a "Pago"
-- (o trigger de emails envia então a confirmação ao cliente, uma única vez).
alter table public.bookings add column if not exists invoice_no text;
alter table public.bookings add column if not exists admin_notes text;

create or replace function public.admin_add_payment(p_ref text, p_amount numeric, p_method text, p_date date default null, p_note text default null, p_line text default null)
returns public.bookings language plpgsql security definer set search_path = public as $$
declare b public.bookings; v_rec numeric;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  if p_amount is null or p_amount = 0 or abs(p_amount) > 100000 then raise exception 'invalid_amount'; end if;
  if p_method is null or p_method not in ('transfer','mbway','card','cash','other') then raise exception 'invalid_method'; end if;
  select * into b from public.bookings where ref = upper(p_ref) for update;
  if b.ref is null then raise exception 'not_found'; end if;
  if b.status = 'cancelled' and p_amount > 0 then raise exception 'booking_cancelled'; end if;
  v_rec := round(b.received + p_amount, 2);
  update public.bookings
     set received = v_rec,
         status = case when status in ('pending','proof') and v_rec + 0.009 >= total then 'paid' else status end,
         log = log || jsonb_build_object('at', now(), 'event', case when p_line is not null then 'bank' else 'payment' end,
                 'amount', p_amount, 'method', p_method, 'date', coalesce(p_date, current_date), 'desc', nullif(btrim(coalesce(p_note,'')), ''),
                 'by', lower(coalesce(auth.jwt() ->> 'email', '')))
   where ref = b.ref
   returning * into b;
  if p_line is not null then
    insert into public.bank_imports(line, ref, amount, applied) values (p_line, b.ref, p_amount, true);
  end if;
  return b;
end $$;
revoke execute on function public.admin_add_payment(text, numeric, text, date, text, text) from public, anon;
grant execute on function public.admin_add_payment(text, numeric, text, date, text, text) to authenticated;

create or replace function public.admin_set_invoice(p_ref text, p_invoice text, p_notes text)
returns public.bookings language plpgsql security definer set search_path = public as $$
declare b public.bookings;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  update public.bookings
     set invoice_no = nullif(btrim(coalesce(p_invoice,'')), ''), admin_notes = nullif(btrim(coalesce(p_notes,'')), ''),
         log = case when coalesce(invoice_no,'') is distinct from coalesce(nullif(btrim(coalesce(p_invoice,'')), ''),'')
                    then log || jsonb_build_object('at', now(), 'event', 'invoice', 'invoice', nullif(btrim(coalesce(p_invoice,'')), ''), 'by', lower(coalesce(auth.jwt() ->> 'email', '')))
                    else log end
   where ref = upper(p_ref)
   returning * into b;
  if b.ref is null then raise exception 'not_found'; end if;
  return b;
end $$;
revoke execute on function public.admin_set_invoice(text, text, text) from public, anon;
grant execute on function public.admin_set_invoice(text, text, text) to authenticated;
