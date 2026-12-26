// Local stand-in for the Supabase REST/Auth API, backed by the local test Postgres.
// Every request runs in a transaction as role anon/authenticated with the JWT claims set,
// so row level security and function privileges behave as they do in the hosted project.
const http = require('http');
const { Pool } = require('pg');
const pool = new Pool({ host: '/tmp/pgrun', port: 54329, user: 'postgres', database: 'jn' });
let calls = [];
function claimsOf(req) {
  const tok = (req.headers.authorization || '').replace(/^Bearer /, '').split('.');
  if (tok.length === 3) { try { return JSON.parse(Buffer.from(tok[1], 'base64url').toString()); } catch (e) {} }
  return null;
}
async function run(req, fn) {
  const c = await pool.connect(); const claims = claimsOf(req);
  const role = claims && claims.role === 'authenticated' ? 'authenticated' : 'anon';
  try {
    await c.query('begin'); await c.query('set local role ' + role);
    await c.query("select set_config('request.jwt.claims', $1, true)", [claims ? JSON.stringify(claims) : '']);
    const out = await fn(c); await c.query('commit'); return out;
  } catch (e) { await c.query('rollback'); throw e; } finally { c.release(); }
}
const ident = s => { if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error('bad identifier ' + s); return s; };
function filters(q, params) {
  const w = [];
  for (const [k, v] of q) {
    if (['select', 'order', 'limit', 'offset', 'columns', 'on_conflict'].includes(k)) continue;
    const m = /^eq\.(.*)$/.exec(v); if (!m) throw new Error('unsupported filter ' + k + '=' + v);
    params.push(m[1]); w.push(ident(k) + '::text = $' + params.length);
  }
  return w.length ? ' where ' + w.join(' and ') : '';
}
const RPC = {
  availability: () => ["select coalesce(json_agg(t), '[]'::json) j from public.availability() t", []],
  is_admin: () => ['select to_json(public.is_admin()) j', []],
  admin_set_occupancy: a => ['select to_json(public.admin_set_occupancy(p_ref => $1, p_occ => $2, p_fee => $3, p_guest2 => $4, p_expect => $5)) j',
    [a.p_ref, a.p_occ, a.p_fee === undefined ? false : a.p_fee, a.p_guest2 === undefined ? null : a.p_guest2, a.p_expect === undefined ? null : a.p_expect]],
  admin_add_payment: a => ['select to_json(public.admin_add_payment(p_ref => $1, p_amount => $2, p_method => $3, p_date => $4::date, p_note => $5, p_line => $6)) j',
    [a.p_ref, a.p_amount, a.p_method, a.p_date === undefined ? null : a.p_date, a.p_note === undefined ? null : a.p_note, a.p_line === undefined ? null : a.p_line]],
  admin_set_invoice: a => ['select to_json(public.admin_set_invoice(p_ref => $1, p_invoice => $2, p_notes => $3)) j', [a.p_ref, a.p_invoice === undefined ? null : a.p_invoice, a.p_notes === undefined ? null : a.p_notes]],
  create_booking: a => ['select public.create_booking($1::jsonb) j', [JSON.stringify(a.p)]],
  get_booking: a => ['select public.get_booking($1, $2) j', [a.p_ref, a.p_email]],
};
const TYPES = { status: 'text', received: 'numeric', log: 'jsonb', guest: 'jsonb', occ: 'text', total: 'numeric', list_total: 'numeric', name: 'text', notes: 'text' };
http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'); let body = '';
  for await (const ch of req) body += ch;
  const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(obj === undefined ? '' : JSON.stringify(obj)); };
  try {
    if (u.pathname === '/__calls') { const out = calls; calls = []; return send(200, out); }
    calls.push(req.method + ' ' + u.pathname + u.search + (body && req.method !== 'GET' ? ' ' + body.slice(0, 300) : ''));
    if (u.pathname === '/auth/v1/user') { const c = claimsOf(req); return send(200, { id: c.sub, aud: 'authenticated', role: 'authenticated', email: c.email }); }
    if (u.pathname.startsWith('/auth/v1/')) return send(200, {});
    let m;
    if ((m = /^\/rest\/v1\/rpc\/([a-z_]+)$/.exec(u.pathname)) && req.method === 'POST') {
      if (!RPC[m[1]]) return send(404, { message: 'function not in test shim: ' + m[1] });
      const [sql, params] = RPC[m[1]](body ? JSON.parse(body) : {});
      const r = await run(req, c => c.query(sql, params)); return send(200, r.rows[0].j);
    }
    if ((m = /^\/rest\/v1\/([a-z_]+)$/.exec(u.pathname))) {
      const table = ident(m[1]); const params = [];
      if (req.method === 'GET') {
        const where = filters(u.searchParams, params);
        const order = (u.searchParams.get('order') || '').split(',').filter(Boolean).map(o => { const [col, dir] = o.split('.'); return ident(col) + (dir === 'desc' ? ' desc' : ''); }).join(', ');
        const r = await run(req, c => c.query("select coalesce(json_agg(t), '[]'::json) j from (select * from public." + table + where + (order ? ' order by ' + order : '') + ') t', params));
        const rows = r.rows[0].j;
        if ((req.headers.accept || '').includes('vnd.pgrst.object')) return rows.length === 1 ? send(200, rows[0]) : send(406, { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' });
        return send(200, rows);
      }
      if (req.method === 'PATCH') {
        const b = JSON.parse(body);
        const sets = Object.keys(b).map(k => { if (!TYPES[k]) throw new Error('column not in test shim: ' + k); params.push(TYPES[k] === 'jsonb' ? JSON.stringify(b[k]) : b[k]); return ident(k) + ' = $' + params.length + '::' + TYPES[k]; });
        const where = filters(u.searchParams, params);
        await run(req, c => c.query('update public.' + table + ' set ' + sets.join(', ') + where, params)); return send(204);
      }
      if (req.method === 'POST' && table === 'hotels') {
        const rows = [].concat(JSON.parse(body));
        await run(req, async c => { for (const b of rows) await c.query('insert into public.hotels(id, sort, public, data, updated_at) values ($1, $2, $3, $4::jsonb, now()) on conflict (id) do update set sort = excluded.sort, public = excluded.public, data = excluded.data, updated_at = now()', [b.id, b.sort, b.public, JSON.stringify(b.data)]); });
        return send(201);
      }
      if (req.method === 'POST' && table === 'hotel_accounts') {
        const rows = [].concat(JSON.parse(body));
        await run(req, async c => { for (const b of rows) await c.query('insert into public.hotel_accounts(hotel_id, data, updated_at) values ($1, $2::jsonb, now()) on conflict (hotel_id) do update set data = excluded.data, updated_at = now()', [b.hotel_id, JSON.stringify(b.data)]); });
        return send(201);
      }
      if (req.method === 'POST' && table === 'bank_imports') {
        const b = JSON.parse(body);
        await run(req, c => c.query('insert into public.bank_imports(line, ref, amount, applied) values ($1, $2, $3, $4)', [b.line, b.ref, b.amount, b.applied])); return send(201);
      }
    }
    send(404, { message: 'not in test shim: ' + req.method + ' ' + u.pathname });
  } catch (e) { send(400, { code: e.code || 'P0001', message: e.message, details: null, hint: null }); }
}).listen(8790, () => console.log('shim on 8790'));
