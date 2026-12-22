import { describe, it, expect, vi } from 'vitest'
import { handle, type Ctx } from '../../supabase/functions/_shared/storefront.ts'
import { sslcommerz, mock, sanitize, getProvider } from '../../supabase/functions/_shared/payments.ts'

const SITE = 'https://shop.example.com'
const baseEnv = { SITE_URL: SITE, SUPABASE_URL: 'https://abc.supabase.co', SSLCOMMERZ_STORE_ID: 'teststore', SSLCOMMERZ_STORE_PASSWORD: 'secret-pass', ALLOW_MOCK_PAYMENTS: undefined as string | undefined }
const attempt = { attempt_id: 'a1', tran_id: 'WZtran1', provider: 'sslcommerz', amount: 1900, currency: 'BDT', order_no: 'WZ-000001', public_token: 'tok', order_id: 'o1',
  customer: { name: 'Nusrat', phone: '01711000001', email: null, address: 'House 4', district: 'Chattogram' }, items: [{ name: 'Rose Panjabi', quantity: 2, amount: 1800 }], delivery_fee: 100, bank_tran_id: 'BANK1' }

function makeCtx(over: Partial<Ctx> = {}, rpcImpl: (n: string, a?: any) => any = () => null) {
  const calls: { name: string; args: any }[] = []
  const ctx: Ctx = { env: { ...baseEnv }, fetch: vi.fn() as any, rpc: async (n, a) => { calls.push({ name: n, args: a }); return rpcImpl(n, a) }, userRpc: async () => true, ...over }
  return { ctx, calls }
}
const post = (path: string, body: unknown, headers: Record<string, string> = {}) => new Request(`https://abc.supabase.co/functions/v1/storefront${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })
const form = (path: string, data: Record<string, string>) => new Request(`https://abc.supabase.co/functions/v1/storefront${path}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(data) })

describe('SSLCOMMERZ adapter', () => {
  it('creates a session with the documented fields, defaults to sandbox, and returns the gateway URL', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ status: 'SUCCESS', sessionkey: 'SK1', GatewayPageURL: 'https://sandbox.sslcommerz.com/gw?x=1' }), { status: 200 }))
    const p = sslcommerz({ ...baseEnv }, f as any)
    const r = await p.init({ attempt: { ...attempt, tran_id: 'T1' }, urls: { success: 'https://api/return/success', fail: 'https://api/return/fail', cancel: 'https://api/return/cancel', ipn: 'https://api/ipn', mockPage: '' } })
    expect(r.redirectUrl).toBe('https://sandbox.sslcommerz.com/gw?x=1'); expect(r.sessionKey).toBe('SK1')
    const [url, init] = (f.mock.calls[0] as unknown) as [string, RequestInit]; expect(url).toBe('https://sandbox.sslcommerz.com/gwprocess/v4/api.php')
    const body = new URLSearchParams(String(init.body)); expect(body.get('total_amount')).toBe('1900.00'); expect(body.get('currency')).toBe('BDT'); expect(body.get('tran_id')).toBe('T1'); expect(body.get('ipn_url')).toBe('https://api/ipn')
    for (const k of ['store_id', 'store_passwd', 'success_url', 'fail_url', 'cancel_url', 'cus_name', 'cus_email', 'cus_phone', 'cus_add1', 'cus_city', 'cus_postcode', 'cus_country', 'shipping_method', 'product_name', 'product_category', 'product_profile', 'num_of_item']) expect(body.get(k), k).toBeTruthy()
    expect(r.raw).not.toHaveProperty('store_passwd')
  })
  it('uses the live URL only when SSLCOMMERZ_SANDBOX is exactly "false"', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ status: 'SUCCESS', GatewayPageURL: 'https://securepay.sslcommerz.com/x' }), { status: 200 }))
    await sslcommerz({ ...baseEnv, SSLCOMMERZ_SANDBOX: 'false' }, f as any).init({ attempt, urls: { success: 's', fail: 'f', cancel: 'c', ipn: 'i', mockPage: '' } })
    expect(String((f.mock.calls[0] as any)[0])).toContain('securepay.sslcommerz.com')
    const g = vi.fn(async () => new Response(JSON.stringify({ status: 'SUCCESS', GatewayPageURL: 'u' }), { status: 200 })); await sslcommerz({ ...baseEnv, SSLCOMMERZ_SANDBOX: 'FALSE ' }, g as any).init({ attempt, urls: { success: 's', fail: 'f', cancel: 'c', ipn: 'i', mockPage: '' } })
    expect(String((g.mock.calls[0] as any)[0])).toContain('sandbox.sslcommerz.com')
  })
  it('fails clearly when credentials are missing or the gateway refuses', async () => {
    await expect(sslcommerz({ SITE_URL: SITE }, vi.fn() as any).init({ attempt, urls: { success: 's', fail: 'f', cancel: 'c', ipn: 'i', mockPage: '' } })).rejects.toThrow(/credentials/)
    const f = vi.fn(async () => new Response(JSON.stringify({ status: 'FAILED', failedreason: 'Invalid Store ID' }), { status: 200 }))
    await expect(sslcommerz({ ...baseEnv }, f as any).init({ attempt, urls: { success: 's', fail: 'f', cancel: 'c', ipn: 'i', mockPage: '' } })).rejects.toThrow(/Invalid Store ID/)
  })
  it('verifies a callback with the validation API and uses the gateway amount, not the posted one', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ status: 'VALID', tran_id: 'T1', val_id: 'V1', amount: '1900.00', currency_type: 'BDT', currency_amount: '1900.00', bank_tran_id: 'B1', risk_level: '0', card_no: '4111XXXXXXXX1111', store_passwd: 'x' }), { status: 200 }))
    const r = await sslcommerz({ ...baseEnv }, f as any).verifyCallback({ tran_id: 'T1', val_id: 'V1', amount: '1.00', status: 'VALID' })
    expect(r).toMatchObject({ status: 'success', tran_id: 'T1', amount: '1900.00', currency: 'BDT', event_key: 'valid:V1' }); expect(JSON.stringify(r!.raw)).not.toMatch(/card_no|4111|store_passwd/)
    const u2 = new URL(String((f.mock.calls[0] as any)[0])); expect(u2.pathname).toContain('validationserverAPI.php'); expect(u2.searchParams.get('val_id')).toBe('V1')
  })
  it('rejects a validation result for a different transaction', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ status: 'VALID', tran_id: 'OTHER', val_id: 'V1', amount: '10', currency_type: 'BDT' }), { status: 200 }))
    expect(await sslcommerz({ ...baseEnv }, f as any).verifyCallback({ tran_id: 'T1', val_id: 'V1' })).toBeNull()
  })
  it('without val_id it asks the gateway by transaction id (failed/cancelled/pending)', async () => {
    const mk = (els: any[]) => vi.fn(async () => new Response(JSON.stringify({ APIConnect: 'DONE', no_of_trans_found: els.length, element: els }), { status: 200 }))
    expect((await sslcommerz({ ...baseEnv }, mk([{ status: 'FAILED', tran_id: 'T1', bank_tran_id: 'b' }]) as any).verifyCallback({ tran_id: 'T1' }))!.status).toBe('failed')
    expect((await sslcommerz({ ...baseEnv }, mk([{ status: 'PENDING', tran_id: 'T1' }]) as any).verifyCallback({ tran_id: 'T1' }))!.status).toBe('pending')
    expect((await sslcommerz({ ...baseEnv }, mk([]) as any).verifyCallback({ tran_id: 'T1' }))!.status).toBe('cancelled')
    expect((await sslcommerz({ ...baseEnv }, mk([{ status: 'VALIDATED', tran_id: 'T1', val_id: 'V9', amount: '5', currency_type: 'BDT' }]) as any).verifyCallback({ tran_id: 'T1' }))!.status).toBe('success')
  })
  it('refund call follows the documented parameters', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ APIConnect: 'DONE', status: 'success', refund_ref_id: 'RR1' }), { status: 200 }))
    const r = await sslcommerz({ ...baseEnv }, f as any).refund!({ bankTranId: 'B1', amount: 500, reason: 'Out of stock', refundTranId: 'RF1' }); expect(r).toMatchObject({ ok: true, refundRef: 'RR1' })
    const u = new URL(String((f.mock.calls[0] as any)[0])); expect([u.searchParams.get('bank_tran_id'), u.searchParams.get('refund_amount'), u.searchParams.get('refund_trans_id')]).toEqual(['B1', '500.00', 'RF1'])
  })
  it('sanitize drops card numbers and credentials; getProvider rejects unknown providers', () => {
    expect(sanitize({ status: 'VALID', card_no: '4111', store_passwd: 'x', amount: '1' })).toEqual({ status: 'VALID', amount: '1' })
    expect(() => getProvider('none', {}, fetch)).toThrow(); expect(mock({}).init({ attempt, urls: { success: '', fail: '', cancel: '', ipn: '', mockPage: 'x' } })).rejects.toThrow(/disabled/)
  })
})

