import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Camera, Minus, Plus, Trash2, Pause, Play, Volume2, VolumeX, Printer, Search, UserPlus, X } from 'lucide-react'
import { supabase, rpc, newKey } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { cartTotals, fmtBDT, settlePayments, discountPercent, needsOwnerApproval, type Payment } from '../lib/finance'
import { Modal, Field, useToast, Badge } from '../components/ui'
import { Receipt, type ReceiptData } from '../components/Receipt'

type Line = { variant_id: string; code: string; name: string; size: string | null; colour: string | null; price: number; qty: number; stock: number; lineDiscount: number }
type Cust = { id: string; name: string; phone: string | null; loyalty_points: number }
const HELD_KEY = 'waza.held-bills'

function beep(ok: boolean, muted: boolean) {
  if (muted) return
  try {
    const ctx = new AudioContext(); const o = ctx.createOscillator(); const g = ctx.createGain()
    o.frequency.value = ok ? 880 : 220; o.type = ok ? 'sine' : 'square'; g.gain.value = 0.08; o.connect(g); g.connect(ctx.destination)
    o.start(); o.stop(ctx.currentTime + (ok ? 0.08 : 0.3)); setTimeout(() => void ctx.close(), 400)
  } catch { /* audio unavailable */ }
}
const readHeld = (): { id: string; at: string; lines: Line[]; customer: Cust | null }[] => { try { return JSON.parse(localStorage.getItem(HELD_KEY) ?? '[]') } catch { return [] } }
const writeHeld = (h: unknown[]) => { try { localStorage.setItem(HELD_KEY, JSON.stringify(h)) } catch { /* storage unavailable */ } }

