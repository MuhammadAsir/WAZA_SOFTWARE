import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { X, Loader2, CheckCircle2, AlertTriangle } from 'lucide-react'
import { friendly } from '../lib/supabase'

type Toast = { id: number; kind: 'ok' | 'err'; text: string }
const ToastCtx = createContext<{ ok: (t: string) => void; err: (e: unknown) => void }>({ ok: () => {}, err: () => {} })
export const useToast = () => useContext(ToastCtx)
export function ToastProvider({ children }: { children: ReactNode }) {
  const [list, setList] = useState<Toast[]>([])
  const push = useCallback((kind: 'ok' | 'err', text: string) => {
    const id = Date.now() + Math.random(); setList((l) => [...l, { id, kind, text }])
    setTimeout(() => setList((l) => l.filter((x) => x.id !== id)), kind === 'err' ? 8000 : 3500)
  }, [])
  return (
    <ToastCtx.Provider value={{ ok: (t) => push('ok', t), err: (e) => push('err', friendly(e)) }}>
      {children}
      <div className="fixed bottom-20 right-3 z-50 flex max-w-sm flex-col gap-2 md:bottom-4" role="status" aria-live="polite">
        {list.map((t) => (
          <div key={t.id} className={`flex items-start gap-2 rounded-md border px-3 py-2 text-sm shadow ${t.kind === 'ok' ? 'border-leaf/30 bg-leaf-50 text-leaf-700' : 'border-brick/30 bg-brick-50 text-brick'}`}>
            {t.kind === 'ok' ? <CheckCircle2 size={16} className="mt-0.5 shrink-0" /> : <AlertTriangle size={16} className="mt-0.5 shrink-0" />}
            <span>{t.kind === 'err' ? 'Error: ' : ''}{t.text}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  )
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => { const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h) }, [onClose])
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-ink/40 md:items-center" role="dialog" aria-modal="true" aria-label={title}>
      <div className={`max-h-[92vh] w-full overflow-y-auto rounded-t-xl bg-white p-4 md:rounded-xl ${wide ? 'md:max-w-3xl' : 'md:max-w-lg'}`}>
        <div className="mb-3 flex items-center justify-between"><h2 className="text-lg font-semibold">{title}</h2><button className="btn-ghost !min-h-[36px] !px-2" onClick={onClose} aria-label="Close"><X size={16} /></button></div>
        {children}
      </div>
    </div>
  )
}
export const Field = ({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) => (
  <label className="block"><span className="label">{label}</span>{children}{hint && <span className="mt-1 block text-xs text-ink-500">{hint}</span>}</label>
)
export const PageHeader = ({ title, sub, actions }: { title: string; sub?: string; actions?: ReactNode }) => (
  <div className="mb-4 flex flex-wrap items-end justify-between gap-2"><div><h1 className="text-xl font-semibold">{title}</h1>{sub && <p className="text-sm text-ink-500">{sub}</p>}</div><div className="flex flex-wrap gap-2">{actions}</div></div>
)
export const Spinner = () => <div className="flex items-center justify-center p-8 text-ink-500"><Loader2 className="animate-spin" size={20} aria-label="Loading" /></div>
export const Empty = ({ text, action }: { text: string; action?: ReactNode }) => <div className="p-8 text-center text-sm text-ink-500"><p>{text}</p>{action && <div className="mt-3">{action}</div>}</div>
export const Badge = ({ tone = 'ink', children }: { tone?: 'ink' | 'leaf' | 'brick' | 'marigold'; children: ReactNode }) => {
  const c = { ink: 'bg-ink-50 text-ink-700', leaf: 'bg-leaf-50 text-leaf-700', brick: 'bg-brick-50 text-brick', marigold: 'bg-marigold-50 text-[#8A5F00]' }[tone]
  return <span className={`inline-block rounded px-1.5 py-0.5 text-xs font-medium ${c}`}>{children}</span>
}
export function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return <div className="overflow-x-auto"><table className="w-full min-w-[520px]"><thead className="border-b border-ink-100"><tr>{head.map((h) => <th key={h} className="th">{h}</th>)}</tr></thead><tbody className="divide-y divide-ink-100">{children}</tbody></table></div>
}

export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null); const [error, setError] = useState<string | null>(null); const [loading, setLoading] = useState(true); const [tick, setTick] = useState(0)
  useEffect(() => {
    let live = true; setLoading(true)
    fn().then((d) => { if (live) { setData(d); setError(null) } }).catch((e) => live && setError(friendly(e))).finally(() => live && setLoading(false))
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick])
  return { data, error, loading, reload: () => setTick((t) => t + 1) }
}
export function downloadCSV(name: string, rows: Record<string, unknown>[]) {
  if (!rows.length) return
  const cols = Object.keys(rows[0]); const esc = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
  const csv = '\uFEFF' + [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n')
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); a.download = name; a.click(); URL.revokeObjectURL(a.href)
}

export async function downloadXLSX(name: string, rows: Record<string, unknown>[]) {
  if (!rows.length) return
  const { default: writeXlsxFile } = await import('write-excel-file/browser')
  const cols = Object.keys(rows[0])
  const textCol = /code|invoice|barcode|phone|date|day|name|method|type|size/i
  const header = cols.map((c) => ({ value: c, fontWeight: 'bold' as const }))
  const body = rows.map((r) => cols.map((c) => { const v = r[c]; if (v == null || v === '') return ''; if (typeof v === 'number') return v; if (typeof v === 'boolean') return v ? 'Yes' : 'No'; return !textCol.test(c) && !isNaN(Number(v)) ? Number(v) : String(v) }))
  await writeXlsxFile([header, ...body] as any).toFile(name)
}
