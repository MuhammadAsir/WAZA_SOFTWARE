import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { rpc, newKey, supabase } from '../lib/supabase'
import { fmtBDT, fmtDate, round2, dhakaToday } from '../lib/finance'
import { Badge, Empty, Field, PageHeader, Spinner, Table, useAsync, useToast } from '../components/ui'
import { VariantPicker, type PickedVariant } from '../components/VariantPicker'

const TABS = ['Receive stock', 'Adjust', 'Physical count', 'Alerts & intelligence', 'Movements'] as const
export default function Inventory() {
  const [tab, setTab] = useState<(typeof TABS)[number]>('Receive stock')
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Stock" />
      <div className="mb-3 flex gap-1 overflow-x-auto" role="tablist">{TABS.map((t) => <button key={t} role="tab" aria-selected={tab === t} className={`whitespace-nowrap rounded-md px-3 py-2 text-sm ${tab === t ? 'bg-ink text-white' : 'bg-white text-ink-700 border border-ink-100'}`} onClick={() => setTab(t)}>{t}</button>)}</div>
      {tab === 'Receive stock' && <Receive />}{tab === 'Adjust' && <Adjust />}{tab === 'Physical count' && <Count />}{tab === 'Alerts & intelligence' && <Intelligence />}{tab === 'Movements' && <Movements />}
    </div>
  )
}

function Receive() {
  const toast = useToast(); const sup = useAsync(async () => (await supabase.from('suppliers').select('id,name').eq('active', true).order('name')).data ?? [], [])
  const [supplier, setSupplier] = useState(''); const [ref, setRef] = useState(''); const [date, setDate] = useState(dhakaToday()); const [paid, setPaid] = useState(''); const [method, setMethod] = useState('cash'); const [notes, setNotes] = useState('')
  const [items, setItems] = useState<{ v: PickedVariant; qty: string; cost: string }[]>([]); const [key, setKey] = useState(newKey()); const [busy, setBusy] = useState(false)
  const total = round2(items.reduce((a, i) => a + (Number(i.qty) || 0) * (Number(i.cost) || 0), 0))
  async function submit() {
    setBusy(true)
    try {
      await rpc('receive_purchase', { p: { idempotency_key: key, supplier_id: supplier, reference: ref, purchase_date: date, notes, paid_amount: Number(paid) || 0, payment_method: method, items: items.map((i) => ({ variant_id: i.v.id, quantity: Number(i.qty), unit_cost: Number(i.cost) })) } })
      toast.ok('Stock received. Average costs updated.'); setItems([]); setPaid(''); setRef(''); setKey(newKey())
    } catch (e) { toast.err(e) } finally { setBusy(false) }
  }
  if (sup.loading) return <Spinner />
  return (
    <div className="panel space-y-3 p-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Supplier"><select className="input" value={supplier} onChange={(e) => setSupplier(e.target.value)}><option value="">Select…</option>{(sup.data ?? []).map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        <Field label="Invoice / reference"><input className="input" value={ref} onChange={(e) => setRef(e.target.value)} /></Field>
        <Field label="Purchase date"><input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      </div>
      <VariantPicker onPick={(v) => setItems((l) => (l.some((x) => x.v.id === v.id) ? l : [...l, { v, qty: '', cost: '' }]))} />
      {items.length === 0 ? <Empty text="Add the sizes received in this shipment." /> : (
        <Table head={['Item', 'Qty', 'Unit cost ৳', 'Line', '']}>
          {items.map((i, k) => (
            <tr key={i.v.id}><td className="td">{i.v.label}<div className="text-xs text-ink-500">On hand {i.v.stock}</div></td>
              <td className="td"><input className="input !w-20" inputMode="numeric" aria-label="Quantity" value={i.qty} onChange={(e) => setItems(items.map((x, j) => (j === k ? { ...x, qty: e.target.value } : x)))} /></td>
              <td className="td"><input className="input !w-24" inputMode="decimal" aria-label="Unit cost" value={i.cost} onChange={(e) => setItems(items.map((x, j) => (j === k ? { ...x, cost: e.target.value } : x)))} /></td>
              <td className="td">{fmtBDT((Number(i.qty) || 0) * (Number(i.cost) || 0))}</td><td className="td"><button aria-label="Remove" onClick={() => setItems(items.filter((_, j) => j !== k))}><Trash2 size={15} /></button></td></tr>))}
        </Table>)}
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label="Amount paid now (৳)"><input className="input" inputMode="decimal" value={paid} onChange={(e) => setPaid(e.target.value)} /></Field>
        <Field label="Paid by"><select className="input" value={method} onChange={(e) => setMethod(e.target.value)}>{['cash', 'bank', 'bkash', 'nagad', 'card'].map((m) => <option key={m}>{m}</option>)}</select></Field>
        <div className="sm:col-span-2"><Field label="Notes"><input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} /></Field></div>
      </div>
      <div className="flex items-center justify-between"><div className="text-sm">Total <b>{fmtBDT(total)}</b> · Outstanding <b>{fmtBDT(Math.max(0, total - (Number(paid) || 0)))}</b></div>
        <button className="btn-leaf" disabled={busy || !supplier || !items.length || items.some((i) => !(Number(i.qty) > 0) || i.cost === '' || Number(i.cost) < 0) || (Number(paid) || 0) > total} onClick={() => void submit()}>{busy ? 'Saving…' : 'Receive stock'}</button></div>
    </div>
  )
}