describe('storefront handler', () => {
  const placed = { order_id: 'o1', order_no: 'WZ-000001', public_token: 'tok', status: 'pending_payment', payment_method: 'online', total: 1900, duplicate: false }
  const rpcImpl = (n: string, a?: any) => {
    if (n === 'place_order') return a.p.payment_method === 'cod' ? { ...placed, status: 'placed', payment_method: 'cod' } : placed
    if (n === 'create_payment_attempt') return attempt
    if (n === 'find_payment_attempt') return a.p_tran_id === 'WZtran1' ? { ...attempt } : null
    if (n === 'apply_payment_result') return { ok: true, order_no: 'WZ-000001', order_status: 'paid', payment_status: 'paid', public_token: 'tok' }
    return null
  }
  const body = { idempotency_key: 'abcdefgh1', customer: { name: 'N', phone: '01711000001' }, address: { line: 'x', district: 'y' }, delivery_option_id: 'd', payment_method: 'online', items: [{ variant_id: 'v', quantity: 1 }] }

  it('checkout passes only whitelisted fields (never client prices or ip_hash) and hashes the IP', async () => {
    const { ctx, calls } = makeCtx({ fetch: vi.fn(async () => new Response(JSON.stringify({ status: 'SUCCESS', sessionkey: 'S', GatewayPageURL: 'https://gw/pay' }), { status: 200 })) as any }, rpcImpl)
    const res = await handle(post('/checkout', { ...body, total: 1, price: 1, ip_hash: 'forged', is_admin: true }, { 'x-forwarded-for': '203.0.113.9, 10.0.0.1' }), ctx)
    const j = await res.json(); expect(res.status).toBe(200); expect(j).toMatchObject({ order_no: 'WZ-000001', token: 'tok', redirect_url: 'https://gw/pay' })
    const sent = calls.find((c) => c.name === 'place_order')!.args.p; expect(Object.keys(sent).sort()).toEqual(['address', 'customer', 'delivery_option_id', 'idempotency_key', 'ip_hash', 'items', 'payment_method'].sort())
    expect(sent.ip_hash).not.toBe('forged'); expect(sent.ip_hash).not.toContain('203.0.113.9'); expect(calls.map((c) => c.name)).toEqual(['place_order', 'create_payment_attempt', 'record_payment_session'])
    expect(JSON.stringify(j)).not.toMatch(/secret-pass|teststore/)
  })
  it('COD checkout never touches the payment provider', async () => {
    const f = vi.fn(); const { ctx, calls } = makeCtx({ fetch: f as any }, rpcImpl)
    const j = await (await handle(post('/checkout', { ...body, payment_method: 'cod' }), ctx)).json(); expect(j).toMatchObject({ status: 'placed', redirect_url: null }); expect(f).not.toHaveBeenCalled(); expect(calls.some((c) => c.name === 'create_payment_attempt')).toBe(false)
  })
  it('if the provider is down the order stays saved and the customer can retry', async () => {
    const { ctx, calls } = makeCtx({ fetch: vi.fn(async () => { throw new Error('network down') }) as any }, rpcImpl)
    const j = await (await handle(post('/checkout', body), ctx)).json(); expect(j.redirect_url).toBeNull(); expect(j.payment_error).toMatch(/try paying again/); expect(j.order_no).toBe('WZ-000001')
    expect(calls.find((c) => c.name === 'record_payment_session')!.args.p_ok).toBe(false)
  })
  it('maps database errors to safe messages without leaking internals', async () => {
    const mk = (msg: string) => makeCtx({}, () => { throw new Error(msg) }).ctx
    expect((await handle(post('/checkout', body), mk('VALIDATION: please enter your full name'))).status).toBe(400)
    const r409 = await handle(post('/checkout', body), mk('ITEM_UNAVAILABLE: Rose S (stock);')); expect(r409.status).toBe(409)
    expect((await handle(post('/checkout', body), mk('RATE_LIMITED: too many orders'))).status).toBe(429); expect((await handle(post('/checkout', body), mk('STORE_CLOSED: closed'))).status).toBe(503)
    const r500 = await handle(post('/checkout', body), mk('relation "orders" does not exist at /secret/path')); const j = await r500.json(); expect(r500.status).toBe(500); expect(JSON.stringify(j)).not.toMatch(/relation|secret/)
    expect((await handle(new Request('https://x/functions/v1/storefront/checkout', { method: 'POST', body: 'not json' }), makeCtx().ctx)).status).toBe(400)
  })
  it('browser return: verifies with the gateway, applies once, and redirects (303) to the order page', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ status: 'VALID', tran_id: 'WZtran1', val_id: 'V1', amount: '1900.00', currency_type: 'BDT', bank_tran_id: 'B1' }), { status: 200 }))
    const { ctx, calls } = makeCtx({ fetch: f as any }, rpcImpl)
    const res = await handle(form('/return/success', { tran_id: 'WZtran1', val_id: 'V1', amount: '1.00', status: 'VALID' }), ctx)
    expect(res.status).toBe(303); expect(res.headers.get('location')).toBe(`${SITE}/order/WZ-000001?t=tok&from=payment&outcome=success`)
    const applied = calls.find((c) => c.name === 'apply_payment_result')!.args.p; expect([applied.amount, applied.status, applied.event_key]).toEqual(['1900.00', 'success', 'valid:V1'])
  })
  it('a forged return for an unknown transaction changes nothing', async () => {
    const { ctx, calls } = makeCtx({}, rpcImpl); const res = await handle(form('/return/success', { tran_id: 'FAKE', val_id: 'V' }), ctx)
    expect(res.status).toBe(303); expect(res.headers.get('location')).toBe(`${SITE}/orders`); expect(calls.some((c) => c.name === 'apply_payment_result')).toBe(false)
  })
  it('IPN is verified server-to-server; bad/missing data is rejected; transient errors ask for a retry', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ status: 'VALID', tran_id: 'WZtran1', val_id: 'V1', amount: '1900.00', currency_type: 'BDT' }), { status: 200 }))
    const ok = makeCtx({ fetch: f as any }, rpcImpl); expect((await handle(form('/ipn', { tran_id: 'WZtran1', val_id: 'V1', status: 'VALID' }), ok.ctx)).status).toBe(200)
    expect((await handle(form('/ipn', { status: 'VALID' }), makeCtx({}, rpcImpl).ctx)).status).toBe(400)
    const down = makeCtx({ fetch: vi.fn(async () => { throw new Error('boom') }) as any }, rpcImpl); expect((await handle(form('/ipn', { tran_id: 'WZtran1', val_id: 'V1' }), down.ctx)).status).toBe(500)
    expect((await handle(new Request('https://x/functions/v1/storefront/ipn', { method: 'GET' }), makeCtx().ctx)).status).toBe(404)
  })
  it('mock payment completion is hidden unless explicitly enabled', async () => {
    const off = makeCtx({}, (n, a) => (n === 'find_payment_attempt' ? { ...attempt, provider: 'mock' } : rpcImpl(n, a))); expect((await handle(post('/mock/complete', { tran_id: 'WZtran1', outcome: 'success' }), off.ctx)).status).toBe(404)
    const on = makeCtx({ env: { ...baseEnv, ALLOW_MOCK_PAYMENTS: 'yes' } }, (n, a) => (n === 'find_payment_attempt' ? { ...attempt, provider: 'mock' } : rpcImpl(n, a)))
    const j = await (await handle(post('/mock/complete', { tran_id: 'WZtran1', outcome: 'success' }), on.ctx)).json(); expect(j.ok).toBe(true)
    expect(on.calls.find((c) => c.name === 'apply_payment_result')!.args.p.amount).toBe('1900') // amount comes from the database, not the caller
  })
  it('verify/refund routes require a signed-in manager or owner', async () => {
    expect((await handle(post('/verify-payment', { order_id: 'o1' }), makeCtx().ctx)).status).toBe(401)
    const denied = makeCtx({ userRpc: async () => { throw new Error('NOT_AUTHORIZED') } }); expect((await handle(post('/refund', { order_id: 'o1', amount: 5 }, { authorization: 'Bearer abc' }), denied.ctx)).status).toBe(403)
    const f = vi.fn(async () => new Response(JSON.stringify({ APIConnect: 'DONE', no_of_trans_found: 1, element: [{ status: 'VALID', tran_id: 'WZtran1', val_id: 'V1', amount: '1900.00', currency_type: 'BDT' }] }), { status: 200 }))
    const ok = makeCtx({ fetch: f as any }, (n, a) => (n === 'latest_payment_attempt' ? attempt : rpcImpl(n, a))); const j = await (await handle(post('/verify-payment', { order_id: 'o1' }, { authorization: 'Bearer abc' }), ok.ctx)).json()
    expect(j).toMatchObject({ ok: true, gateway_status: 'success' })
  })
  it('CORS: restricts to the configured site and answers preflight', async () => {
    const pre = await handle(new Request('https://x/functions/v1/storefront/checkout', { method: 'OPTIONS', headers: { origin: SITE } }), makeCtx().ctx); expect(pre.status).toBe(204); expect(pre.headers.get('access-control-allow-origin')).toBe(SITE)
    const r = await handle(post('/health', {}, { origin: 'https://evil.example' }), makeCtx().ctx); expect(r.headers.get('access-control-allow-origin')).toBe(SITE)
  })
})
