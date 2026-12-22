import { supabase } from '../lib/supabase'

export type Card = { id: string; slug: string; code: string; name: string; name_bn: string | null; colour: string | null; featured: boolean; compare_at: number | null; category: string | null; images: string[]; base_price: number; price: number; sizes: { size: string; available: boolean }[]; colours: string[]; in_stock: boolean }
export type Variant = { id: string; size: string | null; colour: string | null; available: number; price: number; sale_price: number }
export type ProductPage = { product: Card & { description: string | null }; images: { path: string; alt?: string | null; colour?: string | null }[]; variants: Variant[]; collections: { slug: string; name: string }[]; related: Card[]; size_guide: { title?: string; body?: string } | null }
export type Collection = { id: string; slug: string; name: string; name_bn: string | null; description: string | null; accent: string; hero: string | null; featured: boolean; count: number }
export type DeliveryOption = { id: string; name: string; name_bn: string | null; fee: number; free_over: number | null; eta: string | null }
export type StoreInfo = { shop_name: string; phone: string | null; address: string | null; email: string | null; whatsapp: string | null; online_orders_enabled: boolean; cod_enabled: boolean; online_payments: boolean; payment_provider: string; reservation_minutes: number; delivery: DeliveryOption[]; content: Record<string, any> }
export type QuoteLine = { variant_id: string; slug?: string; code?: string; name?: string; size?: string | null; colour?: string | null; image?: string | null; quantity: number; available?: number; unit_price?: number; price?: number; line_total?: number; ok: boolean; issue?: string | null }
export type Quote = { lines: QuoteLine[]; subtotal: number; discount: number; items_total: number; delivery_fee: number; delivery_name?: string | null; total: number; ok: boolean }
export type PublicOrder = { order_no: string; status: string; payment_status: string; payment_method: string; created_at: string; paid_at: string | null; customer_name: string; phone_masked: string; address: string; district: string; area: string | null; subtotal: number; discount_total: number; delivery_fee: number; delivery_option: string | null; total: number; courier: string | null; tracking_no: string | null; expires_at: string | null; needs_payment: boolean; can_cancel: boolean; can_request_return: boolean; return_request: string | null; items: { name: string; size: string | null; colour: string | null; quantity: number; unit_price: number; discount: number; line_total: number; image: string | null }[]; timeline: { status: string; at: string }[] }

async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args); if (error) throw new Error(error.message); return data as T
}
const FN_BASE = `${import.meta.env.VITE_SUPABASE_URL as string}/functions/v1/storefront`
async function post<T>(path: string, body: unknown): Promise<T> {
  let r: Response
  try { r = await fetch(FN_BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: import.meta.env.VITE_SUPABASE_ANON_KEY as string }, body: JSON.stringify(body) }) }
  catch { throw new Error('No connection. Please check your internet and try again.') }
  const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.message ?? 'Something went wrong. Please try again.'), { code: j.error as string | undefined }); return j as T
}
export const storeApi = {
  info: () => call<StoreInfo | null>('store_info'),
  collections: () => call<Collection[]>('store_collections'),
  filters: () => call<{ sizes: string[]; colours: string[]; categories: { id: string; name: string; parent_id: string | null }[] }>('store_filters'),
  catalog: (p: Record<string, unknown>) => call<{ total: number; items: Card[] }>('store_catalog', { p }),
  product: (slug: string) => call<ProductPage | null>('store_product', { p_slug: slug }),
  quote: (items: { variant_id: string; quantity: number }[], delivery_option_id?: string) => call<Quote>('store_quote', { p: { items, delivery_option_id: delivery_option_id ?? null } }),
  track: (p: { order_no?: string; phone?: string; token?: string }) => call<{ ok: boolean; error?: string; order?: PublicOrder }>('track_order', { p }),
  cancel: (p: { token?: string; order_no?: string; phone?: string }) => call<{ ok: boolean; error?: string; order?: PublicOrder }>('customer_cancel_order', { p }),
  requestReturn: (p: { token?: string; order_no?: string; phone?: string; reason: string }) => call<{ ok: boolean; error?: string; order?: PublicOrder }>('request_return', { p }),
  checkout: (body: unknown) => post<{ order_no: string; token: string; status: string; payment_method: string; total: number; redirect_url: string | null; payment_error?: string; duplicate: boolean }>('/checkout', body),
  retryPayment: (order_no: string, token: string) => post<{ redirect_url: string | null; payment_error?: string }>('/retry-payment', { order_no, token }),
  mockComplete: (tran_id: string, outcome: 'success' | 'failed' | 'cancelled') => post<{ ok: boolean; order_no: string; token: string }>('/mock/complete', { tran_id, outcome }),
}
export const imageUrl = (path?: string | null): string | null => (path ? (path.startsWith('http') ? path : supabase.storage.from('product-photos').getPublicUrl(path).data.publicUrl) : null)
export const priceOf = (c: { price: number; base_price: number }) => ({ sale: c.price < c.base_price, now: c.price, was: c.base_price })