function Adjust() {
  const toast = useToast(); const [v, setV] = useState<PickedVariant | null>(null); const [type, setType] = useState('damaged'); const [qty, setQty] = useState('1'); const [reason, setReason] = useState(''); const [supplier, setSupplier] = useState(''); const [credit, setCredit] = useState('')
  const sup = useAsync(async () => (await supabase.from('suppliers').select('id,name').order('name')).data ?? [], [])
  const increase = type === 'found' || type === 'correction'; const sign = type === 'correction' ? 0 : increase ? 1 : -1
  async function go(neg: boolean) {
    try {
      const n = Number(qty); const delta = type === 'correction' ? (neg ? -n : n) : sign * n
      await rpc('adjust_stock', { p: { variant_id: v!.id, delta, reason_type: type, reason, supplier_id: supplier || undefined, credit_amount: Number(credit) || 0 } })
      toast.ok('Stock adjusted'); setV(null); setReason(''); setQty('1')
    } catch (e) { toast.err(e) }
  }
  return (
    <div className="panel max-w-xl space-y-3 p-4">
      <VariantPicker onPick={setV} />{v && <div className="text-sm"><b>{v.label}</b> — on hand {v.stock}</div>}
      <Field label="Reason type"><select className="input" value={type} onChange={(e) => setType(e.target.value)}><option value="damaged">Damaged stock</option><option value="missing">Missing stock</option><option value="promo">Promotion / photography use</option><option value="supplier_return">Return to supplier</option><option value="found">Found stock (increase)</option><option value="correction">Correction (±)</option></select></Field>
      <Field label="Quantity"><input className="input" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} /></Field>
      {type === 'supplier_return' && <div className="grid grid-cols-2 gap-2"><Field label="Supplier"><select className="input" value={supplier} onChange={(e) => setSupplier(e.target.value)}><option value="">Select…</option>{(sup.data ?? []).map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field><Field label="Credit from supplier (৳)"><input className="input" value={credit} onChange={(e) => setCredit(e.target.value)} /></Field></div>}
      <Field label="Reason (required)"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      {type === 'correction' ? <div className="flex gap-2"><button className="btn-primary flex-1" disabled={!v || !reason.trim()} onClick={() => void go(false)}>Increase</button><button className="btn-ghost flex-1" disabled={!v || !reason.trim()} onClick={() => void go(true)}>Decrease</button></div>
        : <button className="btn-primary w-full" disabled={!v || !reason.trim() || !(Number(qty) > 0) || (type === 'supplier_return' && !supplier)} onClick={() => void go(false)}>Apply adjustment</button>}
    </div>
  )
}

