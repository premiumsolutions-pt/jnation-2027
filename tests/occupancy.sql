\set ON_ERROR_STOP 1
\pset format unaligned
\pset tuples_only on
create or replace function pg_temp.err_of(q text) returns text language plpgsql as $$
begin execute q; return 'NO_ERROR'; exception when others then return sqlerrm; end $$;
create or replace function pg_temp.chk(name text, got anyelement, want anyelement) returns text language sql as $$
  select case when got is not distinct from want then 'PASS ' else 'FAIL ' end || name || ' got=' || coalesce(got::text,'NULL') || case when got is distinct from want then ' want=' || coalesce(want::text,'NULL') else '' end $$;
select set_config('test.admin', (select email from public.admins limit 1), false) is not null;

-- helper to create a booking as an anonymous visitor
create or replace function pg_temp.mk(hotel text, nights text[], occ text, rooms int, method text, extra text default 'none') returns text language plpgsql as $$
declare r jsonb; begin
  perform set_config('role','anon',true); perform set_config('request.jwt.claims','',true);
  r := public.create_booking(jsonb_build_object('hotel',hotel,'nights',to_jsonb(nights),'occ',occ,'rooms',rooms,'method',method,'extra',extra,
        'guest',jsonb_build_object('fname','Test','lname','Guest','phone','+351000','country','PT','email','guest@example.com','accept',true,'lang','en')));
  perform set_config('role','postgres',true);
  return r->>'ref';
end $$;
-- call the RPC as an authenticated admin (or as someone else)
create or replace function pg_temp.occ(ref text, occ text, fee boolean default false, g2 text default null, expect numeric default null, who text default null) returns public.bookings language plpgsql as $$
declare b public.bookings; begin
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims', json_build_object('email', coalesce(who, current_setting('test.admin')))::text, true);
  b := public.admin_set_occupancy(ref, occ, fee, g2, expect);
  perform set_config('role','postgres',true); perform set_config('request.jwt.claims','',true);
  return b;
exception when others then
  perform set_config('role','postgres',true); perform set_config('request.jwt.claims','',true); raise;
end $$;

