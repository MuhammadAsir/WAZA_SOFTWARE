import { useEffect, useState } from 'react'
import { Printer, Download } from 'lucide-react'
import { supabase, rpc } from '../lib/supabase'
import { fmtBDT, fmtDate, dhakaToday } from '../lib/finance'
import { Receipt, type ReceiptData } from '../components/Receipt'
import { Empty, Modal, PageHeader, Spinner, Table, downloadCSV, downloadXLSX, useToast } from '../components/ui'

export default function Sales() {
  const toast = useToast(); const [q, setQ] = useState(''); const [rows, setRows] = useState<any[] | null>(null); const [open, setOpen] = useState<ReceiptData | null>(null); const [copy, setCopy] = useState<'Customer copy' | 'Store copy'>('Customer copy')
  const [from, setFrom] = useState(dhakaToday(-30)); const [to, setTo] = useState(dhakaToday())
  useEffect(() => {
    const s = q.trim().replace(/[,()%]/g, ' ')
    const t = setTimeout(async () => {
      let qb = supabase.from('sales').select('id,invoice_no,created_at,total,discount_total,order_type,customers(name)').order('created_at', { ascending: false }).limit(50)
      if (s) qb = qb.ilike('invoice_no', `%${s}%`)
      const { data, error } = await qb; if (error) toast.err(error); setRows(data ?? [])
    }, 200)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q])
  async function view(id: string) { try { setOpen(await rpc<ReceiptData>('sale_receipt', { p_sale: id })) } catch (e) { toast.err(e) } }
  async function print(c: 'Customer copy' | 'Store copy') { setCopy(c); setTimeout(() => { window.print(); void rpc('mark_printed', { p_sale: open!.sale.id }).catch(() => {}) }, 60) }
  async function exportCsv() { try { const r = await rpc<any[]>('sales_export', { p_from: from, p_to: to }); downloadCSV(`sales_${from}_${to}.csv`, r) } catch (e) { toast.err(e) } }
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="Invoices" sub="Completed sales are never deleted. Corrections are made through returns." />
      <div className="mb-3 flex flex-wrap gap-2"><input className="input max-w-xs" placeholder="Search invoice no." aria-label="Search invoice" value={q} onChange={(e) => setQ(e.target.value)} />
        <input type="date" className="input !w-40" aria-label="From" value={from} onChange={(e) => setFrom(e.target.value)} /><input type="date" className="input !w-40" aria-label="To" value={to} onChange={(e) => setTo(e.target.value)} /><button className="btn-ghost" onClick={() => void exportCsv()}><Download size={16} />CSV</button><button className="btn-ghost" onClick={async () => { try { await downloadXLSX(`sales_${from}_${to}.xlsx`, await rpc<any[]>('sales_export', { p_from: from, p_to: to })) } catch (e) { toast.err(e) } }}><Download size={16} />Excel</button></div>
      <div className="panel">{rows === null ? <Spinner /> : rows.length === 0 ? <Empty text="No invoices found." /> : (
        <Table head={['Invoice', 'Date', 'Customer', 'Type', 'Discount', 'Total', '']}>{rows.map((r) => <tr key={r.id}><td className="td font-medium">{r.invoice_no}</td><td className="td">{fmtDate(r.created_at)}</td><td className="td">{r.customers?.name ?? '—'}</td><td className="td">{r.order_type}</td><td className="td">{fmtBDT(r.discount_total)}</td><td className="td">{fmtBDT(r.total)}</td><td className="td"><button className="btn-ghost !min-h-[34px]" onClick={() => void view(r.id)}>View / reprint</button></td></tr>)}</Table>)}</div>
      {open && <Modal title={open.sale.invoice_no} onClose={() => setOpen(null)}><div className="flex justify-center overflow-x-auto"><Receipt data={open} copy={copy} duplicate /></div>
        <div className="mt-3 grid grid-cols-2 gap-2"><button className="btn-primary" onClick={() => void print('Customer copy')}><Printer size={16} />Customer copy</button><button className="btn-ghost" onClick={() => void print('Store copy')}><Printer size={16} />Store copy</button></div>
        <p className="mt-2 text-xs text-ink-500">Reprints are marked DUPLICATE. This receipt is not a certified NBR tax invoice.</p></Modal>}
    </div>
  )
}
