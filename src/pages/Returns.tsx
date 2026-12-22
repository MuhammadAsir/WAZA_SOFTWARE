import { useState } from 'react'
import { supabase, rpc, newKey } from '../lib/supabase'
import { fmtBDT, fmtDate } from '../lib/finance'
import { Badge, Empty, Field, PageHeader, Spinner, Table, useAsync, useToast } from '../components/ui'
import { VariantPicker, type PickedVariant } from '../components/VariantPicker'

export default function Returns() {
  const toast = useToast(); const [inv, setInv] = useState(''); const [sale, setSale] = useState<any | null>(null); const [sel, setSel] = useState<Record<string, { qty: number; resell: boolean }>>({})
  const [method, setMethod] = useState('cash'); const [reason, setReason] = useState(''); const [exch, setExch] = useState<{ v: PickedVariant; qty: number }[]>([]); const [topup, setTopup] = useState<'cash' | 'card' | 'bkash' | 'nagad'>('cash'); const [topAmt, setTopAmt] = useState(''); const [topRef, setTopRef] = useState(''); const [key, setKey] = useState(newKey()); const [busy, setBusy] = useState(false)
  const hist = useAsync(async () => (await supabase.from('returns').select('return_no,created_at,refund_amount,cash_refund,credit_applied,reason,sales!returns_sale_id_fkey(invoice_no)').order('created_at', { ascending: false }).limit(20)).data ?? [], [])
  async function find() {
    const { data } = await supabase.from('sales').select('id,invoice_no,created_at,total,sale_items(id,product_name,product_code,size,quantity,returned_qty,line_paid,refunded_amount)').eq('invoice_no', inv.trim().toUpperCase()).maybeSingle()
    if (!data) { toast.err(new Error('Invoice not found')); setSale(null); return }
    setSale(data); setSel({}); setKey(newKey())
  }
  const items = sale ? Object.entries(sel).filter(([, s]) => s.qty > 0) : []
  async function submit() {
    setBusy(true)
    try {
      const r = await rpc('process_return', { p: { sale_id: sale.id, idempotency_key: key, refund_method: method, reason,
        items: items.map(([id, s]) => ({ sale_item_id: id, quantity: s.qty, resellable: s.resell })),
        exchange_items: exch.map((e) => ({ variant_id: e.v.id, quantity: e.qty })), payments: Number(topAmt) > 0 ? [{ method: topup, amount: Number(topAmt), reference: topRef }] : [] } })
      toast.ok(r.duplicate ? 'Already processed' : `Return ${r.return_no}: refund ${fmtBDT(r.refund_amount)}${Number(r.cash_refund) > 0 ? ` (pay ${fmtBDT(r.cash_refund)} back)` : ''}`)
      setSale(null); setInv(''); setExch([]); setTopAmt(''); hist.reload()
    } catch (e) { toast.err(e) } finally { setBusy(false) }
  }
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <PageHeader title="Returns & exchanges" sub="Owner and manager only. Every return is tied to the original invoice." />
      <div className="panel flex gap-2 p-3"><input className="input" placeholder="Invoice number, e.g. INV-000123" value={inv} onChange={(e) => setInv(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void find()} /><button className="btn-primary" onClick={() => void find()}>Find</button></div>
      {sale && <div className="panel space-y-3 p-4">
        <div className="text-sm"><b>{sale.invoice_no}</b> · {fmtDate(sale.created_at)} · {fmtBDT(sale.total)}</div>
        <Table head={['Item', 'Sold', 'Already returned', 'Return qty', 'Resellable']}>{sale.sale_items.map((i: any) => { const left = i.quantity - i.returned_qty; const s = sel[i.id] ?? { qty: 0, resell: true }; return (
          <tr key={i.id}><td className="td">{i.product_name} <span className="text-xs text-ink-500">{i.product_code} {i.size}</span></td><td className="td">{i.quantity}</td><td className="td">{i.returned_qty}</td>
            <td className="td"><input className="input !w-20" inputMode="numeric" disabled={left === 0} aria-label="Return quantity" value={s.qty || ''} onChange={(e) => setSel({ ...sel, [i.id]: { ...s, qty: Math.max(0, Math.min(left, Number(e.target.value) || 0)) } })} /></td>
            <td className="td"><input type="checkbox" aria-label="Resellable" checked={s.resell} onChange={(e) => setSel({ ...sel, [i.id]: { ...s, resell: e.target.checked } })} /></td></tr>) })}</Table>
        <p className="text-xs text-ink-500">Only resellable items go back into stock. The refund is the proportional share of what the customer actually paid (discounts included); the server calculates it.</p>
        <div className="grid gap-3 sm:grid-cols-2"><Field label="Refund method"><select className="input" value={method} onChange={(e) => setMethod(e.target.value)}>{['cash', 'card', 'bkash', 'nagad'].map((m) => <option key={m}>{m}</option>)}</select></Field><Field label="Reason"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field></div>
        <div className="rounded-md bg-ink-50 p-3"><div className="label">Exchange (optional): items taken instead</div><VariantPicker onPick={(v) => setExch((l) => [...l, { v, qty: 1 }])} />
          {exch.map((e, k) => <div key={k} className="mt-1 flex items-center gap-2 text-sm"><span className="flex-1">{e.v.label}</span><input className="input !w-16" inputMode="numeric" value={e.qty} onChange={(ev) => setExch(exch.map((x, j) => (j === k ? { ...x, qty: Math.max(1, Number(ev.target.value) || 1) } : x)))} /><button className="text-xs underline" onClick={() => setExch(exch.filter((_, j) => j !== k))}>remove</button></div>)}
          {exch.length > 0 && <div className="mt-2 grid gap-2 sm:grid-cols-3"><Field label="Customer pays extra (if any)"><input className="input" inputMode="decimal" value={topAmt} onChange={(e) => setTopAmt(e.target.value)} /></Field><Field label="Method"><select className="input" value={topup} onChange={(e) => setTopup(e.target.value as any)}>{['cash', 'card', 'bkash', 'nagad'].map((m) => <option key={m}>{m}</option>)}</select></Field><Field label="Reference"><input className="input" value={topRef} onChange={(e) => setTopRef(e.target.value)} /></Field></div>}</div>
        <button className="btn-leaf w-full" disabled={busy || !items.length} onClick={() => void submit()}>{busy ? 'Processing…' : 'Process return'}</button>
      </div>}
      <div className="panel">{hist.loading ? <Spinner /> : (hist.data as any[]).length === 0 ? <Empty text="No returns yet." /> : <Table head={['Return', 'Date', 'Invoice', 'Refund', 'Paid back', 'Credit used']}>{(hist.data as any[]).map((r) => <tr key={r.return_no}><td className="td">{r.return_no}</td><td className="td">{fmtDate(r.created_at)}</td><td className="td">{r.sales?.invoice_no}</td><td className="td">{fmtBDT(r.refund_amount)}</td><td className="td">{fmtBDT(r.cash_refund)}</td><td className="td">{Number(r.credit_applied) > 0 ? <Badge tone="leaf">{fmtBDT(r.credit_applied)}</Badge> : '—'}</td></tr>)}</Table>}</div>
    </div>
  )
}
