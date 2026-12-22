// Payment provider adapters. Runs on Deno (Supabase Edge) and Node (tests). Secrets come only from `env`.
export type Env = Record<string, string | undefined>
export type FetchFn = typeof fetch

export interface InitArgs {
  attempt: { tran_id: string; amount: number; currency: string; order_no: string; customer: { name: string; phone: string; email?: string | null; address: string; district: string }; items: { name: string; quantity: number; amount: number }[]; delivery_fee: number }
  urls: { success: string; fail: string; cancel: string; ipn: string; mockPage: string }
}
export interface GatewayResult {
  status: 'success' | 'failed' | 'cancelled' | 'pending'
  tran_id: string; amount?: string; currency?: string; val_id?: string; bank_tran_id?: string; risk_level?: string
  event_key: string; raw: Record<string, unknown>
}
export interface Provider {
  name: string
  init(a: InitArgs): Promise<{ redirectUrl: string; sessionKey?: string; raw: Record<string, unknown> }>
  /** Parse + verify a browser return or IPN. Must call the gateway server-to-server; never trust posted amounts. */
  verifyCallback(params: Record<string, string>): Promise<GatewayResult | null>
  query(tranId: string): Promise<GatewayResult | null>
  refund?(a: { bankTranId: string; amount: number; reason: string; refundTranId: string }): Promise<{ ok: boolean; refundRef?: string; status?: string; error?: string }>
}

const SAFE_KEYS = ['status', 'tran_id', 'val_id', 'amount', 'currency', 'currency_type', 'currency_amount', 'bank_tran_id', 'card_brand', 'card_type', 'risk_level', 'risk_title', 'tran_date', 'error', 'APIConnect', 'validated_on']
/** Keep only non-sensitive reconciliation fields (never card numbers or credentials). */
export const sanitize = (o: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(SAFE_KEYS.filter((k) => o[k] !== undefined && o[k] !== '').map((k) => [k, o[k]]))
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s)
const money = (n: number) => n.toFixed(2)

