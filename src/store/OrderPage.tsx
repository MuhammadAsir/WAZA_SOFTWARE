import { useCallback, useEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Check } from 'lucide-react'
import { storeApi, type PublicOrder } from './api'
import { useStore } from './info'
import { fmtBDT, fmtDate } from '../lib/finance'
import { ErrorNote, Img, Skel, useTitle } from './ui'

const STEPS_ONLINE = [['pending_payment', 'Awaiting payment'], ['paid', 'Payment received'], ['confirmed', 'Confirmed'], ['processing', 'Preparing'], ['packed', 'Packed'], ['shipped', 'Shipped'], ['delivered', 'Delivered']]
const STEPS_COD = [['placed', 'Order placed'], ['confirmed', 'Confirmed'], ['processing', 'Preparing'], ['packed', 'Packed'], ['shipped', 'Shipped'], ['delivered', 'Delivered']]
const LABEL: Record<string, string> = { pending_payment: 'Awaiting payment', placed: 'Order placed', paid: 'Paid', confirmed: 'Confirmed', processing: 'Preparing your order', packed: 'Packed', shipped: 'On the way', delivered: 'Delivered', cancelled: 'Cancelled', return_requested: 'Return requested', returned: 'Returned', refunded: 'Refunded' }

export function OrderView({ o, token, phone, onChange }: { o: PublicOrder; token?: string; phone?: string; onChange: (o: PublicOrder) => void }) {
  const { info } = useStore(); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<string | null>(null); const [reason, setReason] = useState(''); const [ret, setRet] = useState(false)
  const steps = o.payment_method === 'cod' ? STEPS_COD : STEPS_ONLINE; const idx = steps.findIndex(([s]) => s === o.status); const terminal = ['cancelled', 'returned', 'refunded', 'return_requested'].includes(o.status)
  const ident = token ? { token } : { order_no: o.order_no, phone }
  const act = async (fn: () => Promise<{ ok: boolean; error?: string; order?: PublicOrder }>, fail: string) => { setBusy(true); setMsg(null); try { const r = await fn(); if (r.ok && r.order) onChange(r.order); else setMsg(fail) } catch { setMsg('Could not complete that. Check your connection.') } finally { setBusy(false) } }
  const pay = async () => { setBusy(true); setMsg(null); try { const r = await storeApi.retryPayment(o.order_no, token ?? ''); if (r.redirect_url) window.location.assign(r.redirect_url); else setMsg(r.payment_error ?? 'Could not start payment. Please try again.') } catch (e) { setMsg((e as Error).message) } finally { setBusy(false) } }
  return (
    <div className="space-y-10">
      <div className="flex flex-wrap items-end justify-between gap-4"><div><p className="eyebrow">Order</p><h1 className="display mt-1 text-5xl">{o.order_no}</h1><p className="mt-2 text-sm text-[var(--mute)]">Placed {fmtDate(o.created_at)} · {o.payment_method === 'cod' ? 'Cash on delivery' : 'Online payment'}</p></div><div className="border sf-rule px-5 py-3 text-center"><div className="eyebrow">Status</div><div className="display text-2xl" data-testid="order-status">{LABEL[o.status] ?? o.status}</div></div></div>
      {o.needs_payment && <div className="border border-[var(--turmeric)] bg-[#d9a31c1f] p-5"><p className="font-medium">Your payment is not complete yet.</p><p className="mt-1 text-sm">Your items are held for you until {o.expires_at ? fmtDate(o.expires_at) : 'a little while'}. If you already paid, it can take a minute to confirm.</p><button className="sf-btn sf-btn-dark mt-4" disabled={busy} onClick={() => void pay()}>Pay now</button></div>}
      {o.status === 'cancelled' && <p className="text-[var(--madder)]">This order was cancelled.{o.payment_status === 'paid' ? ' Your payment will be refunded; we will contact you.' : ''}</p>}
      {!terminal && idx >= 0 && <ol className="grid gap-4 sm:grid-cols-3 lg:grid-cols-7" aria-label="Order progress">{steps.map(([s, l], i) => <li key={s} className={`border-t-2 pt-3 text-sm ${i <= idx ? 'border-[var(--lamp)]' : 'sf-rule opacity-50'}`} aria-current={i === idx ? 'step' : undefined}><span className="flex items-center gap-1.5">{i < idx || (i === idx && s === 'delivered') ? <Check size={14} /> : null}{l}</span></li>)}</ol>}
      {(o.courier || o.tracking_no) && <p className="border sf-rule p-4 text-sm">Courier: <b>{o.courier ?? '—'}</b>{o.tracking_no && <> · Tracking number: <b>{o.tracking_no}</b></>}</p>}
      <div className="grid gap-10 md:grid-cols-[1fr_340px]">
        <ul className="divide-y sf-rule border-y sf-rule">{o.items.map((i, k) => <li key={k} className="flex gap-4 py-4 text-sm"><div className="w-16 shrink-0"><Img path={i.image} alt="" className="w-full object-cover" /></div><div className="flex-1"><div className="font-medium">{i.name}</div><div className="text-[var(--mute)]">{[i.size, i.colour].filter(Boolean).join(' · ')} × {i.quantity}</div></div><div>{fmtBDT(i.line_total)}</div></li>)}</ul>
        <div className="space-y-6 text-sm"><dl className="space-y-2"><div className="flex justify-between"><dt>Items</dt><dd>{fmtBDT(o.subtotal)}</dd></div>{o.discount_total > 0 && <div className="flex justify-between text-[var(--madder)]"><dt>Savings</dt><dd>−{fmtBDT(o.discount_total)}</dd></div>}<div className="flex justify-between"><dt>Delivery{o.delivery_option ? ` (${o.delivery_option})` : ''}</dt><dd>{fmtBDT(o.delivery_fee)}</dd></div><div className="flex justify-between border-t sf-rule pt-3 text-base"><dt>Total</dt><dd className="display text-2xl">{fmtBDT(o.total)}</dd></div><div className="flex justify-between text-[var(--mute)]"><dt>Payment</dt><dd>{o.payment_status === 'paid' ? 'Paid' : o.payment_status === 'cod' ? 'Pay on delivery' : o.payment_status === 'refunded' ? 'Refunded' : o.payment_status === 'failed' ? 'Failed' : o.payment_status === 'pending' ? 'Pending' : 'Unpaid'}</dd></div></dl>
          <div><div className="sf-label">Delivering to</div><p>{o.customer_name}<br />{o.address}<br />{[o.area, o.district].filter(Boolean).join(', ')}<br /><span className="text-[var(--mute)]">{o.phone_masked}</span></p></div></div>
      </div>
      {o.timeline.length > 0 && <details className="text-sm"><summary className="cursor-pointer font-semibold uppercase tracking-widest text-xs">History</summary><ul className="mt-3 space-y-1">{o.timeline.map((t, i) => <li key={i}>{fmtDate(t.at)} — {LABEL[t.status] ?? t.status}</li>)}</ul></details>}
      {msg && <ErrorNote>{msg}</ErrorNote>}
      <div className="flex flex-wrap gap-3">
        {o.can_cancel && <button className="sf-btn sf-btn-line" disabled={busy} onClick={() => confirm('Cancel this order?') && void act(() => storeApi.cancel(ident), 'This order can no longer be cancelled.')}>Cancel order</button>}
        {o.can_request_return && !ret && <button className="sf-btn sf-btn-line" onClick={() => setRet(true)}>Request a return</button>}
        {o.return_request && <p className="text-sm text-[var(--mute)]">Return request: {o.return_request}. We will contact you.</p>}
      </div>
      {ret && <div className="max-w-lg space-y-3"><label className="sf-label" htmlFor="rr">Why would you like to return it?</label><textarea id="rr" className="sf-input" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} /><button className="sf-btn sf-btn-dark" disabled={busy || reason.trim().length < 3} onClick={() => void act(() => storeApi.requestReturn({ ...ident, reason }), 'We could not send the request.')}>Send request</button></div>}
      <p className="text-sm text-[var(--mute)]">Need help? {info?.phone ?? ''}{info?.email ? ` · ${info.email}` : ''} · <Link to="/contact" className="underline">Contact us</Link></p>
    </div>
  )
}

