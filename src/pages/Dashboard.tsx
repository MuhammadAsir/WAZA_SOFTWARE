import { useMemo, useState } from 'react'
import { Bar, BarChart, CartesianGrid, Line, LineChart, Pie, PieChart, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis, Legend } from 'recharts'
import { Download } from 'lucide-react'
import { rpc } from '../lib/supabase'
import { dhakaToday, fmtBDT } from '../lib/finance'
import { Intelligence } from './Inventory'
import { Empty, PageHeader, Spinner, downloadCSV, downloadXLSX, useAsync, useToast } from '../components/ui'
import { useAuth } from '../lib/auth'

const addDays = (d: string, n: number) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
const monthStart = (d: string) => d.slice(0, 8) + '01'
function range(key: string, custom: [string, string]): [string, string] {
  const t = dhakaToday()
  switch (key) {
    case 'today': return [t, t]
    case 'yesterday': return [addDays(t, -1), addDays(t, -1)]
    case '7d': return [addDays(t, -6), t]
    case '30d': return [addDays(t, -29), t]
    case 'month': return [monthStart(t), t]
    case 'prev': { const e = addDays(monthStart(t), -1); return [monthStart(e), e] }
    case 'all': return ['2000-01-01', t]
    default: return custom
  }
}
/** Equivalent previous period of the same length (or the whole previous month for "this month"). */
function previous([a, b]: [string, string]): [string, string] { const days = Math.round((Date.parse(b) - Date.parse(a)) / 86400000) + 1; return [addDays(a, -days), addDays(a, -1)] }
const COLORS = ['#18203A', '#1B7F5C', '#E3A008', '#B4382D', '#5B6584', '#7BA7A0']
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export default function Dashboard() {
  const { profile } = useAuth(); const toast = useToast(); const [key, setKey] = useState('30d'); const [custom, setCustom] = useState<[string, string]>([addDays(dhakaToday(), -7), dhakaToday()]); const [view, setView] = useState<'overview' | 'inventory'>('overview')
  const [a, b] = useMemo(() => range(key, custom), [key, custom]); const [pa, pb] = previous([a, b])
  const cur = useAsync(() => rpc<any>('report_summary', { p_from: a, p_to: b }), [a, b]); const prev = useAsync(() => rpc<any>('report_summary', { p_from: pa, p_to: pb }), [pa, pb])
  const series = useAsync(() => rpc<any[]>('report_series', { p_from: a, p_to: b }), [a, b]); const br = useAsync(() => rpc<any>('report_breakdowns', { p_from: a, p_to: b }), [a, b])
  const s = cur.data
  const delta = (k: string) => { if (!s || !prev.data || key === 'all') return null; const p = Number(prev.data[k]); const c = Number(s[k]); if (p === 0) return c === 0 ? null : 'no earlier data to compare'; const d = ((c - p) / Math.abs(p)) * 100; return `${d >= 0 ? '▲' : '▼'} ${Math.abs(d).toFixed(0)}% vs previous period` }
  const cards: [string, string, string | null][] = s ? [['Net revenue', fmtBDT(s.net_revenue), delta('net_revenue')], ['Gross profit', fmtBDT(s.gross_profit), delta('gross_profit')], ['Operating profit', fmtBDT(s.operating_profit), delta('operating_profit')], ['Sales', String(s.sales_count), delta('sales_count')], ['Items sold', String(s.items_sold), null],
    ['Avg transaction', fmtBDT(s.sales_count ? Number(s.net_revenue) / s.sales_count : 0), null], ['Discounts', fmtBDT(s.discounts), null], ['Refunds', fmtBDT(s.refunds), null], ['Expenses', fmtBDT(s.operating_expenses), null], ['Inventory value', fmtBDT(s.inventory_valuation), null],
    ['Low / out of stock', `${s.low_stock_variants} / ${s.out_of_stock_variants}`, null], ['Supplier dues', fmtBDT(s.supplier_dues), null], ['Cash discrepancies', fmtBDT(s.cash_discrepancy), null]] : []
  async function exp(kind: string, xlsx = false) { try { await rpc('log_export', { p_kind: kind, p_filters: { from: a, to: b } }); const out = (n: string, rows: Record<string, unknown>[]) => (xlsx ? downloadXLSX(`${n}_${a}_${b}.xlsx`, rows) : downloadCSV(`${n}_${a}_${b}.csv`, rows)); if (kind === 'summary' && s) await out('summary', [Object.fromEntries(Object.entries(s).filter(([k]) => k !== 'note'))]); if (kind === 'products') await out('products', br.data.by_product); if (kind === 'daily') await out('daily', series.data ?? []) } catch (e) { toast.err(e) } }
  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <PageHeader title="Reports" sub={`${a} → ${b} · Asia/Dhaka · ${profile?.role}`} actions={<><button className={view === 'overview' ? 'btn-primary' : 'btn-ghost'} onClick={() => setView('overview')}>Overview</button><button className={view === 'inventory' ? 'btn-primary' : 'btn-ghost'} onClick={() => setView('inventory')}>Inventory intelligence</button></>} />
      {view === 'inventory' ? <Intelligence /> : <>
        <div className="flex flex-wrap items-end gap-2"><select className="input !w-44" aria-label="Period" value={key} onChange={(e) => setKey(e.target.value)}>{[['today', 'Today'], ['yesterday', 'Yesterday'], ['7d', 'Last 7 days'], ['30d', 'Last 30 days'], ['month', 'This month'], ['prev', 'Previous month'], ['custom', 'Custom range'], ['all', 'All time']].map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          {key === 'custom' && <><input type="date" className="input !w-40" aria-label="From" value={custom[0]} onChange={(e) => setCustom([e.target.value, custom[1]])} /><input type="date" className="input !w-40" aria-label="To" value={custom[1]} onChange={(e) => setCustom([custom[0], e.target.value])} /></>}
          <button className="btn-ghost" onClick={() => void exp('summary')}><Download size={15} />Summary CSV</button><button className="btn-ghost" onClick={() => void exp('products')}><Download size={15} />Products CSV</button><button className="btn-ghost" onClick={() => void exp('daily')}><Download size={15} />Daily CSV</button><button className="btn-ghost" onClick={() => void exp('summary', true)}><Download size={15} />Summary Excel</button><button className="btn-ghost" onClick={() => void exp('products', true)}><Download size={15} />Products Excel</button><button className="btn-ghost" onClick={() => window.print()}>Print / Save PDF</button></div>
        {cur.loading ? <Spinner /> : cur.error ? <p className="text-brick">{cur.error}</p> : <div className="print-area space-y-4 bg-ink-50">
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">{cards.map(([k, v, d], i) => <div key={k} className={`panel p-3 ${i < 3 ? 'md:col-span-1 border-ink' : ''}`}><div className="text-xs text-ink-500">{k}</div><div className="text-lg font-semibold">{v}</div>{d && <div className="text-xs text-ink-500">{d}</div>}</div>)}</div>
          <p className="text-xs text-ink-500">{s.note} Stock write-offs in this period: {fmtBDT(s.stock_write_offs)} (not included above). Revenue excludes tax; net tax collected {fmtBDT(s.tax_collected_net)}.</p>
          <Chart title="Revenue and gross profit by day">{series.data && series.data.length ? <ResponsiveContainer width="100%" height={260}><LineChart data={series.data}><CartesianGrid strokeDasharray="3 3" stroke="#E4E7EF" /><XAxis dataKey="day" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} width={50} /><Tooltip formatter={(v: any) => fmtBDT(v)} /><Legend /><Line dataKey="revenue" name="Net revenue" stroke="#18203A" strokeWidth={2} dot={false} /><Line dataKey="gross_profit" name="Gross profit" stroke="#1B7F5C" strokeWidth={2} dot={false} /></LineChart></ResponsiveContainer> : <Empty text="No sales in this period." />}</Chart>
          {br.data && <div className="grid gap-4 md:grid-cols-2">
            <Chart title="Revenue vs profit by category">{br.data.by_category.length ? <ResponsiveContainer width="100%" height={240}><BarChart data={br.data.by_category}><CartesianGrid strokeDasharray="3 3" stroke="#E4E7EF" /><XAxis dataKey="name" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} width={50} /><Tooltip formatter={(v: any) => fmtBDT(v)} /><Legend /><Bar dataKey="revenue" name="Revenue" fill="#18203A" /><Bar dataKey="profit" name="Profit" fill="#1B7F5C" /></BarChart></ResponsiveContainer> : <Empty text="No data." />}</Chart>
            <Chart title="Payment mix">{br.data.payment_mix.length ? <ResponsiveContainer width="100%" height={240}><PieChart><Pie data={br.data.payment_mix.map((p: any) => ({ ...p, amount: Number(p.amount) }))} dataKey="amount" nameKey="method" outerRadius={85} label={(e: any) => e.method}>{br.data.payment_mix.map((_: any, i: number) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}</Pie><Tooltip formatter={(v: any) => fmtBDT(v)} /></PieChart></ResponsiveContainer> : <Empty text="No payments." />}</Chart>
            <Chart title="Popular sizes (units)">{br.data.by_size.length ? <ResponsiveContainer width="100%" height={240}><BarChart data={br.data.by_size}><CartesianGrid strokeDasharray="3 3" stroke="#E4E7EF" /><XAxis dataKey="size" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} width={30} /><Tooltip /><Bar dataKey="qty" fill="#E3A008" /></BarChart></ResponsiveContainer> : <Empty text="No data." />}</Chart>
            <Chart title="Sales by weekday">{br.data.by_weekday.length ? <ResponsiveContainer width="100%" height={240}><BarChart data={br.data.by_weekday.map((d: any) => ({ day: DOW[d.dow], revenue: Number(d.revenue) }))}><CartesianGrid strokeDasharray="3 3" stroke="#E4E7EF" /><XAxis dataKey="day" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} width={50} /><Tooltip formatter={(v: any) => fmtBDT(v)} /><Bar dataKey="revenue" fill="#18203A" /></BarChart></ResponsiveContainer> : <Empty text="No data." />}</Chart>
            <Chart title="Sales by hour (Dhaka)">{br.data.by_hour.length ? <ResponsiveContainer width="100%" height={240}><BarChart data={br.data.by_hour.map((d: any) => ({ hour: `${d.hour}:00`, revenue: Number(d.revenue) }))}><CartesianGrid strokeDasharray="3 3" stroke="#E4E7EF" /><XAxis dataKey="hour" tick={{ fontSize: 10 }} /><YAxis tick={{ fontSize: 11 }} width={50} /><Tooltip formatter={(v: any) => fmtBDT(v)} /><Bar dataKey="revenue" fill="#1B7F5C" /></BarChart></ResponsiveContainer> : <Empty text="No data." />}</Chart>
            <Chart title="Inventory valuation by category (at average cost)">{br.data.valuation_by_category.length ? <ResponsiveContainer width="100%" height={240}><BarChart data={br.data.valuation_by_category.map((v: any) => ({ ...v, value: Number(v.value) }))}><CartesianGrid strokeDasharray="3 3" stroke="#E4E7EF" /><XAxis dataKey="name" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} width={55} /><Tooltip formatter={(v: any) => fmtBDT(v)} /><Bar dataKey="value" name="Value" fill="#5B6584" /></BarChart></ResponsiveContainer> : <Empty text="No stock." />}</Chart>
            <Chart title="Stock movement (units in / out per day)">{br.data.movements_by_day.length ? <ResponsiveContainer width="100%" height={240}><BarChart data={br.data.movements_by_day.map((m: any) => ({ day: m.day, in: Number(m.in), out: Number(m.out) }))}><CartesianGrid strokeDasharray="3 3" stroke="#E4E7EF" /><XAxis dataKey="day" tick={{ fontSize: 10 }} /><YAxis tick={{ fontSize: 11 }} width={35} /><Tooltip /><Legend /><Bar dataKey="in" name="In" fill="#1B7F5C" /><Bar dataKey="out" name="Out" fill="#B4382D" /></BarChart></ResponsiveContainer> : <Empty text="No movements." />}</Chart>
            <Chart title="Returns & exchanges"><div className="p-4 text-sm">{br.data.returns.count} returns · {fmtBDT(br.data.returns.amount)} refunded · {br.data.returns.exchanges} exchanges</div></Chart>
          </div>}
          {br.data && <div className="grid gap-4 md:grid-cols-2"><Rank title="Most profitable products (not the same as highest revenue)" rows={[...br.data.by_product].sort((x: any, y: any) => y.profit - x.profit).slice(0, 8)} val={(r) => `${fmtBDT(r.profit)} · ${r.margin ?? '—'}%`} />
            <Rank title="Best sellers by quantity" rows={[...br.data.by_product].sort((x: any, y: any) => y.qty - x.qty).slice(0, 8)} val={(r) => `${r.qty} units`} /></div>}
        </div>}</>}
    </div>
  )
}
const Chart = ({ title, children }: { title: string; children: React.ReactNode }) => <section className="panel p-3"><h2 className="mb-2 text-sm font-semibold">{title}</h2>{children}</section>
const Rank = ({ title, rows, val }: { title: string; rows: any[]; val: (r: any) => string }) => <Chart title={title}>{rows.length === 0 ? <Empty text="No data." /> : <ol className="space-y-1 text-sm">{rows.map((r, i) => <li key={r.code} className="flex justify-between"><span>{i + 1}. {r.code} {r.name}</span><span className="text-ink-500">{val(r)}</span></li>)}</ol>}</Chart>
