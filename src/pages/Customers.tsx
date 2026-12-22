import { useEffect, useState } from 'react'
import { supabase, rpc } from '../lib/supabase'
import { fmtBDT, fmtDate } from '../lib/finance'
import { useAuth } from '../lib/auth'
import { isManager } from '../lib/types'
import { Badge, Empty, Field, Modal, PageHeader, Spinner, Table, useToast } from '../components/ui'

export default function Customers() {
  const { profile } = useAuth(); const toast = useToast(); const [q, setQ] = useState(''); const [rows, setRows] = useState<any[] | null>(null); const [edit, setEdit] = useState<any | null | 'new'>(null); const [open, setOpen] = useState<any | null>(null); const [tick, setTick] = useState(0)
  useEffect(() => {
    const s = q.trim().replace(/[,()%]/g, ' ')
    const t = setTimeout(async () => { let qb = supabase.from('customers').select('*').order('total_spent', { ascending: false }).limit(50); if (s) qb = qb.or(`name.ilike.%${s}%,phone.ilike.%${s}%`); const { data } = await qb; setRows(data ?? []) }, 200)
    return () => clearTimeout(t)
  }, [q, tick])
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="Customers" actions={<button className="btn-primary" onClick={() => setEdit('new')}>New customer</button>} />
      <input className="input mb-3 max-w-sm" placeholder="Search name or phone" aria-label="Search customers" value={q} onChange={(e) => setQ(e.target.value)} />
      {rows && rows.length > 0 && <div className="mb-3 grid grid-cols-3 gap-2 text-sm">{[['Customers shown', rows.length], ['Repeat customers (2+ visits)', rows.filter((c) => c.visit_count > 1).length], ['Average spend', fmtBDT(rows.reduce((a, c) => a + Number(c.total_spent), 0) / rows.length)]].map(([k, v]) => <div key={k as string} className="panel p-2"><div className="text-xs text-ink-500">{k}</div><div className="font-semibold">{v}</div></div>)}</div>}
      <div className="panel">{rows === null ? <Spinner /> : rows.length === 0 ? <Empty text="No customers yet." /> : <Table head={['Name', 'Phone', 'Visits', 'Spent', 'Points', '']}>{rows.map((c) => <tr key={c.id}><td className="td font-medium">{c.name} {c.visit_count > 1 && <Badge tone="marigold">Repeat</Badge>}</td><td className="td">{c.phone}</td><td className="td">{c.visit_count}</td><td className="td">{fmtBDT(c.total_spent)}</td><td className="td"><Badge tone="leaf">{c.loyalty_points}</Badge></td><td className="td"><button className="btn-ghost !min-h-[34px]" onClick={() => setOpen(c)}>History</button> <button className="btn-ghost !min-h-[34px]" onClick={() => setEdit(c)}>Edit</button></td></tr>)}</Table>}</div>
      {edit && <CustForm c={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); setTick(tick + 1) }} />}
      {open && <History c={open} mgr={isManager(profile?.role)} onClose={() => setOpen(null)} toast={toast} />}
    </div>
  )
}
function CustForm({ c, onClose, onSaved }: { c: any | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast(); const [f, setF] = useState({ name: c?.name ?? '', phone: c?.phone ?? '', notes: c?.notes ?? '' })
  return <Modal title={c ? 'Edit customer' : 'New customer'} onClose={onClose}><div className="space-y-2"><Field label="Name"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field><Field label="Phone"><input className="input" inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field><Field label="Notes"><input className="input" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
    <button className="btn-primary w-full" disabled={!f.name.trim()} onClick={async () => { try { await rpc('upsert_customer', { p: { ...f, id: c?.id } }); onSaved() } catch (e) { toast.err(e) } }}>Save</button></div></Modal>
}
function History({ c, mgr, onClose, toast }: { c: any; mgr: boolean; onClose: () => void; toast: ReturnType<typeof useToast> }) {
  const [s, setS] = useState<any[] | null>(null); const [r, setR] = useState<any[]>([])
  useEffect(() => {
    void supabase.from('sales').select('invoice_no,created_at,total').eq('customer_id', c.id).order('created_at', { ascending: false }).limit(50).then(({ data, error }) => { if (error) toast.err(error); setS(data ?? []) })
    if (mgr) void supabase.from('returns').select('return_no,created_at,refund_amount,sales!returns_sale_id_fkey!inner(customer_id)').eq('sales.customer_id', c.id).then(({ data }) => setR(data ?? []))
  }, [c.id, mgr, toast])
  return <Modal title={`${c.name} — history`} onClose={onClose} wide>{s === null ? <Spinner /> : <Table head={['Invoice', 'Date', 'Total']}>{s.map((x) => <tr key={x.invoice_no}><td className="td">{x.invoice_no}</td><td className="td">{fmtDate(x.created_at)}</td><td className="td">{fmtBDT(x.total)}</td></tr>)}</Table>}
    {mgr && r.length > 0 && <><h3 className="mt-3 text-sm font-semibold">Returns</h3><Table head={['Return', 'Date', 'Refund']}>{r.map((x) => <tr key={x.return_no}><td className="td">{x.return_no}</td><td className="td">{fmtDate(x.created_at)}</td><td className="td">{fmtBDT(x.refund_amount)}</td></tr>)}</Table></>}</Modal>
}
