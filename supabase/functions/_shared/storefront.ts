// Storefront Edge Function logic: checkout, payment start/retry, gateway return + IPN, staff verify/refund. Portable (Deno + Node).
import { getProvider, type Env, type FetchFn, type Provider } from './payments.ts'

export interface Ctx {
  env: Env
  fetch: FetchFn
  /** service-role RPC */
  rpc: (name: string, args?: Record<string, unknown>) => Promise<any>
  /** RPC as the signed-in staff member (their JWT), so database role checks apply */
  userRpc: (jwt: string, name: string, args?: Record<string, unknown>) => Promise<any>
}

const ALLOWED_CHECKOUT_FIELDS = ['idempotency_key', 'customer', 'address', 'delivery_option_id', 'payment_method', 'items', 'notes'] as const

function corsHeaders(req: Request, env: Env): Record<string, string> {
  const origin = req.headers.get('origin'); const site = env.SITE_URL?.replace(/\/$/, '')
  const allow = site && origin === site ? origin : site ? site : '*'
  return { 'Access-Control-Allow-Origin': allow, 'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', Vary: 'Origin' }
}
const json = (req: Request, env: Env, status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders(req, env), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

/** Map database errors to safe, friendly responses. Internal details are never returned. */
function mapError(e: unknown): { status: number; code: string; message: string } {
  const raw = e instanceof Error ? e.message : String(e)
  const rest = (tag: string) => raw.slice(raw.indexOf(tag) + tag.length).replace(/^:?\s*/, '').split('\n')[0].trim()
  if (raw.includes('VALIDATION')) return { status: 400, code: 'VALIDATION', message: rest('VALIDATION') }
  if (raw.includes('ITEM_UNAVAILABLE')) return { status: 409, code: 'ITEM_UNAVAILABLE', message: 'Some items are no longer available in the quantity you chose: ' + rest('ITEM_UNAVAILABLE') }
  if (raw.includes('STORE_CLOSED')) return { status: 503, code: 'STORE_CLOSED', message: rest('STORE_CLOSED') }
  if (raw.includes('RATE_LIMITED')) return { status: 429, code: 'RATE_LIMITED', message: rest('RATE_LIMITED') || 'Too many requests. Please try again later.' }
  if (raw.includes('ORDER_EXPIRED')) return { status: 410, code: 'ORDER_EXPIRED', message: rest('ORDER_EXPIRED') }
  if (raw.includes('ORDER_NOT_PAYABLE')) return { status: 409, code: 'ORDER_NOT_PAYABLE', message: 'This order can no longer be paid online.' }
  if (raw.includes('NOT_AUTHORIZED') || raw.includes('permission denied')) return { status: 403, code: 'FORBIDDEN', message: 'You do not have permission for this.' }
  return { status: 500, code: 'INTERNAL', message: 'Something went wrong on our side. Nothing was charged. Please try again.' }
}

async function ipHash(req: Request, env: Env): Promise<string> {
  const ip = (req.headers.get('x-forwarded-for') ?? req.headers.get('cf-connecting-ip') ?? 'unknown').split(',')[0].trim()
  const data = new TextEncoder().encode((env.IP_HASH_SALT ?? 'waza') + ip)
  const buf = await crypto.subtle.digest('SHA-256', data); return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32)
}
const apiBase = (env: Env) => (env.API_PUBLIC_URL ?? `${env.SUPABASE_URL}/functions/v1/storefront`).replace(/\/$/, '')
const siteBase = (env: Env) => (env.SITE_URL ?? '').replace(/\/$/, '')

async function startPayment(ctx: Ctx, orderId: string): Promise<{ redirect_url: string | null; payment_error?: string; tran_id?: string }> {
  const attempt: any = await ctx.rpc('create_payment_attempt', { p_order: orderId })
  const provider: Provider = getProvider(attempt.provider, ctx.env, ctx.fetch)
  const api = apiBase(ctx.env)
  try {
    const r = await provider.init({ attempt: { tran_id: attempt.tran_id, amount: Number(attempt.amount), currency: attempt.currency, order_no: attempt.order_no, customer: attempt.customer, items: attempt.items, delivery_fee: Number(attempt.delivery_fee) },
      urls: { success: `${api}/return/success`, fail: `${api}/return/fail`, cancel: `${api}/return/cancel`, ipn: `${api}/ipn`, mockPage: `${siteBase(ctx.env)}/pay/mock` } })
    await ctx.rpc('record_payment_session', { p_attempt: attempt.attempt_id, p_session_key: r.sessionKey ?? null, p_ok: true, p_raw: r.raw })
    return { redirect_url: r.redirectUrl, tran_id: attempt.tran_id }
  } catch (e) {
    await ctx.rpc('record_payment_session', { p_attempt: attempt.attempt_id, p_session_key: null, p_ok: false, p_raw: { error: String((e as Error).message).slice(0, 300) } })
    console.error('payment init failed', (e as Error).message)
    return { redirect_url: null, payment_error: 'We could not reach the payment provider. Your order is saved; please try paying again.' }
  }
}

