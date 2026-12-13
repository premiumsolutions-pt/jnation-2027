// Tests of demo.html (no backend): occupancy change flow, saved-state handling, public pages with 3 hotels.
// Usage: node demo.test.js /path/to/repo /path/to/old-demo.html
const { chromium } = require('playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const repo = process.argv[2]; const oldDemo = process.argv[3];
let fails = 0;
const eq = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '\n     got : ' + JSON.stringify(got) + '\n     want: ' + JSON.stringify(want))); };
const has = (name, text, part) => { const ok = text.includes(part); if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '\n     text: ' + JSON.stringify(text.slice(0, 600)) + '\n     want: ' + JSON.stringify(part))); };
const flat = s => s.replace(/\s+/g, ' ').trim();

(async () => {
  const files = { '/demo.html': () => fs.readFileSync(path.join(repo, 'demo.html')), '/old.html': () => fs.readFileSync(oldDemo),
    '/changed.html': () => Buffer.from(fs.readFileSync(path.join(repo, 'demo.html'), 'utf8').replace('"2027-05-27":6}', '"2027-05-27":7}')) };
  const site = http.createServer((q, r) => { const f = files[q.url.split('?')[0]]; if (!f) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); r.end(f()); }).listen(8792);
  const browser = await chromium.launch();
  const mk = async (opts) => { const ctx = await browser.newContext(Object.assign({ viewport: { width: 1360, height: 900 }, locale: 'pt-PT' }, opts || {})); const page = await ctx.newPage();
    page.errors = []; page.dialogs = []; page.on('pageerror', e => page.errors.push(e.message)); page.on('dialog', d => { page.dialogs.push(d.message()); d.dismiss(); });
    await page.route(u => !u.href.startsWith('http://localhost:8792'), r => r.abort()); return page; };
  const open = async (page, url) => { await page.goto('http://localhost:8792' + url); await page.evaluate(() => document.documentElement.classList.add('jg-ok')); await page.waitForTimeout(300); };
  const login = async page => { await page.fill('#a-pass', 'jnation'); await page.click('#login button'); await page.waitForSelector('td.mono'); };
  const row = (page, name) => page.locator('tr', { has: page.locator('td', { hasText: name }) }).first();

  // ---- 1. occupancy change on a paid example booking (Mark Taylor, card, Aeminium, 2 nights, single, €260)
  let page = await mk();
  await open(page, '/demo.html?painel'); await login(page);
  has('demo: paid example before', flat(await row(page, 'Mark').innerText()), '1× indiv. Cartão €260.00 €260.00 Pago');
  await row(page, 'Mark').locator('[data-act=occ]').click();
  has('demo: panel', flat(await page.locator('#occ-sum').innerText()), 'Total atual €260.00 · novo total €280.00 · falta receber €20.00');
  await page.check('#occ-fee');
  has('demo: panel with fee', flat(await page.locator('#occ-sum').innerText()), 'novo total €290.00 · falta receber €30.00');
  await page.fill('#occ-g2', 'Jane Taylor');
  await page.screenshot({ path: '/tmp/demo_panel_open.png' });
  await page.locator('[data-act=occ-ok]').click();
  has('demo: toast', flat(await page.locator('#toast').innerText()), 'Passou a duplo. Novo total €290.00, falta receber €30.00. Avise o cliente do novo valor.');
  has('demo: row after', flat(await row(page, 'Mark').innerText()), '1× duplo Cartão €290.00 €260.00 falta €30.00 Pago');
  has('demo: settle button', flat(await row(page, 'Mark').innerText()).toUpperCase(), 'DIFERENÇA RECEBIDA');
  eq('demo: state saved (guest2, log, status)', await page.evaluate(() => { const b = S.bookings.find(x => x.guest.fname.includes('Mark')); return [b.occ, b.total, b.listTotal, b.status, b.guest.guest2, b.log[b.log.length - 1].event, b.log[b.log.length - 1].fee]; }), ['double', 290, 290, 'paid', 'Jane Taylor', 'occupancy', 10]);
  await page.reload(); await page.evaluate(() => document.documentElement.classList.add('jg-ok')); await login(page);
  has('demo: change survives a reload', flat(await row(page, 'Mark').innerText()), '1× duplo Cartão €290.00 €260.00 falta €30.00 Pago');
  await row(page, 'Mark').locator('[data-act=settle]').click();
  has('demo: settled', flat(await row(page, 'Mark').innerText()), '€290.00 €290.00 Pago');
  eq('demo: settle button gone', await row(page, 'Mark').locator('[data-act=settle]').count(), 0);
  // pending transfer example (João Silva, D. Luís, double, 1 night x?) -> single and back gives the original amount
  const before = await page.evaluate(() => { const b = S.bookings.find(x => x.guest.fname.includes('João')); return [b.occ, b.total, b.status]; });
  await row(page, 'João').locator('[data-act=occ]').click(); await page.locator('[data-act=occ-ok]').click();
  await row(page, 'João').locator('[data-act=occ]').click(); await page.locator('[data-act=occ-ok]').click();
  eq('demo: there and back again returns the original amount', await page.evaluate(() => { const b = S.bookings.find(x => x.guest.fname.includes('João')); return [b.occ, b.total, b.status]; }), before);
  eq('demo: no native dialogs', page.dialogs, []); eq('demo: no page errors', page.errors, []);
  eq('demo: only the current saved-data key exists', await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('jn27-demo-')).length), 1);
  await page.context().close();

  // ---- 2. a browser that used the OLD demo (saved data without Vila Galé) now sees the new hotels
  page = await mk();
  await open(page, '/old.html#hotels'); await page.evaluate(() => save());
  eq('old demo saved its data', await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('jn27-demo-'))), ['jn27-demo-v8']);
  eq('old demo: no Vila Galé', await page.evaluate(() => /Vila Gal/.test(document.body.innerText)), false);
  await open(page, '/demo.html#hotels');
  eq('new demo after old saved data: Vila Galé visible', await page.evaluate(() => /Vila Gal/.test(document.querySelector('main').innerText)), true);
  eq('old saved data removed', await page.evaluate(() => Object.keys(localStorage).includes('jn27-demo-v8')), false);
  // ---- 3. when the built-in example data changes, saved data is dropped
  await open(page, '/demo.html?painel'); await login(page); await row(page, 'Mark').locator('[data-act=cancel]').click();
  const k1 = await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('jn27-demo-')));
  await open(page, '/changed.html#admin'); await login(page);
  const k2 = await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('jn27-demo-')));
  has('changed example data: fresh state (Mark is paid again, not cancelled)', flat(await row(page, 'Mark').innerText()), 'Pago');
  eq('changed example data: different key, old one gone', [k1.length, k2.length <= 1, k1[0] !== (k2[0] || 'none')], [1, true, true]);
  eq('saved-state pages: no page errors', page.errors, []);
  await page.context().close();

  // ---- 4. public pages with three hotels (fresh visitor)
  page = await mk();
  await open(page, '/demo.html#home'); await page.screenshot({ path: '/tmp/demo_home.png', fullPage: true });
  await open(page, '/demo.html#hotels'); await page.screenshot({ path: '/tmp/demo_hotels.png', fullPage: true });
  const hotelsText = flat(await page.locator('main').innerText());
  eq('hotels page order (cheapest single first)', ['Hotel D. Luís', 'Hotel Coimbra Aeminium', 'Hotel Vila Galé Coimbra'].map(n => hotelsText.indexOf(n)).every((v, i, a) => v >= 0 && (i === 0 || a[i - 1] < v)), true);
  has('hotels page: bed note in English', hotelsText, 'a double bed cannot be guaranteed');
  await page.evaluate(() => { location.hash = 'book'; }); await page.waitForTimeout(300);
  await page.locator('[data-pick=vilagale]').first().click(); await page.waitForTimeout(300);
  await page.screenshot({ path: '/tmp/demo_book_vg.png', fullPage: true });
  eq('book page: Vila Galé calendar', await page.evaluate(() => [...document.querySelectorAll('.night')].filter(n => n.dataset.night >= '2027-05-23' && n.dataset.night <= '2027-05-28').map(n => n.dataset.night.slice(-2) + ' ' + (n.className.match(/green|yellow/) || [''])[0] + ' ' + n.innerText.replace(/\s+/g, ' ').trim().split(' May ').pop())),
    ['23 yellow on request', '24 green 4 left', '25 green 25 left', '26 green 31 left', '27 green 6 left', '28 yellow on request']);
  eq('public pages: no page errors', page.errors, []);
  await page.context().close();

  // ---- 6. demo: hotel accounts, rooming list and booking filters work with browser-saved data
  page = await mk();
  await open(page, '/demo.html?painel'); await login(page);
  await page.fill('#bf-q', 'schmidt'); await page.locator('#bf-q').dispatchEvent('input');
  eq('demo: search', (await page.locator('td.mono').allInnerTexts()).length, 1);
  await page.click('[data-tab=accounts]');
  has('demo: accounts tab with example NET', flat(await page.locator('#acct-aeminium').innerText()), 'Valores de exemplo');
  await page.locator('#acct-aeminium form[data-payform] [name=amount]').fill('50');
  await page.locator('#acct-aeminium form[data-payform] button').click();
  await page.reload(); await page.evaluate(() => document.documentElement.classList.add('jg-ok')); await login(page);
  eq('demo: hotel payment kept after reload', await page.evaluate(() => S.accounts.aeminium.payments.map(p => p.amount)), [50]);
  await page.click('[data-tab=rooming]');
  has('demo: rooming list shows a paid example', flat(await page.locator('main').innerText()), 'Taylor');
  eq('demo: no errors in the new tabs', page.errors, []);
  await page.context().close();

  // ---- 5. person-facing screenshot of the confirmation panel (2x)
  page = await mk({ deviceScaleFactor: 2, viewport: { width: 1280, height: 800 } });
  await open(page, '/demo.html?painel'); await login(page);
  await page.evaluate(() => { lang = 'pt'; render(); });
  await row(page, 'Mark').locator('[data-act=occ]').click(); await page.fill('#occ-g2', 'Jane Taylor');
  await page.addStyleTag({ content: 'header,.demo,#demowrap{position:static!important}' });
  await page.locator('#occ-sum').scrollIntoViewIfNeeded();
  await page.evaluate(() => { const r = document.getElementById('occ-sum').closest('tr').previousElementSibling; window.scrollTo(0, window.scrollY + r.getBoundingClientRect().top - 70); });
  await page.screenshot({ path: '/tmp/painel-passar-a-duplo.png' });
  await page.context().close();

  await browser.close(); site.close();
  console.log(fails ? '\n' + fails + ' FAILED' : '\nALL PASSED'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error('TEST CRASHED:', e); process.exit(2); });
