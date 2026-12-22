import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Printer, Download } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { fmtBDT } from '../lib/finance'
import { LABEL_SIZES, type LabelSize } from '../lib/codes'
import { Barcode } from '../components/Barcode'
import { Field, PageHeader, useToast } from '../components/ui'

type Row = { id: string; code: string; name: string; size: string | null; colour: string | null; barcode: string; price: number; stock: number; copies: number; on: boolean }

function Label({ r, size }: { r: Row; size: LabelSize }) {
  const d = LABEL_SIZES[size]; const small = d.w <= 40
  return (
    <div style={{ width: `${d.w}mm`, height: `${d.h}mm`, breakAfter: size === 'a4' ? 'auto' : 'page', overflow: 'hidden' }} className="flex flex-col items-center justify-center bg-white px-1 text-center text-black">
      <div style={{ fontSize: small ? 7 : 9, fontWeight: 700, letterSpacing: 2 }}>WAZA</div>
      <div style={{ fontSize: small ? 7 : 9 }} className="max-w-full truncate">{r.name}</div>
      <div style={{ fontSize: small ? 7 : 9 }}>{r.code}{r.size ? ` · ${r.size}` : ''}{r.colour ? ` · ${r.colour}` : ''}</div>
      <Barcode value={r.barcode} height={small ? 18 : d.h > 30 ? 30 : 22} width={small ? 1 : 1.3} fontSize={small ? 7 : 9} />
      <div style={{ fontSize: small ? 9 : 12, fontWeight: 700 }}>{fmtBDT(r.price)}</div>
    </div>
  )
}

export default function Labels() {
  const [params] = useSearchParams(); const toast = useToast()
  const [q, setQ] = useState(''); const [rows, setRows] = useState<Row[]>([]); const [size, setSize] = useState<LabelSize>('50x30')
  useEffect(() => {
    const pid = params.get('product'); const s = q.trim().replace(/[,()%]/g, ' ')
    if (!pid && s.length < 2) { setRows([]); return }
    let qb = supabase.from('products').select('product_code,name,selling_price,colour,product_variants(id,size,colour,barcode,quantity,price_override,active)').eq('status', 'active').limit(20)
    qb = pid ? qb.eq('id', pid) : qb.or(`product_code.ilike.%${s}%,name.ilike.%${s}%`)
    void qb.then(({ data, error }) => {
      if (error) return toast.err(error)
      setRows((data ?? []).flatMap((p: any) => p.product_variants.filter((v: any) => v.active).map((v: any) => ({ id: v.id, code: p.product_code, name: p.name, size: v.size, colour: v.colour ?? p.colour, barcode: v.barcode, price: Number(v.price_override ?? p.selling_price), stock: v.quantity, copies: Math.max(1, v.quantity), on: true }))))
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params, q])
  const sel = rows.filter((r) => r.on)
  const all = sel.flatMap((r) => Array.from({ length: r.copies }, () => r))
  const dims = LABEL_SIZES[size]
  function png(r: Row) {
    const svg = document.querySelector(`[data-bc="${r.id}"] svg`) as SVGSVGElement | null; if (!svg) return
    const xml = new XMLSerializer().serializeToString(svg); const img = new Image(); const w = svg.viewBox.baseVal.width || svg.clientWidth; const h = svg.viewBox.baseVal.height || svg.clientHeight
    img.onload = () => { const c = document.createElement('canvas'); c.width = w * 3; c.height = h * 3; const x = c.getContext('2d')!; x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height); const a = document.createElement('a'); a.href = c.toDataURL('image/png'); a.download = `${r.barcode}.png`; a.click() }
    img.src = 'data:image/svg+xml;base64,' + btoa(xml)
  }
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Barcode labels" sub="Code 128, one barcode per size. Barcodes never contain a price." actions={<button className="btn-primary" disabled={!all.length} onClick={() => window.print()}><Printer size={16} />Print {all.length} label{all.length === 1 ? '' : 's'}</button>} />
      <div className="mb-3 grid gap-2 sm:grid-cols-2">
        <Field label="Find product"><input className="input" placeholder="Code or name" value={q} onChange={(e) => setQ(e.target.value)} /></Field>
        <Field label="Label size" hint="Check the printed size and a test scan on your own printer before bulk printing."><select className="input" value={size} onChange={(e) => setSize(e.target.value as LabelSize)}>{Object.entries(LABEL_SIZES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></Field>
      </div>
      <div className="panel mb-4 divide-y divide-ink-100">
        {rows.length === 0 && <p className="p-6 text-center text-sm text-ink-500">Search for a product, or open Labels from a product row.</p>}
        {rows.map((r) => (
          <div key={r.id} className="flex flex-wrap items-center gap-3 p-3 text-sm">
            <input type="checkbox" aria-label={`Include ${r.barcode}`} checked={r.on} onChange={(e) => setRows(rows.map((x) => (x.id === r.id ? { ...x, on: e.target.checked } : x)))} />
            <div className="min-w-[160px] flex-1"><b>{r.barcode}</b><div className="text-xs text-ink-500">{r.name} · stock {r.stock}</div></div>
            <div data-bc={r.id} className="hidden sm:block"><Barcode value={r.barcode} height={28} width={1.2} fontSize={8} /></div>
            <label className="flex items-center gap-1 text-xs">Copies<input className="input !w-16" inputMode="numeric" value={r.copies} onChange={(e) => setRows(rows.map((x) => (x.id === r.id ? { ...x, copies: Math.max(0, Math.min(500, Number(e.target.value) || 0)) } : x)))} /></label>
            <button className="btn-ghost !px-2" aria-label="Download PNG" onClick={() => png(r)}><Download size={14} /></button>
          </div>
        ))}
      </div>
      {all.length > 0 && <div className="mb-2 text-sm font-medium">Preview</div>}
      <div className="overflow-x-auto"><div className="print-area flex flex-wrap gap-1 bg-ink-50 p-2" style={size === 'a4' ? { width: '210mm', display: 'grid', gridTemplateColumns: 'repeat(3, 70mm)', gap: 0, padding: 0, background: '#fff' } : undefined}>
        <style>{`@media print { @page { size: ${size === 'a4' ? 'A4' : `${dims.w}mm ${dims.h}mm`}; margin: 0 } }`}</style>
        {all.slice(0, 300).map((r, i) => <Label key={i} r={r} size={size} />)}
      </div></div>
    </div>
  )
}
