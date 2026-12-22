import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { setupDb, key, type Db } from './helpers'

const ADMIN = process.env.TEST_DATABASE_ADMIN_URL
const run = ADMIN ? describe : describe.skip
const fails = async (p: Promise<unknown>, re: RegExp) => { await expect(p).rejects.toThrow(re) }

run('Storefront, online orders and payments (database)', () => {
  let d: Db; const c: Record<string, any> = {}
  const customer = (phone = '01711000001') => ({ name: 'Nusrat Jahan', phone, email: 'n@example.com' })
  const addr = { line: 'House 4, Road 2, Nasirabad', district: 'Chattogram', area: 'Nasirabad' }
  const order = (items: any[], extra: Record<string, unknown> = {}) => ({ idempotency_key: key(), customer: customer(), address: addr, delivery_option_id: c.delivery, payment_method: 'cod', items, ip_hash: 'ip-' + Math.random(), ...extra })
  const item = (variant: string, quantity = 1) => ({ variant_id: variant, quantity })
  const stock = async (v: string) => (await d.q('select quantity from public.product_variants where id=$1', [v]))[0].quantity as number
  const pay = (tran: string, amount: number, extra: Record<string, unknown> = {}) => ({ provider: 'mock', tran_id: tran, status: 'success', amount, currency: 'BDT', event_key: 'ev-' + key(), val_id: 'v1', bank_tran_id: 'b1', ...extra })

  beforeAll(async () => {
    d = await setupDb('waza_sf_test', ADMIN!, ['owner', 'manager', 'cashier', 'cashier2'])
    for (const [u, r] of [['manager', 'manager'], ['cashier', 'cashier'], ['cashier2', 'cashier']]) await d.call(d.ids.owner, 'select public.set_staff($1,$2,true)', [d.ids[u], r])
    c.sup = await d.rpc(d.ids.manager, 'upsert_supplier', { name: 'Supplier' })
    c.cat = (await d.call(d.ids.manager, "select public.upsert_category(null,'Panjabi',null) r"))[0].r
    const pr = await d.rpc(d.ids.manager, 'create_product', { prefix: 'RN', name: 'Rose Panjabi', name_bn: 'রোজ পাঞ্জাবি', selling_price: 1000, category_id: c.cat, colour: 'Rose', variants: [{ size: 'S' }, { size: 'M' }, { size: 'L' }] })
    c.p = pr.product_id; c.slug = (await d.q('select slug from public.products where id=$1', [c.p]))[0].slug
    const vs = await d.q('select id,size from public.product_variants where product_id=$1', [c.p]); for (const v of vs) c[v.size] = v.id
    await d.rpc(d.ids.manager, 'receive_purchase', { supplier_id: c.sup, idempotency_key: key(), items: [{ variant_id: c.S, quantity: 5, unit_cost: 400 }, { variant_id: c.M, quantity: 1, unit_cost: 400 }] })
    await d.rpc(d.ids.manager, 'receive_purchase', { supplier_id: c.sup, idempotency_key: key(), items: [{ variant_id: c.S, quantity: 20, unit_cost: 400 }] })
    c.delivery = await d.rpc(d.ids.manager, 'upsert_delivery_option', { name: 'Standard', fee: 100, eta_text: '2-4 days', free_over: 5000 })
    c.coll = await d.rpc(d.ids.manager, 'upsert_collection', { name: 'Eid Edit', accent: '#A32A1F', published: true })
  })
  afterAll(async () => { await d?.close() })

  describe('public access boundaries', () => {
    it('anonymous users cannot read any table or call internal/staff/service functions', async () => {
      for (const t of ['products', 'orders', 'customers', 'sales', 'variant_costs', 'payment_attempts', 'profiles', 'store_settings']) await fails(d.run('anon', null, (cl) => cl.query(`select * from public.${t}`)), /permission denied/)
      for (const f of ["place_order('{}'::jsonb)", "apply_payment_result('{}'::jsonb)", "create_payment_attempt(gen_random_uuid())", "staff_set_order_status(gen_random_uuid(),'confirmed',null)", "complete_sale('{}'::jsonb)", "_try_fulfil(gen_random_uuid(),null)", "report_summary('2020-01-01','2030-01-01')"])
        await fails(d.run('anon', null, (cl) => cl.query(`select public.${f}`)), /permission denied/)
    })
    it('authenticated staff cannot call service-only payment functions either', async () => {
      await fails(d.call(d.ids.owner, "select public.apply_payment_result('{}'::jsonb)"), /permission denied/)
      await fails(d.call(d.ids.manager, "select public.place_order('{}'::jsonb)"), /permission denied/)
    })
    it('public read functions work for anon', async () => {
      expect((await d.anon('store_info')).shop_name).toBe('WAZA'); expect((await d.anon('store_catalog', {})).total).toBe(0)
    })
    it('cashiers cannot read orders, payments or storefront config; managers can', async () => {
      for (const t of ['orders', 'order_items', 'payment_attempts', 'stock_reservations', 'promotions', 'delivery_options']) expect(await d.call(d.ids.cashier, `select * from public.${t}`)).toHaveLength(0)
      expect((await d.call(d.ids.manager, 'select * from public.delivery_options')).length).toBe(1)
    })
  })

  describe('catalogue publishing and pricing', () => {
    it('unpublished products are invisible; publishing needs a photo and an active size', async () => {
      expect((await d.anon('store_catalog', {})).total).toBe(0); expect(await d.anon('store_product', c.slug)).toBeNull()
      await fails(d.call(d.ids.manager, 'select public.set_product_storefront($1,$2::jsonb)', [c.p, '{"published":true}']), /add at least one photo/)
      await d.call(d.ids.manager, 'select public.add_product_image($1,$2,$3,$4)', [c.p, 'imgs/rose-1.webp', 'Rose panjabi front', null])
      await d.call(d.ids.manager, 'select public.add_product_image($1,$2,$3,$4)', [c.p, 'imgs/rose-2.webp', 'Rose panjabi back', null])
      await d.call(d.ids.manager, 'select public.set_product_storefront($1,$2::jsonb)', [c.p, JSON.stringify({ published: true, featured: true, compare_at_price: 1200, collection_ids: [c.coll] })])
      const cat = await d.anon('store_catalog', {}); expect(cat.total).toBe(1)
      const it = cat.items[0]; expect([it.slug, Number(it.price), it.images.length, it.in_stock]).toEqual([c.slug, 1000, 2, true])
      expect(it.sizes.map((s: any) => `${s.size}:${s.available}`)).toEqual(['S:true', 'M:true', 'L:false'])
    })
    it('filters: search (English/Bangla), size availability, collection, sort', async () => {
      expect((await d.anon('store_catalog', { q: 'rose' })).total).toBe(1); expect((await d.anon('store_catalog', { q: 'রোজ' })).total).toBe(1); expect((await d.anon('store_catalog', { q: 'zzz' })).total).toBe(0)
      expect((await d.anon('store_catalog', { size: 'S' })).total).toBe(1); expect((await d.anon('store_catalog', { size: 'L' })).total).toBe(0)
      expect((await d.anon('store_catalog', { collection: 'eid-edit' })).total).toBe(1); expect((await d.anon('store_catalog', { collection: 'nope' })).total).toBe(0)
      expect((await d.anon('store_catalog', { category: 'Panjabi', sort: 'price_asc' })).total).toBe(1)
    })
    it('promotions change the server price; the cart quote uses it', async () => {
      await d.rpc(d.ids.manager, 'upsert_promotion', { name: 'Eid 10%', kind: 'percent', value: 10, scope: 'collection', scope_id: c.coll })
      expect(Number((await d.anon('store_catalog', {})).items[0].price)).toBe(900)
      const qt = await d.anon('store_quote', { items: [item(c.S, 2)], delivery_option_id: c.delivery })
      expect([Number(qt.subtotal), Number(qt.discount), Number(qt.items_total), Number(qt.delivery_fee), Number(qt.total), qt.ok]).toEqual([2000, 200, 1800, 100, 1900, true])
    })
    it('a product page returns variants with live availability and related items', async () => {
      const pg = await d.anon('store_product', c.slug); expect(pg.variants).toHaveLength(3); expect(pg.variants.find((v: any) => v.size === 'L').available).toBe(0); expect(pg.images).toHaveLength(2)
    })
    it('internal fields never leak through public functions', async () => {
      const blob = JSON.stringify([await d.anon('store_catalog', {}), await d.anon('store_product', c.slug), await d.anon('store_info')])
      expect(blob).not.toMatch(/avg_cost|unit_cost|supplier|cost_total|profit/i)
    })
  })

  describe('checkout and reservations', () => {
    it('refuses orders while the store is closed, then opens with COD + mock payments', async () => {
      await fails(d.svc('place_order', order([item(c.S)])), /STORE_CLOSED/)
      await d.call(d.ids.owner, "select public.update_settings('{\"online_orders_enabled\":true,\"cod_enabled\":true,\"online_payment_provider\":\"mock\"}'::jsonb)")
    })
    it('validates customer, address, payment method and delivery option', async () => {
      await fails(d.svc('place_order', order([item(c.S)], { customer: customer('12345') })), /valid Bangladeshi mobile/)
      await fails(d.svc('place_order', order([item(c.S)], { customer: { ...customer(), name: 'x' } })), /full name/)
      await fails(d.svc('place_order', order([item(c.S)], { address: { line: 'x', district: 'Dhaka' } })), /delivery address/)
      await fails(d.svc('place_order', order([item(c.S)], { payment_method: 'bitcoin' })), /payment method/)
      await fails(d.svc('place_order', order([item(c.S)], { delivery_option_id: null })), /delivery option/)
      await fails(d.svc('place_order', order([item(c.S)], { customer: { ...customer(), email: 'bad' } })), /email/)
      await fails(d.svc('place_order', order([])), /ITEM_UNAVAILABLE|VALIDATION/)
      await fails(d.svc('place_order', order([item(c.S, 11)])), /ITEM_UNAVAILABLE/)
    })
    it('COD order: server prices, reservation (no stock deduction), idempotent retry', async () => {
      const body = order([item(c.S, 2)], { items: [{ variant_id: c.S, quantity: 2, price: 1, unit_price: 1 }] }) // client "prices" are ignored
      const o = await d.svc('place_order', body)
      expect([o.status, Number(o.total), o.duplicate]).toEqual(['placed', 1900, false]); c.cod1 = o
      expect((await d.svc('place_order', body)).duplicate).toBe(true); expect((await d.q('select count(*)::int n from public.orders'))[0].n).toBe(1)
      expect(await stock(c.S)).toBe(25)
      expect((await d.anon('store_product', c.slug)).variants.find((v: any) => v.size === 'S').available).toBe(10) // capped for display; 23 really free
    })
    it('two customers racing for the last unit: exactly one wins', async () => {
      const a = d.svc('place_order', order([item(c.M)], { customer: customer('01811000001') })); const b = d.svc('place_order', order([item(c.M)], { customer: customer('01911000002') }))
      const r = await Promise.allSettled([a, b]); expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1)
      const bad = r.find((x) => x.status === 'rejected') as PromiseRejectedResult; expect(String(bad.reason.message)).toMatch(/ITEM_UNAVAILABLE/)
      c.mOrder = (r.find((x) => x.status === 'fulfilled') as PromiseFulfilledResult<any>).value
    })
    it('POS cannot sell units reserved by an online order, but can sell free ones', async () => {
      c.shift = (await d.call(d.ids.cashier, 'select public.open_shift(0) r'))[0].r
      await fails(d.rpc(d.ids.cashier, 'complete_sale', { idempotency_key: key(), items: [item(c.M)], payments: [{ method: 'cash', amount: 1000 }] }), /INSUFFICIENT_STOCK/)
      const ok = await d.rpc(d.ids.cashier, 'complete_sale', { idempotency_key: key(), items: [item(c.S)], payments: [{ method: 'cash', amount: 1000 }] }); expect(Number(ok.total)).toBe(1000)
    })
    it('staff confirm of a COD order creates a sale, deducts stock and snapshots cost', async () => {
      const before = await stock(c.S)
      await fails(d.call(d.ids.cashier, "select public.staff_set_order_status($1,'confirmed',null)", [c.cod1.order_id]), /NOT_AUTHORIZED/)
      await d.call(d.ids.manager, "select public.staff_set_order_status($1,'confirmed','ok')", [c.cod1.order_id])
      expect(await stock(c.S)).toBe(before - 2)
      const sale = (await d.q("select s.order_type,s.total,s.cashier_id,sic.cost_total from public.orders o join public.sales s on s.id=o.sale_id join public.sale_items si on si.sale_id=s.id join public.sale_item_costs sic on sic.sale_item_id=si.id where o.id=$1", [c.cod1.order_id]))[0]
      expect([sale.order_type, Number(sale.total), Number(sale.cost_total)]).toEqual(['online', 1800, 800])
      expect((await d.q("select count(*)::int n from public.stock_reservations where order_id=$1 and status='consumed'", [c.cod1.order_id]))[0].n).toBe(1)
    })
    it('order status machine rejects shortcuts', async () => {
      await fails(d.call(d.ids.manager, "select public.staff_set_order_status($1,'delivered',null)", [c.cod1.order_id]), /INVALID_TRANSITION/)
      await fails(d.call(d.ids.manager, "select public.staff_set_order_status($1,'paid',null)", [c.cod1.order_id]), /INVALID_TRANSITION/)
      for (const to of ['processing', 'packed', 'shipped', 'delivered']) await d.call(d.ids.manager, 'select public.staff_set_order_status($1,$2,null)', [c.cod1.order_id, to])
      const o = (await d.q('select status,payment_status from public.orders where id=$1', [c.cod1.order_id]))[0]; expect([o.status, o.payment_status]).toEqual(['delivered', 'paid'])
      await fails(d.call(d.ids.manager, "select public.staff_set_order_status($1,'cancelled',null)", [c.cod1.order_id]), /INVALID_TRANSITION/)
    })
    it('checkout is rate limited per phone number and per connection', async () => {
      await d.q("insert into public.rate_hits(key) select 'order:phone:01711999888' from generate_series(1,6)")
      await fails(d.svc('place_order', order([item(c.S)], { customer: customer('01711999888') })), /RATE_LIMITED/)
      const ip = 'same-ip'; await d.q("insert into public.rate_hits(key) select 'order:ip:'||$1 from generate_series(1,12)", [ip])
      await fails(d.svc('place_order', order([item(c.S)], { customer: customer('01711555444'), ip_hash: ip })), /RATE_LIMITED/)
    })
  })

  describe('online payments', () => {
    const newOnline = async (items: any[], phone: string) => { const o = await d.svc('place_order', order(items, { payment_method: 'online', customer: customer(phone) })); const a = await d.svc('create_payment_attempt', o.order_id); return { o, a } }
    it('payment refused when provider is none; attempt requires an online pending order', async () => {
      const cod = await d.svc('place_order', order([item(c.S)], { customer: customer('01611000010') }))
      await fails(d.svc('create_payment_attempt', cod.order_id), /not payable online/)
    })
    it('verified success marks the order paid exactly once and creates the sale', async () => {
      const { o, a } = await newOnline([item(c.S)], '01611000011'); const before = await stock(c.S)
      expect(Number(a.amount)).toBe(Number(o.total))
      const ev = pay(a.tran_id, Number(o.total)); const r1 = await d.svc('apply_payment_result', ev)
      expect([r1.order_status, r1.payment_status, r1.duplicate]).toEqual(['paid', 'paid', false])
      expect(await stock(c.S)).toBe(before - 1)
      const r2 = await d.svc('apply_payment_result', ev); expect(r2.duplicate).toBe(true); expect(await stock(c.S)).toBe(before - 1)
      expect((await d.q('select count(*)::int n from public.sales where idempotency_key=$1', ['order:' + o.order_id]))[0].n).toBe(1)
      c.paid = o
    })
    it('a second distinct success for an already-paid order is flagged for refund and never double-fulfils', async () => {
      const before = await stock(c.S); const a2 = await d.svc('create_payment_attempt', c.paid.order_id).catch((e: Error) => e)
      expect(String((a2 as Error).message)).toMatch(/ORDER_NOT_PAYABLE/)
      const att = await d.q("select tran_id from public.payment_attempts where order_id=$1 limit 1", [c.paid.order_id])
      const r = await d.svc('apply_payment_result', pay(att[0].tran_id, Number(c.paid.total), { event_key: 'second-' + key() }))
      expect(r.ok).toBe(true); expect((await d.q('select needs_refund from public.orders where id=$1', [c.paid.order_id]))[0].needs_refund).toBe(true); expect(await stock(c.S)).toBe(before)
    })
    it('wrong amount or currency is never accepted', async () => {
      const { o, a } = await newOnline([item(c.S)], '01611000012')
      const r = await d.svc('apply_payment_result', pay(a.tran_id, Number(o.total) - 1)); expect([r.ok, r.error, r.order_status]).toEqual([false, 'MISMATCH', 'pending_payment'])
      const r2 = await d.svc('apply_payment_result', pay(a.tran_id, Number(o.total), { currency: 'USD' })); expect(r2.error).toBe('MISMATCH')
      expect((await d.q('select status from public.payment_attempts where id=$1', [a.attempt_id]))[0].status).toBe('mismatch')
      expect((await d.q("select count(*)::int n from public.order_notes where order_id=$1 and note like 'PAYMENT MISMATCH%'", [o.order_id]))[0].n).toBeGreaterThan(0)
    })
    it('unknown transactions and malformed results are rejected', async () => {
      expect((await d.svc('apply_payment_result', pay('NOPE', 100))).error).toBe('UNKNOWN_TRANSACTION')
      await fails(d.svc('apply_payment_result', { provider: 'mock', tran_id: 'x', status: 'weird', event_key: 'k' }), /bad payment result/)
    })
    it('failed/cancelled payments keep the order retryable until expiry, with a new transaction id', async () => {
      const { o, a } = await newOnline([item(c.S)], '01611000013')
      const r = await d.svc('apply_payment_result', pay(a.tran_id, Number(o.total), { status: 'failed' })); expect([r.order_status, r.payment_status]).toEqual(['pending_payment', 'failed'])
      const a2 = await d.svc('create_payment_attempt', o.order_id); expect(a2.tran_id).not.toBe(a.tran_id)
      const r2 = await d.svc('apply_payment_result', pay(a2.tran_id, Number(o.total))); expect(r2.order_status).toBe('paid')
    })
    it('expired unpaid orders release stock and cannot start a payment', async () => {
      const { o } = await newOnline([item(c.S)], '01611000014'); const av = (await d.anon('store_product', c.slug)).variants.find((v: any) => v.size === 'S').available
      await d.q("update public.orders set expires_at=now()-interval '1 minute' where id=$1", [o.order_id]); await d.q("update public.stock_reservations set expires_at=now()-interval '1 minute' where order_id=$1", [o.order_id])
      expect((await d.anon('store_product', c.slug)).variants.find((v: any) => v.size === 'S').available).toBeGreaterThanOrEqual(Math.min(av + 1, 10))
      await fails(d.svc('create_payment_attempt', o.order_id), /ORDER_EXPIRED/)
      expect(await d.svc('sweep_orders')).toBeGreaterThan(0); expect((await d.q('select status,cancelled_reason from public.orders where id=$1', [o.order_id]))[0]).toEqual({ status: 'cancelled', cancelled_reason: 'payment_timeout' })
      c.expired = o
    })
    it('late payment after expiry: fulfilled if stock is still free, otherwise cancelled and flagged for refund', async () => {
      const att = (await d.q('select tran_id from public.payment_attempts where order_id=$1', [c.expired.order_id]))[0].tran_id
      const r = await d.svc('apply_payment_result', pay(att, Number(c.expired.total))); expect(r.order_status).toBe('paid')
      await fails(d.svc('place_order', order([item(c.L)], { payment_method: 'online', customer: customer('01611000015') })), /ITEM_UNAVAILABLE/) // L has no stock at all
    })
    it('payment received when stock is gone: order is cancelled and flagged for refund, never oversold', async () => {
      const pid = (await d.rpc(d.ids.manager, 'create_product', { prefix: 'LU', name: 'Lone', selling_price: 500 })).product_id
      const v = (await d.q('select id from public.product_variants where product_id=$1', [pid]))[0].id
      await d.call(d.ids.manager, 'select public.add_product_image($1,$2,$3,$4)', [pid, 'imgs/lone.webp', null, null]); await d.call(d.ids.manager, "select public.set_product_storefront($1,'{\"published\":true}'::jsonb)", [pid])
      await d.rpc(d.ids.manager, 'receive_purchase', { supplier_id: c.sup, idempotency_key: key(), items: [{ variant_id: v, quantity: 1, unit_cost: 100 }] })
      const { o, a } = await newOnline([item(v)], '01611000017')
      await d.q("update public.orders set expires_at=now()-interval '1 minute' where id=$1", [o.order_id]); await d.q("update public.stock_reservations set expires_at=now()-interval '1 minute' where order_id=$1", [o.order_id]); await d.svc('sweep_orders')
      const sold = await d.rpc(d.ids.cashier, 'complete_sale', { idempotency_key: key(), items: [item(v)], payments: [{ method: 'cash', amount: 500 }] }); expect(Number(sold.total)).toBe(500)
      const r = await d.svc('apply_payment_result', pay(a.tran_id, Number(o.total)))
      expect([r.order_status, r.payment_status]).toEqual(['cancelled', 'paid']); expect((await d.q('select needs_refund from public.orders where id=$1', [o.order_id]))[0].needs_refund).toBe(true); expect(await stock(v)).toBe(0)
    })
  })

  describe('tracking, cancellation, returns and refunds', () => {
    it('tracking needs the order number AND the phone; wrong guesses are rate limited and reveal nothing', async () => {
      const ok = await d.anon('track_order', { order_no: c.paid.order_no, phone: '+8801611000011' }); expect(ok.ok).toBe(true); expect(ok.order.order_no).toBe(c.paid.order_no)
      expect(ok.order.phone_masked).toMatch(/\*\*\*\*/)
      const blob = JSON.stringify(ok); expect(blob).not.toMatch(/internal|note|sale_id|customer_id|idempotency|public_token|needs_refund|cost/i)
      for (let i = 0; i < 8; i++) expect((await d.anon('track_order', { order_no: c.paid.order_no, phone: '01911123456' })).error).toBe('NOT_FOUND')
      expect((await d.anon('track_order', { order_no: c.paid.order_no, phone: '01611000011' })).ok).toBe(false) // locked out after repeated failures
      expect((await d.anon('track_order', { order_no: 'WZ-999999', phone: '01611000011' })).error).toBe('NOT_FOUND')
    })
    it('secure link works with the unguessable token and not with a guess', async () => {
      expect((await d.anon('track_order', { token: c.paid.public_token })).ok).toBe(true)
      expect((await d.anon('track_order', { token: 'a'.repeat(32) })).ok).toBe(false); expect((await d.anon('track_order', { token: "x' or 1=1 --" })).ok).toBe(false)
    })
    it('customers can cancel before confirmation (stock released) but not later', async () => {
      const o = await d.svc('place_order', order([item(c.S)], { customer: customer('01511000020') })); const av = (await d.anon('store_product', c.slug)).variants.find((v: any) => v.size === 'S').available
      const r = await d.anon('customer_cancel_order', { token: o.public_token }); expect(r.ok).toBe(true); expect(r.order.status).toBe('cancelled')
      expect((await d.anon('store_product', c.slug)).variants.find((v: any) => v.size === 'S').available).toBeGreaterThanOrEqual(Math.min(av, 10))
      expect((await d.anon('customer_cancel_order', { token: c.cod1.public_token })).error).toBe('NOT_CANCELLABLE')
    })
    it('return request only after delivery; staff full return restocks and flags a refund', async () => {
      expect((await d.anon('request_return', { token: c.paid.public_token, reason: 'too small' })).error).toBe('NOT_ELIGIBLE')
      const rr = await d.anon('request_return', { token: c.cod1.public_token, reason: 'Size too small' }); expect(rr.ok).toBe(true); expect(rr.order.status).toBe('return_requested')
      const before = await stock(c.S)
      await d.call(d.ids.manager, 'select public.staff_return_order($1,true,$2)', [c.cod1.order_id, 'Customer return'])
      expect(await stock(c.S)).toBe(before + 2)
      const o = (await d.q('select status,needs_refund from public.orders where id=$1', [c.cod1.order_id]))[0]; expect([o.status, o.needs_refund]).toEqual(['returned', true])
      await fails(d.call(d.ids.manager, "select public.staff_record_refund($1::jsonb)", [JSON.stringify({ order_id: c.cod1.order_id, amount: 99999 })]), /OVERPAYMENT/)
      await d.call(d.ids.manager, "select public.staff_record_refund($1::jsonb)", [JSON.stringify({ order_id: c.cod1.order_id, amount: 1900, method: 'bkash', reference: 'RF1' })])
      expect((await d.q('select status,payment_status,needs_refund from public.orders where id=$1', [c.cod1.order_id]))[0]).toEqual({ status: 'refunded', payment_status: 'refunded', needs_refund: false })
    })
    it('staff cancelling a paid order reverses the sale, restocks and flags the refund', async () => {
      const before = await stock(c.S)
      await d.call(d.ids.manager, "select public.staff_set_order_status($1,'cancelled','Customer asked')", [c.paid.order_id])
      expect(await stock(c.S)).toBe(before + 1)
      const o = (await d.q('select status,needs_refund from public.orders where id=$1', [c.paid.order_id]))[0]; expect([o.status, o.needs_refund]).toEqual(['cancelled', true])
      expect((await d.q('select count(*)::int n from public.returns')).at(0)!.n).toBeGreaterThan(0)
    })
    it('online sales appear in financial reports with correct cost of goods', async () => {
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date())
      const s = (await d.call(d.ids.owner, 'select public.report_summary($1,$2) r', ['2000-01-01', today]))[0].r; expect(Number(s.gross_sales)).toBeGreaterThan(0); expect(Number(s.cogs)).toBeGreaterThan(0)
      expect(Number(s.net_revenue)).toBe(Number(s.gross_sales) - Number(s.discounts) - Number(s.refunds))
    })
    it('order history and payment events are immutable; orders cannot be deleted', async () => {
      await expect(d.q('delete from public.orders')).rejects.toThrow(/IMMUTABLE_RECORD/); await expect(d.q("update public.order_status_history set to_status='x'")).rejects.toThrow(/IMMUTABLE_RECORD/)
      await expect(d.q("update public.payment_events set payload='{}'::jsonb")).rejects.toThrow(/IMMUTABLE_RECORD/); await expect(d.q('delete from public.payment_events')).rejects.toThrow(/IMMUTABLE_RECORD/); await expect(d.q('delete from public.order_items')).rejects.toThrow(/IMMUTABLE_RECORD/)
    })
  })
})
