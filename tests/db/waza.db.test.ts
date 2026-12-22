import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import pg from 'pg'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const ADMIN = process.env.TEST_DATABASE_ADMIN_URL // e.g. postgres://postgres@localhost:5432/postgres
const DB = 'waza_test'
const run = ADMIN ? describe : describe.skip

let admin: pg.Pool, pool: pg.Pool
const ids: Record<string, string> = {}
const ctx: Record<string, any> = {}

async function as<T>(user: string | null, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect()
  try {
    await c.query('begin')
    await c.query('set local role authenticated')
    if (user) await c.query("select set_config('request.jwt.claim.sub',$1,true)", [user])
    const r = await fn(c)
    await c.query('commit')
    return r
  } catch (e) {
    await c.query('rollback')
    throw e
  } finally {
    c.release()
  }
}
const call = (user: string, sql: string, params: unknown[] = []) => as(user, async (c) => (await c.query(sql, params)).rows)
const rpc = async (user: string, fn: string, payload: unknown) => (await call(user, `select public.${fn}($1::jsonb) r`, [JSON.stringify(payload)]))[0].r
const failsWith = async (p: Promise<unknown>, re: RegExp) => { await expect(p).rejects.toThrow(re) }
const q = async (sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows
let n = 0
const key = () => `key-${Date.now()}-${++n}`

run('WAZA database (RLS, transactions, finance)', () => {
  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: ADMIN })
    await admin.query(`drop database if exists ${DB} with (force)`)
    await admin.query(`create database ${DB}`)
    const u = new URL(ADMIN!); u.pathname = '/' + DB
    const boot = new pg.Client({ connectionString: u.toString() }); await boot.connect()
    await boot.query(readFileSync('tests/db/bootstrap.sql', 'utf8')); await boot.query(`alter database ${DB} set search_path = "$user", public, extensions`); await boot.end()
    pool = new pg.Pool({ connectionString: u.toString(), max: 10 }) // like Supabase: pgcrypto is in the "extensions" schema
    for (const f of readdirSync('supabase/migrations').sort()) await pool.query(readFileSync(join('supabase/migrations', f), 'utf8'))
    for (const name of ['owner', 'owner2', 'manager', 'cashier', 'cashier2', 'pending']) {
      ids[name] = (await q('insert into auth.users(email) values ($1) returning id', [`${name}@waza.test`]))[0].id
    }
    await q("select public.provision_owner('owner@waza.test')")
    // later signups get the store id too
    await q('update public.profiles set store_id=(select id from public.stores) where store_id is null')
    for (const [u2, role] of [['manager', 'manager'], ['cashier', 'cashier'], ['cashier2', 'cashier']]) {
      await call(ids.owner, 'select public.set_staff($1,$2,true)', [ids[u2], role])
    }
  })
  afterAll(async () => { await pool?.end(); await admin?.query(`drop database if exists ${DB} with (force)`); await admin?.end() })

  describe('access control', () => {
    it('inactive (pending) user cannot read business data', async () => {
      expect(await call(ids.pending, 'select * from public.products')).toHaveLength(0)
      expect(await call(ids.pending, 'select * from public.store_settings')).toHaveLength(0)
      await failsWith(rpc(ids.pending, 'upsert_customer', { name: 'x' }), /NOT_AUTHORIZED/)
    })
    it('owner provisioning refuses a second call and set_staff is owner-only', async () => {
      await expect(q("select public.provision_owner('owner2@waza.test')")).rejects.toThrow(/already exists/)
      await failsWith(call(ids.manager, 'select public.set_staff($1,$2,true)', [ids.pending, 'cashier']), /NOT_AUTHORIZED/)
    })
    it('cannot remove the last active owner', async () => {
      await failsWith(call(ids.owner, 'select public.set_staff($1,$2,true)', [ids.owner, 'manager']), /LAST_OWNER/)
      await failsWith(call(ids.owner, 'select public.set_staff($1,$2,false)', [ids.owner, 'owner']), /LAST_OWNER/)
    })
    it('clients cannot write tables directly', async () => {
      await expect(call(ids.owner, "insert into public.products(store_id,product_code,name,selling_price) select store_id,'ZZ-1','x',1 from public.profiles limit 1")).rejects.toThrow(/permission denied/)
      await expect(call(ids.manager, "update public.variant_costs set avg_cost=0")).rejects.toThrow(/permission denied/)
    })
    it('anon cannot execute RPCs or read tables', async () => {
      const c = await pool.connect()
      try {
        await c.query('begin'); await c.query('set local role anon')
        await expect(c.query("select public.complete_sale('{}'::jsonb)")).rejects.toThrow(/permission denied/)
        await c.query('rollback'); await c.query('begin'); await c.query('set local role anon')
        await expect(c.query('select * from public.products')).rejects.toThrow(/permission denied/)
      } finally { await c.query('rollback'); c.release() }
    })
    it('authenticated users cannot call provision_owner or internal functions', async () => {
      await expect(call(ids.owner, "select public.provision_owner('x@y.z')")).rejects.toThrow(/permission denied/)
      await expect(call(ids.owner, "select public._move_stock(null,null,1,'x',null,null,null,null)")).rejects.toThrow(/permission denied/)
    })
  })

  describe('catalogue and purchasing', () => {
    it('creates products with auto codes, size barcodes and keeps codes immutable', async () => {
      const a = await rpc(ids.manager, 'create_product', { prefix: 'RN', name: 'Rose Panjabi', name_bn: 'রোজ পাঞ্জাবি', selling_price: 1000, variants: [{ size: 'S' }, { size: 'M' }, { size: 'L' }] })
      expect(a.product_code).toBe('RN-0001'); ctx.p1 = a.product_id
      const b = await rpc(ids.manager, 'create_product', { prefix: 'RN', name: 'Second', selling_price: 500 })
      expect(b.product_code).toBe('RN-0002'); ctx.p2 = b.product_id
      const vs = await q('select id,size,barcode from public.product_variants where product_id=$1 order by size', [ctx.p1])
      expect(vs.map((v) => v.barcode)).toEqual(['RN-0001-L', 'RN-0001-M', 'RN-0001-S'])
      ctx.S = vs.find((v) => v.size === 'S').id; ctx.M = vs.find((v) => v.size === 'M').id
      ctx.v2 = (await q('select id from public.product_variants where product_id=$1', [ctx.p2]))[0].id
      await expect(q("update public.products set product_code='RN-9999' where id=$1", [ctx.p1])).rejects.toThrow(/PRODUCT_CODE_IMMUTABLE/)
    })
    it('never reuses a code, even after archiving', async () => {
      await rpc(ids.manager, 'create_product', { product_code: 'TS-0050', name: 'T', selling_price: 10 })
      await call(ids.manager, "select public.set_product_status((select id from public.products where product_code='TS-0050'),'archived')")
      await failsWith(rpc(ids.manager, 'create_product', { product_code: 'TS-0050', name: 'T2', selling_price: 10 }), /CODE_EXISTS/)
      const nxt = await rpc(ids.manager, 'create_product', { prefix: 'TS', name: 'T3', selling_price: 10 })
      expect(nxt.product_code).toBe('TS-0051')
      await failsWith(rpc(ids.manager, 'create_product', { product_code: 'bad code', name: 'x', selling_price: 1 }), /VALIDATION/)
    })
    it('cashier cannot create products or see costs/suppliers/purchases', async () => {
      await failsWith(rpc(ids.cashier, 'create_product', { prefix: 'ZZ', name: 'x', selling_price: 1 }), /NOT_AUTHORIZED/)
      for (const t of ['variant_costs', 'suppliers', 'purchases', 'stock_movements', 'sale_item_costs', 'returns', 'expenses', 'cost_history', 'audit_log'])
        expect(await call(ids.cashier, `select * from public.${t}`)).toHaveLength(0)
      expect((await call(ids.cashier, 'select count(*)::int c from public.products'))[0].c).toBeGreaterThan(0)
    })
    it('weighted-average cost, partial payment and supplier balance', async () => {
      ctx.sup = await rpc(ids.manager, 'upsert_supplier', { name: 'Dhaka Textiles' })
      const k1 = key()
      const r1 = await rpc(ids.manager, 'receive_purchase', { supplier_id: ctx.sup, idempotency_key: k1, reference: 'INV-1', paid_amount: 2000, items: [{ variant_id: ctx.S, quantity: 10, unit_cost: 400 }, { variant_id: ctx.M, quantity: 10, unit_cost: 400 }, { variant_id: ctx.v2, quantity: 5, unit_cost: 200 }] })
      expect(Number(r1.total)).toBe(9000); ctx.pu1 = r1.purchase_id
      const dup = await rpc(ids.manager, 'receive_purchase', { supplier_id: ctx.sup, idempotency_key: k1, items: [{ variant_id: ctx.S, quantity: 10, unit_cost: 400 }] })
      expect(dup.duplicate).toBe(true)
      expect((await q('select quantity from public.product_variants where id=$1', [ctx.S]))[0].quantity).toBe(10)
      await rpc(ids.manager, 'receive_purchase', { supplier_id: ctx.sup, idempotency_key: key(), items: [{ variant_id: ctx.S, quantity: 10, unit_cost: 600 }] })
      expect(Number((await q('select avg_cost from public.variant_costs where variant_id=$1', [ctx.S]))[0].avg_cost)).toBe(500)
      const bal = (await call(ids.manager, 'select public.supplier_balances() r'))[0].r[0]
      expect(Number(bal.outstanding)).toBe(9000 - 2000 + 6000)
    })
    it('supplier payments: overpayment refused, duplicate request applied once', async () => {
      const k = key()
      const p1 = await rpc(ids.manager, 'pay_supplier', { purchase_id: ctx.pu1, amount: 3000, method: 'bank', idempotency_key: k })
      const p2 = await rpc(ids.manager, 'pay_supplier', { purchase_id: ctx.pu1, amount: 3000, method: 'bank', idempotency_key: k })
      expect(p2.duplicate).toBe(true); expect(p1.payment_id).toBe(p2.payment_id)
      expect(Number((await q('select paid_amount from public.purchases where id=$1', [ctx.pu1]))[0].paid_amount)).toBe(5000)
      await failsWith(rpc(ids.manager, 'pay_supplier', { purchase_id: ctx.pu1, amount: 99999, idempotency_key: key() }), /OVERPAYMENT/)
      await failsWith(rpc(ids.cashier, 'pay_supplier', { purchase_id: ctx.pu1, amount: 1, idempotency_key: key() }), /NOT_AUTHORIZED/)
    })
    it('stock adjustments need a reason and never go negative; counts create a report first', async () => {
      await failsWith(rpc(ids.manager, 'adjust_stock', { variant_id: ctx.M, delta: -1, reason_type: 'damaged', reason: '' }), /reason is mandatory/)
      await failsWith(rpc(ids.manager, 'adjust_stock', { variant_id: ctx.M, delta: -999, reason_type: 'missing', reason: 'x' }), /INSUFFICIENT_STOCK/)
      await rpc(ids.manager, 'adjust_stock', { variant_id: ctx.M, delta: -1, reason_type: 'damaged', reason: 'torn' })
      const cid = await rpc(ids.manager, 'create_stock_count', { items: [{ variant_id: ctx.M, counted: 7 }] })
      expect((await q('select quantity from public.product_variants where id=$1', [ctx.M]))[0].quantity).toBe(9) // untouched
      await call(ids.manager, 'select public.apply_stock_count($1)', [cid])
      expect((await q('select quantity from public.product_variants where id=$1', [ctx.M]))[0].quantity).toBe(7)
      const mv = await q('select qty_before,qty_change,qty_after,reason_type from public.stock_movements where variant_id=$1 order by created_at', [ctx.M])
      expect(mv.every((m) => m.qty_before + m.qty_change === m.qty_after)).toBe(true)
    })
  })

  describe('sales', () => {
    beforeAll(async () => {
      ctx.cust = await rpc(ids.cashier, 'upsert_customer', { name: 'Rahim', phone: '01711000000' })
    })
    it('refuses a sale when no shift is open', async () => {
      await failsWith(rpc(ids.cashier, 'complete_sale', { idempotency_key: key(), items: [{ variant_id: ctx.S, quantity: 1 }], payments: [{ method: 'cash', amount: 1000 }] }), /NO_OPEN_SHIFT/)
    })
    it('opens a shift (only one at a time)', async () => {
      ctx.shift = (await call(ids.cashier, 'select public.open_shift(500) r'))[0].r
      await failsWith(call(ids.cashier2, 'select public.open_shift(0)'), /SHIFT_ALREADY_OPEN/)
    })
    it('split-payment sale: authoritative totals, stock, cost snapshot, loyalty, invoice number', async () => {
      const k = key()
      const sale = { idempotency_key: k, customer_id: ctx.cust, discount: { type: 'percent', value: 10 }, items: [{ variant_id: ctx.S, quantity: 2 }], payments: [{ method: 'bkash', amount: 800, reference: 'TX123' }, { method: 'cash', amount: 1000 }] }
      const r = await rpc(ids.cashier, 'complete_sale', sale)
      expect(r.invoice_no).toBe('INV-000001'); expect(Number(r.total)).toBe(1800); expect(r.duplicate).toBe(false); ctx.sale1 = r.sale_id
      const again = await rpc(ids.cashier, 'complete_sale', sale)
      expect(again.duplicate).toBe(true); expect(again.sale_id).toBe(r.sale_id)
      expect((await q('select count(*)::int c from public.sales'))[0].c).toBe(1)
      expect((await q('select quantity from public.product_variants where id=$1', [ctx.S]))[0].quantity).toBe(18)
      const cost = (await q('select unit_cost,cost_total from public.sale_item_costs'))[0]
      expect(Number(cost.unit_cost)).toBe(500); expect(Number(cost.cost_total)).toBe(1000)
      const c = (await q('select total_spent,loyalty_points,visit_count from public.customers where id=$1', [ctx.cust]))[0]
      expect([Number(c.total_spent), c.loyalty_points, c.visit_count]).toEqual([1800, 18, 1])
      const pays = await q('select method,amount from public.sale_payments order by method')
      expect(pays.map((p) => `${p.method}:${Number(p.amount)}`)).toEqual(['bkash:800', 'cash:1000'])
    })
    it('new purchases never rewrite historical sale costs', async () => {
      await rpc(ids.manager, 'receive_purchase', { supplier_id: ctx.sup, idempotency_key: key(), items: [{ variant_id: ctx.S, quantity: 10, unit_cost: 900 }] })
      expect(Number((await q('select unit_cost from public.sale_item_costs'))[0].unit_cost)).toBe(500)
    })
    it('computes change for cash overpayment', async () => {
      const r = await rpc(ids.cashier, 'complete_sale', { idempotency_key: key(), items: [{ variant_id: ctx.v2, quantity: 1 }], payments: [{ method: 'cash', amount: 1000 }] })
      expect(Number(r.total)).toBe(500); expect(Number(r.change)).toBe(500); ctx.sale2 = r.sale_id
    })
    it('rejects short payments, missing MFS references, overpaying by card, and bad carts', async () => {
      const base = { items: [{ variant_id: ctx.S, quantity: 1 }] }
      await failsWith(rpc(ids.cashier, 'complete_sale', { ...base, idempotency_key: key(), payments: [{ method: 'cash', amount: 100 }] }), /PAYMENT_SHORT/)
      await failsWith(rpc(ids.cashier, 'complete_sale', { ...base, idempotency_key: key(), payments: [{ method: 'nagad', amount: 1000 }] }), /reference required/)
      await failsWith(rpc(ids.cashier, 'complete_sale', { ...base, idempotency_key: key(), payments: [{ method: 'card', amount: 2000 }] }), /exceed/)
      await failsWith(rpc(ids.cashier, 'complete_sale', { items: [], idempotency_key: key(), payments: [] }), /empty/)
      await failsWith(rpc(ids.cashier, 'complete_sale', { ...base, idempotency_key: 'x', payments: [] }), /idempotency/)
    })
    it('enforces discount limits server-side and owner approval for below-cost sales', async () => {
      const mk = (d: unknown) => ({ idempotency_key: key(), items: [{ variant_id: ctx.S, quantity: 1 }], discount: d, payments: [{ method: 'cash', amount: 1000 }] })
      await failsWith(rpc(ids.cashier, 'complete_sale', mk({ type: 'percent', value: 10.5 })), /OWNER_APPROVAL_REQUIRED/)
      await failsWith(rpc(ids.cashier, 'complete_sale', mk({ type: 'percent', value: 101 })), /VALIDATION/)
      await failsWith(rpc(ids.cashier, 'complete_sale', mk({ type: 'amount', value: 5000 })), /VALIDATION/)
      await failsWith(rpc(ids.manager, 'complete_sale', mk({ type: 'percent', value: 25 })), /OWNER_APPROVAL_REQUIRED/)
      const ok = await rpc(ids.owner, 'complete_sale', mk({ type: 'percent', value: 60 })) // 400 < avg cost 700ish => owner may sell below cost
      expect(Number(ok.total)).toBe(400)
    })
    it('rolls back everything on failure (no sale, no stock change)', async () => {
      const before = (await q('select quantity from public.product_variants where id=$1', [ctx.M]))[0].quantity
      const salesBefore = (await q('select count(*)::int c from public.sales'))[0].c
      await failsWith(rpc(ids.cashier, 'complete_sale', { idempotency_key: key(), items: [{ variant_id: ctx.M, quantity: 1 }, { variant_id: ctx.v2, quantity: 999 }], payments: [{ method: 'cash', amount: 99999 }] }), /INSUFFICIENT_STOCK/)
      expect((await q('select quantity from public.product_variants where id=$1', [ctx.M]))[0].quantity).toBe(before)
      expect((await q('select count(*)::int c from public.sales'))[0].c).toBe(salesBefore)
    })
    it('two cashiers selling the last unit: exactly one succeeds', async () => {
      const pid = (await rpc(ids.manager, 'create_product', { prefix: 'LU', name: 'Last unit', selling_price: 300 })).product_id
      const vid = (await q('select id from public.product_variants where product_id=$1', [pid]))[0].id
      await rpc(ids.manager, 'receive_purchase', { supplier_id: ctx.sup, idempotency_key: key(), items: [{ variant_id: vid, quantity: 1, unit_cost: 100 }] })
      const attempt = (u: string) => rpc(u, 'complete_sale', { idempotency_key: key(), items: [{ variant_id: vid, quantity: 1 }], payments: [{ method: 'cash', amount: 300 }] })
      const res = await Promise.allSettled([attempt(ids.cashier), attempt(ids.cashier2)])
      expect(res.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
      expect((await q('select quantity from public.product_variants where id=$1', [vid]))[0].quantity).toBe(0)
    })
    it('parallel identical requests create one sale', async () => {
      const payload = { idempotency_key: key(), items: [{ variant_id: ctx.v2, quantity: 1 }], payments: [{ method: 'cash', amount: 500 }] }
      const before = (await q('select count(*)::int c from public.sales'))[0].c
      const res = await Promise.allSettled([rpc(ids.cashier, 'complete_sale', payload), rpc(ids.cashier, 'complete_sale', payload), rpc(ids.cashier, 'complete_sale', payload)])
      expect(res.filter((r) => r.status === 'rejected').map((r: any) => r.reason.message)).toEqual([])
      expect((await q('select count(*)::int c from public.sales'))[0].c).toBe(before + 1)
    })
    it('archived products cannot be sold, but history stays', async () => {
      await call(ids.manager, 'select public.set_product_status($1,$2)', [ctx.p2, 'archived'])
      await failsWith(rpc(ids.cashier, 'complete_sale', { idempotency_key: key(), items: [{ variant_id: ctx.v2, quantity: 1 }], payments: [{ method: 'cash', amount: 500 }] }), /archived/)
      expect((await q('select count(*)::int c from public.sale_items where product_id=$1', [ctx.p2]))[0].c).toBeGreaterThan(0)
      await call(ids.manager, 'select public.set_product_status($1,$2)', [ctx.p2, 'active'])
    })
    it('receipt data carries no cost or profit fields', async () => {
      const r = JSON.stringify((await call(ids.cashier, 'select public.sale_receipt($1) r', [ctx.sale1]))[0].r)
      expect(r).not.toMatch(/cost|profit/i)
      expect(await call(ids.cashier, 'select public.mark_printed($1) c', [ctx.sale1])).toEqual([{ c: 1 }])
    })
    it('completed sales are immutable and cannot be deleted', async () => {
      await expect(q('delete from public.sales')).rejects.toThrow(/IMMUTABLE_RECORD/)
      await expect(q('update public.sales set total=1')).rejects.toThrow(/IMMUTABLE_RECORD/)
      await expect(q('update public.sale_items set unit_price=1')).rejects.toThrow(/IMMUTABLE_RECORD/)
      await expect(q('delete from public.sale_item_costs')).rejects.toThrow(/IMMUTABLE_RECORD/)
    })
  })

  describe('returns and exchanges', () => {
    it('cashier cannot process returns', async () => {
      await failsWith(rpc(ids.cashier, 'process_return', { sale_id: ctx.sale1, idempotency_key: key(), items: [] }), /NOT_AUTHORIZED/)
    })
    it('partial return: proportional discounted refund, restock, customer + loyalty reversal', async () => {
      const si = (await q('select id from public.sale_items where sale_id=$1', [ctx.sale1]))[0].id; ctx.si1 = si
      const k = key()
      const p = { sale_id: ctx.sale1, idempotency_key: k, refund_method: 'cash', items: [{ sale_item_id: si, quantity: 1, resellable: true }] }
      const r = await rpc(ids.manager, 'process_return', p)
      expect(Number(r.refund_amount)).toBe(900)
      const dup = await rpc(ids.manager, 'process_return', p)
      expect(dup.duplicate).toBe(true)
      expect((await q('select count(*)::int c from public.returns'))[0].c).toBe(1)
      const c = (await q('select total_spent,loyalty_points from public.customers where id=$1', [ctx.cust]))[0]
      expect([Number(c.total_spent), c.loyalty_points]).toEqual([900, 9])
      expect((await q('select quantity from public.product_variants where id=$1', [ctx.S]))[0].quantity).toBe(28)
    })
    it('cannot return more than sold or refund twice', async () => {
      await failsWith(rpc(ids.manager, 'process_return', { sale_id: ctx.sale1, idempotency_key: key(), items: [{ sale_item_id: ctx.si1, quantity: 2 }] }), /RETURN_EXCEEDS_SOLD/)
      const r = await rpc(ids.manager, 'process_return', { sale_id: ctx.sale1, idempotency_key: key(), refund_method: 'bkash', items: [{ sale_item_id: ctx.si1, quantity: 1, resellable: false }] })
      expect(Number(r.refund_amount)).toBe(900)
      await failsWith(rpc(ids.manager, 'process_return', { sale_id: ctx.sale1, idempotency_key: key(), items: [{ sale_item_id: ctx.si1, quantity: 1 }] }), /RETURN_EXCEEDS_SOLD/)
      const si = (await q('select returned_qty,refunded_amount from public.sale_items where id=$1', [ctx.si1]))[0]
      expect([si.returned_qty, Number(si.refunded_amount)]).toEqual([2, 1800])
    })
    it('damaged return is not restocked; historical sale cost is unchanged', async () => {
      expect(Number((await q('select cost_total from public.sale_item_costs where sale_item_id=$1', [ctx.si1]))[0].cost_total)).toBe(1000)
      const ret = await q("select resellable from public.return_items order by resellable")
      expect(ret.map((x) => x.resellable)).toEqual([false, true])
    })
    it('size exchange with price difference uses credit and records the new sale', async () => {
      const si2 = (await q('select id from public.sale_items where sale_id=$1', [ctx.sale2]))[0].id // 1 x v2 @500
      const r = await rpc(ids.manager, 'process_return', { sale_id: ctx.sale2, idempotency_key: key(), refund_method: 'cash', items: [{ sale_item_id: si2, quantity: 1, resellable: true }],
        exchange_items: [{ variant_id: ctx.M, quantity: 1 }], payments: [{ method: 'cash', amount: 500 }] })
      expect(Number(r.refund_amount)).toBe(500); expect(Number(r.cash_refund)).toBe(0); expect(r.exchange_sale_id).toBeTruthy()
      const ex = (await q('select total,exchange_credit from public.sales where id=$1', [r.exchange_sale_id]))[0]
      expect([Number(ex.total), Number(ex.exchange_credit)]).toEqual([1000, 500])
    })
  })

  describe('shifts, expenses and reports', () => {
    it('expenses: manager/owner only, duplicate requests applied once', async () => {
      const k = key()
      const e1 = await rpc(ids.manager, 'add_expense', { idempotency_key: k, description: 'Packaging', amount: 120, method: 'cash' })
      const e2 = await rpc(ids.manager, 'add_expense', { idempotency_key: k, description: 'Packaging', amount: 120, method: 'cash' })
      expect(e1).toBe(e2)
      await failsWith(rpc(ids.cashier, 'add_expense', { idempotency_key: key(), description: 'x', amount: 1 }), /NOT_AUTHORIZED/)
      await call(ids.owner, "select public.update_settings('{\"expense_approval_threshold\":1000}')")
      await failsWith(rpc(ids.manager, 'add_expense', { idempotency_key: key(), description: 'Rent', amount: 5000, method: 'bank' }), /OWNER_APPROVAL_REQUIRED/)
      await rpc(ids.owner, 'add_expense', { idempotency_key: key(), description: 'Rent', amount: 5000, method: 'bank' })
    })
    it('shift reconciliation: expected cash and shortage; closed shifts are immutable', async () => {
      const s = (await call(ids.cashier, 'select public.shift_summary($1) r', [ctx.shift]))[0].r
      expect(Number(s.expected_cash)).toBeGreaterThan(0)
      const exp = Number(s.expected_cash)
      const r = (await call(ids.cashier, 'select public.close_shift($1,$2,$3,null) r', [ctx.shift, exp - 10, 'short']))[0].r
      expect(Number(r.difference)).toBe(-10)
      await failsWith(call(ids.cashier, 'select public.close_shift($1,$2,$3,null)', [ctx.shift, 0, 'again']), /SHIFT_CLOSED/)
      await expect(q("update public.shifts set counted_cash=1 where id=$1", [ctx.shift])).rejects.toThrow(/SHIFT_CLOSED/)
    })
    it('financial summary is correct (COGS follows units sold, refunds reduce revenue)', async () => {
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date())
      const from = '2000-01-01'
      const s = (await call(ids.owner, 'select public.report_summary($1,$2) r', [from, today]))[0].r
      const n = (k: string) => Number(s[k])
      expect([n('gross_sales'), n('discounts'), n('refunds'), n('net_revenue')]).toEqual([5300, 800, 2300, 2200])
      expect(n('net_revenue')).toBe(n('gross_sales') - n('discounts') - n('refunds'))
      expect(n('cogs')).toBeCloseTo(1842.86, 2)
      expect(n('gross_profit')).toBeCloseTo(357.14, 2)
      expect(n('operating_expenses')).toBe(5120)
      expect(n('operating_profit')).toBeCloseTo(-4762.86, 2)
      expect(n('inventory_valuation')).toBeGreaterThan(0)
    })
    it('cashier cannot reach reports, cost data or intelligence', async () => {
      for (const fn of ['report_summary($1,$1)', 'report_series($1,$1)', 'report_breakdowns($1,$1)']) await failsWith(call(ids.cashier, `select public.${fn}`, ['2020-01-01']), /NOT_AUTHORIZED/)
      await failsWith(call(ids.cashier, 'select public.inventory_intelligence()'), /NOT_AUTHORIZED/)
      await failsWith(call(ids.cashier, 'select public.product_history($1)', [ctx.p1]), /NOT_AUTHORIZED/)
      const rows = (await call(ids.cashier, 'select public.sales_export($1,$2) r', ['2000-01-01', '2100-01-01']))[0].r
      expect(JSON.stringify(rows)).not.toMatch(/cost|profit/i)
    })
    it('inventory intelligence explains restock suggestions', async () => {
      const rows = (await call(ids.manager, 'select public.inventory_intelligence() r'))[0].r
      expect(Array.isArray(rows)).toBe(true)
      const withReason = rows.filter((r: any) => r.restock_qty > 0)
      for (const r of withReason) expect(r.restock_reason).toMatch(/Sold/)
    })
    it('product history exposes cost trail to managers', async () => {
      const h = (await call(ids.manager, 'select public.product_history($1) r', [ctx.p1]))[0].r
      expect(h.cost_history.length).toBeGreaterThan(1); expect(h.purchases.length).toBeGreaterThan(1)
    })
  })

  describe('tax, loyalty redemption and mid-session deactivation', () => {
    it('adds configured tax (exclusive) and earns points', async () => {
      ctx.shift2 = (await call(ids.cashier2, 'select public.open_shift(0) r'))[0].r
      await call(ids.owner, "select public.update_settings('{\"tax_enabled\":true,\"tax_rate\":5}')")
      const r = await rpc(ids.cashier2, 'complete_sale', { idempotency_key: key(), customer_id: ctx.cust, items: [{ variant_id: ctx.M, quantity: 1 }], payments: [{ method: 'cash', amount: 1100 }] })
      expect([Number(r.total), Number(r.change)]).toEqual([1050, 50])
      expect((await q('select loyalty_points from public.customers where id=$1', [ctx.cust]))[0].loyalty_points).toBe(10)
    })
    it('redeems points server-side, validates balance, rounds tax correctly', async () => {
      await failsWith(rpc(ids.cashier2, 'complete_sale', { idempotency_key: key(), customer_id: ctx.cust, loyalty_redeem: 999, items: [{ variant_id: ctx.M, quantity: 1 }], payments: [{ method: 'cash', amount: 2000 }] }), /not enough loyalty/)
      const r = await rpc(ids.cashier2, 'complete_sale', { idempotency_key: key(), customer_id: ctx.cust, loyalty_redeem: 5, items: [{ variant_id: ctx.M, quantity: 1 }], payments: [{ method: 'cash', amount: 1045 }] })
      expect(Number(r.total)).toBe(1044.75); expect(Number(r.change)).toBe(0.25)
      expect((await q('select loyalty_points from public.customers where id=$1', [ctx.cust]))[0].loyalty_points).toBe(10 - 5 + 10)
      await call(ids.owner, "select public.update_settings('{\"tax_enabled\":false}')")
    })
    it('a deactivated user loses access immediately, even mid-session', async () => {
      await call(ids.owner, 'select public.set_staff($1,$2,false)', [ids.cashier2, 'cashier'])
      await failsWith(rpc(ids.cashier2, 'complete_sale', { idempotency_key: key(), items: [{ variant_id: ctx.M, quantity: 1 }], payments: [{ method: 'cash', amount: 5000 }] }), /NOT_AUTHORIZED/)
      expect(await call(ids.cashier2, 'select * from public.products')).toHaveLength(0)
    })
  })

  describe('owner PIN override, variants, rate limits, attachments', () => {
    it('stores the PIN hashed and only the owner can set it', async () => {
      await failsWith(call(ids.manager, "select public.set_approval_pin('1234')"), /NOT_AUTHORIZED/)
      await failsWith(call(ids.owner, "select public.set_approval_pin('12')"), /PIN must be/)
      await call(ids.owner, "select public.set_approval_pin('4321')")
      const h = (await q('select pin_hash from public.approval_pins'))[0].pin_hash
      expect(h).not.toContain('4321'); expect(await call(ids.owner, 'select count(*)::int c from public.audit_log where action=$1', ['settings.approval_pin'])).toEqual([{ c: 1 }])
      await expect(call(ids.cashier, 'select * from public.approval_pins')).rejects.toThrow(/permission denied/)
    })
    it('a correct PIN lets a cashier complete an over-limit sale; a wrong PIN is refused, counted and locks out', async () => {
      const pid = (await rpc(ids.manager, 'create_product', { prefix: 'PN', name: 'Pin item', selling_price: 1000 })).product_id
      const vid = (await q('select id from public.product_variants where product_id=$1', [pid]))[0].id
      await rpc(ids.manager, 'receive_purchase', { supplier_id: ctx.sup, idempotency_key: key(), items: [{ variant_id: vid, quantity: 20, unit_cost: 100 }] })
      await call(ids.owner, "select public.set_staff($1,'cashier',true)", [ids.cashier2])
      await call(ids.cashier, 'select public.open_shift(0)').catch(() => {})
      const sale = (extra: object) => ({ idempotency_key: key(), items: [{ variant_id: vid, quantity: 1 }], discount: { type: 'percent', value: 50 }, payments: [{ method: 'cash', amount: 1000 }], ...extra })
      await failsWith(rpc(ids.cashier, 'complete_sale', sale({})), /OWNER_APPROVAL_REQUIRED/)
      const ok = await rpc(ids.cashier, 'complete_sale', sale({ approval_pin: '4321' }))
      expect(Number(ok.total)).toBe(500)
      expect((await call(ids.owner, "select count(*)::int c from public.audit_log where action='sale.owner_override'"))[0].c).toBe(1)
      for (let i = 0; i < 5; i++) { const r = await rpc(ids.cashier, 'complete_sale', sale({ approval_pin: '0000' })); expect(r.error).toBe('OWNER_APPROVAL_REQUIRED') }
      await failsWith(rpc(ids.cashier, 'complete_sale', sale({ approval_pin: '4321' })), /RATE_LIMITED/)
      await q("delete from public.ai_requests where kind='pinfail'") // reset lockout for later tests
    })
    it('manager edits variant colour/price/sku; price override is used at the till', async () => {
      await call(ids.manager, 'select public.update_variant($1,$2::jsonb)', [ctx.M, JSON.stringify({ colour: 'Red', price_override: '1200', sku: 'SKU-M' })])
      const v = (await q('select colour,price_override,sku from public.product_variants where id=$1', [ctx.M]))[0]
      expect([v.colour, Number(v.price_override), v.sku]).toEqual(['Red', 1200, 'SKU-M'])
      await failsWith(call(ids.cashier, 'select public.update_variant($1,$2::jsonb)', [ctx.M, '{}']), /NOT_AUTHORIZED/)
      await call(ids.manager, 'select public.update_variant($1,$2::jsonb)', [ctx.M, JSON.stringify({ price_override: '' })])
    })
    it('subcategories and expense attachment paths are stored', async () => {
      const parent = await call(ids.manager, "select public.upsert_category(null,'Men',null) r"); const child = await call(ids.manager, 'select public.upsert_category(null,$1,$2) r', ['Panjabi', parent[0].r])
      expect(child[0].r).toBeTruthy()
      const id = await rpc(ids.owner, 'add_expense', { idempotency_key: key(), description: 'Bag', amount: 50, method: 'bank', attachment_path: 'x/receipt.png' })
      expect((await q('select attachment_path from public.expenses where id=$1', [id]))[0].attachment_path).toBe('x/receipt.png')
    })
    it('report breakdowns include valuation and stock movement', async () => {
      const b = (await call(ids.manager, 'select public.report_breakdowns($1,$2) r', ['2000-01-01', '2100-01-01']))[0].r
      expect(b.valuation_by_category.length).toBeGreaterThan(0); expect(b.movements_by_day.length).toBeGreaterThan(0)
    })
    it('sale endpoint is rate limited per user', async () => {
      await q("insert into public.ai_requests(user_id,kind) select $1,'sale' from generate_series(1,120)", [ids.cashier])
      await failsWith(rpc(ids.cashier, 'complete_sale', { idempotency_key: key(), items: [{ variant_id: ctx.M, quantity: 1 }], payments: [{ method: 'cash', amount: 5000 }] }), /RATE_LIMITED/)
    })
  })

  describe('audit and AI rate limit', () => {
    it('audit log is system-written, owner-readable and immutable', async () => {
      expect((await call(ids.owner, 'select count(*)::int c from public.audit_log'))[0].c).toBeGreaterThan(5)
      expect(await call(ids.manager, 'select * from public.audit_log')).toHaveLength(0)
      await expect(q("update public.audit_log set action='x'")).rejects.toThrow(/IMMUTABLE_RECORD/)
      await expect(q('delete from public.audit_log')).rejects.toThrow(/IMMUTABLE_RECORD/)
      await expect(call(ids.owner, "insert into public.audit_log(action) values ('forged')")).rejects.toThrow(/permission denied/)
    })
    it('AI endpoint rate limit is enforced and cashiers are refused', async () => {
      await failsWith(call(ids.cashier, 'select public.ai_rate_check(2)'), /NOT_AUTHORIZED/)
      await call(ids.manager, 'select public.ai_rate_check(2)'); await call(ids.manager, 'select public.ai_rate_check(2)')
      await failsWith(call(ids.manager, 'select public.ai_rate_check(2)'), /RATE_LIMITED/)
    })
  })
})
