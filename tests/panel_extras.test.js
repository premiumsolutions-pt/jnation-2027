// End-to-end test of the agency panel extras in the LIVE index.html: booking search/filters/Excel export,
// hotel accounts (NET, deposits, payments, margin) and the rooming list. Runs against the local Postgres (shim.js).
// Usage: node panel_extras.test.js /path/to/repo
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
  await pool.query('truncate public.bookings, public.bank_imports, public.hotel_accounts; truncate net.calls');
  await pool.query("update public.org_slots set name = '', notes = ''");
  await pool.query("update public.org_slots set name = 'Speaker Um', notes = 'vegetariano' where block = 'o2' and idx = 0");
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
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, locale: 'pt-PT', acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'] });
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

  await page.goto('http://localhost:8791/index.html?painel');
  await page.waitForSelector('td.mono', { timeout: 15000 });

  // ---- bookings: search, filters, export
  eq('all 5 bookings listed', await page.locator('td.mono').count(), 5);
  has('count shows total', flat(await page.locator('#bf-count').innerText()), '5 reservas');
  await page.locator('#bf-q').pressSequentially('gama');
  eq('search by surname', await page.locator('td.mono').allInnerTexts(), ['JN27-CCCC']);
  eq('search box keeps focus while typing', await page.evaluate(() => document.activeElement && document.activeElement.id), 'bf-q');
  has('count shows filtered', flat(await page.locator('#bf-count').innerText()), '1 de 5 reservas');
  await page.click('#bf-clear');
  await page.fill('#bf-q', 'jn27-eeee'); await page.locator('#bf-q').dispatchEvent('input');
  eq('search by reference (any case)', await page.locator('td.mono').allInnerTexts(), ['JN27-EEEE']);
  await page.click('#bf-clear');
  await page.selectOption('#bf-st', 'paid');
  eq('status filter paid', (await page.locator('td.mono').allInnerTexts()).sort(), ['JN27-BBBB', 'JN27-CCCC', 'JN27-EEEE']);
  await page.selectOption('#bf-h', 'dluis');
  eq('status + hotel filter', await page.locator('td.mono').allInnerTexts(), ['JN27-CCCC']);
  await page.selectOption('#bf-h', ''); await page.selectOption('#bf-st', 'open');
  eq('status filter "por pagar"', await page.locator('td.mono').allInnerTexts(), ['JN27-AAAA']);
  await page.selectOption('#bf-st', 'paid');
  let x = await download(() => page.click('#bf-xlsx'));
  has('bookings export file name', x.name, 'Reservas Jnation 2027');
  eq('bookings export header', x.rows[0].slice(0, 4), ['Ref.', 'Data da reserva', 'Estado', 'Hotel']);
  eq('bookings export has only the filtered rows', x.rows.slice(1).map(r => r[0]).sort(), ['JN27-BBBB', 'JN27-CCCC', 'JN27-EEEE']);
  const rc = x.rows.find(r => r[0] === 'JN27-CCCC');
  eq('bookings export row content', [rc[2], rc[3], rc[4], rc[5], rc[6], rc[8], rc[9], rc[10], rc[11], rc[17], rc[18]], ['Pago', 'Hotel D. Luís', '25/05/2027', '27/05/2027', 2, 'Duplo', 'Carla', 'Gama', 'Old Second', 'Transferência', 205.8]);
  await page.click('#bf-clear');

  // ---- hotel accounts
  await page.click('[data-tab=accounts]');
  await page.waitForSelector('#acct-aeminium');
  const card = page.locator('#acct-aeminium');
  await card.locator('summary').click();
  const f = card.locator('form[data-acctform]');
  await f.locator('[name=nsingle]').fill('117'); await f.locator('[name=ndouble]').fill('126');
  await f.locator('[name=deps]').fill('90:20, 30:60, 7:20'); await f.locator('[name=roomingDue]').fill('2027-05-10');
  await f.locator('[name=notes]').fill('Contrato assinado');
  await f.locator('button').click();
  await page.waitForTimeout(400);
  const a1 = await acct('aeminium');
  eq('account saved in the private table', a1 && [a1.net.single, a1.net.double, a1.deposits.map(d => d.days + ':' + d.pct).join(','), a1.roomingDue, a1.notes, a1.refDate], [117, 126, '90:20,30:60,7:20', '2027-05-10', 'Contrato assinado', '2027-05-24']);
  let ct = flat(await page.locator('#acct-aeminium').innerText());
  has('sales = active bookings A + E', ct, 'Vendido aos clientes (2 reservas) €509.60');
  has('NET cost 117 x 2 nights x 2 bookings', ct, 'Custo NET dessas reservas €468.00');
  has('margin', ct, 'Margem €41.60 (8.2%)');
  has('deposit base = allotment 52 room-nights x 117', ct, '(52 quartos-noite) × NET individual = €6,084.00');
  has('first deposit 20% due 23/02/2027', ct, '90 dias antes 23/02/2027 20% €1,216.80 €1,216.80');
  has('last deposit cumulative = 100%', ct, '7 dias antes 17/05/2027 20% €1,216.80 €6,084.00');
  // invalid plan is refused
  await page.locator('#acct-aeminium summary').click();
  await page.locator('#acct-aeminium [name=deps]').fill('90:80, 30:40');
  await page.locator('#acct-aeminium form[data-acctform] button').click();
  has('plan over 100% refused', await toast(), 'somam 120%');
  eq('refused plan not saved', (await acct('aeminium')).deposits.length, 3);
  // payments
  await page.click('[data-tab=bookings]'); await page.click('[data-tab=accounts]');
  const pf = page.locator('#acct-aeminium form[data-payform]');
  await pf.locator('[name=date]').fill('2027-02-10'); await pf.locator('[name=amount]').fill('1000'); await pf.locator('[name=note]').fill('1.º depósito');
  await pf.locator('button').click(); await page.waitForTimeout(400);
  eq('payment saved', (await acct('aeminium')).payments.map(p => [p.date, p.amount, p.note]), [['2027-02-10', 1000, '1.º depósito']]);
  ct = flat(await page.locator('#acct-aeminium').innerText());
  has('balance shows advance to hotel', ct, 'Adiantado ao hotel (depósitos acima do vendido) €532.00');
  const sum = flat(await page.locator('.card.tbl').first().innerText());
  has('summary next deposit = remaining of the 1st', sum, '23/02/2027 · €216.80');
  await page.locator('#acct-aeminium [data-paydel]').click();
  has('delete asks to confirm', flat(await page.locator('#acct-aeminium [data-paydel]').textContent()), 'Confirmar apagar');
  eq('not deleted before confirming', (await acct('aeminium')).payments.length, 1);
  await page.locator('#acct-aeminium [data-paydel]').click(); await page.waitForTimeout(400);
  eq('payment deleted after confirming', (await acct('aeminium')).payments.length, 0);
  eq('anonymous visitor cannot read hotel accounts', await (await fetch('http://localhost:8790/rest/v1/hotel_accounts?select=*')).json(), []);
  // D. Luís: org stock value line
  await page.locator('#acct-dluis summary').click();
  await page.locator('#acct-dluis [name=nsingle]').fill('80'); await page.locator('#acct-dluis [name=ndouble]').fill('90');
  await page.locator('#acct-dluis form[data-acctform] button').click(); await page.waitForTimeout(400);
  ct = flat(await page.locator('#acct-dluis').innerText());
  has('D. Luís cost uses double NET for booking C', ct, 'Custo NET dessas reservas €180.00');
  has('D. Luís org stock 66 room-nights', ct, 'Stock da organização: 66 quartos-noite × NET individual (não entra na margem) €5,280.00');

  has('hotel without NET shows no margin', flat(await page.locator('#acct-vilagale').innerText()), 'falta o preço NET');
  has('summary says which hotel is not counted', flat(await page.locator('.grid3').innerText()), 'Sem contar Hotel Vila Galé Coimbra (falta o preço NET)');

  // ---- rooming list
  await page.click('[data-tab=rooming]');
  await page.selectOption('#rl-h', 'dluis');
  let rt = flat(await page.locator('.card.tbl').innerText());
  has('rooming: paid booking listed', rt, 'JN27-CCCC Gama Carla Old Second Duplo 1 25/05/2027 27/05/2027');
  hasNot('rooming: cancelled booking not listed', rt, 'JN27-DDDD');
  has('rooming: org guest listed', rt, 'Um Speaker');
  has('rooming: empty org slots shown as to assign', rt, '(por atribuir)');
  x = await download(() => page.click('[data-rlx=one]'));
  eq('rooming file name', x.name.replace(/ \d{4}-\d{2}-\d{2}/, ''), 'Rooming list Hotel D Luis.xlsx');
  eq('rooming title', x.rows[0][0], 'Rooming list · Hotel D. Luís · Jnation 2027');
  const hdr = x.rows[3];
  eq('rooming header', hdr.slice(0, 9), ['Ref.', 'Apelido', 'Nome', '2.º hóspede', 'Tipo de quarto', 'Quartos', 'Check-in', 'Check-out', 'Noites']);
  hasNot('rooming: no contacts by default', hdr.join('|'), 'Email');
  const tot = x.rows[x.rows.length - 1]; const n25 = hdr.indexOf('Noite 25/05');
  eq('rooming totals per night 25/05 = 25 org + booking C', tot[n25], 26);
  await page.check('#rl-contacts');
  x = await download(() => page.click('[data-rlx=one]'));
  eq('rooming: contacts when ticked', x.rows[3].slice(-2), ['Email', 'Telefone']);
  await page.selectOption('#rl-h', 'aeminium');
  has('rooming: unpaid booking listed by default', flat(await page.locator('.card.tbl').innerText()), 'JN27-AAAA');
  await page.uncheck('#rl-unpaid');
  hasNot('rooming: unpaid booking hidden when unticked', flat(await page.locator('.card.tbl').innerText()), 'JN27-AAAA');
  has('rooming: send-by date from the account', flat(await page.locator('main').innerText()), 'Enviar a este hotel até 10/05/2027');
  await page.click('[data-rlsent=aeminium]'); await page.waitForTimeout(400);
  eq('rooming sent date saved', (await acct('aeminium')).roomingSent, new Date().toISOString().slice(0, 10));
  x = await download(() => page.click('[data-rlx=all]'));
  eq('all hotels file: one sheet per hotel with bookings', x.sheets, ['Hotel Coimbra Aeminium', 'Hotel D. Luís', 'Hotel Vila Galé Coimbra']);

  // ---- saving a hotel keeps its Spanish and French descriptions
  await page.click('[data-tab=hotels]');
  await pool.query("update public.hotels set updated_at = '2000-01-01' where id = 'aeminium'");
  await page.locator('form[data-hform]').first().locator('button').last().click(); await page.waitForTimeout(400);
  has('hotel saved', await toast(), 'Hotel gravado.');
  eq('hotel row really written', (await db("select updated_at > '2001-01-01' ok from public.hotels where id = 'aeminium'"))[0].ok, true);
  eq('hotel save keeps ES/FR descriptions', (await db("select count(*)::int n from public.hotels where data->'desc'->>'es' is not null and data->'desc'->>'fr' is not null"))[0].n, 4);

  // ---- part 2: overdue transfers, manual payments (MB WAY), invoicing, history, deadlines
  await pool.query("update public.bookings set created_at = now() - interval '10 days' where ref = 'JN27-AAAA'");
  await page.reload(); await page.waitForSelector('td.mono', { timeout: 15000 });
  has('overdue transfer flagged', await rowText('JN27-AAAA'), 'Prazo passou há 5 dias');
  has('alerts bar counts overdue transfers', flat(await page.locator('.note').first().innerText()), '1 transferência com prazo passado');
  const href = await row('JN27-AAAA').locator('a', { hasText: 'Lembrete' }).getAttribute('href');
  const mail = decodeURIComponent(href);
  eq('reminder goes to the guest', href.startsWith('mailto:alpha%40example.com?') || href.startsWith('mailto:alpha@example.com?'), true);
  has('reminder subject', mail, 'Reminder: payment for booking JN27-AAAA');
  has('reminder has IBAN and amount', mail, 'Amount: 254.80 €');
  has('reminder has IBAN', mail, 'IBAN: PT50');
  eq('no reminder for a booking within its deadline', await row('JN27-EEEE').locator('a', { hasText: 'Lembrete' }).count(), 0);
  await page.selectOption('#bf-st', 'overdue');
  eq('filter overdue', await page.locator('td.mono').allInnerTexts(), ['JN27-AAAA']);
  await page.click('#bf-clear');
  const logLen = async ref => (await db('select jsonb_array_length(log) n from public.bookings where ref = $1', [ref]))[0].n;
  const nA = await logLen('JN27-AAAA');
  await row('JN27-AAAA').locator('[data-bx=pay]').click();
  const payForm = page.locator('form[data-bxpay="JN27-AAAA"]');
  eq('payment amount prefilled with what is due', await payForm.locator('[name=amount]').inputValue(), '254.80');
  await payForm.locator('[name=amount]').fill('100'); await payForm.locator('[name=method]').selectOption('mbway'); await payForm.locator('[name=note]').fill('MB WAY 912');
  await payForm.locator('button').first().click(); await page.waitForTimeout(500);
  has('partial payment toast', await toast(), 'Pagamento de €100.00 registado. Falta €154.80.');
  eq('partial payment in database', (await db("select received::text, status, log->-1->>'event' ev, log->-1->>'method' m, log->-1->>'desc' d from public.bookings where ref = 'JN27-AAAA'"))[0], { received: '100.00', status: 'pending', ev: 'payment', m: 'mbway', d: 'MB WAY 912' });
  await row('JN27-AAAA').locator('[data-bx=pay]').click();
  eq('rest prefilled', await page.locator('form[data-bxpay="JN27-AAAA"] [name=amount]').inputValue(), '154.80');
  await page.locator('form[data-bxpay="JN27-AAAA"] button').first().click(); await page.waitForTimeout(500);
  has('full payment toast', await toast(), 'Reserva passou a Pago.');
  eq('paid in database, earlier log entries kept', [(await db("select status from public.bookings where ref = 'JN27-AAAA'"))[0].status, await logLen('JN27-AAAA')], ['paid', nA + 2]);
  eq('anonymous visitor cannot register payments', (await (await fetch('http://localhost:8790/rest/v1/rpc/admin_add_payment', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ p_ref: 'JN27-AAAA', p_amount: 5, p_method: 'cash' }) })).status) >= 400, true);
  // invoicing
  await page.selectOption('#bf-inv', 'todo');
  eq('filter paid without invoice', (await page.locator('td.mono').allInnerTexts()).sort(), ['JN27-AAAA', 'JN27-BBBB', 'JN27-CCCC', 'JN27-EEEE']);
  await page.click('#bf-clear');
  await row('JN27-EEEE').locator('[data-bx=inv]').click();
  const invForm = page.locator('form[data-bxinv="JN27-EEEE"]');
  const val = k => invForm.locator(`[name=d-${k}]`).inputValue();
  const clip = () => page.evaluate(() => navigator.clipboard.readText());
  eq('invoice data: client name and country', [await val('name'), await val('country')], ['Eva Estrela', 'Portugal']);
  has('invoice data: description', await val('desc'), 'Alojamento Hotel Coimbra Aeminium, 2 noites (25/05/2027 a 27/05/2027), 1 quarto individual');
  has('invoice data: reference in description', await val('desc'), 'Reserva JN27-EEEE');
  eq('invoice data: total and mention', [await val('total'), await val('mention')], ['254,80', 'Regime da margem de lucro - Agências de viagens']);
  has('invoice data: missing NIF and address flagged', flat(await page.locator('tr', { has: invForm }).last().innerText()), 'O cliente não indicou: NIF / VAT, Morada.');
  await invForm.locator('[data-invcopy=total]').click(); await page.waitForTimeout(100);
  eq('copy one field', await clip(), '254,80');
  await invForm.locator('[name=d-name]').fill('Estrela, Lda'); await invForm.locator('[name=d-vat]').fill('500000000'); await invForm.locator('[name=d-address]').fill('Rua de Teste 1, 3000-001 Coimbra');
  await invForm.locator('[data-invcopy="*"]').click(); await page.waitForTimeout(100);
  const all = await clip();
  has('copy all uses the corrected client data', all, 'Nome / empresa: Estrela, Lda\nNIF / VAT: 500000000\nMorada: Rua de Teste 1, 3000-001 Coimbra\nPaís: Portugal\nEmail: eva@example.com\n');
  has('copy all has total and mention', all, 'Valor total com IVA (€): 254,80\n');
  await page.screenshot({ path: '/tmp/panel_invoice_form.png', fullPage: true });
  await invForm.locator('[name=inv]').fill('FR 2027/1'); await invForm.locator('[name=notes]').fill('Enviada por email');
  await invForm.locator('button:not([type=button])').click(); await page.waitForTimeout(500);
  eq('invoice saved', (await db("select invoice_no, admin_notes, log->-1->>'event' ev from public.bookings where ref = 'JN27-EEEE'"))[0], { invoice_no: 'FR 2027/1', admin_notes: 'Enviada por email', ev: 'invoice' });
  eq('billing data saved, client data and email untouched', (await db("select guest->'billing'->>'name' n, guest->'billing'->>'vat' v, guest->'billing'->>'address' a, guest->>'lname' l, email, status from public.bookings where ref = 'JN27-EEEE'"))[0], { n: 'Estrela, Lda', v: '500000000', a: 'Rua de Teste 1, 3000-001 Coimbra', l: 'Estrela', email: 'eva@example.com', status: 'paid' });
  has('row shows invoice number', await rowText('JN27-EEEE'), 'Fatura FR 2027/1');
  await page.selectOption('#bf-inv', 'todo');
  hasNot('invoiced booking leaves the "Por faturar" filter', (await page.locator('td.mono').allInnerTexts()).join(','), 'JN27-EEEE');
  await page.selectOption('#bf-inv', 'done');
  eq('"Faturado" filter', await page.locator('td.mono').allInnerTexts(), ['JN27-EEEE']);
  await page.selectOption('#bf-inv', '');
  await row('JN27-DDDD').locator('[data-bx=inv]').click();
  has('cancelled booking warns', flat(await page.locator('form[data-bxinv="JN27-DDDD"]').locator('xpath=..').innerText()), 'Esta reserva está cancelada.');
  await row('JN27-EEEE').locator('[data-bx=inv]').click();
  eq('reopened with the saved data', [await val('name'), await val('vat'), await val('address'), await invForm.locator('[name=inv]').inputValue()], ['Estrela, Lda', '500000000', 'Rua de Teste 1, 3000-001 Coimbra', 'FR 2027/1']);
  await row('JN27-AAAA').locator('[data-bx=hist]').click();
  const hist = flat(await page.locator('tr', { has: page.locator('ul') }).first().innerText());
  has('history shows MB WAY payment', hist, 'Pagamento registado: €100.00 por MB WAY');
  x = await download(() => page.click('#bf-xlsx'));
  eq('export includes invoice columns', x.rows[0].slice(-2), ['Fatura', 'Notas internas']);
  eq('export invoicing state and address', [x.rows.find(r => r[0] === 'JN27-EEEE').slice(-3)[0], x.rows.find(r => r[0] === 'JN27-AAAA').slice(-3)[0], x.rows.find(r => r[0] === 'JN27-EEEE')[x.rows[0].indexOf('Morada')]], ['Faturado', 'Por faturar', 'Rua de Teste 1, 3000-001 Coimbra']);
  eq('export invoice value', x.rows.find(r => r[0] === 'JN27-EEEE').slice(-2), ['FR 2027/1', 'Enviada por email']);
  // bank statement files, as exported by the bank (made-up data): Caixadirecta Empresas CSV/TSV and the older Caixadirecta CSV
  await pool.query(ins, ['JN27-FFFF', 'aeminium', ['2027-05-25'], 'single', 1, { fname: 'Filipa', lname: 'Fonseca', phone: '1', country: 'PT' }, 'filipa@example.com', 'transfer', 1300, 1274.00, 0, 'pending', '1 hour']);
  await page.reload(); await page.waitForSelector('td.mono');
  const empresas = ['Consultar extrato - 26-12-2026 : 0000000000000', 'Nome empresa ;EMPRESA TESTE', 'NIF ;500000000', 'Conta ;0000000000000 - EUR - Conta à ordem ', 'Intervalo de ;19-12-2026 a 25-12-2026 ', 'Tipos de movimento ;Todos ', 'Saldo contabilístico Inicial ;1.000,00 ', 'Saldo contabilístico final ;2.400,56 ', '',
    'Data mov. ;Data valor ;Origem ;Descrição ;Movimento ;Estorno ;Saldo contabilístico após movimento ;',
    '22-12-2026;22-12-2026;TRF ;Filipa  Fonseca ;1.274,00;  ;2.400,56;', '21-12-2026;21-12-2026;LCRT ;FORNECEDOR 123 ;-50,10;  ;1.126,56;', '21-12-2026;21-12-2026;TRF ;OUTRO CLIENTE ;326,00;326,00;1.326,00;'].join('\r\n') + '\r\n';
  const old = ['Data mov.;Data-valor;Descrição;Montante;Saldo contabilístico após movimento', '22-12-2026;22-12-2026;TRF FILIPA FONSECA;1.274,00;2.400,56', '21-12-2026;21-12-2026;FORNECEDOR 123;-50,10;1.126,56'].join('\r\n');
  await page.click('[data-tab=import]');
  const load = async (name, text) => { await page.setInputFiles('#csvfile', { name, mimeType: 'text/plain', buffer: Buffer.from(text, 'latin1') }); await page.waitForSelector('#csv-out h3'); await page.waitForTimeout(150); return flat(await page.locator('#csv-out').innerText()); };
  for (const [name, text] of [['extrato.csv', empresas], ['extrato.tsv', empresas.replace(/;/g, '\t')]]) {
    const o = await load(name, text);
    has(name + ': credits and movements counted', o, '2 crédito(s) em 3 movimentos');
    has(name + ': thousands and decimals read', o, '22-12-2026 Filipa Fonseca €1,274.00');
    eq(name + ': booking suggested and ticked', [await page.locator('[data-csvref="0"]').inputValue(), await page.locator('[data-csvon="0"]').isChecked()], ['JN27-FFFF', true]);
    has(name + ': reversal flagged', o, 'Tem estorno (326,00): confirme no banco');
    eq(name + ': reversal not ticked', await page.locator('[data-csvon="1"]').isChecked(), false);
  }
  has('older Caixadirecta CSV still read', await load('antigo.csv', old), '1 crédito(s) em 2 movimentos');
  await load('extrato.csv', empresas); await page.click('#csv-apply'); await page.waitForTimeout(500);
  eq('statement applied', (await db("select received::text, status from public.bookings where ref = 'JN27-FFFF'"))[0], { received: '1274.00', status: 'paid' });
  await pool.query("delete from public.bookings where ref = 'JN27-FFFF'"); await page.reload(); await page.waitForSelector('td.mono');
  // deadlines
  await page.click('[data-tab=accounts]');
  await page.locator('#acct-aeminium summary').click();
  const soon = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10);
  await page.locator('#acct-aeminium [name=deadlines]').fill('24/01/2027 1.ª posição de vendas\n' + soon + ' Pedir lista de quartos');
  await page.locator('#acct-aeminium form[data-acctform] button').click(); await page.waitForTimeout(400);
  eq('deadlines saved', (await acct('aeminium')).deadlines.map(d => [d.date, d.label, d.done]), [['2027-01-24', '1.ª posição de vendas', false], [soon, 'Pedir lista de quartos', false]]);
  has('alerts bar shows a deadline within 14 days', flat(await page.locator('.note').first().innerText()), 'Hotel Coimbra Aeminium: Pedir lista de quartos até');
  await page.click('[data-tab=deadlines]');
  const dl = flat(await page.locator('.card.tbl').innerText());
  has('deadlines tab: own deadline', dl, '24/01/2027 Hotel Coimbra Aeminium 1.ª posição de vendas');
  has('deadlines tab: deposit from the plan', dl, '23/02/2027 Hotel Coimbra Aeminium Depósito 20% (90 dias antes): €1,216.80 · falta €1,216.80');
  has('deadlines tab: D. Luís release', dl, '24/03/2027 Hotel D. Luís Release');
  await page.locator('tr', { hasText: '1.ª posição de vendas' }).locator('[data-dldone]').click(); await page.waitForTimeout(400);
  eq('deadline marked done', (await acct('aeminium')).deadlines.find(d => d.date === '2027-01-24').done, true);
  await page.click('[data-tab=accounts]'); await page.locator('#acct-aeminium summary').click();
  await page.locator('#acct-aeminium form[data-acctform] button').click(); await page.waitForTimeout(400);
  eq('done flag kept when the account is saved again', (await acct('aeminium')).deadlines.find(d => d.date === '2027-01-24').done, true);
  await page.click('[data-tab=deadlines]');
  await page.screenshot({ path: '/tmp/panel_deadlines.png', fullPage: true });
  await page.click('[data-tab=bookings]');
  await row('JN27-EEEE').locator('[data-bx=inv]').click();
  await page.screenshot({ path: '/tmp/panel_invoice.png', fullPage: true });

  // ---- separate panel address
  has('panel header', flat(await page.locator('header.top').innerText()), 'Painel da agência');
  eq('panel hides the language buttons', await page.locator('header.top .lang').isHidden(), true);
  await page.goto('http://localhost:8791/index.html#home'); await page.waitForSelector('#nav a');
  hasNot('public nav has no agency link', flat(await page.locator('#nav').innerText()), 'Agency');
  eq('public nav links', await page.locator('#nav a').count(), 4);
  await page.goto('http://localhost:8791/index.html#admin'); await page.waitForURL(/\?painel/, { timeout: 10000 });
  eq('old #admin address goes to the panel', new URL(page.url()).search, '?painel');
  await page.waitForSelector('td.mono', { timeout: 15000 });
  eq('login link returns to the panel address and does not create accounts', fs.readFileSync(path.join(repo, 'index.html'), 'utf8').includes('emailRedirectTo:location.origin+location.pathname+"?painel",shouldCreateUser:false'), true);

  eq('no native dialogs were used', dialogs, []);
  eq('no page errors', errors, []);
  await page.click('[data-tab=accounts]');
  await page.screenshot({ path: '/tmp/panel_accounts.png', fullPage: true });
  await page.click('[data-tab=rooming]');
  await page.screenshot({ path: '/tmp/panel_rooming.png', fullPage: true });
  await browser.close(); site.close(); await pool.end();
  console.log(fails ? '\n' + fails + ' FAILED' : '\nALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('TEST CRASHED:', e); process.exit(2); });
