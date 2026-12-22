import pg from 'pg'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

export type Db = Awaited<ReturnType<typeof setupDb>>
export async function setupDb(name: string, adminUrl: string, users: string[]) {
  const admin = new pg.Pool({ connectionString: adminUrl, max: 1 })
  await admin.query(`drop database if exists ${name} with (force)`); await admin.query(`create database ${name}`)
  const u = new URL(adminUrl); u.pathname = '/' + name
  const boot = new pg.Client({ connectionString: u.toString() }); await boot.connect()
  await boot.query(readFileSync('tests/db/bootstrap.sql', 'utf8')); await boot.query(`alter database ${name} set search_path = "$user", public, extensions`); await boot.end()
  const pool = new pg.Pool({ connectionString: u.toString(), max: 12 }) // new connections pick up Supabase's search_path
  for (const f of readdirSync('supabase/migrations').sort()) await pool.query(readFileSync(join('supabase/migrations', f), 'utf8'))
  const ids: Record<string, string> = {}
  for (const n of users) ids[n] = (await pool.query('insert into auth.users(email) values ($1) returning id', [`${n}@waza.test`])).rows[0].id
  await pool.query("select public.provision_owner('owner@waza.test')"); await pool.query('update public.profiles set store_id=(select id from public.stores) where store_id is null')

  async function run<T>(role: string, user: string | null, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
    const c = await pool.connect()
    try {
      await c.query('begin'); await c.query(`set local role ${role}`)
      if (user) await c.query("select set_config('request.jwt.claim.sub',$1,true)", [user])
      const r = await fn(c); await c.query('commit'); return r
    } catch (e) { await c.query('rollback'); throw e } finally { c.release() }
  }
  const as = <T>(user: string, fn: (c: pg.PoolClient) => Promise<T>) => run('authenticated', user, fn)
  const call = (user: string, sql: string, params: unknown[] = []) => as(user, async (c) => (await c.query(sql, params)).rows)
  const rpc = async (user: string, fn: string, payload: unknown) => (await call(user, `select public.${fn}($1::jsonb) r`, [JSON.stringify(payload)]))[0].r
  const svc = async (fn: string, ...args: unknown[]) => run('service_role', null, async (c) => (await c.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) r`, args.map((a) => (a !== null && typeof a === 'object' ? JSON.stringify(a) : a)))).rows[0].r)
  const anon = async (fn: string, ...args: unknown[]) => run('anon', null, async (c) => (await c.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) r`, args.map((a) => (a !== null && typeof a === 'object' ? JSON.stringify(a) : a)))).rows[0].r)
  const q = async (sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows
  const close = async () => { await pool.end(); await admin.query(`drop database if exists ${name} with (force)`); await admin.end() }
  return { pool, ids, as, call, rpc, svc, anon, q, close, run }
}
let n = 0
export const key = () => `key-${Date.now()}-${++n}-${Math.random().toString(36).slice(2, 8)}`
