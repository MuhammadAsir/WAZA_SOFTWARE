import { useState } from 'react'
import { supabase, rpc, newKey } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { isManager } from '../lib/types'
import { fmtBDT, fmtDate, dhakaToday } from '../lib/finance'
import { Badge, Empty, Field, PageHeader, Spinner, Table, useAsync, useToast } from '../components/ui'

export default function Cash() {
  const { profile } = useAuth(); const mgr = isManager(profile?.role); const toast = useToast()
  const shift = useAsync(async () => (await supabase.from('shifts').select('*').eq('status', 'open').maybeSingle()).data, [])
  const sum = useAsync(async () => (shift.data ? await rpc<any>('shift_summary', { p_shift: (shift.data as any).id }) : null), [shift.data])
  const closed = useAsync(async () => (await supabase.from('shifts').select('id,opened_at,closed_at,opening_cash,expected_cash,counted_cash,difference,close_note').eq('status', 'closed').order('closed_at', { ascending: false }).limit(10)).data ?? [], [])
  const [opening, setOpening] = useState(''); const [counted, setCounted] = useState(''); const [note, setNote] = useState(''); const [other, setOther] = useState({ card: '', bkash: '', nagad: '' }); const [result, setResult] = useState<any | null>(null)
  const open = shift.data as any
  async function openShift() { try { await rpc('open_shift', { p_opening: Number(opening) }); setOpening(''); shift.reload() } catch (e) { toast.err(e) } }
  async function close() {
    if (!confirm('Close this shift? Closed shifts cannot be changed.')) return
    try {
      const co = Object.fromEntries(Object.entries(other).filter(([, v]) => v !== '').map(([k, v]) => [k, Number(v)]))
      setResult(await rpc('close_shift', { p_shift: open.id, p_counted: Number(counted), p_note: note, p_counted_other: Object.keys(co).length ? co : null })); shift.reload(); closed.reload()
    } catch (e) { toast.err(e) }
  }
  if (shift.loading) return <Spinner />
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <PageHeader title="Cash counter" />
      {!open ? (
        <div className="panel max-w-sm space-y-3 p-4"><h2 className="font-semibold">Open shift</h2><Field label="Opening cash in drawer (৳)"><input className="input" inputMode="decimal" value={opening} onChange={(e) => setOpening(e.target.value)} /></Field><button className="btn-leaf w-full" disabled={opening === '' || Number(opening) < 0} onClick={() => void openShift()}>Open shift</button></div>
      ) : (
        <div className="panel space-y-3 p-4">
          <div className="flex items-center justify-between"><h2 className="font-semibold">Shift open since {fmtDate(open.opened_at)}</h2><Badge tone="leaf">Open</Badge></div>
          {sum.data && <div className="grid grid-cols-2 gap-2 text-sm md:grid-cols-5">{[['Opening', sum.data.opening_cash], ['Expected cash', sum.data.expected_cash], ['Card', sum.data.totals.card], ['bKash', sum.data.totals.bkash], ['Nagad', sum.data.totals.nagad]].map(([k, v]) => <div key={k as string} className="rounded-md bg-ink-50 p-2"><div className="text-xs text-ink-500">{k}</div><div className="font-semibold">{fmtBDT(v as number)}</div></div>)}</div>}
          <p className="text-xs text-ink-500">Expected cash = opening + cash sales − cash refunds − cash expenses − withdrawals + deposits.</p>
          <div className="grid gap-2 sm:grid-cols-4"><Field label="Counted cash (৳)"><input className="input" inputMode="decimal" value={counted} onChange={(e) => setCounted(e.target.value)} /></Field>
            {(['card', 'bkash', 'nagad'] as const).map((k) => <Field key={k} label={`${k} per statement (optional)`}><input className="input" inputMode="decimal" value={other[k]} onChange={(e) => setOther({ ...other, [k]: e.target.value })} /></Field>)}</div>
          <Field label="Note"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          <button className="btn-primary" disabled={counted === ''} onClick={() => void close()}>Close shift</button>
          {mgr && <CashEvent shift={open.id} onDone={() => sum.reload()} />}
        </div>
      )}
      {result && <Reconcile result={result} other={other} />}
      {mgr && <Expenses />}
      <section><h2 className="mb-1 text-sm font-semibold">Recent closed shifts</h2><div className="panel">{(closed.data as any[] ?? []).length === 0 ? <Empty text="None yet." /> : <Table head={['Closed', 'Opening', 'Expected', 'Counted', 'Difference']}>{(closed.data as any[]).map((s) => <tr key={s.id}><td className="td">{fmtDate(s.closed_at)}</td><td className="td">{fmtBDT(s.opening_cash)}</td><td className="td">{fmtBDT(s.expected_cash)}</td><td className="td">{fmtBDT(s.counted_cash)}</td><td className="td">{Number(s.difference) === 0 ? <Badge tone="leaf">Balanced</Badge> : <Badge tone="brick">{fmtBDT(s.difference)}</Badge>}</td></tr>)}</Table>}</div></section>
    </div>
  )
}
function CashEvent({ shift, onDone }: { shift: string; onDone: () => void }) {
  const toast = useToast(); const [kind, setKind] = useState('withdrawal'); const [amt, setAmt] = useState(''); const [note, setNote] = useState('')
  return <div className="grid gap-2 border-t border-ink-100 pt-3 sm:grid-cols-4"><Field label="Cash movement"><select className="input" value={kind} onChange={(e) => setKind(e.target.value)}><option value="withdrawal">Withdrawal</option><option value="deposit">Deposit</option></select></Field><Field label="Amount"><input className="input" value={amt} onChange={(e) => setAmt(e.target.value)} /></Field><Field label="Note"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
    <div className="flex items-end"><button className="btn-ghost w-full" disabled={!(Number(amt) > 0)} onClick={async () => { try { await rpc('record_cash_event', { p_shift: shift, p_kind: kind, p_amount: Number(amt), p_note: note }); setAmt(''); setNote(''); onDone(); toast.ok('Recorded') } catch (e) { toast.err(e) } }}>Record</button></div></div>
}
function Expenses() {
  const toast = useToast(); const cats = useAsync(async () => (await supabase.from('expense_categories').select('*').order('name')).data ?? [], [])
  const list = useAsync(async () => (await supabase.from('expenses').select('id,expense_date,description,amount,method,reference,attachment_path,expense_categories(name)').order('expense_date', { ascending: false }).limit(20)).data ?? [], [])
  const [f, setF] = useState({ description: '', amount: '', method: 'cash', category_id: '', reference: '', expense_date: dhakaToday() }); const [newCat, setNewCat] = useState(''); const [key, setKey] = useState(newKey()); const [file, setFile] = useState<File | null>(null)
  async function add() {
    try { let category_id = f.category_id || null; if (newCat.trim()) { category_id = await rpc<string>('add_expense_category', { p_name: newCat }); cats.reload() }
      let attachment_path: string | undefined; if (file) { attachment_path = `${crypto.randomUUID()}-${file.name.replace(/[^A-Za-z0-9._-]/g, '_')}`; const up = await supabase.storage.from('expense-attachments').upload(attachment_path, file); if (up.error) throw up.error }
      await rpc('add_expense', { p: { ...f, category_id, amount: Number(f.amount), idempotency_key: key, attachment_path } }); setFile(null); toast.ok('Expense recorded'); setF({ ...f, description: '', amount: '', reference: '' }); setNewCat(''); setKey(newKey()); list.reload() } catch (e) { toast.err(e) }
  }
  return (
    <section><h2 className="mb-1 text-sm font-semibold">Expenses</h2>
      <div className="panel space-y-2 p-3"><div className="grid gap-2 sm:grid-cols-3"><Field label="Description"><input className="input" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field><Field label="Amount ৳"><input className="input" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field><Field label="Date"><input type="date" className="input" value={f.expense_date} onChange={(e) => setF({ ...f, expense_date: e.target.value })} /></Field>
        <Field label="Category"><select className="input" value={f.category_id} onChange={(e) => setF({ ...f, category_id: e.target.value })}><option value="">—</option>{(cats.data as any[] ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field><Field label="…or new category (rent, salary, transport…)"><input className="input" value={newCat} onChange={(e) => setNewCat(e.target.value)} /></Field>
        <Field label="Paid by"><select className="input" value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>{['cash', 'bank', 'bkash', 'nagad', 'card'].map((m) => <option key={m}>{m}</option>)}</select></Field>
        <Field label="Reference"><input className="input" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></Field><Field label="Receipt / attachment"><input className="input !py-2" type="file" accept="image/*,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field></div>
        <button className="btn-primary" disabled={!f.description.trim() || !(Number(f.amount) > 0)} onClick={() => void add()}>Add expense</button></div>
      <div className="panel mt-2">{(list.data as any[] ?? []).length > 0 && <Table head={['Date', 'Description', 'Category', 'Method', 'Amount']}>{(list.data as any[]).map((e) => <tr key={e.id}><td className="td">{fmtDate(e.expense_date, false)}</td><td className="td">{e.description}</td><td className="td">{e.expense_categories?.name ?? '—'}</td><td className="td">{e.method}</td><td className="td">{fmtBDT(e.amount)}{e.attachment_path && <button className="ml-2 text-xs underline" onClick={async () => { const { data } = await supabase.storage.from('expense-attachments').createSignedUrl(e.attachment_path, 120); if (data) window.open(data.signedUrl, '_blank', 'noopener') }}>receipt</button>}</td></tr>)}</Table>}</div></section>
  )
}

function Reconcile({ result, other }: { result: any; other: { card: string; bkash: string; nagad: string } }) {
  const diff = Number(result.difference); const rows = (['card', 'bkash', 'nagad'] as const).filter((k) => other[k] !== '').map((k) => ({ k, exp: Number(result.other?.[k] ?? 0), got: Number(other[k]) }))
  return (
    <div className={`rounded-md p-3 text-sm ${diff === 0 && rows.every((r) => r.exp === r.got) ? 'bg-leaf-50 text-leaf-700' : 'bg-marigold-50 text-[#8A5F00]'}`} role="status">
      <div className="font-medium">Shift closed. Cash: expected {fmtBDT(result.expected_cash)}, counted {fmtBDT(result.counted_cash)} — {diff === 0 ? 'balanced.' : `${diff < 0 ? 'shortage' : 'overage'} of ${fmtBDT(Math.abs(diff))}.`}</div>
      {rows.map((r) => <div key={r.k}>{r.k}: recorded {fmtBDT(r.exp)}, statement {fmtBDT(r.got)} — {r.exp === r.got ? 'matches' : `MISMATCH of ${fmtBDT(Math.abs(r.exp - r.got))}`}</div>)}
    </div>
  )
}