async function formParams(req: Request): Promise<Record<string, string>> {
  const url = new URL(req.url); const out: Record<string, string> = Object.fromEntries(url.searchParams.entries())
  if (req.method === 'POST') {
    const ct = req.headers.get('content-type') ?? ''
    if (ct.includes('application/x-www-form-urlencoded') || ct.includes('multipart/form-data')) { const fd = await req.formData(); for (const [k, v] of fd.entries()) if (typeof v === 'string') out[k] = v }
    else if (ct.includes('json')) Object.assign(out, await req.json().catch(() => ({})))
  }
  return out
}

/** Verify a callback with the gateway and apply it to the order. Returns the order link data. */
async function settle(ctx: Ctx, params: Record<string, string>): Promise<{ order_no?: string; token?: string; result?: any; error?: string }> {
  const tran = params.tran_id; if (!tran) return { error: 'missing_tran_id' }
  const att = await ctx.rpc('find_payment_attempt', { p_tran_id: tran }); if (!att) return { error: 'unknown_transaction' }
  const provider = getProvider(att.provider, ctx.env, ctx.fetch)
  const res = await provider.verifyCallback(params)
  if (!res) return { order_no: att.order_no, token: att.public_token, error: 'unverified' }
  const result = await ctx.rpc('apply_payment_result', { p: { provider: att.provider, tran_id: res.tran_id, status: res.status, amount: res.amount, currency: res.currency, val_id: res.val_id, bank_tran_id: res.bank_tran_id, risk_level: res.risk_level, event_key: res.event_key, raw: res.raw } })
  return { order_no: att.order_no, token: att.public_token, result }
}

