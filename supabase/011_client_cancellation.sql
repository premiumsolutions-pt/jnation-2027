-- 011: uma só política de cancelamento ao cliente, a do hotel mais penalizador, igual em todos os hotéis (Miguel, 29/12/2026).
-- O hotel mais penalizador é o Aeminium: sem custos até 90 dias antes (23/02/2027) e, depois, 100% nas reduções acima da quota.
-- Datas fixas, com 4 dias de margem para avisar os hotéis por escrito.
update public.hotels set data = jsonb_set(data, '{cancel}', '{"en": "Free cancellation until 19 February 2027. From 20 February 2027, or no-show: 100% of the booking.", "pt": "Cancelamento sem custos até 19 de fevereiro de 2027. A partir de 20 de fevereiro de 2027, ou não comparência: 100% da reserva.", "es": "Cancelación gratuita hasta el 19 de febrero de 2027. A partir del 20 de febrero de 2027, o no presentación: 100 % de la reserva.", "fr": "Annulation gratuite jusqu''au 19 février 2027. À partir du 20 février 2027, ou non-présentation : 100 % de la réservation."}'::jsonb), updated_at = now()
where id in ('aeminium','dluis','vilagale','tivoli');