export default function Pos() {
  const { profile, settings } = useAuth(); const toast = useToast()
  const scanRef = useRef<HTMLInputElement>(null)
  const [lines, setLines] = useState<Line[]>([]); const [customer, setCustomer] = useState<Cust | null>(null)
  const [input, setInput] = useState(''); const [results, setResults] = useState<any[]>([]); const [warn, setWarn] = useState<string | null>(null)
  const [muted, setMuted] = useState(false); const [checkout, setCheckout] = useState(false); const [receipt, setReceipt] = useState<ReceiptData | null>(null)
  const [held, setHeld] = useState(readHeld()); const [showHeld, setShowHeld] = useState(false); const [camera, setCamera] = useState(false); const [custModal, setCustModal] = useState(false)
  const [shiftOpen, setShiftOpen] = useState<boolean | null>(null)

  useEffect(() => { void supabase.from('shifts').select('id').eq('status', 'open').maybeSingle().then(({ data }) => setShiftOpen(!!data)) }, [])
  useEffect(() => { scanRef.current?.focus() }, [checkout, receipt, custModal, camera, showHeld])

  const addVariant = useCallback((v: any, p: any) => {
    if (p.status !== 'active' || !v.active) { setWarn(`${p.product_code} is archived and cannot be sold.`); beep(false, muted); return }
    setLines((ls) => {
      const price = Number(v.price_override ?? p.selling_price); const i = ls.findIndex((l) => l.variant_id === v.id)
      if (i >= 0) return ls.map((l, k) => (k === i ? { ...l, qty: l.qty + 1, stock: v.quantity, price } : l))
      return [...ls, { variant_id: v.id, code: p.product_code, name: p.name, size: v.size, colour: v.colour, price, qty: 1, stock: v.quantity, lineDiscount: 0 }]
    })
    setWarn(v.quantity <= 0 ? `${p.product_code} ${v.size ?? ''} is out of stock.` : null); beep(v.quantity > 0, muted)
  }, [muted])

  async function scan(code: string) {
    const c = code.trim().toUpperCase(); if (!c) return
    const { data, error } = await supabase.from('product_variants').select('id,size,colour,barcode,price_override,quantity,active,products!inner(id,product_code,name,selling_price,status)').eq('barcode', c).maybeSingle()
    if (error) { toast.err(error.message); return }
    if (!data) { setWarn(`Unknown barcode: ${c}`); beep(false, muted); return }
    addVariant(data, (data as any).products)
  }
  useEffect(() => {
    const q = input.trim().replace(/[,()%]/g, ' ')
    if (q.length < 2) { setResults([]); return }
    const t = setTimeout(async () => {
      const { data } = await supabase.from('products').select('id,product_code,name,name_bn,selling_price,status,product_variants(id,size,colour,barcode,price_override,quantity,active)')
        .or(`product_code.ilike.%${q}%,name.ilike.%${q}%,name_bn.ilike.%${q}%,colour.ilike.%${q}%`).eq('status', 'active').limit(8)
      setResults(data ?? [])
    }, 200)
    return () => clearTimeout(t)
  }, [input])

  const taxRate = settings?.tax_enabled ? Number(settings.tax_rate) : 0
  const gross = useMemo(() => cartTotals(lines.map((l) => ({ price: l.price, qty: l.qty, lineDiscount: l.lineDiscount })), null, taxRate), [lines, taxRate])
  const setQty = (id: string, d: number) => setLines((ls) => ls.map((l) => (l.variant_id === id ? { ...l, qty: Math.max(1, l.qty + d) } : l)))
  const hold = () => { if (!lines.length) return; setWarn(null); const h = [...held, { id: newKey(), at: new Date().toISOString(), lines, customer }]; setHeld(h); writeHeld(h); setLines([]); setCustomer(null); toast.ok('Bill held. Stock is not reserved.') }
  const resume = (id: string) => { const h = held.find((x) => x.id === id); if (!h) return; if (lines.length && !confirm('Replace the current cart with this held bill?')) return; setLines(h.lines); setCustomer(h.customer); setWarn(null); const rest = held.filter((x) => x.id !== id); setHeld(rest); writeHeld(rest); setShowHeld(false) }

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'F2') { e.preventDefault(); scanRef.current?.focus() }
      if (e.key === 'F4' && lines.length) { e.preventDefault(); setCheckout(true) }
      if (e.key === 'F8') { e.preventDefault(); hold() }
    }
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h)
  })

  return (
    <div className="mx-auto grid max-w-7xl gap-4 lg:grid-cols-[1fr_380px]">
      <section className="min-w-0 space-y-3">
        {shiftOpen === false && settings?.require_open_shift && <div className="rounded-md bg-marigold-50 p-3 text-sm text-[#8A5F00]">No cash shift is open. <Link className="underline" to="/staff/cash">Open a shift</Link> before selling.</div>}
        <div className="panel p-3">
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search size={16} className="absolute left-3 top-3 text-ink-300" />
              <input ref={scanRef} className="input !min-h-[48px] !pl-9 text-base" aria-label="Scan barcode or search products" placeholder="Scan barcode or type a name / code…  " value={input} autoComplete="off"
                onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void scan(input); setInput(''); setResults([]) } }} />
            </div>
            {'BarcodeDetector' in window && <button className="btn-ghost !min-h-[48px]" onClick={() => setCamera(true)} aria-label="Scan with camera"><Camera size={18} /></button>}
            <button className="btn-ghost !min-h-[48px]" onClick={() => setMuted(!muted)} aria-label={muted ? 'Unmute scan sound' : 'Mute scan sound'}>{muted ? <VolumeX size={18} /> : <Volume2 size={18} />}</button>
          </div>
          {warn && <p role="alert" className="mt-2 rounded-md bg-brick-50 px-3 py-2 text-sm font-medium text-brick">⚠ {warn}</p>}
          {results.length > 0 && (
            <ul className="mt-2 max-h-72 divide-y divide-ink-100 overflow-y-auto rounded-md border border-ink-100">
              {results.map((p) => (
                <li key={p.id} className="p-2">
                  <div className="text-sm font-medium">{p.product_code} · {p.name}{p.name_bn ? ` / ${p.name_bn}` : ''} <span className="font-normal text-ink-500">{fmtBDT(p.selling_price)}</span></div>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {(p.product_variants as any[]).filter((v) => v.active).map((v) => (
                      <button key={v.id} className={`btn-ghost !min-h-[36px] !px-2.5 ${v.quantity <= 0 ? 'opacity-50' : ''}`} onClick={() => { addVariant(v, p); setInput(''); setResults([]) }}>
                        {v.size ?? 'One size'}{v.colour ? ` ${v.colour}` : ''} <span className="text-xs text-ink-500">({v.quantity})</span>
                      </button>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="panel">
          {lines.length === 0 ? <p className="p-10 text-center text-sm text-ink-500">Scan a size barcode to start a bill.</p> : (
            <ul className="divide-y divide-ink-100">
              {lines.map((l) => (
                <li key={l.variant_id} className="flex flex-wrap items-center gap-3 p-3">
                  <div className="min-w-[160px] flex-1">
                    <div className="text-sm font-medium">{l.name}</div>
                    <div className="text-xs text-ink-500">{l.code} · {l.size ?? 'One size'}{l.colour ? ` · ${l.colour}` : ''} · {fmtBDT(l.price)}</div>
                    {l.stock <= 0 ? <Badge tone="brick">Out of stock</Badge> : l.qty > l.stock ? <Badge tone="brick">Only {l.stock} in stock</Badge> : l.stock <= 2 ? <Badge tone="marigold">{l.stock} left</Badge> : null}
                  </div>
                  <div className="flex items-center gap-1">
                    <button className="btn-ghost !min-h-[44px] !px-3" onClick={() => setQty(l.variant_id, -1)} aria-label="Decrease quantity"><Minus size={14} /></button>
                    <span className="w-8 text-center font-semibold" aria-label="Quantity">{l.qty}</span>
                    <button className="btn-ghost !min-h-[44px] !px-3" onClick={() => setQty(l.variant_id, 1)} aria-label="Increase quantity"><Plus size={14} /></button>
                  </div>
                  <input className="input !w-24" inputMode="decimal" aria-label="Line discount (৳)" placeholder="Disc ৳" value={l.lineDiscount || ''} onChange={(e) => setLines((ls) => ls.map((x) => (x.variant_id === l.variant_id ? { ...x, lineDiscount: Math.max(0, Math.min(Number(e.target.value) || 0, x.price * x.qty)) } : x)))} />
                  <div className="w-24 text-right font-semibold">{fmtBDT(l.price * l.qty - l.lineDiscount)}</div>
                  <button className="p-2 text-ink-500 hover:text-brick" onClick={() => { setWarn(null); setLines((ls) => ls.filter((x) => x.variant_id !== l.variant_id)) }} aria-label={`Remove ${l.name}`}><Trash2 size={16} /></button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <aside className="space-y-3">
        <div className="panel p-3">
          <div className="mb-2 flex items-center justify-between"><span className="label !mb-0">Customer (optional)</span>
            {customer ? <button className="text-xs text-ink-500 underline" onClick={() => setCustomer(null)}>Remove</button> : <button className="flex items-center gap-1 text-xs underline" onClick={() => setCustModal(true)}>Add</button>}</div>
          {customer ? <div className="text-sm"><b>{customer.name}</b> {customer.phone} <Badge tone="leaf">{customer.loyalty_points} pts</Badge></div> : <button className="btn-ghost w-full" onClick={() => setCustModal(true)}><UserPlus size={16} />Find or add customer</button>}
        </div>
        <div className="panel space-y-1 p-3 text-sm">
          <Row k="Subtotal" v={fmtBDT(gross.subtotal)} />{gross.lineDiscounts > 0 && <Row k="Line discounts" v={`-${fmtBDT(gross.lineDiscounts)}`} />}
          {taxRate > 0 && <Row k={`${settings?.tax_label} ${taxRate}%`} v={fmtBDT(gross.tax)} />}
          <div className="flex justify-between border-t border-ink-100 pt-2 text-xl font-bold"><span>Total</span><span>{fmtBDT(gross.total)}</span></div>
          <button className="btn-leaf mt-2 w-full !min-h-[52px] text-base" disabled={!lines.length || lines.some((l) => l.stock <= 0)} onClick={() => setCheckout(true)}>Checkout<span className="hidden md:inline"> (F4)</span></button>
          <div className="grid grid-cols-2 gap-2 pt-1"><button className="btn-ghost" disabled={!lines.length} onClick={hold}><Pause size={14} />Hold<span className="hidden md:inline"> (F8)</span></button>
            <button className="btn-ghost" onClick={() => setShowHeld(true)}><Play size={14} />Held ({held.length})</button></div>
          {lines.length > 0 && <button className="w-full pt-1 text-xs text-ink-500 underline" onClick={() => confirm('Clear the whole cart?') && (setWarn(null), setLines([]))}>Clear cart</button>}
        </div>
      </aside>

      {checkout && <Checkout lines={lines} customer={customer} onClose={() => setCheckout(false)} role={profile!.role}
        onDone={(r) => { setCheckout(false); setLines([]); setCustomer(null); setReceipt(r); setShiftOpen(true) }} />}
      {receipt && <ReceiptModal data={receipt} onClose={() => setReceipt(null)} />}
      {custModal && <CustomerPicker onClose={() => setCustModal(false)} onPick={(c) => { setCustomer(c); setCustModal(false) }} />}
      {camera && <CameraScan onClose={() => setCamera(false)} onCode={(c) => void scan(c)} />}
      {showHeld && <Modal title="Held bills" onClose={() => setShowHeld(false)}>{held.length === 0 ? <p className="text-sm text-ink-500">No held bills on this device.</p> : (
        <ul className="divide-y divide-ink-100">{held.map((h) => <li key={h.id} className="flex items-center justify-between py-2 text-sm"><span>{h.lines.length} items · {new Date(h.at).toLocaleTimeString()} {h.customer?.name}</span>
          <span className="flex gap-2"><button className="btn-ghost" onClick={() => resume(h.id)}>Resume</button><button className="btn-ghost" aria-label="Discard held bill" onClick={() => { const r = held.filter((x) => x.id !== h.id); setHeld(r); writeHeld(r) }}><X size={14} /></button></span></li>)}</ul>)}
        <p className="mt-2 text-xs text-ink-500">Held bills live on this device only and never reserve stock. Stock is checked again at checkout.</p></Modal>}
    </div>
  )
}
const Row = ({ k, v }: { k: string; v: string }) => <div className="flex justify-between text-ink-500"><span>{k}</span><span>{v}</span></div>

function Checkout({ lines, customer, onClose, onDone, role }: { lines: Line[]; customer: Cust | null; onClose: () => void; onDone: (r: ReceiptData) => void; role: 'owner' | 'manager' | 'cashier' }) {
  const { settings } = useAuth(); const toast = useToast()
  const [dtype, setDtype] = useState<'amount' | 'percent'>('percent'); const [dval, setDval] = useState(''); const [pts, setPts] = useState(''); const [order, setOrder] = useState<'in_store' | 'online'>('in_store')
  const [pays, setPays] = useState<Payment[]>([{ method: 'cash', amount: 0 }]); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null); const [pin, setPin] = useState('')
  const attempt = useRef(newKey()) // same key on every retry of THIS bill => no duplicate sales
  const taxRate = settings?.tax_enabled ? Number(settings.tax_rate) : 0
  const discount = Number(dval) > 0 ? { type: dtype, value: Number(dval) } : null
  const loyaltyValue = Math.max(0, Math.min(Number(pts) || 0, customer?.loyalty_points ?? 0)) * Number(settings?.point_value ?? 1)
  const t = cartTotals(lines.map((l) => ({ price: l.price, qty: l.qty, lineDiscount: l.lineDiscount })), discount, taxRate, loyaltyValue)
  const pct = discountPercent(t.subtotal, t.lineDiscounts + t.orderDiscount)
  const limit = role === 'owner' ? 100 : role === 'manager' ? Number(settings?.manager_discount_limit ?? 20) : Number(settings?.cashier_discount_limit ?? 10)
  const approval = needsOwnerApproval(pct, limit, role)
  const needPin = approval || (err ?? '').includes('OWNER_APPROVAL')
  const st = settlePayments(t.total, pays.filter((p) => p.amount > 0))
  const setPay = (i: number, patch: Partial<Payment>) => setPays((ps) => ps.map((p, k) => (k === i ? { ...p, ...patch } : p)))
  const fillRest = (i: number) => { const others = pays.reduce((a, p, k) => (k === i ? a : a + p.amount), 0); setPay(i, { amount: Math.max(0, +(t.total - others).toFixed(2)) }) }

  async function complete() {
    setBusy(true); setErr(null)
    try {
      const r = await rpc<{ sale_id: string; error?: string; message?: string }>('complete_sale', {
        p: { idempotency_key: attempt.current, approval_pin: pin || undefined, customer_id: customer?.id ?? null, order_type: order, discount, loyalty_redeem: Number(pts) || 0,
          items: lines.map((l) => ({ variant_id: l.variant_id, quantity: l.qty, line_discount: l.lineDiscount })), payments: pays.filter((p) => p.amount > 0) } })
      if (r.error) throw new Error(r.error + ': ' + (r.message ?? ''))
      const receipt = await rpc<ReceiptData>('sale_receipt', { p_sale: r.sale_id })
      onDone(receipt)
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); toast.err(e) } finally { setBusy(false) }
  }
  return (
    <Modal title="Checkout" onClose={onClose} wide>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-3">
          <div className="grid grid-cols-[110px_1fr] gap-2"><Field label="Discount"><select className="input" value={dtype} onChange={(e) => setDtype(e.target.value as any)}><option value="percent">%</option><option value="amount">৳ amount</option></select></Field>
            <Field label="Value" hint={`Your limit: ${limit}%`}><input className="input" inputMode="decimal" value={dval} onChange={(e) => setDval(e.target.value)} /></Field></div>
          {approval && <p role="alert" className="rounded-md bg-brick-50 p-2 text-sm text-brick">⚠ This discount ({pct.toFixed(1)}%) is over your limit. Enter the owner's approval PIN, or ask the owner to complete this sale.</p>}
          {needPin && <Field label="Owner approval PIN"><input className="input" type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(e.target.value)} /></Field>}
          {customer && settings?.loyalty_enabled && <Field label={`Redeem points (have ${customer.loyalty_points}; 1 pt = ${fmtBDT(settings.point_value)})`}><input className="input" inputMode="numeric" value={pts} onChange={(e) => setPts(e.target.value)} /></Field>}
          <Field label="Order type"><select className="input" value={order} onChange={(e) => setOrder(e.target.value as any)}><option value="in_store">In-store</option><option value="online">Online order</option></select></Field>
          <div className="space-y-1 rounded-md bg-ink-50 p-3 text-sm">
            <Row k="Subtotal" v={fmtBDT(t.subtotal)} /><Row k="Discounts" v={`-${fmtBDT(t.lineDiscounts + t.orderDiscount + t.loyalty)}`} />{t.tax > 0 && <Row k="Tax" v={fmtBDT(t.tax)} />}
            <div className="flex justify-between pt-1 text-lg font-bold text-ink"><span>Total due</span><span>{fmtBDT(t.total)}</span></div>
            <p className="text-xs text-ink-500">Preview only — the server recalculates prices, discounts and totals.</p>
          </div>
        </div>
        <div className="space-y-2">
          <div className="label">Payments (split allowed)</div>
          {pays.map((p, i) => (
            <div key={i} className="space-y-1 rounded-md border border-ink-100 p-2">
              <div className="flex gap-2">
                <select className="input" aria-label="Payment method" value={p.method} onChange={(e) => setPay(i, { method: e.target.value as Payment['method'] })}><option value="cash">Cash</option><option value="card">Card</option><option value="bkash">bKash</option><option value="nagad">Nagad</option></select>
                <input className="input" inputMode="decimal" aria-label="Amount" value={p.amount || ''} onChange={(e) => setPay(i, { amount: Number(e.target.value) || 0 })} />
                <button className="btn-ghost !px-2 text-xs" onClick={() => fillRest(i)}>Rest</button>
                {pays.length > 1 && <button className="btn-ghost !px-2" aria-label="Remove payment" onClick={() => setPays(pays.filter((_, k) => k !== i))}><X size={14} /></button>}
              </div>
              {p.method !== 'cash' && <input className="input" aria-label="Reference" placeholder={p.method === 'card' ? 'Last 4 digits / slip no. (optional)' : 'Transaction ID (required)'} value={p.reference ?? ''} onChange={(e) => setPay(i, { reference: e.target.value })} />}
            </div>
          ))}
          <button className="btn-ghost w-full" onClick={() => setPays([...pays, { method: 'bkash', amount: 0 }])}><Plus size={14} />Add payment</button>
          <p className="text-xs text-ink-500">Card, bKash and Nagad are recorded manually; WAZA does not verify them with the provider.</p>
          {st.ok ? <p className="font-semibold text-leaf">Change to return: {fmtBDT(st.change)}</p> : <p className="text-sm font-medium text-brick">{st.error}{st.due > 0 ? `: ${fmtBDT(st.due)} still due` : ''}</p>}
          {err && <p role="alert" className="rounded-md bg-brick-50 p-2 text-sm text-brick">The sale may not have been saved. Pressing Complete again is safe — it will never charge twice. ({err})</p>}
          <button className="btn-leaf w-full !min-h-[52px] text-base" disabled={busy || !st.ok || (needPin && !pin)} onClick={() => void complete()}>{busy ? 'Saving…' : `Complete sale · ${fmtBDT(t.total)}`}</button>
        </div>
      </div>
    </Modal>
  )
}

function ReceiptModal({ data, onClose }: { data: ReceiptData; onClose: () => void }) {
  const [copy, setCopy] = useState<'Customer copy' | 'Store copy'>('Customer copy'); const [printed, setPrinted] = useState(data.sale.print_count > 0); const toast = useToast()
  const print = (c: 'Customer copy' | 'Store copy') => {
    setCopy(c)
    setTimeout(() => { try { window.print(); void rpc('mark_printed', { p_sale: data.sale.id }).then(() => setPrinted(true)).catch(() => {}) } catch { toast.err(new Error('Printing failed. The sale is saved — reprint from Invoices.')) } }, 60)
  }
  return (
    <Modal title={`Sale saved · ${data.sale.invoice_no}`} onClose={onClose}>
      <p className="mb-2 rounded-md bg-leaf-50 p-2 text-sm text-leaf-700">The sale is saved. If printing fails you can reprint it any time from Invoices.</p>
      <div className="mb-3 flex justify-center overflow-x-auto"><Receipt data={data} copy={copy} duplicate={printed && copy === 'Customer copy' && data.sale.print_count > 0} /></div>
      <div className="grid grid-cols-2 gap-2"><button className="btn-primary" onClick={() => print('Customer copy')}><Printer size={16} />Customer copy</button><button className="btn-ghost" onClick={() => print('Store copy')}><Printer size={16} />Store copy</button></div>
      <button className="btn-ghost mt-2 w-full" onClick={onClose}>New sale</button>
    </Modal>
  )
}

function CustomerPicker({ onClose, onPick }: { onClose: () => void; onPick: (c: Cust) => void }) {
  const toast = useToast(); const [q, setQ] = useState(''); const [list, setList] = useState<Cust[]>([]); const [name, setName] = useState(''); const [phone, setPhone] = useState('')
  useEffect(() => {
    const s = q.trim().replace(/[,()%]/g, ' '); if (s.length < 2) { setList([]); return }
    const t = setTimeout(async () => { const { data } = await supabase.from('customers').select('id,name,phone,loyalty_points').or(`name.ilike.%${s}%,phone.ilike.%${s}%`).limit(8); setList((data as Cust[]) ?? []) }, 200)
    return () => clearTimeout(t)
  }, [q])
  async function create() {
    try { const id = await rpc<string>('upsert_customer', { p: { name, phone } }); onPick({ id, name, phone: phone || null, loyalty_points: 0 }) } catch (e) { toast.err(e) }
  }
  return (
    <Modal title="Customer" onClose={onClose}>
      <Field label="Search by name or phone"><input className="input" autoFocus value={q} onChange={(e) => setQ(e.target.value)} /></Field>
      <ul className="my-2 divide-y divide-ink-100">{list.map((c) => <li key={c.id}><button className="flex w-full justify-between py-2 text-left text-sm" onClick={() => onPick(c)}><span>{c.name} <span className="text-ink-500">{c.phone}</span></span><Badge tone="leaf">{c.loyalty_points} pts</Badge></button></li>)}</ul>
      <div className="mt-3 grid gap-2 border-t border-ink-100 pt-3"><div className="label">Or add a new customer</div>
        <input className="input" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} /><input className="input" inputMode="tel" placeholder="Phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
        <button className="btn-primary" disabled={!name.trim()} onClick={() => void create()}>Save and use</button></div>
    </Modal>
  )
}

function CameraScan({ onClose, onCode }: { onClose: () => void; onCode: (c: string) => void }) {
  const video = useRef<HTMLVideoElement>(null); const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let stop = false; let stream: MediaStream | undefined; let last = ''
    ;(async () => {
      try {
        const Det = (window as any).BarcodeDetector; const det = new Det({ formats: ['code_128'] })
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }); if (video.current) { video.current.srcObject = stream; await video.current.play() }
        const tick = async () => {
          if (stop || !video.current) return
          try { const r = await det.detect(video.current); if (r[0] && r[0].rawValue !== last) { last = r[0].rawValue; onCode(last); setTimeout(() => (last = ''), 1500) } } catch { /* frame not ready */ }
          setTimeout(tick, 250)
        }
        void tick()
      } catch { setError('Camera is not available or permission was denied.') }
    })()
    return () => { stop = true; stream?.getTracks().forEach((t) => t.stop()) }
  }, [onCode])
  return <Modal title="Camera scan" onClose={onClose}>{error ? <p className="text-sm text-brick">{error}</p> : <video ref={video} className="w-full rounded-md bg-black" muted playsInline />}<p className="mt-2 text-xs text-ink-500">Point at a Code 128 label. Each scan adds one item.</p></Modal>
}
