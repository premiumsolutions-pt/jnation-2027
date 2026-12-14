-- Vila Galé: allotment confirmed by email to the hotel on 14/12/2026 (single rooms).
-- Nights 24->25 = 4, 25->26 = 25, 26->27 = 25, 27->28 = 6 (006 had 31 for the night of 26/05).
-- Already applied in production on 14/12/2026.
update public.hotels
   set data = jsonb_set(data, '{stock}', '{"2027-05-24":4,"2027-05-25":25,"2027-05-26":25,"2027-05-27":6}'::jsonb),
       updated_at = now()
 where id = 'vilagale';
