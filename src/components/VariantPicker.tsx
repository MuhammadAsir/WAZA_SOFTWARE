import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
export type PickedVariant = { id: string; label: string; stock: number; barcode: string }
export function VariantPicker({ onPick, placeholder = 'Scan barcode or search product…' }: { onPick: (v: PickedVariant) => void; placeholder?: string }) {
  const [q, setQ] = useState(''); const [res, setRes] = useState<any[]>([])
  const lbl = (p: any, v: any) => `${p.product_code} ${p.name}${v.size ? ` · ${v.size}` : ''}${v.colour ? ` · ${v.colour}` : ''}`
  useEffect(() => {
    const s = q.trim().replace(/[,()%]/g, ' '); if (s.length < 2) { setRes([]); return }
    const t = setTimeout(async () => { const { data } = await supabase.from('products').select('product_code,name,product_variants(id,size,colour,barcode,quantity,active)').or(`product_code.ilike.%${s}%,name.ilike.%${s}%,name_bn.ilike.%${s}%`).limit(6); setRes(data ?? []) }, 200)
    return () => clearTimeout(t)
  }, [q])
  async function exact() {
    const { data } = await supabase.from('product_variants').select('id,size,colour,barcode,quantity,products!inner(product_code,name)').eq('barcode', q.trim().toUpperCase()).maybeSingle()
    if (data) { onPick({ id: data.id, label: lbl((data as any).products, data), stock: data.quantity, barcode: data.barcode }); setQ(''); setRes([]) }
  }
  return (
    <div className="relative">
      <input className="input" aria-label="Find variant" placeholder={placeholder} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void exact() } }} />
      {res.length > 0 && <ul className="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-md border border-ink-100 bg-white shadow">
        {res.flatMap((p) => (p.product_variants as any[]).filter((v) => v.active).map((v) => (
          <li key={v.id}><button className="flex w-full justify-between px-3 py-2 text-left text-sm hover:bg-ink-50" onClick={() => { onPick({ id: v.id, label: lbl(p, v), stock: v.quantity, barcode: v.barcode }); setQ(''); setRes([]) }}><span>{lbl(p, v)}</span><span className="text-ink-500">{v.quantity}</span></button></li>)))}
      </ul>}
    </div>
  )
}