export default function OrderPage() {
  const { orderNo } = useParams(); const [sp] = useSearchParams(); const token = sp.get('t') ?? ''; const from = sp.get('from'); const isNew = sp.get('new') === '1'
  const st = (useLocation().state ?? null) as { order?: PublicOrder; phone?: string } | null
  const [o, setO] = useState<PublicOrder | null | undefined>(st?.order && st.order.order_no === orderNo ? st.order : undefined); const [phone, setPhone] = useState(st?.phone ?? ''); const [err, setErr] = useState<string | null>(null); const [tries, setTries] = useState(0)
  useTitle(`Order ${orderNo}`)
  const load = useCallback(async () => { try { const r = await storeApi.track(token ? { token } : { order_no: orderNo, phone }); if (r.ok && r.order && r.order.order_no === orderNo) { setO(r.order); setErr(null); return r.order } if (token) setO(null); else setErr('We could not find an order with those details.'); } catch { setErr('Could not load the order. Check your connection.') } return null }, [token, orderNo, phone])
  useEffect(() => { if (token) void load(); else if (!o) setO(null) }, [token]) // eslint-disable-line react-hooks/exhaustive-deps
  // After returning from the payment page the confirmation can take a moment (the gateway notifies us separately), so we check again a few times.
  useEffect(() => { if (!o || from !== 'payment' || o.status !== 'pending_payment' || tries >= 15) return; const t = setTimeout(() => { setTries((n) => n + 1); void load() }, 3000); return () => clearTimeout(t) }, [o, from, tries, load])
  if (o === undefined) return <div className="mx-auto max-w-4xl px-4 py-16"><Skel className="h-72" /></div>
  if (!o) return (
    <div className="mx-auto max-w-md px-4 py-20"><h1 className="display text-4xl">Find your order</h1><p className="mt-2 text-[var(--mute)]">Enter the phone number you used for order {orderNo}.</p>
      <form className="mt-6 space-y-4" onSubmit={(e) => { e.preventDefault(); void load().then((r) => r && setO(r)) }}><div><label className="sf-label" htmlFor="ph">Mobile number</label><input id="ph" className="sf-input" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></div>{err && <ErrorNote>{err}</ErrorNote>}<button className="sf-btn sf-btn-dark w-full">View order</button></form></div>)
  return (
    <div className="mx-auto max-w-5xl px-4 py-12 md:px-8">
      {isNew && <div className="mb-8 border border-[var(--lamp)] p-5" role="status"><p className="display text-3xl">Thank you, {o.customer_name.split(' ')[0]}.</p><p className="mt-1 text-sm">{o.payment_method === 'cod' ? 'Your order has been received. We will confirm it shortly, and you pay when it arrives.' : 'Your order has been received.'} Save this page: it is your order link.</p></div>}
      {from === 'payment' && o.status === 'pending_payment' && tries < 15 && <div className="mb-8 border sf-rule p-4 text-sm" role="status">Confirming your payment…</div>}
      {from === 'payment' && o.payment_status === 'paid' && <div className="mb-8 border border-[var(--lamp)] p-5" role="status"><p className="display text-3xl">Payment received. Thank you!</p></div>}
      <OrderView o={o} token={token || undefined} phone={phone} onChange={setO} />
    </div>
  )
}

