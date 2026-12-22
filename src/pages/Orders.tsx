import { useCallback, useEffect, useMemo, useState } from 'react'
import { Printer, RefreshCw } from 'lucide-react'
import { supabase, rpc } from '../lib/supabase'
import { staffFn } from '../lib/staffFn'
import { useAuth } from '../lib/auth'
import { fmtBDT, fmtDate } from '../lib/finance'
import { Badge, Empty, Field, Modal, PageHeader, Spinner, Table, useToast } from '../components/ui'

type Order = any
const NEXT: Record<string, [string, string][]> = {
  placed: [['confirmed', 'Confirm order'], ['cancelled', 'Cancel']], pending_payment: [['cancelled', 'Cancel']], paid: [['confirmed', 'Confirm order'], ['cancelled', 'Cancel']],
  confirmed: [['processing', 'Start preparing'], ['cancelled', 'Cancel']], processing: [['packed', 'Mark packed'], ['cancelled', 'Cancel']], packed: [['shipped', 'Mark shipped'], ['cancelled', 'Cancel']],
  shipped: [['delivered', 'Mark delivered']], delivered: [['returned', 'Mark returned']], return_requested: [['delivered', 'Reject return'], ['returned', 'Mark returned']],
}
const TONE: Record<string, 'ink' | 'leaf' | 'brick' | 'marigold'> = { placed: 'marigold', pending_payment: 'marigold', paid: 'leaf', confirmed: 'leaf', processing: 'ink', packed: 'ink', shipped: 'ink', delivered: 'leaf', cancelled: 'brick', return_requested: 'marigold', returned: 'brick', refunded: 'ink' }
const FILTERS: [string, string][] = [['attention', 'Needs attention'], ['all', 'All'], ['pending_payment', 'Awaiting payment'], ['shipped', 'Shipped'], ['delivered', 'Delivered'], ['cancelled', 'Cancelled']]

export default function Orders() {
  const toast = useToast(); const [rows, setRows] = useState<Order[] | null>(null); const [filter, setFilter] = useState('attention'); const [q, setQ] = useState(''); const [open, setOpen] = useState<string | null>(null)
  const load = useCallback(async () => {
    try { await rpc('staff_sweep').catch(() => {}); const s = q.trim().replace(/[,()%]/g, ' ')
      let qb = supabase.from('orders').select('id,order_no,status,payment_status,payment_method,customer_name,phone,total,needs_refund,created_at,district').order('created_at', { ascending: false }).limit(150)
      if (filter === 'attention') qb = qb.or('status.in.(placed,paid,return_requested),needs_refund.eq.true'); else if (filter !== 'all') qb = qb.eq('status', filter)
      if (s) qb = qb.or(`order_no.ilike.%${s}%,phone.ilike.%${s}%,customer_name.ilike.%${s}%`)
      const { data, error } = await qb; if (error) throw error; setRows(data ?? [])
    } catch (e) { toast.err(e); setRows([]) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, q])
  useEffect(() => { const t = setTimeout(() => void load(), 200); return () => clearTimeout(t) }, [load])
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Online orders" sub="Orders placed on the storefront. Stock is reserved while a customer pays and deducted when the order is paid or confirmed." actions={<button className="btn-ghost" onClick={() => void load()}><RefreshCw size={15} />Refresh</button>} />
      <div className="mb-3 flex flex-wrap gap-2">{FILTERS.map(([k, l]) => <button key={k} className={filter === k ? 'btn-primary' : 'btn-ghost'} onClick={() => setFilter(k)}>{l}</button>)}<input className="input !w-56" placeholder="Order no, phone or name" aria-label="Search orders" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <div className="panel">{rows === null ? <Spinner /> : rows.length === 0 ? <Empty text="No orders here." /> : (
        <Table head={['Order', 'Date', 'Customer', 'Status', 'Payment', 'Total', '']}>{rows.map((o) => (
          <tr key={o.id}><td className="td font-medium">{o.order_no}</td><td className="td">{fmtDate(o.created_at)}</td><td className="td">{o.customer_name}<div className="text-xs text-ink-500">{o.phone} · {o.district}</div></td>
            <td className="td"><Badge tone={TONE[o.status] ?? 'ink'}>{o.status.replace('_', ' ')}</Badge></td>
            <td className="td">{o.payment_method === 'cod' ? 'COD' : 'Online'} · {o.payment_status}{o.needs_refund && <> <Badge tone="brick">Refund due</Badge></>}</td><td className="td">{fmtBDT(o.total)}</td>
            <td className="td"><button className="btn-ghost !min-h-[34px]" onClick={() => setOpen(o.id)}>Open</button></td></tr>))}</Table>)}</div>
      {open && <Detail id={open} onClose={() => { setOpen(null); void load() }} />}
    </div>
  )
}

