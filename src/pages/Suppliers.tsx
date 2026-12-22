import { useState } from 'react'
import { rpc, newKey, supabase } from '../lib/supabase'
import { fmtBDT, fmtDate } from '../lib/finance'
import { Badge, Empty, Field, Modal, PageHeader, Spinner, Table, useAsync, useToast } from '../components/ui'

export default function Suppliers() {
  const toast = useToast(); const bal = useAsync(() => rpc<any[]>('supplier_balances'), []); const [edit, setEdit] = useState<any | null | 'new'>(null); const [view, setView] = useState<any | null>(null)
  if (bal.loading) return <Spinner />
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Suppliers" actions={<button className="btn-primary" onClick={() => setEdit('new')}>New supplier</button>} />
      <div className="panel">{(bal.data ?? []).length === 0 ? <Empty text="No suppliers yet." /> : (
        <Table head={['Supplier', 'Purchases', 'Paid', 'Returns credit', 'Outstanding', '']}>{bal.data!.map((s) => (
          <tr key={s.supplier_id}><td className="td font-medium">{s.name}<div className="text-xs text-ink-500">{s.phone}</div></td><td className="td">{fmtBDT(s.total_purchases)}</td><td className="td">{fmtBDT(s.paid)}</td><td className="td">{fmtBDT(s.returns_credit)}</td>
            <td className="td">{Number(s.outstanding) > 0 ? <Badge tone="brick">{fmtBDT(s.outstanding)}</Badge> : fmtBDT(s.outstanding)}</td>
            <td className="td"><div className="flex gap-1"><button className="btn-ghost !min-h-[34px]" onClick={() => setView(s)}>Purchases</button><button className="btn-ghost !min-h-[34px]" onClick={() => setEdit(s)}>Edit</button></div></td></tr>))}</Table>)}</div>
      {edit && <SupplierForm s={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); bal.reload() }} />}
      {view && <Purchases s={view} onClose={() => { setView(null); bal.reload() }} toast={toast} />}
      <SupplierReturns />
    </div>
  )
}
function SupplierReturns() {
  const d = useAsync(async () => (await supabase.from('purchase_returns').select('created_at,quantity,credit_amount,reason,suppliers(name),product_variants(barcode)').order('created_at', { ascending: false }).limit(30)).data ?? [], [])
  return (
    <section className="mt-4"><h2 className="mb-1 text-sm font-semibold">Returns to suppliers</h2>
      <p className="mb-1 text-xs text-ink-500">Record a return under Stock → Adjust → "Return to supplier". Credits reduce what you owe.</p>
      <div className="panel">{(d.data as any[] ?? []).length === 0 ? <Empty text="No supplier returns." /> : <Table head={['Date', 'Supplier', 'Barcode', 'Qty', 'Credit', 'Reason']}>{(d.data as any[]).map((r, i) => <tr key={i}><td className="td">{fmtDate(r.created_at)}</td><td className="td">{r.suppliers?.name}</td><td className="td">{r.product_variants?.barcode}</td><td className="td">{r.quantity}</td><td className="td">{fmtBDT(r.credit_amount)}</td><td className="td text-xs">{r.reason}</td></tr>)}</Table>}</div></section>
  )
}
function SupplierForm({ s, onClose, onSaved }: { s: any | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast(); const [f, setF] = useState({ name: s?.name ?? '', phone: s?.phone ?? '', email: '', address: '', notes: '' })
  return <Modal title={s ? 'Edit supplier' : 'New supplier'} onClose={onClose}><div className="space-y-2">{(['name', 'phone', 'email', 'address', 'notes'] as const).map((k) => <Field key={k} label={k[0].toUpperCase() + k.slice(1)}><input className="input" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></Field>)}
    <button className="btn-primary w-full" disabled={!f.name.trim()} onClick={async () => { try { await rpc('upsert_supplier', { p: { ...f, id: s?.supplier_id } }); onSaved() } catch (e) { toast.err(e) } }}>Save</button></div></Modal>
}
function Purchases({ s, onClose, toast }: { s: any; onClose: () => void; toast: ReturnType<typeof useToast> }) {
  const d = useAsync(async () => (await supabase.from('purchases').select('id,reference,purchase_date,total,paid_amount,notes').eq('supplier_id', s.supplier_id).order('purchase_date', { ascending: false })).data ?? [], [])
  const [pay, setPay] = useState<{ id: string; amount: string; method: string; ref: string; key: string } | null>(null)
  async function submit() { try { const r = await rpc('pay_supplier', { p: { purchase_id: pay!.id, amount: Number(pay!.amount), method: pay!.method, reference: pay!.ref, idempotency_key: pay!.key } }); toast.ok(r.duplicate ? 'Already recorded' : 'Payment recorded'); setPay(null); d.reload() } catch (e) { toast.err(e) } }
  return (
    <Modal title={`${s.name} — purchases`} onClose={onClose} wide>
      {d.loading ? <Spinner /> : <Table head={['Date', 'Ref', 'Total', 'Paid', 'Due', '']}>{(d.data as any[]).map((p) => { const due = Number(p.total) - Number(p.paid_amount); return (
        <tr key={p.id}><td className="td">{fmtDate(p.purchase_date, false)}</td><td className="td">{p.reference}</td><td className="td">{fmtBDT(p.total)}</td><td className="td">{fmtBDT(p.paid_amount)}</td><td className="td">{due > 0 ? <Badge tone="brick">{fmtBDT(due)}</Badge> : <Badge tone="leaf">Paid</Badge>}</td>
          <td className="td">{due > 0 && <button className="btn-ghost !min-h-[34px]" onClick={() => setPay({ id: p.id, amount: String(due), method: 'cash', ref: '', key: newKey() })}>Pay</button>}</td></tr>) })}</Table>}
      {pay && <div className="mt-3 grid gap-2 rounded-md bg-ink-50 p-3 sm:grid-cols-4"><Field label="Amount ৳"><input className="input" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} /></Field>
        <Field label="Method"><select className="input" value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })}>{['cash', 'bank', 'bkash', 'nagad', 'card'].map((m) => <option key={m}>{m}</option>)}</select></Field>
        <Field label="Reference"><input className="input" value={pay.ref} onChange={(e) => setPay({ ...pay, ref: e.target.value })} /></Field><div className="flex items-end"><button className="btn-leaf w-full" onClick={() => void submit()}>Record</button></div></div>}
    </Modal>
  )
}
