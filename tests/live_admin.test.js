// End-to-end test of the LIVE index.html agency panel against the local Postgres (through shim.js).
// Usage: node live_admin.test.js /path/to/repo
const { chromium } = require('playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const { Pool } = require('pg');
const repo = process.argv[2];
const pool = new Pool({ host: '/tmp/pgrun', port: 54329, user: 'postgres', database: 'jn' });
const db = async (sql, params) => (await pool.query(sql, params)).rows;
let fails = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '\n     got : ' + JSON.stringify(got) + '\n     want: ' + JSON.stringify(want))); };
const has = (name, text, part) => { const ok = text.includes(part); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '\n     text: ' + JSON.stringify(text) + '\n     want: ' + JSON.stringify(part))); };
const hasNot = (name, text, part) => { const ok = !text.includes(part); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '\n     text: ' + JSON.stringify(text) + '\n     must not contain: ' + JSON.stringify(part))); };
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const flat = s => s.replace(/\s+/g, ' ').trim();

(async () => {
  // ---- data
  await pool.query('truncate public.bookings, public.bank_imports; truncate net.calls');
  await pool.query(`update public.hotels set data = jsonb_set(data, '{rates}', '{"single":130,"double":140}') where id = 'aeminium'`);
  const ins = `insert into public.bookings(ref,hotel_id,nights,occ,rooms,extra,guest,email,method,list_total,total,received,status,created_at,log) values ($1,$2,$3,$4,$5,'none',$6,$7,$8,$9,$10,$11,$12, now() - $13::interval, '[{"event":"created"},{"event":"mail:cust-pending"}]')`;
  await pool.query(ins, ['JN27-AAAA', 'aeminium', ['2027-05-25', '2027-05-26'], 'single', 1, { fname: 'Test', lname: 'Alpha', phone: '1', country: 'PT' }, 'alpha@example.com', 'transfer', 260, 254.80, 0, 'pending', '1 hour']);
  await pool.query(ins, ['JN27-BBBB', 'vilagale', ['2027-05-24', '2027-05-25', '2027-05-26'], 'single', 2, { fname: 'Bruno', lname: 'Beta', phone: '1', country: 'DE' }, 'beta@example.com', 'card', 810, 810, 810, 'paid', '3 days']);
  await pool.query(ins, ['JN27-CCCC', 'dluis', ['2027-05-25', '2027-05-26'], 'double', 1, { fname: 'Carla', lname: 'Gama', phone: '1', country: 'ES', guest2: 'Old Second' }, 'gama@example.com', 'transfer', 210, 205.80, 205.80, 'paid', '2 days']);
  await pool.query(ins, ['JN27-DDDD', 'dluis', ['2027-05-25'], 'single', 1, { fname: 'Dora', lname: 'Delta', phone: '1', country: 'PT' }, 'delta@example.com', 'transfer', 95, 93.10, 0, 'cancelled', '4 days']);
  await pool.query(ins, ['JN27-EEEE', 'aeminium', ['2027-05-25', '2027-05-26'], 'single', 1, { fname: 'Eva', lname: 'Estrela', phone: '1', country: 'PT' }, 'eva@example.com', 'transfer', 260, 254.80, 254.80, 'paid', '5 days']);
  const admin = (await db('select email from public.admins limit 1'))[0].email;
  const sold = async () => (await db(`select string_agg(sold::text, ',' order by night) s from public.availability() where hotel_id='vilagale' and night between '2027-05-24' and '2027-05-27'`))[0].s;
  const bk = async ref => (await db(`select occ, rooms, total::text, list_total::text, received::text, status, guest->>'guest2' g2, jsonb_array_length(log) nlog, log->-1->>'event' last_event, (log->-1->>'by') = $2 by_admin from public.bookings where ref = $1`, [ref, admin]))[0];
  const calls = async () => +(await db('select count(*) n from net.calls'))[0].n;

  // ---- static site + routes
  const site = http.createServer((q, r) => { const f = path.join(repo, decodeURIComponent(q.url.split('?')[0])); fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/octet-stream' }); r.end(d); }); }).listen(8791);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, locale: 'pt-PT' });
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const token = b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64({ role: 'authenticated', aud: 'authenticated', email: admin, sub: '00000000-0000-0000-0000-000000000001', exp }) + '.test';
  const session = { access_token: token, token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: 'test-refresh', user: { id: '00000000-0000-0000-0000-000000000001', aud: 'authenticated', role: 'authenticated', email: admin, app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() } };
  const gate = /var H="([0-9a-f]{64})"/.exec(fs.readFileSync(path.join(repo, 'index.html'), 'utf8'))[1];
  await ctx.addInitScript(([s, g]) => { try { localStorage.setItem('sb-ozskglxatefgrjrrbhob-auth-token', JSON.stringify(s)); localStorage.setItem('jn27-gate', g); } catch (e) {} }, [session, gate]);
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push('pageerror: ' + e.message)); page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errors.push('console: ' + m.text()); });
  const dialogs = []; page.on('dialog', d => { dialogs.push(d.message()); d.dismiss(); });
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
  const umd = fs.readFileSync(path.join(__dirname, 'node_modules/@supabase/supabase-js/dist/umd/supabase.js'));
  await page.route(u => !u.href.startsWith('http://localhost:8791'), async route => {
    const req = route.request(); const u = new URL(req.url());
    if (u.hostname === 'cdn.jsdelivr.net' && u.pathname.includes('supabase-js')) return route.fulfill({ status: 200, contentType: 'application/javascript', body: umd });
    if (u.hostname === 'ozskglxatefgrjrrbhob.supabase.co') {
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      const h = req.headers(); const fwd = {}; for (const k of ['authorization', 'accept', 'content-type', 'prefer']) if (h[k]) fwd[k] = h[k];
      const r = await fetch('http://localhost:8790' + u.pathname + u.search, { method: req.method(), headers: fwd, body: ['GET', 'HEAD'].includes(req.method()) ? undefined : req.postData() });
      return route.fulfill({ status: r.status, headers: { ...cors, 'content-type': r.headers.get('content-type') || 'application/json' }, body: await r.text() });
    }
    return route.abort();
  });
  const row = ref => page.locator('tr', { has: page.locator('td.mono', { hasText: ref }) });
  const rowText = async ref => flat(await row(ref).innerText());
  const toast = async () => flat(await page.locator('#toast').innerText());
  const panel = page.locator('tr', { has: page.locator('#occ-sum') });

  await page.goto('http://localhost:8791/index.html?painel');
  await page.waitForSelector('td.mono', { timeout: 15000 });
  await fetch('http://localhost:8790/__calls');
  eq('panel lists the 5 bookings', await page.locator('td.mono').count(), 5);

  // ---- B: paid by card, 3 nights x 2 rooms, single -> double
  has('B before', await rowText('JN27-BBBB'), '2× indiv.');
  eq('cancelled booking has no occupancy button', await row('JN27-DDDD').locator('[data-act=occ]').count(), 0);
  await row('JN27-BBBB').locator('[data-act=occ]').click();
  has('B panel shows new total and difference', flat(await page.locator('#occ-sum').innerText()), 'Total atual €810.00 · novo total €900.00 · falta receber €90.00');
  has('B panel mentions rooms', flat(await panel.innerText()), 'JN27-BBBB · individual → duplo (2 quartos)');
  await page.fill('#occ-g2', 'Ana Dois');
  await page.check('#occ-fee');
  has('B with change fee', flat(await page.locator('#occ-sum').innerText()), 'novo total €910.00 · falta receber €100.00');
  eq('B typed name kept after ticking the fee', await page.inputValue('#occ-g2'), 'Ana Dois');
  await page.uncheck('#occ-fee');
  has('B without fee again', flat(await page.locator('#occ-sum').innerText()), 'novo total €900.00');
  await panel.locator('[data-act=occ-no]').click();
  eq('B "Não alterar" closes the panel', await page.locator('#occ-sum').count(), 0);
  eq('B untouched in the database', await bk('JN27-BBBB'), { occ: 'single', rooms: 2, total: '810.00', list_total: '810.00', received: '810.00', status: 'paid', g2: null, nlog: 2, last_event: 'mail:cust-pending', by_admin: null });
  const callsBefore = await calls(); const soldBefore = await sold();
  await row('JN27-BBBB').locator('[data-act=occ]').click();
  await page.fill('#occ-g2', '  Ana Dois ');
  await panel.locator('[data-act=occ-ok]').click();
  await page.waitForFunction(() => !document.getElementById('occ-sum'));
  has('B toast', await toast(), 'Passou a duplo. Novo total €900.00, falta receber €90.00. Avise o cliente do novo valor.');
  eq('B in the database', await bk('JN27-BBBB'), { occ: 'double', rooms: 2, total: '900.00', list_total: '900.00', received: '810.00', status: 'paid', g2: 'Ana Dois', nlog: 3, last_event: 'occupancy', by_admin: true });
  eq('B rooms still held (sold per night)', [soldBefore, await sold()], ['2,2,2,0', '2,2,2,0']);
  eq('B no email trigger fired', await calls(), callsBefore);
  const tB = await rowText('JN27-BBBB');
  has('B row: occupancy', tB, '2× duplo'); has('B row: expected/received/missing', tB, '€900.00 €810.00 falta €90.00'); has('B row: still paid', tB, 'Pago');
  has('B row: settle button', tB.toUpperCase(), 'DIFERENÇA RECEBIDA');
  has('summary card counts the difference', flat(await page.locator('.grid3').innerText()), '1 paga com diferença por acertar');
  const rpcCalls = (await (await fetch('http://localhost:8790/__calls')).json()).filter(c => c.includes('admin_set_occupancy'));
  eq('B exactly one RPC call with the expected arguments', rpcCalls, ['POST /rest/v1/rpc/admin_set_occupancy {"p_ref":"JN27-BBBB","p_occ":"double","p_fee":false,"p_guest2":"Ana Dois","p_expect":900}']);
  await row('JN27-BBBB').locator('[data-act=settle]').click();
  await page.waitForTimeout(400);
  eq('B settled in the database', await bk('JN27-BBBB'), { occ: 'double', rooms: 2, total: '900.00', list_total: '900.00', received: '900.00', status: 'paid', g2: 'Ana Dois', nlog: 3, last_event: 'occupancy', by_admin: true });
  eq('B settle button gone', await row('JN27-BBBB').locator('[data-act=settle]').count(), 0);
  hasNot('summary card clean again', flat(await page.locator('.grid3').innerText()), 'diferença por acertar');

  // ---- C: paid by transfer, double -> single with the change fee (refund)
  await row('JN27-CCCC').locator('[data-act=occ]').click();
  eq('C no second guest field when going to single', await page.locator('#occ-g2').count(), 0);
  await page.check('#occ-fee');
  has('C panel', flat(await page.locator('#occ-sum').innerText()), 'Total atual €205.80 · novo total €196.20 · a devolver €9.60');
  await panel.locator('[data-act=occ-ok]').click();
  await page.waitForFunction(() => !document.getElementById('occ-sum'));
  eq('C in the database', await bk('JN27-CCCC'), { occ: 'single', rooms: 1, total: '196.20', list_total: '200.00', received: '205.80', status: 'paid', g2: null, nlog: 3, last_event: 'occupancy', by_admin: true });
  const tC = await rowText('JN27-CCCC');
  has('C row: refund shown', tC, 'a devolver €9.60'); has('C row: refund button', tC.toUpperCase(), 'DIFERENÇA DEVOLVIDA');
  await row('JN27-CCCC').locator('[data-act=settle]').click();
  await page.waitForTimeout(400);
  eq('C refund settled', (await bk('JN27-CCCC')).received, '196.20');

  // ---- A: waiting for payment, nothing received: stays pending with the new amount
  await row('JN27-AAAA').locator('[data-act=occ]').click();
  has('A panel has no difference text (nothing received yet)', flat(await page.locator('#occ-sum').innerText()) + '|', 'novo total €274.40|');
  await panel.locator('[data-act=occ-ok]').click();
  await page.waitForFunction(() => !document.getElementById('occ-sum'));
  eq('A in the database', await bk('JN27-AAAA'), { occ: 'double', rooms: 1, total: '274.40', list_total: '280.00', received: '0.00', status: 'pending', g2: null, nlog: 3, last_event: 'occupancy', by_admin: true });
  has('A toast without difference', await toast(), 'Passou a duplo. Novo total €274.40. Avise o cliente do novo valor.');

  // ---- prices changed behind the open page: nothing is applied
  await pool.query(`update public.hotels set data = jsonb_set(data, '{rates}', '{"single":130,"double":150}') where id = 'aeminium'`);
  await row('JN27-AAAA').locator('[data-act=occ]').click();
  await panel.locator('[data-act=occ-ok]').click();
  await page.waitForTimeout(500);
  has('stale prices: message', await toast(), 'Os preços mudaram entretanto. Atualize a página e repita.');
  eq('stale prices: booking untouched', (await bk('JN27-AAAA')).total, '274.40');
  eq('stale prices: confirm button usable again', await panel.locator('[data-act=occ-ok]').isDisabled(), false);
  await panel.locator('[data-act=occ-no]').click();
  await pool.query(`update public.hotels set data = jsonb_set(data, '{rates}', '{"single":130,"double":140}') where id = 'aeminium'`);

  // ---- E: paid by transfer, upgraded, the difference arrives by bank transfer and is matched by the import
  await row('JN27-EEEE').locator('[data-act=occ]').click();
  await panel.locator('[data-act=occ-ok]').click();
  await page.waitForFunction(() => !document.getElementById('occ-sum'));
  eq('E upgraded', await bk('JN27-EEEE'), { occ: 'double', rooms: 1, total: '274.40', list_total: '280.00', received: '254.80', status: 'paid', g2: null, nlog: 3, last_event: 'occupancy', by_admin: true });
  await page.click('[data-tab=import]');
  await page.fill('#csvtext', '10-12-2026 10-12-2026 TRF EVA ESTRELA 19,60 5.019,60');
  await page.click('#csv-run');
  const out = flat(await page.locator('#csv-out').innerText());
  has('import: suggests the paid booking with a difference', out, 'Valor e nome coincidem');
  eq('import: booking preselected', await page.locator('[data-csvref="0"]').inputValue(), 'JN27-EEEE');
  await page.click('#csv-apply');
  await page.waitForTimeout(600);
  eq('import: difference recorded', (({ received, status, last_event }) => ({ received, status, last_event }))(await bk('JN27-EEEE')), { received: '274.40', status: 'paid', last_event: 'bank' });
  eq('import: bank_imports row', await db('select ref, amount::text, applied from public.bank_imports'), [{ ref: 'JN27-EEEE', amount: '19.60', applied: true }]);
  has('import: toast does not count it as newly paid', await toast(), '1 movimento(s) aplicados, 0 reserva(s) passaram a Pago.');

  // ---- public pages as an anonymous visitor (no session): hotels and availability come from the database
  const ctx2 = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  await ctx2.addInitScript(g => { try { localStorage.setItem('jn27-gate', g); } catch (e) {} }, gate);
  const pub = await ctx2.newPage(); const pubErrors = []; pub.on('pageerror', e => pubErrors.push(e.message));
  await pub.route(u => !u.href.startsWith('http://localhost:8791'), async route => {
    const req = route.request(); const u = new URL(req.url());
    if (u.hostname === 'cdn.jsdelivr.net' && u.pathname.includes('supabase-js')) return route.fulfill({ status: 200, contentType: 'application/javascript', body: umd });
    if (u.hostname === 'ozskglxatefgrjrrbhob.supabase.co') {
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      const h = req.headers(); const fwd = {}; for (const k of ['authorization', 'accept', 'content-type', 'prefer']) if (h[k]) fwd[k] = h[k];
      const r = await fetch('http://localhost:8790' + u.pathname + u.search, { method: req.method(), headers: fwd, body: ['GET', 'HEAD'].includes(req.method()) ? undefined : req.postData() });
      return route.fulfill({ status: r.status, headers: { ...cors, 'content-type': r.headers.get('content-type') || 'application/json' }, body: await r.text() });
    }
    return route.abort();
  });
  await pub.goto('http://localhost:8791/index.html#hotels');
  await pub.waitForFunction(() => /Hotel D\. Lu/.test(document.querySelector('main') ? document.querySelector('main').innerText : ''), null, { timeout: 15000 });
  const pubHotels = flat(await pub.locator('main').innerText());
  eq('public: three hotels, cheapest single first, hidden hotel absent', [['Hotel D. Luís', 'Hotel Coimbra Aeminium', 'Hotel Vila Galé Coimbra'].map(n => pubHotels.indexOf(n)).every((v, i, a) => v >= 0 && (i === 0 || a[i - 1] < v)), pubHotels.includes('Tivoli')], [true, false]);
  has('public: Vila Galé bed note', pubHotels, 'a double bed cannot be guaranteed');
  hasNot('public: no prices shown', pubHotels, '€');
  await pub.evaluate(() => { location.hash = 'book'; }); await pub.waitForSelector('[data-pick=vilagale]');
  await pub.locator('[data-pick=vilagale]').first().click(); await pub.waitForTimeout(300);
  eq('public: Vila Galé calendar (2 rooms of booking B are taken on 24-26)', await pub.evaluate(() => [...document.querySelectorAll('.night')].filter(n => n.dataset.night >= '2027-05-23' && n.dataset.night <= '2027-05-28').map(n => n.dataset.night.slice(-2) + ' ' + (n.className.match(/green|yellow/) || [''])[0] + ' ' + n.innerText.replace(/\s+/g, ' ').trim().split(' May ').pop())),
    ['23 yellow on request', '24 green 2 left', '25 green 23 left', '26 green 29 left', '27 green 6 left', '28 yellow on request']);
  eq('public: anonymous visitor cannot read bookings', await (await fetch('http://localhost:8790/rest/v1/bookings?select=*')).json(), []);
  eq('public: no page errors', pubErrors, []);
  await ctx2.close();

  eq('no native dialogs were used', dialogs, []);
  eq('no page errors', errors, []);
  await page.click('[data-tab=bookings]');
  await row('JN27-DDDD').waitFor();
  await page.screenshot({ path: '/tmp/live_admin_final.png', fullPage: true });
  await browser.close(); site.close(); await pool.end();
  console.log(fails ? '\n' + fails + ' FAILED' : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('TEST CRASHED:', e); process.exit(2); });