function Count() {
  const toast = useToast(); const [items, setItems] = useState<{ v: PickedVariant; counted: string }[]>([]); const [note, setNote] = useState('')
  const counts = useAsync(async () => (await supabase.from('stock_counts').select('id,status,note,created_at,stock_count_items(variant_id,system_qty,counted_qty,product_variants(size,barcode))').order('created_at', { ascending: false }).limit(10)).data ?? [], [])
  async function create() { try { await rpc('create_stock_count', { p: { note, items: items.map((i) => ({ variant_id: i.v.id, counted: Number(i.counted) })) } }); toast.ok('Discrepancy report created. Stock is unchanged until you apply it.'); setItems([]); counts.reload() } catch (e) { toast.err(e) } }
  async function apply(id: string) { if (!confirm('Apply this count and adjust stock to the counted quantities?')) return; try { const n = await rpc<number>('apply_stock_count', { p_id: id }); toast.ok(`${n} variants adjusted`); counts.reload() } catch (e) { toast.err(e) } }
  return (
    <div className="space-y-4">
      <div className="panel space-y-3 p-4"><VariantPicker onPick={(v) => setItems((l) => (l.some((x) => x.v.id === v.id) ? l : [...l, { v, counted: '' }]))} />
        {items.map((i, k) => <div key={i.v.id} className="flex items-center gap-2 text-sm"><span className="flex-1">{i.v.label} <span className="text-ink-500">(system {i.v.stock})</span></span><input className="input !w-24" inputMode="numeric" aria-label="Counted" placeholder="Counted" value={i.counted} onChange={(e) => setItems(items.map((x, j) => (j === k ? { ...x, counted: e.target.value } : x)))} /></div>)}
        <input className="input" placeholder="Note (e.g. Eid shelf count)" value={note} onChange={(e) => setNote(e.target.value)} />
        <button className="btn-primary" disabled={!items.length || items.some((i) => i.counted === '')} onClick={() => void create()}>Create discrepancy report</button></div>
      <div className="panel">{(counts.data ?? []).length === 0 ? <Empty text="No counts yet." /> : (counts.data as any[]).map((c) => (
        <div key={c.id} className="border-b border-ink-100 p-3 text-sm last:border-0"><div className="flex items-center justify-between"><span>{fmtDate(c.created_at)} {c.note} <Badge tone={c.status === 'applied' ? 'leaf' : 'marigold'}>{c.status}</Badge></span>{c.status === 'pending' && <button className="btn-primary !min-h-[34px]" onClick={() => void apply(c.id)}>Apply</button>}</div>
          <ul className="mt-1 text-xs text-ink-500">{c.stock_count_items.map((x: any, k: number) => <li key={k}>{x.product_variants.barcode}: system {x.system_qty} → counted {x.counted_qty} ({x.counted_qty - x.system_qty >= 0 ? '+' : ''}{x.counted_qty - x.system_qty})</li>)}</ul></div>))}</div>
    </div>
  )
}

export function Intelligence() {
  const d = useAsync(() => rpc<any[]>('inventory_intelligence'), []); const [f, setF] = useState('restock')
  if (d.loading) return <Spinner />; if (d.error) return <p className="text-brick">{d.error}</p>
  const rows = (d.data ?? []).filter((r) => (f === 'restock' ? r.restock_qty > 0 : f === 'out' ? r.out_of_stock : f === 'low' ? r.low_stock : f === 'slow' ? r.slow_moving : f === 'dead' ? r.dead_stock_candidate : r.new_arrival))
  const value = rows.reduce((a, r) => a + Number(r.unsold_value), 0)
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1">{[['restock', 'Restock'], ['out', 'Out of stock'], ['low', 'Low stock'], ['slow', 'Slow-moving'], ['dead', 'Dead-stock candidates'], ['new', 'New arrivals']].map(([k, l]) => <button key={k} className={`rounded-md px-3 py-1.5 text-sm ${f === k ? 'bg-leaf text-white' : 'bg-white border border-ink-100'}`} onClick={() => setF(k)}>{l}</button>)}</div>
      <p className="text-xs text-ink-500">Rules-based, not AI. New arrivals (younger than the configured window) are never flagged as slow. Unsold value in this view: {fmtBDT(value)}.</p>
      <div className="panel"><Table head={['Variant', 'Qty', 'Sold 30d', 'Last sold', 'Value', 'Why']}>
        {rows.slice(0, 200).map((r) => <tr key={r.variant_id}><td className="td">{r.code} {r.name}<div className="text-xs text-ink-500">{r.size ?? ''} {r.colour ?? ''}</div></td><td className="td">{r.qty}</td><td className="td">{r.sold_30}</td><td className="td">{r.last_sold ? fmtDate(r.last_sold, false) : 'Never'}</td><td className="td">{fmtBDT(r.unsold_value)}</td>
          <td className="td text-xs">{f === 'restock' ? <>Order <b>{r.restock_qty}</b>. {r.restock_reason}</> : r.age_days + ' days old'}</td></tr>)}</Table>{rows.length === 0 && <Empty text="Nothing matches." />}</div>
    </div>
  )
}

function Movements() {
  const m = useAsync(async () => (await supabase.from('stock_movements').select('created_at,qty_before,qty_change,qty_after,reason_type,reason,product_variants(barcode)').order('created_at', { ascending: false }).limit(100)).data ?? [], [])
  if (m.loading) return <Spinner />
  return <div className="panel"><Table head={['When', 'Barcode', 'Before', 'Change', 'After', 'Type', 'Reason']}>{(m.data as any[]).map((x, k) => <tr key={k}><td className="td">{fmtDate(x.created_at)}</td><td className="td">{x.product_variants?.barcode}</td><td className="td">{x.qty_before}</td><td className={`td font-medium ${x.qty_change < 0 ? 'text-brick' : 'text-leaf'}`}>{x.qty_change > 0 ? '+' : ''}{x.qty_change}</td><td className="td">{x.qty_after}</td><td className="td">{x.reason_type}</td><td className="td text-xs">{x.reason}</td></tr>)}</Table></div>
}
