import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { storeApi } from './api'
import { useCart, useQuote } from './cart'
import { useStore } from './info'
import { fmtBDT } from '../lib/finance'
import { DISTRICTS } from './defaults'
import { ErrorNote, Img, Skel, useTitle } from './ui'

const KEY = 'waza.checkout.key'
const idemKey = () => { try { let k = sessionStorage.getItem(KEY); if (!k) { k = crypto.randomUUID(); sessionStorage.setItem(KEY, k) } return k } catch { return crypto.randomUUID() } }
const clearKey = () => { try { sessionStorage.removeItem(KEY) } catch { /* ignore */ } }

export function CartPage() {
  useTitle('Your bag'); const { lines, setQty, remove } = useCart(); const { quote } = useQuote(); const nav = useNavigate()
  const q = (id: string) => quote?.lines.find((l) => l.variant_id === id)
  if (!lines.length) return <div className="mx-auto max-w-xl py-28 text-center"><h1 className="display text-5xl">Your bag is empty</h1><Link to="/shop" className="sf-btn sf-btn-dark mt-8">Start shopping</Link></div>
  return (
    <div className="mx-auto max-w-5xl px-4 py-12 md:px-8"><h1 className="display text-5xl">Your bag</h1>
      <div className="mt-8 grid gap-10 md:grid-cols-[1fr_320px]">
        <ul className="divide-y sf-rule border-y sf-rule">{lines.map((l) => { const s = q(l.variantId); return (
          <li key={l.variantId} className="flex gap-4 py-5"><Link to={`/product/${l.slug}`} className="w-24 shrink-0"><Img path={s?.image ?? l.image} alt={l.name} className="w-full object-cover" /></Link>
            <div className="flex-1 text-sm"><div className="display text-xl">{l.name}</div><div className="text-[var(--mute)]">{[l.size, l.colour].filter(Boolean).join(' · ')}</div>{s && !s.ok && <p className="mt-1 text-[var(--madder)]">{s.issue === 'stock' ? `Only ${s.available} left. Please lower the quantity.` : 'This item is no longer available.'}</p>}
              <div className="mt-3 flex items-center gap-4"><label className="flex items-center gap-2">Qty<select className="sf-input !min-h-[40px] !w-20" value={l.qty} onChange={(e) => setQty(l.variantId, Number(e.target.value))}>{Array.from({ length: 10 }, (_, i) => i + 1).map((n) => <option key={n}>{n}</option>)}</select></label><button className="text-xs underline" onClick={() => remove(l.variantId)}>Remove</button></div></div>
            <div className="text-right font-medium">{s?.line_total != null ? fmtBDT(s.line_total) : <Skel className="h-5 w-16" />}</div></li>) })}</ul>
        <aside className="h-fit border sf-rule p-6"><h2 className="display text-2xl">Summary</h2><dl className="mt-4 space-y-2 text-sm"><div className="flex justify-between"><dt>Subtotal</dt><dd>{quote ? fmtBDT(quote.subtotal) : '…'}</dd></div>{quote && quote.discount > 0 && <div className="flex justify-between text-[var(--madder)]"><dt>Savings</dt><dd>−{fmtBDT(quote.discount)}</dd></div>}<div className="flex justify-between border-t sf-rule pt-3 text-lg"><dt>Items total</dt><dd className="display text-2xl">{quote ? fmtBDT(quote.items_total) : '…'}</dd></div></dl><p className="mt-2 text-xs text-[var(--mute)]">Delivery is added at checkout.</p>
          <button className="sf-btn sf-btn-dark mt-5 w-full" disabled={!quote?.ok} onClick={() => nav('/checkout')}>Checkout</button></aside></div></div>
  )
}

