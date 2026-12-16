// End-to-end test of the contract conditions in the agency panel (LIVE index.html): cancellation scale, minimum rooms
// to keep the group rate (Tivoli: 10 rooms, decide 90 days before arrival), alerts, deadlines and the decision buttons.
// Usage: node conditions.test.js /path/to/repo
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
  await pool.query('truncate public.bookings, public.bank_imports, public.hotel_accounts; truncate net.calls');
  const ins = `insert into public.bookings(ref,hotel_id,nights,occ,rooms,extra,guest,email,method,list_total,total,received,status,created_at,log) values ($1,'tivoli',$2,'single',$3,'none',$4,$5,'transfer',$6,$6,$7,$8, now(), '[{"event":"created"}]')`;
  await pool.query(ins, ['JN27-TIV1', ['2027-05-25', '2027-05-26'], 3, { fname: 'T', lname: 'Um', phone: '1', country: 'PT' }, 't1@example.com', 1050, 1050, 'paid']);
  await pool.query(ins, ['JN27-TIV2', ['2027-05-26', '2027-05-27'], 2, { fname: 'T', lname: 'Dois', phone: '1', country: 'PT' }, 't2@example.com', 700, 0, 'pending']);
  await pool.query(ins, ['JN27-TIV3', ['2027-05-26'], 4, { fname: 'T', lname: 'Tres', phone: '1', country: 'PT' }, 't3@example.com', 700, 0, 'cancelled']);
  await pool.query(ins, ['JN27-TIV4', ['2027-05-27'], 1, { fname: 'T', lname: 'Quatro', phone: '1', country: 'PT' }, 't4@example.com', 175, 0, 'request']);
  await pool.query(`insert into public.hotel_accounts(hotel_id, data) values ('tivoli', $1)`, [{ refDate: '2027-05-25', base: 12805, net: { single: 0, double: 0 }, deposits: [{ days: 90, pct: 10 }, { days: 68, pct: 40 }, { days: 45, pct: 30 }, { days: 21, pct: 20 }], payments: [], deadlines: [], notes: '',
    cancel: [{ days: 89, pct: 10 }, { days: 67, pct: 50 }, { days: 44, pct: 80 }, { days: 20, pct: 100 }],
    minRooms: { min: 10, days: 90, warn: 45, nights: ['2027-05-25', '2027-05-26', '2027-05-27'], note: 'Condição do email do hotel (não está no contrato).', decision: null } }]);
  const admin = (await db('select email from public.admins limit 1'))[0].email;

  // ---- static site + routes
  const site = http.createServer((q, r) => { const f = path.join(repo, decodeURIComponent(q.url.split('?')[0])); fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/octet-stream' }); r.end(d); }); }).listen(8791);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, locale: 'pt-PT', acceptDownloads: true });
  const exp = Math.floor(Date.parse('2027-12-31T00:00:00Z') / 1000); // the browser clock is moved into 2027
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
    if (u.hostname === 'cdnjs.cloudflare.com' && u.pathname.includes('/xlsx/')) return route.fulfill({ status: 200, contentType: 'application/javascript', body: fs.readFileSync(path.join(__dirname, 'node_modules/xlsx/dist/xlsx.full.min.js')) });
    return route.abort();
  });
  const row = ref => page.locator('tr', { has: page.locator('td.mono', { hasText: ref }) });
  const rowText = async ref => flat(await row(ref).innerText());
  const toast = async () => flat(await page.locator('#toast').innerText());
  const panel = page.locator('tr', { has: page.locator('#occ-sum') });


  const XLSX = require('xlsx');
  const download = async click => { const [d] = await Promise.all([page.waitForEvent('download'), click()]); const f = await d.path(); return { name: d.suggestedFilename(), rows: XLSX.utils.sheet_to_json(XLSX.readFile(f).Sheets[XLSX.readFile(f).SheetNames[0]], { header: 1, defval: '' }), sheets: XLSX.readFile(f).SheetNames }; };
  const acct = async id => { const r = await db('select data from public.hotel_accounts where hotel_id = $1', [id]); return r.length ? r[0].data : null; };

  const at = async iso => { await page.clock.setFixedTime(new Date(iso + 'T10:00:00Z')); await page.goto('http://localhost:8791/index.html?painel'); await page.waitForSelector('.tabs', { timeout: 15000 }); };
  const alerts = async () => flat(await page.locator('.note').allInnerTexts().then(a => a.join(' | ')));

  // ---- 20/01/2027: 35 days before the decision date (24/02/2027), inside the 45-day warning window
  await at('2027-01-20');
  let t = await alerts();
  has('decision alert shown', t, 'Decisão necessária: Tivoli Coimbra: só 25/05: 3 · 26/05: 5 · 27/05: 2 quarto(s) vendido(s), mínimo 10 por noite');
  has('decision date and countdown', t, 'até 24/02/2027 (faltam 35 dias)');
  hasNot('no cancellation-step alert yet (more than 14 days away)', t, 'passa de sem custos');
  await page.click('[data-tab=accounts]');
  const card = page.locator('#acct-tivoli');
  eq('hidden hotel with an account appears in Conta corrente', await card.count(), 1);
  const ct = flat(await card.innerText());
  for (const part of ['até 24/02/2027 (90 ou mais dias antes) sem custos Agora', '25/02/2027 a 18/03/2027 (89 a 68 dias antes) 10%', '19/03/2027 a 10/04/2027 (67 a 45 dias antes) 50%', '11/04/2027 a 04/05/2027 (44 a 21 dias antes) 80%', 'desde 05/05/2027 (20 dias ou menos) 100%'])
    has('cancellation scale: ' + part, ct, part);
  has('min-rooms box', ct, 'Mínimo de 10 quartos por noite para manter a tarifa de grupo Faltam 35 dias para decidir');
  has('sold vs paid per night (cancelled and requests not counted)', ct, '25/05: 3 · 26/05: 5 · 27/05: 2 · pagos: 25/05: 3 · 26/05: 3 · 27/05: 0');
  has('warning start date', ct, 'a partir de 10/01/2027');
  has('note shown', ct, 'Condição do email do hotel');
  has('deposit plan uses refDate 25/05', ct, '24/02/2027');

  await page.click('[data-tab=deadlines]');
  const dl = flat(await page.locator('table').innerText());
  has('deadline: last free day', dl, '24/02/2027 Tivoli Coimbra Último dia para cancelar ou reduzir sem custos (a seguir 10%)');
  has('deadline: 10% step end', dl, '18/03/2027 Tivoli Coimbra Último dia para cancelar ou reduzir com 10% de penalização (a seguir 50%)');
  has('deadline: decision', dl, 'Decidir manter ou cancelar: mínimo 10 quartos por noite para manter a tarifa de grupo (vendidos 25/05: 3 · 26/05: 5 · 27/05: 2)');

  // ---- decision buttons
  await page.click('[data-tab=accounts]');
  await page.click('[data-mrdec="tivoli|keep"]'); await page.waitForTimeout(400);
  let a = await acct('tivoli');
  eq('decision saved', [a.minRooms.decision.choice, a.minRooms.decision.date], ['keep', '2027-01-20']);
  eq('other account fields kept', [a.base, a.cancel.length, a.deposits.length], [12805, 4, 4]);
  hasNot('alert gone after decision', await alerts(), 'Decisão necessária');
  has('decided pill', flat(await card.innerText()), 'Decidido a 20/01/2027: manter');
  await page.click('[data-mrdec="tivoli|"]'); await page.waitForTimeout(400);
  eq('decision reopened', (await acct('tivoli')).minRooms.decision, null);
  has('alert back', await alerts(), 'Decisão necessária');

  // ---- configuration form round trip
  await card.locator('summary').click();
  const f = card.locator('form[data-acctform]');
  eq('form shows cancellation scale', await f.locator('[name=cancel]').inputValue(), '89:10, 67:50, 44:80, 20:100');
  eq('form shows nights', await f.locator('[name=mrnights]').inputValue(), '25/05/2027, 26/05/2027, 27/05/2027');
  await f.locator('[name=mrmin]').fill('3'); await f.locator('[name=mrnights]').fill('25/05/2027, 26/05/2027');
  await f.locator('button').click(); await page.waitForTimeout(400);
  a = await acct('tivoli');
  eq('min and nights saved', [a.minRooms.min, a.minRooms.nights, a.minRooms.days, a.minRooms.warn], [3, ['2027-05-25', '2027-05-26'], 90, 45]);
  hasNot('minimum reached: no alert', await alerts(), 'Decisão necessária');
  has('minimum reached pill', flat(await card.innerText()), 'Mínimo atingido em todas as noites');
  await card.locator('summary').click();
  await f.locator('[name=cancel]').fill('89:10, abc'); await f.locator('button').click();
  has('invalid scale rejected', flat(await page.locator('#toast').innerText()), 'Escala de cancelamento inválida');
  await f.locator('[name=cancel]').fill('89:10, 67:50, 44:80, 20:100'); await f.locator('[name=mrmin]').fill('10'); await f.locator('[name=mrnights]').fill('25/05/2027, 26/05/2027, 27/05/2027');
  await f.locator('button').click(); await page.waitForTimeout(400);
  eq('restored', (await acct('tivoli')).minRooms.min, 10);

  // ---- 01/01/2027: before the warning window -> no alert
  await at('2027-01-01');
  hasNot('no alert before the warning window', await alerts(), 'Decisão necessária');
  // ---- 15/02/2027: 9 days left, and the first penalty step starts in 10 days
  await at('2027-02-15');
  t = await alerts();
  has('urgent alert', t, 'até 24/02/2027 (faltam 9 dias)');
  has('cancellation step alert', t, 'Tivoli Coimbra: cancelar ou reduzir passa de sem custos para 10% a 25/02/2027');
  // ---- 01/03/2027: deadline passed, now in the 10% step
  await at('2027-03-01');
  has('late alert', await alerts(), '(o prazo passou a 24/02/2027)');
  await page.click('[data-tab=accounts]');
  has('current step is 10%', flat(await card.innerText()), '25/02/2027 a 18/03/2027 (89 a 68 dias antes) 10% Agora');
  await page.screenshot({ path: '/tmp/conditions_accounts.png', fullPage: true });

  eq('no page errors', errors, []);
  await browser.close(); site.close(); await pool.end();
  console.log(fails ? '\n' + fails + ' FAILED' : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('TEST CRASHED:', e); process.exit(2); });
