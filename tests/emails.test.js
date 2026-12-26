// Renders the customer emails of the notify function with stubbed Supabase/Resend and checks the general conditions in them.
// Usage: node tests/emails.test.js [output-folder]   (Node 22.6+ strips the TypeScript types)
const fs = require('fs'); const os = require('os'); const path = require('path'); const { spawnSync } = require('child_process');
const src = path.join(__dirname, '../supabase/functions/notify');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notify-'));
const out = process.argv[2] || dir; fs.mkdirSync(out, { recursive: true });
fs.copyFileSync(path.join(src, 'terms.ts'), path.join(dir, 'terms.ts'));
const seed = fs.readFileSync(path.join(__dirname, '../supabase/002_seed.sql'), 'utf8');
const settings = JSON.parse(/into public\.settings[^$]*\$j\$(.*?)\$j\$/s.exec(seed)[1]); settings.changeFee = 20;
const hotel = JSON.parse(/\('aeminium',0,true,\$j\$(.*?)\$j\$/s.exec(seed)[1]);
fs.writeFileSync(path.join(dir, 'index.ts'), `
globalThis.__sent = []; const DATA: any = ${JSON.stringify({ settings, hotel })};
const Deno: any = { env: { get: () => "x" }, serve: (f: any) => { (globalThis as any).__handler = f; } };
const fetch = async (_u: any, o: any) => { (globalThis as any).__sent.push(JSON.parse(o.body)); return { ok: true }; };
const createClient = (..._a: any[]) => ({ from: (t: string) => { const q: any = { select: () => q, eq: () => q, update: () => q, maybeSingle: async () => ({ data: (globalThis as any).__b }), single: async () => ({ data: t === "bookings" ? { log: [] } : { data: t === "settings" ? DATA.settings : DATA.hotel } }) }; return q; } });
` + fs.readFileSync(path.join(src, 'index.ts'), 'utf8').replace(/^import \{ createClient \}.*$/m, ''));
fs.writeFileSync(path.join(dir, 'run.mjs'), `
import fs from 'fs'; await import('./index.ts'); let fails = 0;
const chk = (n, ok) => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + n); };
const fee = { pt: /pedidas depois de feita a reserva .* custos administrativos até 20,00\\s€ por alteração/, en: /requested after booking .* administrative costs of up to €20\\.00 per change/, es: /después de hacer la reserva .* gastos administrativos de hasta 20,00\\s€ por cambio/, fr: /demandées après la réservation .* frais administratifs allant jusqu'à 20,00\\s€ par modification/ };
for (const lang of ['pt', 'en', 'es', 'fr']) for (const status of ['request', 'pending', 'paid']) {
  globalThis.__sent.length = 0;
  globalThis.__b = { ref: 'JN27-TEST', hotel_id: 'aeminium', nights: ['2027-05-25', '2027-05-26'], occ: 'single', rooms: 1, guest: { fname: 'Ana', lname: 'Teste', phone: '1', country: 'PT', lang }, email: 'ana@example.com', method: 'transfer', total: 254.8, received: 0, status, log: [] };
  await globalThis.__handler(new Request('http://x', { method: 'POST', body: JSON.stringify({ ref: 'JN27-TEST' }) }));
  const cust = globalThis.__sent.filter(m => m.to[0] === 'ana@example.com'), agency = globalThis.__sent.filter(m => m.to[0] !== 'ana@example.com');
  const h = cust[0]?.html || '';
  chk(lang + ' ' + status + ': one customer email with the change fee clause', cust.length === 1 && fee[lang].test(h));
  chk(lang + ' ' + status + ': 13 sections, agency data, only the booked hotel', [...Array(13)].every((_, i) => h.includes('>' + (i + 1) + '. ')) && h.includes('RNAVT n.º 2887') && !/undefined|NaN|\\[object/.test(h) && (h.match(/<li><b>/g) || []).length === 1);
  chk(lang + ' ' + status + ': transfer of booking uses the administrative costs of section 4', { pt: /custos administrativos previstos no ponto 4/, en: /administrative costs set out in section 4/, es: /gastos administrativos previstos en el punto 4/, fr: /frais administratifs prévus au point 4/ }[lang].test(h) && !/22\\.º|art\\. 22/.test(h));
  chk(lang + ' ' + status + ': under the 102 KB Gmail limit', Buffer.byteLength(h) < 100000);
  chk(lang + ' ' + status + ': agency emails without the conditions', agency.length > 0 && agency.every(m => !m.html.includes('13. ')));
  fs.writeFileSync(${JSON.stringify(out)} + '/' + lang + '-' + status + '.html', h);
}
console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);`);
const r = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', path.join(dir, 'run.mjs')], { stdio: 'inherit' }); process.exit(r.status);