export default function Checkout() {
  useTitle('Checkout'); const nav = useNavigate(); const { info, loading: infoLoading } = useStore(); const { lines, clear } = useCart()
  const [f, setF] = useState({ name: '', phone: '', email: '', line: '', district: '', area: '', notes: '' }); const [delivery, setDelivery] = useState(''); const [pm, setPm] = useState<'cod' | 'online' | ''>(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null); const [fieldErr, setFieldErr] = useState<Record<string, string>>({})
  const { quote, loading: ql } = useQuote(delivery || undefined)
  useEffect(() => { if (info?.delivery.length && !delivery) setDelivery(info.delivery[0].id) }, [info, delivery])
  useEffect(() => { if (info && !pm) setPm(info.cod_enabled ? 'cod' : info.online_payments ? 'online' : '') }, [info, pm])
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }))
  const providerLabel = info?.payment_provider === 'mock' ? 'Test payment (no real money is taken)' : 'Pay online: bKash, Nagad, cards, internet banking'
  const issues = useMemo(() => quote?.lines.filter((l) => !l.ok) ?? [], [quote])
  function validate() {
    const e: Record<string, string> = {}; const ph = f.phone.replace(/\D/g, '')
    if (f.name.trim().length < 2) e.name = 'Please enter your full name.'
    if (!/^(88)?01[3-9]\d{8}$/.test(ph)) e.phone = 'Enter a Bangladeshi mobile number like 01712345678.'
    if (f.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email)) e.email = 'That email address does not look right.'
    if (f.line.trim().length < 5) e.line = 'Please enter your full delivery address.'
    if (f.district.trim().length < 2) e.district = 'Please choose your district.'
    if (!delivery) e.delivery = 'Choose a delivery option.'; if (!pm) e.pm = 'Choose how you will pay.'
    setFieldErr(e); return Object.keys(e).length === 0
  }
  async function place() {
    setErr(null); if (!validate()) { setErr('Please fix the highlighted fields.'); return }
    setBusy(true)
    try {
      const r = await storeApi.checkout({ idempotency_key: idemKey(), customer: { name: f.name, phone: f.phone, email: f.email || undefined }, address: { line: f.line, district: f.district, area: f.area || undefined }, delivery_option_id: delivery, payment_method: pm, notes: f.notes || undefined, items: lines.map((l) => ({ variant_id: l.variantId, quantity: l.qty })) })
      clearKey(); clear()
      if (r.redirect_url) { window.location.assign(r.redirect_url); return }
      nav(`/order/${r.order_no}?t=${r.token}${r.payment_error ? '&pay=failed' : '&new=1'}`)
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  if (!lines.length && !busy) return <div className="mx-auto max-w-xl py-28 text-center"><h1 className="display text-5xl">Your bag is empty</h1><Link to="/shop" className="sf-btn sf-btn-dark mt-8">Start shopping</Link></div>
  if (infoLoading) return <div className="mx-auto max-w-3xl p-12"><Skel className="h-64" /></div>
  const closed = !info?.online_orders_enabled
  const field = ({ k, label, type = 'text', hint, ...rest }: { k: keyof typeof f; label: string; type?: string; hint?: string } & Record<string, unknown>) => (
    <div key={k}><label className="sf-label" htmlFor={`f-${k}`}>{label}</label><input id={`f-${k}`} className="sf-input" type={type} value={f[k]} aria-invalid={!!fieldErr[k]} aria-describedby={fieldErr[k] ? `e-${k}` : undefined} onChange={(e) => set(k, e.target.value)} {...rest} />{hint && !fieldErr[k] && <p className="mt-1 text-xs text-[var(--mute)]">{hint}</p>}{fieldErr[k] && <p id={`e-${k}`} role="alert" className="mt-1 text-sm text-[var(--madder)]">{fieldErr[k]}</p>}</div>)
  return (
    <div className="mx-auto max-w-6xl px-4 py-12 md:px-8"><h1 className="display text-5xl">Checkout</h1>
      {closed && <div className="mt-6"><ErrorNote>Online ordering is not open yet. {info?.phone ? `Please call ${info.phone}.` : 'Please check back soon.'}</ErrorNote></div>}
      <div className="mt-8 grid gap-12 md:grid-cols-[1fr_380px]">
        <div className="space-y-10">
          <section aria-labelledby="c1"><h2 id="c1" className="display text-2xl">Contact</h2><div className="mt-4 grid gap-4 sm:grid-cols-2">{field({ k: 'name', label: 'Full name', autoComplete: 'name' })}{field({ k: 'phone', label: 'Mobile number', type: 'tel', inputMode: 'tel', autoComplete: 'tel', hint: 'We will call or message this number about your delivery.' })}<div className="sm:col-span-2">{field({ k: 'email', label: 'Email (optional)', type: 'email', autoComplete: 'email' })}</div></div></section>
          <section aria-labelledby="c2"><h2 id="c2" className="display text-2xl">Delivery address</h2><div className="mt-4 grid gap-4 sm:grid-cols-2"><div className="sm:col-span-2">{field({ k: 'line', label: 'Address', autoComplete: 'street-address', hint: 'House, road, area, any landmark.' })}</div>
            <div><label className="sf-label" htmlFor="f-district">District</label><input id="f-district" list="districts" className="sf-input" value={f.district} aria-invalid={!!fieldErr.district} onChange={(e) => set('district', e.target.value)} autoComplete="address-level2" /><datalist id="districts">{DISTRICTS.map((d) => <option key={d} value={d} />)}</datalist>{fieldErr.district && <p role="alert" className="mt-1 text-sm text-[var(--madder)]">{fieldErr.district}</p>}</div>{field({ k: 'area', label: 'Area / thana (optional)' })}</div></section>
          <section aria-labelledby="c3"><h2 id="c3" className="display text-2xl">Delivery</h2>
            {!info?.delivery.length ? <div className="mt-4"><ErrorNote>Delivery is not set up yet.</ErrorNote></div> : <div className="mt-4 space-y-2" role="radiogroup" aria-label="Delivery option">{info.delivery.map((o) => { const free = o.free_over != null && quote && quote.items_total >= o.free_over; return (
              <label key={o.id} className={`flex cursor-pointer items-center justify-between border p-4 ${delivery === o.id ? 'border-[var(--lamp)] bg-white/60' : 'sf-rule'}`}><span className="flex items-center gap-3"><input type="radio" name="delivery" checked={delivery === o.id} onChange={() => setDelivery(o.id)} /><span><span className="font-medium">{o.name}</span>{o.eta && <span className="block text-sm text-[var(--mute)]">{o.eta}</span>}{o.free_over && <span className="block text-xs text-[var(--mute)]">Free for items totalling ৳{o.free_over} or more</span>}</span></span><span>{free || o.fee === 0 ? 'Free' : fmtBDT(o.fee)}</span></label>) })}</div>}</section>
          <section aria-labelledby="c4"><h2 id="c4" className="display text-2xl">Payment</h2>
            <div className="mt-4 space-y-2" role="radiogroup" aria-label="Payment method">
              {info?.cod_enabled && <label className={`flex cursor-pointer items-center gap-3 border p-4 ${pm === 'cod' ? 'border-[var(--lamp)] bg-white/60' : 'sf-rule'}`}><input type="radio" name="pm" checked={pm === 'cod'} onChange={() => setPm('cod')} /><span><span className="font-medium">Cash on delivery</span><span className="block text-sm text-[var(--mute)]">Pay when your order arrives. We may call to confirm it first.</span></span></label>}
              {info?.online_payments && <label className={`flex cursor-pointer items-center gap-3 border p-4 ${pm === 'online' ? 'border-[var(--lamp)] bg-white/60' : 'sf-rule'}`}><input type="radio" name="pm" checked={pm === 'online'} onChange={() => setPm('online')} /><span><span className="font-medium">{providerLabel}</span><span className="block text-sm text-[var(--mute)]">You will be taken to a secure payment page. Your items are held for {info.reservation_minutes} minutes while you pay.</span></span></label>}
              {!info?.cod_enabled && !info?.online_payments && <ErrorNote>No payment method is available yet.</ErrorNote>}
              {fieldErr.pm && <p role="alert" className="text-sm text-[var(--madder)]">{fieldErr.pm}</p>}</div></section>
          <div><label className="sf-label" htmlFor="f-notes">Order note (optional)</label><textarea id="f-notes" className="sf-input" maxLength={500} value={f.notes} onChange={(e) => set('notes', e.target.value)} /></div>
        </div>
        <aside className="h-fit border sf-rule p-6 md:sticky md:top-24" aria-label="Order summary"><h2 className="display text-2xl">Your order</h2>
          <ul className="mt-4 divide-y sf-rule">{(quote?.lines ?? []).map((l) => <li key={l.variant_id} className="flex gap-3 py-3 text-sm"><div className="w-14 shrink-0"><Img path={l.image} alt="" className="w-full object-cover" /></div><div className="flex-1"><div className="font-medium">{l.name}</div><div className="text-[var(--mute)]">{[l.size, l.colour].filter(Boolean).join(' · ')} × {l.quantity}</div>{!l.ok && <div className="text-[var(--madder)]">{l.issue === 'stock' ? `Only ${l.available} left` : 'Unavailable'}</div>}</div><div>{l.line_total != null ? fmtBDT(l.line_total) : ''}</div></li>)}{!quote && ql && <Skel className="my-3 h-16" />}</ul>
          <dl className="mt-4 space-y-2 border-t sf-rule pt-4 text-sm"><div className="flex justify-between"><dt>Items</dt><dd>{quote ? fmtBDT(quote.subtotal) : '…'}</dd></div>{quote && quote.discount > 0 && <div className="flex justify-between text-[var(--madder)]"><dt>Savings</dt><dd>−{fmtBDT(quote.discount)}</dd></div>}<div className="flex justify-between"><dt>Delivery</dt><dd>{quote ? (quote.delivery_fee > 0 ? fmtBDT(quote.delivery_fee) : delivery ? 'Free' : '—') : '…'}</dd></div><div className="flex justify-between border-t sf-rule pt-3"><dt className="text-base">Total</dt><dd className="display text-3xl">{quote ? fmtBDT(quote.total) : '…'}</dd></div></dl>
          {issues.length > 0 && <div className="mt-4"><ErrorNote>Some items changed. Update your bag before you pay.</ErrorNote><Link to="/cart" className="mt-2 block text-sm underline">Review bag</Link></div>}
          {err && <div className="mt-4"><ErrorNote>{err}</ErrorNote></div>}
          <button className="sf-btn sf-btn-dark mt-5 w-full" disabled={busy || closed || !quote?.ok || ql} onClick={() => void place()}>{busy ? 'Placing your order…' : pm === 'online' ? 'Place order & pay' : 'Place order'}</button>
          <p className="mt-3 text-xs text-[var(--mute)]">By ordering you agree to our <Link className="underline" to="/terms">terms</Link> and <Link className="underline" to="/privacy">privacy policy</Link>. Pressing the button twice never places two orders.</p></aside>
      </div>
    </div>
  )
}