export async function handle(req: Request, ctx: Ctx): Promise<Response> {
  const env = ctx.env; const url = new URL(req.url)
  const route = '/' + (url.pathname.split('/storefront')[1] ?? '').replace(/^\/+/, '')
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(req, env) })
  try {
    if (route === '/health') return json(req, env, 200, { ok: true })

    if (route === '/checkout' && req.method === 'POST') {
      const body = await req.json().catch(() => null); if (!body || typeof body !== 'object') return json(req, env, 400, { error: 'VALIDATION', message: 'Invalid request.' })
      const clean: Record<string, unknown> = {}; for (const k of ALLOWED_CHECKOUT_FIELDS) if (k in body) clean[k] = (body as any)[k]
      const order = await ctx.rpc('place_order', { p: { ...clean, ip_hash: await ipHash(req, env) } })
      let pay: { redirect_url: string | null; payment_error?: string } = { redirect_url: null }
      if (order.payment_method === 'online' && order.status === 'pending_payment') pay = await startPayment(ctx, order.order_id)
      return json(req, env, 200, { order_no: order.order_no, token: order.public_token, status: order.status, payment_method: order.payment_method, total: order.total, duplicate: order.duplicate, ...pay })
    }

    if (route === '/retry-payment' && req.method === 'POST') {
      const b = await req.json().catch(() => ({})) as any
      const o = await ctx.rpc('order_for_payment', { p_order_no: String(b.order_no ?? ''), p_token: String(b.token ?? '') })
      if (!o) return json(req, env, 404, { error: 'NOT_FOUND', message: 'Order not found.' })
      if (o.status !== 'pending_payment') return json(req, env, 409, { error: 'ORDER_NOT_PAYABLE', message: 'This order can no longer be paid online.' })
      const pay = await startPayment(ctx, o.order_id); return json(req, env, 200, pay)
    }

    if ((route === '/return/success' || route === '/return/fail' || route === '/return/cancel') && (req.method === 'POST' || req.method === 'GET')) {
      const params = await formParams(req); const outcome = route.split('/')[2]
      let dest = `${siteBase(env)}/orders`
      try {
        const s = await settle(ctx, params)
        if (s.order_no) dest = `${siteBase(env)}/order/${encodeURIComponent(s.order_no)}?t=${encodeURIComponent(s.token ?? '')}&from=payment&outcome=${outcome}`
        else console.error('return could not be matched', s.error)
      } catch (e) { console.error('return processing failed', (e as Error).message) }
      return new Response(null, { status: 303, headers: { Location: dest, 'Cache-Control': 'no-store' } })
    }

    if (route === '/ipn' && req.method === 'POST') {
      const params = await formParams(req)
      try {
        const s = await settle(ctx, params)
        if (s.error === 'missing_tran_id') return json(req, env, 400, { error: 'BAD_REQUEST' })
        return json(req, env, 200, { ok: true })
      } catch (e) { console.error('ipn failed', (e as Error).message); return json(req, env, 500, { error: 'RETRY' }) }
    }

    if (route === '/mock/complete' && req.method === 'POST') {
      if (env.ALLOW_MOCK_PAYMENTS !== 'yes') return json(req, env, 404, { error: 'NOT_FOUND' })
      const b = await req.json().catch(() => ({})) as any; const att = await ctx.rpc('find_payment_attempt', { p_tran_id: String(b.tran_id ?? '') })
      if (!att || att.provider !== 'mock') return json(req, env, 404, { error: 'NOT_FOUND' })
      const outcome = ['success', 'failed', 'cancelled'].includes(b.outcome) ? b.outcome : 'failed'
      const result = await ctx.rpc('apply_payment_result', { p: { provider: 'mock', tran_id: att.tran_id ?? b.tran_id, status: outcome, amount: String(att.amount), currency: att.currency, val_id: 'mock-' + b.tran_id, bank_tran_id: 'MOCK', event_key: `mock:${outcome}:${b.tran_id}`, raw: { mock: true, outcome } } })
      return json(req, env, 200, { ok: true, order_no: att.order_no, token: att.public_token, result })
    }

    if (route === '/verify-payment' || route === '/refund') {
      const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, ''); if (!jwt) return json(req, env, 401, { error: 'UNAUTHENTICATED', message: 'Sign in again.' })
      try { await ctx.userRpc(jwt, 'staff_check') } catch { return json(req, env, 403, { error: 'FORBIDDEN', message: 'Managers and owners only.' }) }
      const b = await req.json().catch(() => ({})) as any; const att = await ctx.rpc('latest_payment_attempt', { p_order: String(b.order_id ?? '') })
      if (!att) return json(req, env, 404, { error: 'NOT_FOUND', message: 'No payment attempt for this order.' })
      const provider = getProvider(att.provider, env, ctx.fetch)
      if (route === '/verify-payment') {
        const res = await provider.query(att.tran_id ?? b.tran_id)
        if (!res) return json(req, env, 200, { ok: true, status: 'unknown', message: 'This provider cannot be queried.' })
        const result = await ctx.rpc('apply_payment_result', { p: { provider: att.provider, tran_id: res.tran_id, status: res.status, amount: res.amount, currency: res.currency, val_id: res.val_id, bank_tran_id: res.bank_tran_id, risk_level: res.risk_level, event_key: res.event_key, raw: res.raw } })
        return json(req, env, 200, { ok: true, gateway_status: res.status, result })
      }
      if (!provider.refund) return json(req, env, 400, { error: 'UNSUPPORTED', message: 'This provider does not support API refunds. Refund from the provider panel and record it here.' })
      const amount = Number(b.amount); if (!(amount > 0)) return json(req, env, 400, { error: 'VALIDATION', message: 'Enter a refund amount.' })
      if (!att.bank_tran_id) return json(req, env, 409, { error: 'NO_BANK_TRAN', message: 'No paid transaction was found for this order.' })
      const r = await provider.refund({ bankTranId: att.bank_tran_id, amount, reason: String(b.reason ?? 'Order refund').slice(0, 200), refundTranId: 'RF' + att.tran_id.slice(2, 22) + Date.now().toString(36).slice(-4) })
      if (!r.ok) return json(req, env, 502, { error: 'REFUND_FAILED', message: r.error ?? 'The gateway did not accept the refund.' })
      await ctx.userRpc(jwt, 'staff_record_refund', { p: { order_id: b.order_id, amount, method: att.provider, reference: r.refundRef, provider_refund_id: r.refundRef, status: r.status ?? 'initiated', final: b.final === true } })
      return json(req, env, 200, { ok: true, refund_ref: r.refundRef, status: r.status })
    }
    return json(req, env, 404, { error: 'NOT_FOUND' })
  } catch (e) {
    const m = mapError(e); if (m.status === 500) console.error('storefront error', (e as Error).message)
    return json(req, env, m.status, { error: m.code, message: m.message })
  }
}
