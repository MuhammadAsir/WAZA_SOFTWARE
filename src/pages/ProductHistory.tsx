import { Link, useParams } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { rpc } from '../lib/supabase'
import { fmtBDT, fmtDate } from '../lib/finance'
import { Empty, PageHeader, Spinner, Table, useAsync, Badge } from '../components/ui'

export default function ProductHistory() {
  const { id } = useParams(); const d = useAsync(() => rpc<any>('product_history', { p_product: id }), [id])
  if (d.loading) return <Spinner />; if (d.error || !d.data) return <p className="text-brick">{d.error}</p>
  const h = d.data; const t = h.totals
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <Link to="/staff/products" className="inline-flex items-center gap-1 text-sm text-ink-500"><ArrowLeft size={14} />Products</Link>
      <PageHeader title={`${h.product.product_code} · ${h.product.name}`} sub={`Selling price ${fmtBDT(h.product.selling_price)} · ${h.product.status}`} />
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">{[['Units sold', t.qty], ['Revenue', fmtBDT(t.revenue)], ['COGS', fmtBDT(t.cogs)], ['Gross profit', fmtBDT(t.gross_profit)], ['Margin', t.margin_pct == null ? '—' : `${t.margin_pct}%`]].map(([k, v]) => <div key={k as string} className="panel p-3"><div className="text-xs text-ink-500">{k}</div><div className="text-lg font-semibold">{v}</div></div>)}</div>
      <p className="text-xs text-ink-500">Last sold: {t.last_sold ? fmtDate(t.last_sold) : 'never'}. Revenue is net of discounts and returns, excluding tax.</p>
      <Sec title="Stock by size"><Table head={['Size', 'Colour', 'Barcode', 'On hand', 'Avg cost']}>{h.variants.map((v: any) => <tr key={v.id}><td className="td">{v.size ?? '—'}</td><td className="td">{v.colour ?? '—'}</td><td className="td">{v.barcode}</td><td className="td">{v.qty}</td><td className="td">{fmtBDT(v.avg_cost)}</td></tr>)}</Table></Sec>
      <Sec title="Purchases"><List rows={h.purchases} cols={['date', 'supplier', 'size', 'qty', 'unit_cost']} /></Sec>
      <Sec title="Sales"><List rows={h.sales} cols={['invoice', 'date', 'size', 'qty', 'net', 'cost']} /></Sec>
      <Sec title="Returns"><List rows={h.returns} cols={['return_no', 'date', 'qty', 'refund', 'resellable']} /></Sec>
      <Sec title="Stock adjustments & movements"><List rows={h.adjustments} cols={['date', 'size', 'change', 'after', 'type', 'reason']} /></Sec>
      <Sec title="Selling price history"><List rows={h.price_history} cols={['created_at', 'old_price', 'new_price']} /></Sec>
      <Sec title="Weighted-average cost history"><List rows={h.cost_history} cols={['date', 'size', 'avg_cost', 'source']} /></Sec>
      <Badge tone="ink">Cost and profit are visible to owners and managers only.</Badge>
    </div>
  )
}
const Sec = ({ title, children }: { title: string; children: React.ReactNode }) => <section><h2 className="mb-1 text-sm font-semibold">{title}</h2><div className="panel">{children}</div></section>
function List({ rows, cols }: { rows: any[]; cols: string[] }) {
  if (!rows?.length) return <Empty text="Nothing recorded." />
  const f = (k: string, v: any) => (v == null ? '—' : /date|created/.test(k) ? fmtDate(v) : /cost|price|net|refund/.test(k) && !isNaN(Number(v)) ? fmtBDT(v) : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v))
  return <Table head={cols.map((c) => c.replace('_', ' '))}>{rows.slice(0, 100).map((r, i) => <tr key={i}>{cols.map((c) => <td key={c} className="td">{f(c, r[c])}</td>)}</tr>)}</Table>
}