begin;
-- start from an empty bookings table; everything is rolled back at the end
delete from public.bookings; delete from net.calls;
-- T1 transfer, Aeminium, 2 nights, single -> double, no fee
select set_config('t.r1', pg_temp.mk('aeminium', array['2027-05-25','2027-05-26'], 'single', 1, 'transfer'), false) is not null;
select pg_temp.chk('T1 initial list/total', (select list_total::text||'/'||total::text||'/'||status from bookings where ref=current_setting('t.r1')), '260.00/254.80/pending');
select count(*) as calls_before from net.calls \gset
select pg_temp.chk('T1 returned row', (select (x).occ||'/'||(x).list_total||'/'||(x).total||'/'||(x).status from (select pg_temp.occ(current_setting('t.r1'),'double',false,'  Maria Second ', 274.40) x) q), 'double/280.00/274.40/pending');
select pg_temp.chk('T1 stored', (select occ||'/'||list_total||'/'||total||'/'||status||'/'||(guest->>'guest2') from bookings where ref=current_setting('t.r1')), 'double/280.00/274.40/pending/Maria Second');
select pg_temp.chk('T1 log entry', (select (log->-1->>'event')||'/'||(log->-1->>'from')||'>'||(log->-1->>'to')||'/'||(log->-1->>'oldTotal')||'>'||(log->-1->>'newTotal')||'/fee='||(log->-1->>'fee')||'/by='||((log->-1->>'by')=current_setting('test.admin'))::text from bookings where ref=current_setting('t.r1')), 'occupancy/single>double/254.80>274.40/fee=0/by=true');
select pg_temp.chk('T1 log kept earlier entries', (select jsonb_array_length(log)::text||'/'||(log->0->>'event') from bookings where ref=current_setting('t.r1')), '2/created');
select pg_temp.chk('T9 no notify call on occupancy change', (select count(*) from net.calls), :calls_before::bigint);
-- T2 back to single with the change fee; second guest removed
select pg_temp.chk('T2 returned', (select (x).occ||'/'||(x).list_total||'/'||(x).total from (select pg_temp.occ(current_setting('t.r1'),'single',true) x) q), 'single/270.00/264.80');
select pg_temp.chk('T2 guest2 removed', (select (guest ? 'guest2')::text from bookings where ref=current_setting('t.r1')), 'false');
select pg_temp.chk('T2 lowercase ref accepted', (select (x).occ from (select pg_temp.occ(lower(current_setting('t.r1')),'double') x) q), 'double');
-- T3 card, Vila Galé, 3 nights x 2 rooms
select set_config('t.r3', pg_temp.mk('vilagale', array['2027-05-24','2027-05-25','2027-05-26'], 'single', 2, 'card'), false) is not null;
select pg_temp.chk('T3 initial', (select list_total||'/'||total from bookings where ref=current_setting('t.r3')), '810.00/810.00');
select pg_temp.chk('T3 wrong expectation rejected', pg_temp.err_of(format('select pg_temp.occ(%L,%L,false,null,890)', current_setting('t.r3'), 'double')), 'price_changed');
select pg_temp.chk('T3 unchanged after rejection', (select occ||'/'||total from bookings where ref=current_setting('t.r3')), 'single/810.00');
-- T4 paid card booking older than 2 hours keeps holding its rooms
update bookings set status='paid', received=810, created_at=now()-interval '3 hours' where ref=current_setting('t.r3');
select count(*) as calls_before from net.calls \gset
select pg_temp.chk('T4 sold before', (select string_agg(sold::text, ',' order by night) from availability() where hotel_id='vilagale' and night between '2027-05-24' and '2027-05-27'), '2,2,2,0');
select pg_temp.chk('T4 paid card -> double', (select (x).occ||'/'||(x).total||'/'||(x).received||'/'||(x).status from (select pg_temp.occ(current_setting('t.r3'),'double',false,null,900) x) q), 'double/900.00/810.00/paid');
select pg_temp.chk('T4 sold after (rooms still held)', (select string_agg(sold::text, ',' order by night) from availability() where hotel_id='vilagale' and night between '2027-05-24' and '2027-05-27'), '2,2,2,0');
select pg_temp.chk('T4 no notify call', (select count(*) from net.calls), :calls_before::bigint);
-- T5 permissions
select pg_temp.chk('T5 non-admin user', pg_temp.err_of(format('select pg_temp.occ(%L,%L,false,null,null,%L)', current_setting('t.r3'), 'single', 'someone@example.com')), 'forbidden');
set local role anon;
select pg_temp.chk('T5 anon cannot execute', left(pg_temp.err_of(format('select public.admin_set_occupancy(%L,%L)', current_setting('t.r3'), 'single')), 17), 'permission denied');
reset role;
select pg_temp.chk('T5 nothing changed', (select occ||'/'||total from bookings where ref=current_setting('t.r3')), 'double/900.00');
-- T6 cancelled / T7 invalid values / T12 unknown ref
select set_config('t.r6', pg_temp.mk('dluis', array['2027-05-25'], 'single', 1, 'transfer'), false) is not null;
update bookings set status='cancelled' where ref=current_setting('t.r6');
select pg_temp.chk('T6 cancelled', pg_temp.err_of(format('select pg_temp.occ(%L,%L)', current_setting('t.r6'), 'double')), 'booking_cancelled');
select pg_temp.chk('T7 same occupancy', pg_temp.err_of(format('select pg_temp.occ(%L,%L)', current_setting('t.r3'), 'double')), 'invalid_occupancy');
select pg_temp.chk('T7 bad value', pg_temp.err_of(format('select pg_temp.occ(%L,%L)', current_setting('t.r3'), 'triple')), 'invalid_occupancy');
select pg_temp.chk('T7 null value', pg_temp.err_of(format('select pg_temp.occ(%L,null)', current_setting('t.r3'))), 'invalid_occupancy');
select pg_temp.chk('T12 unknown ref', pg_temp.err_of('select pg_temp.occ(''JN27-ZZZZ'',''double'')'), 'not_found');
-- T8 hotel that stopped selling doubles: single->double refused, double->single allowed
select set_config('t.r8', pg_temp.mk('dluis', array['2027-05-25','2027-05-26'], 'double', 1, 'card'), false) is not null;
select set_config('t.r8b', pg_temp.mk('dluis', array['2027-05-25','2027-05-26'], 'single', 1, 'card'), false) is not null;
update hotels set data = data || '{"allowDouble":false}' where id='dluis';
select pg_temp.chk('T8 single->double refused', pg_temp.err_of(format('select pg_temp.occ(%L,%L)', current_setting('t.r8b'), 'double')), 'invalid_occupancy');
select pg_temp.chk('T8 double->single allowed', (select (x).occ||'/'||(x).total from (select pg_temp.occ(current_setting('t.r8'),'single') x) q), 'single/190.00');
update hotels set data = data || '{"allowDouble":true}' where id='dluis';
-- T10 extra bed is untouched
select set_config('t.r10', pg_temp.mk('aeminium', array['2027-05-25','2027-05-26'], 'single', 1, 'card', 'adult'), false) is not null;
select pg_temp.chk('T10 initial with extra bed', (select total::text from bookings where ref=current_setting('t.r10')), '320.00');
select pg_temp.chk('T10 double with extra bed', (select (x).total::text||'/'||(x).extra from (select pg_temp.occ(current_setting('t.r10'),'double') x) q), '340.00/adult');
-- T11 rates with cents, transfer discount, up and down give the same amounts
update hotels set data = jsonb_set(data, '{rates}', '{"single":119.25,"double":132.75}') where id='vilagale';
select set_config('t.r11', pg_temp.mk('vilagale', array['2027-05-25','2027-05-26','2027-05-27'], 'single', 1, 'transfer'), false) is not null;
select pg_temp.chk('T11 initial', (select list_total||'/'||total from bookings where ref=current_setting('t.r11')), '357.75/350.60');
select pg_temp.chk('T11 up', (select (x).list_total||'/'||(x).total from (select pg_temp.occ(current_setting('t.r11'),'double') x) q), '398.25/390.29');
select pg_temp.chk('T11 down again', (select (x).list_total||'/'||(x).total from (select pg_temp.occ(current_setting('t.r11'),'single') x) q), '357.75/350.60');
-- T11b half-cent case on the way down (PostgreSQL rounds half away from zero)
update hotels set data = jsonb_set(data, '{rates}', '{"single":100,"double":100.25}') where id='vilagale';
select set_config('t.r11b', pg_temp.mk('vilagale', array['2027-05-25'], 'double', 1, 'transfer'), false) is not null;
select pg_temp.chk('T11b initial', (select list_total||'/'||total from bookings where ref=current_setting('t.r11b')), '100.25/98.25');
select pg_temp.chk('T11b down by 0.25 list = 0.245 -> 0.25', (select (x).list_total||'/'||(x).total from (select pg_temp.occ(current_setting('t.r11b'),'single') x) q), '100.00/98.00');
rollback;
