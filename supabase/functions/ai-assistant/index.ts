// Optional, read-only business assistant. Runs server-side; the frontend never talks to the AI provider.
// Secrets: GROQ_API_KEY (optional) and GROQ_MODEL (optional). SUPABASE_URL / SUPABASE_ANON_KEY are provided by Supabase.
// All figures come from the database functions below, called AS THE USER, so RLS and role checks apply.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

// Provider adapter: replace this function to switch AI providers.
async function askModel(apiKey: string, system: string, user: string): Promise<string> {
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: Deno.env.get('GROQ_MODEL') ?? 'llama-3.1-8b-instant', temperature: 0.2, max_tokens: 700, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
  })
  if (res.status === 429) throw Object.assign(new Error('provider_rate_limited'), { status: 429 })
  if (!res.ok) throw Object.assign(new Error(`provider_error_${res.status}`), { status: 502 })
  const data = await res.json().catch(() => null)
  const text = data?.choices?.[0]?.message?.content
  if (typeof text !== 'string' || !text.trim()) throw Object.assign(new Error('malformed_response'), { status: 502 })
  return text.trim()
}

const SYSTEM = `You are WAZA's read-only business assistant for a Bangladeshi clothing store. Currency is BDT (৳).
Rules: answer ONLY from the JSON data provided. Never invent or estimate figures. If the data does not contain the answer, say exactly what is missing.
Do not recompute totals; quote the figures given. You cannot change prices, stock, payments, customers or any record, and must refuse such requests.
Keep answers short and practical. Mention the period the numbers cover.`

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date())
const shift = (d: string, n: number) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' })
  const auth = req.headers.get('Authorization'); if (!auth) return json(401, { error: 'unauthenticated' })
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } })
  const { data: u } = await sb.auth.getUser(); if (!u?.user) return json(401, { error: 'unauthenticated' })

  let question = ''
  try { question = String((await req.json()).question ?? '').trim() } catch { return json(400, { error: 'bad_request' }) }
  if (question.length < 3 || question.length > 500) return json(400, { error: 'bad_request', message: 'Ask a question between 3 and 500 characters.' })

  // Role check + rate limit happen in the database (manager/owner only).
  const rate = await sb.rpc('ai_rate_check', { p_limit: 8 })
  if (rate.error) return rate.error.message.includes('RATE_LIMITED') ? json(429, { error: 'rate_limited', message: 'Too many questions. Try again in a minute.' }) : json(403, { error: 'forbidden', message: 'The assistant is for owners and managers.' })

  const key = Deno.env.get('GROQ_API_KEY')
  if (!key) return json(503, { error: 'ai_unavailable', message: 'The AI assistant is not configured. All other WAZA features work normally.' })

  const t = today(); const ms = t.slice(0, 8) + '01'; const pe = shift(ms, -1); const ps = pe.slice(0, 8) + '01'
  const [cur, prev, br, inv, sup] = await Promise.all([
    sb.rpc('report_summary', { p_from: ms, p_to: t }), sb.rpc('report_summary', { p_from: ps, p_to: pe }), sb.rpc('report_breakdowns', { p_from: shift(t, -29), p_to: t }),
    sb.rpc('inventory_intelligence'), sb.rpc('supplier_balances'),
  ])
  if (cur.error) return json(403, { error: 'forbidden', message: 'You do not have access to business reports.' })
  const slim = (r: any[] | null, pick: (x: any) => unknown, n = 15) => (r ?? []).slice(0, n).map(pick)
  const context = {
    today: t, this_month: { from: ms, to: t, summary: cur.data }, previous_month: { from: ps, to: pe, summary: prev.data },
    last_30_days: { from: shift(t, -29), to: t, top_products_by_profit: slim(br.data?.by_product, (p) => p, 10), sizes: br.data?.by_size, categories: br.data?.by_category, payment_mix: br.data?.payment_mix },
    restock_suggestions: slim((inv.data ?? []).filter((r: any) => r.restock_qty > 0), (r) => ({ code: r.code, name: r.name, size: r.size, qty: r.qty, sold_30: r.sold_30, restock_qty: r.restock_qty })),
    slow_moving: slim((inv.data ?? []).filter((r: any) => r.slow_moving), (r) => ({ code: r.code, name: r.name, size: r.size, qty: r.qty, last_sold: r.last_sold, unsold_value: r.unsold_value })),
    supplier_balances: slim(sup.data, (s) => ({ name: s.name, outstanding: s.outstanding })), // no phone numbers, no customer data
  }
  try {
    const answer = await askModel(key, SYSTEM, `DATA:\n${JSON.stringify(context)}\n\nQUESTION: ${question}`)
    return json(200, { answer })
  } catch (e) {
    const status = (e as any).status ?? 502
    return json(status === 429 ? 429 : 502, { error: status === 429 ? 'provider_rate_limited' : 'ai_failed', message: status === 429 ? 'The AI service is busy. Try again shortly.' : 'The AI service returned an unusable response. Nothing was changed.' })
  }
})
