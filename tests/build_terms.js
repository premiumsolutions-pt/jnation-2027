// Writes supabase/functions/notify/terms.ts from termsSections() in index.html, so the emails and the site
// always carry the same general conditions. Run it after changing the conditions, then deploy the notify function.
// Usage: node tests/build_terms.js [--check]   (--check only reports whether terms.ts is up to date)
const fs = require('fs'); const path = require('path');
const repo = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(repo, 'index.html'), 'utf8');
const a = html.indexOf('function termsSections(){'), b = html.indexOf('function vTerms(){', a);
if (a < 0 || b < 0) throw new Error('termsSections() not found in index.html');
const title = /<h1>\$\{(tx\("Termos e condições"[^)]*\))\}<\/h1>/.exec(html.slice(b))[1];
const out = `// GENERATED from index.html by tests/build_terms.js. Do not edit by hand.
// deno-lint-ignore-file
// @ts-nocheck
const LOCS = { en: "en-IE", pt: "pt-PT", es: "es-ES", fr: "fr-FR" };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const byPrice = () => 0;

/** General conditions as [title, html] pairs. hotels: the hotels whose cancellation terms are listed. */
export function terms(settings: any, hotels: any[], lang: string): [string, string][] {
const S = { settings, hotels };
const tx = (pt, en, es, fr) => ({ pt, en, es, fr }[lang] || en);
const L = (o) => o ? (o[lang] || o.en || "") : "";
const eur = (n) => new Intl.NumberFormat(LOCS[lang] || LOCS.en, { style: "currency", currency: "EUR" }).format(n);
${html.slice(a, b).trim()}
return termsSections();
}

export function termsTitle(lang: string): string {
const tx = (pt, en, es, fr) => ({ pt, en, es, fr }[lang] || en);
return ${title};
}
`;
const file = path.join(repo, 'supabase/functions/notify/terms.ts');
if (process.argv.includes('--check')) {
  const ok = fs.existsSync(file) && fs.readFileSync(file, 'utf8') === out;
  console.log((ok ? 'PASS' : 'FAIL') + ' terms.ts matches index.html'); process.exit(ok ? 0 : 1);
}
fs.writeFileSync(file, out); console.log('written ' + file);