function Detail({ id, onClose }: { id: string; onClose: () => void }) {
  const toast = useToast(); const { settings } = useAuth(); const [o, setO] = useState<Order | null>(null); const [note, setNote] = useState(''); const [ship, setShip] = useState({ courier: '', tracking: '' }); const [busy, setBusy] = useState(false); const [refund, setRefund] = useState({ amount: '', method: 'bkash', reference: '' }); const [reason, setReason] = useState('')
  const load = useCallback(async () => {
    const { data, error } = await supabase.from('orders').select('*, order_items(*), payment_attempts(*), order_status_history(*), order_notes(*), return_requests(*), order_refunds(*)').eq('id', id).single()
    if (error) { toast.err(error); return }; setO(data); setShip({ courier: data.courier ?? '', tracking: data.tracking_no ?? '' }); setRefund((r) => ({ ...r, amount: String(data.total) }))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])
  useEffect(() => { void load() }, [load])
  const run = async (fn: () => Promise<unknown>, ok: string) => { setBusy(true); try { await fn(); toast.ok(ok); await load() } catch (e) { toast.err(e) } finally { setBusy(false) } }
  const attempts = useMemo(() => [...(o?.payment_attempts ?? [])].sort((a: any, b: any) => +new Date(b.created_at) - +new Date(a.created_at)), [o])
  if (!o) return <Modal title="Order" onClose={onClose}><Spinner /></Modal>
  const paid = o.payment_status === 'paid'; const provider = settings?.online_payment_provider
  return (
    <Modal title={`Order ${o.order_no}`} onClose={onClose} wide>
      <div className="space-y-4 text-sm">
        <div className="flex flex-wrap items-center gap-2"><Badge tone={TONE[o.status] ?? 'ink'}>{o.status.replace('_', ' ')}</Badge><Badge tone={paid ? 'leaf' : 'marigold'}>{o.payment_method === 'cod' ? 'Cash on delivery' : 'Online'} · {o.payment_status}</Badge>{o.needs_refund && <Badge tone="brick">Refund due</Badge>}<span className="text-ink-500">{fmtDate(o.created_at)}</span></div>
        <div className="grid gap-3 sm:grid-cols-2"><div className="rounded-md bg-ink-50 p-3"><div className="font-medium">{o.customer_name}</div><div>{o.phone}{o.email ? ` · ${o.email}` : ''}</div><div className="mt-1">{o.address}, {[o.area, o.district].filter(Boolean).join(', ')}</div>{o.notes && <div className="mt-1 italic">“{o.notes}”</div>}</div>
          <div className="rounded-md bg-ink-50 p-3"><div>Items {fmtBDT(o.subtotal)} · Savings −{fmtBDT(o.discount_total)}</div><div>Delivery ({o.delivery_option_name}) {fmtBDT(o.delivery_fee)}</div><div className="mt-1 text-base font-semibold">Total {fmtBDT(o.total)}</div></div></div>
        <Table head={['Item', 'Qty', 'Price', 'Line']}>{o.order_items.map((i: any) => <tr key={i.id}><td className="td">{i.product_name} <span className="text-ink-500">{i.product_code} {i.size} {i.colour}</span></td><td className="td">{i.quantity}</td><td className="td">{fmtBDT(i.unit_price)}</td><td className="td">{fmtBDT(i.line_total)}</td></tr>)}</Table>

        <div className="flex flex-wrap gap-2">{(NEXT[o.status] ?? []).map(([to, label]) => <button key={to} className={to === 'cancelled' ? 'btn-danger' : 'btn-leaf'} disabled={busy} onClick={() => (to !== 'cancelled' || confirm('Cancel this order? Paid orders are reversed and flagged for refund.')) && void run(() => rpc('staff_set_order_status', { p_order: o.id, p_to: to, p_note: null }), `Order ${to}`)}>{label}</button>)}
          {['delivered', 'shipped', 'return_requested'].includes(o.status) && <div className="flex w-full flex-wrap items-end gap-2 rounded-md border border-ink-100 p-3"><div className="min-w-[200px] flex-1"><Field label="Full return: reason"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field></div><button className="btn-ghost" disabled={busy} onClick={() => confirm('Return ALL items and restock them as resellable?') && void run(() => rpc('staff_return_order', { p_order: o.id, p_resellable: true, p_reason: reason }), 'Return recorded')}>Return all (restock)</button><button className="btn-ghost" disabled={busy} onClick={() => confirm('Return ALL items WITHOUT restocking (damaged)?') && void run(() => rpc('staff_return_order', { p_order: o.id, p_resellable: false, p_reason: reason }), 'Return recorded')}>Return all (damaged)</button></div>}
          <button className="btn-ghost" onClick={() => window.print()}><Printer size={15} />Packing slip</button></div>

        <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]"><Field label="Courier"><input className="input" value={ship.courier} onChange={(e) => setShip({ ...ship, courier: e.target.value })} /></Field><Field label="Tracking number"><input className="input" value={ship.tracking} onChange={(e) => setShip({ ...ship, tracking: e.target.value })} /></Field><div className="flex items-end"><button className="btn-ghost" disabled={busy} onClick={() => void run(() => rpc('staff_set_shipping', { p_order: o.id, p_courier: ship.courier, p_tracking: ship.tracking }), 'Saved')}>Save</button></div></div>

        {o.payment_method === 'online' && <section><h3 className="mb-1 font-semibold">Payment attempts</h3>
          <Table head={['When', 'Provider', 'Reference', 'Amount', 'Status']}>{attempts.map((a: any) => <tr key={a.id}><td className="td">{fmtDate(a.created_at)}</td><td className="td">{a.provider}</td><td className="td text-xs">{a.tran_id}{a.bank_tran_id ? ` · ${a.bank_tran_id}` : ''}</td><td className="td">{fmtBDT(a.amount)}</td><td className="td"><Badge tone={a.status === 'success' ? 'leaf' : a.status === 'mismatch' ? 'brick' : 'ink'}>{a.status}</Badge></td></tr>)}</Table>
          {!paid && o.status === 'pending_payment' && <button className="btn-ghost mt-2" disabled={busy} onClick={() => void run(async () => { const r = await staffFn('/verify-payment', { order_id: o.id }); if (r.gateway_status) toast.ok(`Gateway says: ${r.gateway_status}`) }, 'Checked with the payment provider')}>Check payment with provider</button>}</section>}

        {(o.needs_refund || o.status === 'cancelled' || o.status === 'returned') && paid && <section className="rounded-md border border-brick/40 bg-brick-50 p-3"><h3 className="mb-2 font-semibold text-brick">Refund</h3>
          <div className="grid gap-2 sm:grid-cols-4"><Field label="Amount ৳"><input className="input" value={refund.amount} onChange={(e) => setRefund({ ...refund, amount: e.target.value })} /></Field><Field label="Method"><select className="input" value={refund.method} onChange={(e) => setRefund({ ...refund, method: e.target.value })}>{['bkash', 'nagad', 'card', 'bank', 'cash'].map((m) => <option key={m}>{m}</option>)}</select></Field><Field label="Reference"><input className="input" value={refund.reference} onChange={(e) => setRefund({ ...refund, reference: e.target.value })} /></Field>
            <div className="flex items-end"><button className="btn-primary w-full" disabled={busy} onClick={() => void run(() => rpc('staff_record_refund', { p: { order_id: o.id, ...refund, amount: Number(refund.amount) } }), 'Refund recorded')}>Record refund</button></div></div>
          {provider === 'sslcommerz' && o.payment_method === 'online' && <div className="mt-2"><button className="btn-ghost" disabled={busy} onClick={() => confirm('Send this refund to the gateway? (Live refunds need your server IP registered with SSLCOMMERZ.)') && void run(() => staffFn('/refund', { order_id: o.id, amount: Number(refund.amount), reason: reason || 'Order refund' }), 'Refund sent to the gateway and recorded')}>Refund through SSLCOMMERZ</button><p className="mt-1 text-xs text-ink-500">If this fails, refund from the SSLCOMMERZ merchant panel and use “Record refund”.</p></div>}</section>}
        {o.order_refunds.length > 0 && <p className="text-xs text-ink-500">Refunds: {o.order_refunds.map((r: any) => `${fmtBDT(r.amount)} via ${r.method}${r.reference ? ' (' + r.reference + ')' : ''}`).join('; ')}</p>}

        <section><h3 className="mb-1 font-semibold">Internal notes</h3><ul className="mb-2 space-y-1">{[...o.order_notes].sort((a: any, b: any) => +new Date(a.created_at) - +new Date(b.created_at)).map((n: any) => <li key={n.id} className={`rounded px-2 py-1 ${/MISMATCH|DUPLICATE|risky/.test(n.note) ? 'bg-brick-50 text-brick' : 'bg-ink-50'}`}>{fmtDate(n.created_at)} — {n.note}</li>)}</ul>
          <div className="flex gap-2"><input className="input" placeholder="Add a note (staff only)" aria-label="Internal note" value={note} onChange={(e) => setNote(e.target.value)} /><button className="btn-ghost" disabled={!note.trim() || busy} onClick={() => void run(async () => { await rpc('staff_add_order_note', { p_order: o.id, p_note: note }); setNote('') }, 'Note added')}>Add</button></div></section>
        <details><summary className="cursor-pointer font-semibold">History</summary><ul className="mt-2 space-y-1">{[...o.order_status_history].sort((a: any, b: any) => +new Date(a.created_at) - +new Date(b.created_at)).map((h: any) => <li key={h.id}>{fmtDate(h.created_at)} — {h.from_status ?? '∅'} → <b>{h.to_status}</b>{h.note ? ` (${h.note})` : ''}</li>)}</ul></details>
        {o.return_requests.length > 0 && <p className="rounded-md bg-marigold-50 p-2">Return requested: “{o.return_requests[0].reason}” ({o.return_requests[0].status})</p>}
      </div>
      <div className="print-area absolute -left-[9999px] top-0 w-[148mm] bg-white p-6 text-sm text-black" aria-hidden="true">
        <h2 className="text-xl font-bold">Packing slip · {o.order_no}</h2><p>{fmtDate(o.created_at)} · {o.payment_method === 'cod' ? `COLLECT ${fmtBDT(o.total)} ON DELIVERY` : 'PAID ONLINE'}</p><hr className="my-2" />
        <p><b>{o.customer_name}</b> · {o.phone}<br />{o.address}, {[o.area, o.district].filter(Boolean).join(', ')}</p><hr className="my-2" />
        <ul>{o.order_items.map((i: any) => <li key={i.id}>{i.quantity} × {i.product_name} {i.size ?? ''} {i.colour ?? ''} ({i.product_code})</li>)}</ul>{o.notes && <p className="mt-2">Note: {o.notes}</p>}
      </div>
    </Modal>
  )
}
