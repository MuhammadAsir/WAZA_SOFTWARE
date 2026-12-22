import { useState } from 'react'
import { Sparkles } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { PageHeader } from '../components/ui'

const EXAMPLES = ['Which products generated the highest gross profit this month?', 'Which sizes are selling fastest?', 'Which variants need restocking?', 'Which products have not sold recently?', 'How did this month compare with last month?', 'Which suppliers have outstanding balances?']
export default function Assistant() {
  const [q, setQ] = useState(''); const [a, setA] = useState<{ ok: boolean; text: string } | null>(null); const [busy, setBusy] = useState(false)
  async function ask(question: string) {
    setBusy(true); setA(null)
    try {
      const { data, error } = await supabase.functions.invoke('ai-assistant', { body: { question } })
      if (error) { let msg = 'The assistant is unavailable right now. WAZA itself is unaffected.'; try { const j = await (error as any).context?.json?.(); if (j?.message) msg = j.message } catch { /* keep default */ } setA({ ok: false, text: msg }) }
      else setA({ ok: true, text: data.answer })
    } catch { setA({ ok: false, text: 'Could not reach the assistant. WAZA itself is unaffected.' }) } finally { setBusy(false) }
  }
  return (
    <div className="mx-auto max-w-2xl space-y-3">
      <PageHeader title="Business assistant" sub="Optional and read-only. Answers use your report figures; it cannot change anything." />
      <div className="flex flex-wrap gap-1.5">{EXAMPLES.map((e) => <button key={e} className="btn-ghost !min-h-[34px] text-xs" onClick={() => { setQ(e); void ask(e) }}>{e}</button>)}</div>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (q.trim().length >= 3) void ask(q) }}><input className="input" aria-label="Question" placeholder="Ask about sales, stock or suppliers…" maxLength={500} value={q} onChange={(e) => setQ(e.target.value)} /><button className="btn-primary" disabled={busy}><Sparkles size={16} />{busy ? 'Thinking…' : 'Ask'}</button></form>
      {a && <div role={a.ok ? 'status' : 'alert'} className={`panel whitespace-pre-wrap p-4 text-sm ${a.ok ? '' : 'border-marigold bg-marigold-50 text-[#8A5F00]'}`}>{a.text}</div>}
      <p className="text-xs text-ink-500">Figures come from database calculations. AI wording can still be wrong — check important numbers in Reports. Customer phone numbers are never sent.</p>
    </div>
  )
}
