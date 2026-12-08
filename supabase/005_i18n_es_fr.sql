-- 005: Spanish and French texts for hotel descriptions, cancellation terms, route notes and extra beds
with tr(en,es,fr) as (values
 ('Modern 4-star hotel in the Celas area, American buffet breakfast and WiFi included.','Hotel moderno de 4 estrellas en la zona de Celas, con desayuno bufé americano y WiFi incluidos.','Hôtel moderne 4 étoiles dans le quartier de Celas, petit-déjeuner buffet américain et WiFi inclus.'),
 ('Up to 90 days before arrival: free of charge. 89 to 31 days: 20% of the booking. 30 to 8 days: 80%. 7 days or less, or no-show: 100%.','Hasta 90 días antes de la llegada: sin gastos. De 89 a 31 días: 20 % de la reserva. De 30 a 8 días: 80 %. 7 días o menos, o no presentación: 100 %.','Jusqu''à 90 jours avant l''arrivée : sans frais. De 89 à 31 jours : 20 % de la réservation. De 30 à 8 jours : 80 %. 7 jours ou moins, ou non-présentation : 100 %.'),
 ('Downhill through the Baixa, across Santa Clara bridge.','Cuesta abajo por la Baixa, cruzando el puente de Santa Clara.','En descente par la Baixa, en traversant le pont de Santa Clara.'),
 ('Hilltop hotel on the Santa Clara side of the river, with panoramic views over Coimbra. Same riverbank as the venue.','Hotel en lo alto de Santa Clara con vistas panorámicas de Coimbra. En la misma orilla del río que el Convento.','Hôtel sur les hauteurs de Santa Clara avec vue panoramique sur Coimbra. Sur la même rive que le lieu de l''événement.'),
 ('Free cancellation until 20 March 2027. From 21 March 2027, or no-show: 100% of the booking.','Cancelación gratuita hasta el 20 de marzo de 2027. A partir del 21 de marzo de 2027, o no presentación: 100 % de la reserva.','Annulation gratuite jusqu''au 20 mars 2027. À partir du 21 mars 2027, ou non-présentation : 100 % de la réservation.'),
 ('Downhill to the venue; the way back is uphill (about 60 m climb).','Cuesta abajo hasta el Convento; la vuelta es cuesta arriba (unos 60 m de desnivel).','En descente jusqu''au lieu de l''événement ; le retour est en montée (environ 60 m de dénivelé).'),
 ('4-star hotel by the Mondego river, a short walk from the Baixa.','Hotel de 4 estrellas junto al río Mondego, a poca distancia de la Baixa.','Hôtel 4 étoiles au bord du Mondego, à quelques pas de la Baixa.'),
 ('Flat walk along the river and across Santa Clara bridge.','Paseo llano junto al río, cruzando el puente de Santa Clara.','Promenade à plat le long du fleuve, en traversant le pont de Santa Clara.'),
 ('4-star hotel in the city centre, close to the Baixa shopping streets.','Hotel de 4 estrellas en el centro de la ciudad, cerca de las calles comerciales de la Baixa.','Hôtel 4 étoiles au centre-ville, près des rues commerçantes de la Baixa.'),
 ('Down to the river, then along it and across Santa Clara bridge.','Baja hasta el río, sigue junto a él y cruza el puente de Santa Clara.','Descente jusqu''au fleuve, puis le long de celui-ci et traversée du pont de Santa Clara.'),
 ('Baby cot (0–3 yrs)','Cuna (0–3 años)','Lit bébé (0–3 ans)'),
 ('Extra bed child 4–11','Cama supletoria niño 4–11','Lit d''appoint enfant 4–11 ans'),
 ('Extra bed 12+ yrs','Cama supletoria +11 años','Lit d''appoint 12 ans et +')
)
update hotels h set data = h.data
  || jsonb_build_object('desc', (h.data->'desc') || coalesce((select jsonb_build_object('es',es,'fr',fr) from tr where tr.en=h.data->'desc'->>'en'),'{}'::jsonb))
  || jsonb_build_object('cancel', (h.data->'cancel') || coalesce((select jsonb_build_object('es',es,'fr',fr) from tr where tr.en=h.data->'cancel'->>'en'),'{}'::jsonb))
  || jsonb_build_object('routeNote', (h.data->'routeNote') || coalesce((select jsonb_build_object('es',es,'fr',fr) from tr where tr.en=h.data->'routeNote'->>'en'),'{}'::jsonb))
  || jsonb_build_object('extraBed', coalesce((select jsonb_agg(x || coalesce((select jsonb_build_object('es',es,'fr',fr) from tr where tr.en=x->>'en'),'{}'::jsonb)) from jsonb_array_elements(h.data->'extraBed') x),'[]'::jsonb)),
  updated_at = now();