export function Track() {
  useTitle('Track your order'); const nav = useNavigate(); const [no, setNo] = useState(''); const [phone, setPhone] = useState(''); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false)
  async function go(e: React.FormEvent) {
    e.preventDefault(); setErr(null); setBusy(true)
    try { const r = await storeApi.track({ order_no: no.trim().toUpperCase(), phone }); if (r.ok && r.order) nav(`/order/${r.order.order_no}`, { state: { order: r.order, phone } }); else setErr('We could not find an order with those details. Check the order number and the phone number you used.') } catch { setErr('Could not reach the store. Check your connection.') } finally { setBusy(false) }
  }
  return (
    <div className="mx-auto max-w-md px-4 py-20"><h1 className="display text-5xl">Track your order</h1><p className="mt-3 text-[var(--mute)]">Enter your order number (like WZ-000123) and the phone number you ordered with.</p>
      <form className="mt-8 space-y-4" onSubmit={go}><div><label className="sf-label" htmlFor="no">Order number</label><input id="no" className="sf-input uppercase" value={no} onChange={(e) => setNo(e.target.value)} placeholder="WZ-000123" required /></div><div><label className="sf-label" htmlFor="tp">Mobile number</label><input id="tp" className="sf-input" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} required /></div>{err && <ErrorNote>{err}</ErrorNote>}<button className="sf-btn sf-btn-dark w-full" disabled={busy}>{busy ? 'Looking…' : 'Track order'}</button></form></div>
  )
}
