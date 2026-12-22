// Local end-to-end harness: Postgres + PostgREST + a tiny auth shim that stands in for Supabase Auth. TEST USE ONLY.
// Usage: PGREST=/path/to/postgrest TEST_DATABASE_ADMIN_URL=postgres://... node e2e/harness/serve.mjs
import http from 'node:http'; import { spawn } from 'node:child_process'; import { readFileSync, readdirSync, existsSync, statSync, createReadStream } from 'node:fs'
import { join, extname } from 'node:path'; import pg from 'pg'; import { mint, SECRET } from './jwt.mjs'
const { handle } = await import('../../supabase/functions/_shared/storefront.ts')

const ADMIN = process.env.TEST_DATABASE_ADMIN_URL, PGREST = process.env.PGREST ?? 'postgrest', DB = 'waza_e2e', API = 54321, WEB = 4173
const USERS = { 'owner@waza.test': 'Owner#1234', 'manager@waza.test': 'Manager#1234', 'cashier@waza.test': 'Cashier#1234', 'pending@waza.test': 'Pending#1234' }
const ids = {}

const admin = new pg.Pool({ connectionString: ADMIN, max: 1 }); await admin.query(`drop database if exists ${DB} with (force)`); await admin.query(`create database ${DB}`)
const u = new URL(ADMIN); u.pathname = '/' + DB
const boot = new pg.Client({ connectionString: u.toString() }); await boot.connect(); await boot.query(readFileSync('tests/db/bootstrap.sql', 'utf8')); await boot.query(`alter database ${DB} set search_path = "$user", public, extensions`); await boot.end()
const db = new pg.Pool({ connectionString: u.toString(), max: 4 })
for (const f of readdirSync('supabase/migrations').sort()) await db.query(readFileSync(join('supabase/migrations', f), 'utf8'))
await db.query(`do $$ begin if not exists (select 1 from pg_roles where rolname='authenticator') then create role authenticator noinherit login password 'auth'; end if; end $$; grant anon, authenticated, service_role to authenticator;`)
for (const email of Object.keys(USERS)) ids[email] = (await db.query('insert into auth.users(email) values ($1) returning id', [email])).rows[0].id
await db.query("select public.provision_owner('owner@waza.test')"); await db.query('update public.profiles set store_id=(select id from public.stores) where store_id is null')
const as = async (email, sql, params = []) => { const c = await db.connect(); try { await c.query('begin'); await c.query('set local role authenticated'); await c.query("select set_config('request.jwt.claim.sub',$1,true)", [ids[email]]); const r = await c.query(sql, params); await c.query('commit'); return r.rows } catch (e) { await c.query('rollback'); throw e } finally { c.release() } }
await as('owner@waza.test', "select public.set_staff($1,'manager',true)", [ids['manager@waza.test']]); await as('owner@waza.test', "select public.set_staff($1,'cashier',true)", [ids['cashier@waza.test']])
const sup = (await as('manager@waza.test', "select public.upsert_supplier('{\"name\":\"Dhaka Textiles\"}'::jsonb) r"))[0].r
const prod = (await as('manager@waza.test', `select public.create_product($1::jsonb) r`, [JSON.stringify({ prefix: 'RN', name: 'Rose Panjabi', name_bn: 'রোজ পাঞ্জাবি', selling_price: 1000, colour: 'Rose', variants: [{ size: 'S' }, { size: 'M' }, { size: 'L' }] })]))[0].r
const vs = (await db.query('select id,size from public.product_variants where product_id=$1', [prod.product_id])).rows
await as('manager@waza.test', 'select public.receive_purchase($1::jsonb)', [JSON.stringify({ supplier_id: sup, idempotency_key: 'seed-purchase-1', paid_amount: 1000, items: vs.filter((v) => v.size !== 'L').map((v) => ({ variant_id: v.id, quantity: 10, unit_cost: 400 })) })])
const M = 'manager@waza.test'
await as(M, "select public.add_product_image($1,'e2e/rose-1.webp','Rose Panjabi front',null)", [prod.product_id]); await as(M, "select public.add_product_image($1,'e2e/rose-2.webp','Rose Panjabi back',null)", [prod.product_id])
const coll = (await as(M, "select public.upsert_collection('{\"name\":\"Eid Edit\",\"description\":\"Festive pieces in madder red.\",\"accent\":\"#A32A1F\",\"published\":true}'::jsonb) r"))[0].r
await as(M, 'select public.set_product_storefront($1,$2::jsonb)', [prod.product_id, JSON.stringify({ published: true, featured: true, collection_ids: [coll] })])
await as(M, "select public.upsert_delivery_option('{\"name\":\"Standard delivery\",\"fee\":100,\"eta_text\":\"2-4 working days\",\"free_over\":5000}'::jsonb)")
await as('owner@waza.test', "select public.update_settings('{\"online_orders_enabled\":true,\"cod_enabled\":true,\"online_payment_provider\":\"mock\",\"contact_email\":\"hello@waza.test\"}'::jsonb)")
console.log('DB seeded', prod.product_code)