export function sslcommerz(env: Env, f: FetchFn): Provider {
  const storeId = env.SSLCOMMERZ_STORE_ID, pass = env.SSLCOMMERZ_STORE_PASSWORD
  const live = env.SSLCOMMERZ_SANDBOX === 'false' // sandbox unless explicitly switched off
  const base = live ? 'https://securepay.sslcommerz.com' : 'https://sandbox.sslcommerz.com'
  const need = () => { if (!storeId || !pass) throw new Error('SSLCOMMERZ credentials are not configured on the server') }
  const getJson = async (path: string, params: Record<string, string>) => {
    need(); const u = new URL(base + path); for (const [k, v] of Object.entries({ ...params, store_id: storeId!, store_passwd: pass!, format: 'json' })) u.searchParams.set(k, v)
    const r = await f(u.toString()); if (!r.ok) throw new Error(`SSLCOMMERZ HTTP ${r.status}`); return (await r.json()) as Record<string, any>
  }
  const fromValidation = (v: Record<string, any>, expectTran?: string): GatewayResult | null => {
    const ok = v.status === 'VALID' || v.status === 'VALIDATED'
    if (expectTran && v.tran_id && v.tran_id !== expectTran) return null
    if (ok) return { status: 'success', tran_id: String(v.tran_id), amount: String(v.currency_amount ?? v.amount), currency: String(v.currency_type ?? v.currency ?? ''), val_id: v.val_id, bank_tran_id: v.bank_tran_id, risk_level: String(v.risk_level ?? '0'), event_key: `valid:${v.val_id}`, raw: sanitize(v) }
    if (v.status === 'PENDING') return { status: 'pending', tran_id: String(v.tran_id), event_key: `pending:${v.tran_id}`, raw: sanitize(v) }
    return { status: 'failed', tran_id: String(v.tran_id), event_key: `failed:${v.tran_id}:${v.status ?? 'x'}:${v.bank_tran_id ?? ''}`, raw: sanitize(v) }
  }
  const self: Provider = {
    name: 'sslcommerz',
    async init({ attempt: a, urls }) {
      need()
      const form = new URLSearchParams({
        store_id: storeId!, store_passwd: pass!, total_amount: money(a.amount), currency: a.currency, tran_id: a.tran_id,
        success_url: urls.success, fail_url: urls.fail, cancel_url: urls.cancel, ipn_url: urls.ipn,
        shipping_method: 'Courier', num_of_item: String(a.items.reduce((n, i) => n + i.quantity, 0)), product_name: clip(a.items.map((i) => i.name).join(', '), 250),
        product_category: 'clothing', product_profile: 'physical-goods', product_amount: money(Math.max(0, a.amount - a.delivery_fee)),
        cus_name: clip(a.customer.name, 50), cus_email: clip(a.customer.email || env.FALLBACK_CUSTOMER_EMAIL || 'noreply@example.com', 50), cus_add1: clip(a.customer.address, 50), cus_city: clip(a.customer.district, 50),
        cus_postcode: '0000', cus_country: 'Bangladesh', cus_phone: clip(a.customer.phone, 20),
        ship_name: clip(a.customer.name, 50), ship_add1: clip(a.customer.address, 50), ship_city: clip(a.customer.district, 50), ship_postcode: '0000', ship_country: 'Bangladesh', value_a: a.order_no,
      })
      const r = await f(`${base}/gwprocess/v4/api.php`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form })
      if (!r.ok) throw new Error(`SSLCOMMERZ HTTP ${r.status}`)
      const j = (await r.json()) as Record<string, any>
      if (j.status !== 'SUCCESS' || !j.GatewayPageURL) throw new Error(`SSLCOMMERZ refused the session: ${String(j.failedreason || 'unknown reason').slice(0, 200)}`)
      return { redirectUrl: String(j.GatewayPageURL), sessionKey: j.sessionkey, raw: { status: j.status, sessionkey: j.sessionkey } }
    },
    async verifyCallback(p) {
      const tran = p.tran_id; if (!tran) return null
      if (p.val_id) { const v = await getJson('/validator/api/validationserverAPI.php', { val_id: p.val_id }); return fromValidation(v, tran) }
      return self.query(tran)
    },
    async query(tran) {
      const j = await getJson('/validator/api/merchantTransIDvalidationAPI.php', { tran_id: tran })
      if (j.APIConnect !== 'DONE') throw new Error('SSLCOMMERZ query failed: ' + String(j.APIConnect))
      const els = (Array.isArray(j.element) ? j.element : []) as Record<string, any>[]
      const good = els.find((e) => e.status === 'VALID' || e.status === 'VALIDATED'); if (good) return fromValidation(good, tran)
      if (els.some((e) => e.status === 'PENDING')) return { status: 'pending', tran_id: tran, event_key: `pending:${tran}`, raw: { status: 'PENDING' } }
      const last = els.at(-1); return { status: last ? 'failed' : 'cancelled', tran_id: tran, event_key: `failed:${tran}:${last?.status ?? 'none'}:${last?.bank_tran_id ?? ''}`, raw: sanitize(last ?? { status: 'NOT_FOUND' }) }
    },
    async refund({ bankTranId, amount, reason, refundTranId }) {
      const j = await getJson('/validator/api/merchantTransIDvalidationAPI.php', { bank_tran_id: bankTranId, refund_trans_id: refundTranId, refund_amount: money(amount), refund_remarks: clip(reason, 250), v: '1' })
      if (j.APIConnect !== 'DONE') return { ok: false, error: `Gateway said ${j.APIConnect}. Live refunds need your server IP registered with SSLCOMMERZ; otherwise refund from the merchant panel.` }
      return { ok: j.status === 'success' || j.status === 'processing', refundRef: j.refund_ref_id, status: j.status, error: j.errorReason || undefined }
    },
  }
  return self
}

/** Test-only simulator. Refuses to run unless ALLOW_MOCK_PAYMENTS=yes is set on the server. */
export function mock(env: Env): Provider {
  const allowed = () => { if (env.ALLOW_MOCK_PAYMENTS !== 'yes') throw new Error('Mock payments are disabled on this server') }
  return {
    name: 'mock',
    async init({ attempt, urls }) { allowed(); return { redirectUrl: `${urls.mockPage}?tran=${encodeURIComponent(attempt.tran_id)}`, sessionKey: 'mock', raw: { mock: true } } },
    async verifyCallback() { return null },
    async query() { return null },
  }
}

export function getProvider(name: string, env: Env, f: FetchFn): Provider {
  if (name === 'sslcommerz') return sslcommerz(env, f)
  if (name === 'mock') return mock(env)
  throw new Error('No online payment provider is enabled')
}