const pgrst = spawn(PGREST, [], { env: { ...process.env, PGRST_DB_URI: `postgres://authenticator:auth@127.0.0.1:${u.port || 5432}/${DB}`, PGRST_DB_SCHEMAS: 'public', PGRST_DB_ANON_ROLE: 'anon', PGRST_JWT_SECRET: SECRET, PGRST_SERVER_PORT: '3001', PGRST_SERVER_HOST: '127.0.0.1' }, stdio: 'inherit' })
process.on('exit', () => pgrst.kill())
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*', 'Access-Control-Expose-Headers': '*' }
const session = (email) => { const id = ids[email]; const access_token = mint({ sub: id, role: 'authenticated', email }); return { access_token, token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: Buffer.from(email).toString('base64url'), user: { id, aud: 'authenticated', role: 'authenticated', email, app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() } } }
const body = (req) => new Promise((r) => { let d = ''; req.on('data', (c) => (d += c)); req.on('end', () => r(d)) })

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'); if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end() }
  const send = (code, obj) => { res.writeHead(code, { ...cors, 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)) }
  if (url.pathname === '/auth/v1/token') {
    const b = JSON.parse((await body(req)) || '{}')
    if (url.searchParams.get('grant_type') === 'password') return USERS[b.email] === b.password ? send(200, session(b.email)) : send(400, { error: 'invalid_grant', error_description: 'Invalid login credentials' })
    if (url.searchParams.get('grant_type') === 'refresh_token') return send(200, session(Buffer.from(b.refresh_token, 'base64url').toString()))
  }
  if (url.pathname === '/auth/v1/user') { const t = (req.headers.authorization ?? '').slice(7); try { const p = JSON.parse(Buffer.from(t.split('.')[1], 'base64url')); const email = Object.keys(ids).find((e) => ids[e] === p.sub); return send(200, session(email).user) } catch { return send(401, { msg: 'bad token' }) } }
  if (url.pathname === '/auth/v1/logout') { res.writeHead(204, cors); return res.end() }
  if (url.pathname.startsWith('/functions/v1/storefront')) {
    const chunks = []; for await (const c of req) chunks.push(c); const hasBody = !['GET', 'HEAD'].includes(req.method)
    const fr = new Request('http://127.0.0.1:' + API + req.url, { method: req.method, headers: Object.fromEntries(Object.entries(req.headers).filter(([, v]) => typeof v === 'string')), body: hasBody ? Buffer.concat(chunks) : undefined })
    const rpc = async (jwt, name, args) => { const r = await fetch('http://127.0.0.1:3001/rpc/' + name, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + jwt }, body: JSON.stringify(args ?? {}) }); const j = await r.json().catch(() => null); if (!r.ok) throw new Error(j?.message ?? 'rpc failed'); return j }
    const svcJwt = mint({ role: 'service_role' }, 86400)
    const env = { SITE_URL: 'http://127.0.0.1:' + WEB, SUPABASE_URL: 'http://127.0.0.1:' + API, API_PUBLIC_URL: 'http://127.0.0.1:' + API + '/functions/v1/storefront', ALLOW_MOCK_PAYMENTS: 'yes' }
    const resp = await handle(fr, { env, fetch, rpc: (n, a) => rpc(svcJwt, n, a), userRpc: (jwt, n, a) => rpc(jwt, n, a) })
    const h = {}; resp.headers.forEach((v, k) => (h[k] = v)); res.writeHead(resp.status, { ...h, ...cors }); return res.end(Buffer.from(await resp.arrayBuffer()))
  }
  if (url.pathname.startsWith('/functions/v1/')) return send(503, { error: 'ai_unavailable', message: 'The AI assistant is not configured. All other WAZA features work normally.' })
  if (url.pathname.startsWith('/rest/v1/')) {
    const headers = { ...req.headers, host: '127.0.0.1:3001' }; delete headers.origin
    const p = http.request({ host: '127.0.0.1', port: 3001, path: req.url.replace('/rest/v1', ''), method: req.method, headers }, (r) => { res.writeHead(r.statusCode, { ...r.headers, ...cors }); r.pipe(res) }); p.on('error', () => send(502, { message: 'postgrest down' })); return req.pipe(p)
  }
  send(404, { message: 'not found' })
}).listen(API, '127.0.0.1')

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }
http.createServer((req, res) => {
  let f = join('dist-e2e', new URL(req.url, 'http://x').pathname); if (!existsSync(f) || statSync(f).isDirectory()) f = join('dist-e2e', 'index.html')
  res.writeHead(200, { 'Content-Type': MIME[extname(f)] ?? 'application/octet-stream' }); createReadStream(f).pipe(res)
}).listen(WEB, '127.0.0.1')
await new Promise((r) => setTimeout(r, 1500)); console.log('READY')
