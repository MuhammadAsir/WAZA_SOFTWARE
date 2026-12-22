import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Archive, Barcode as BarIcon, History, Plus, RotateCcw, Search, Pencil } from 'lucide-react'
import { supabase, rpc } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { fmtBDT } from '../lib/finance'
import { SIZE_PRESETS, isProductCode, variantBarcode } from '../lib/codes'
import { isManager } from '../lib/types'
import { Badge, Empty, Field, Modal, PageHeader, Spinner, useAsync, useToast } from '../components/ui'

const PAGE = 20
export const catOptions = (cats: any[]) => cats.map((c) => ({ id: c.id, label: c.parent_id ? `${cats.find((x) => x.id === c.parent_id)?.name ?? ''} › ${c.name}` : c.name })).sort((a, b) => a.label.localeCompare(b.label))
export const photoUrl = (p: string | null) => (p ? supabase.storage.from('product-photos').getPublicUrl(p).data.publicUrl : null)

export default function Products() {
  const { profile } = useAuth(); const mgr = isManager(profile?.role); const toast = useToast()
  const [q, setQ] = useState(''); const [cat, setCat] = useState(''); const [status, setStatus] = useState('active'); const [sort, setSort] = useState('created_at'); const [page, setPage] = useState(0)
  const [rows, setRows] = useState<any[] | null>(null); const [count, setCount] = useState(0); const [cats, setCats] = useState<any[]>([]); const [edit, setEdit] = useState<any | 'new' | null>(null); const [tick, setTick] = useState(0)
  useEffect(() => { void supabase.from('categories').select('*').order('name').then(({ data }) => setCats(data ?? [])) }, [tick])
  useEffect(() => {
    const s = q.trim().replace(/[,()%]/g, ' ')
    const t = setTimeout(async () => {
      let qb = supabase.from('products').select('id,product_code,name,name_bn,colour,selling_price,low_stock_threshold,status,photo_path,category_id,description,supplier_id,product_variants(id,size,colour,barcode,quantity,active,sku,price_override)', { count: 'exact' }).eq('status', status)
      if (cat) qb = qb.eq('category_id', cat)
      if (s) qb = qb.or(`product_code.ilike.%${s}%,name.ilike.%${s}%,name_bn.ilike.%${s}%,colour.ilike.%${s}%`)
      const { data, count: c, error } = await qb.order(sort, { ascending: sort === 'name' || sort === 'product_code' }).range(page * PAGE, page * PAGE + PAGE - 1)
      if (error) toast.err(error); setRows(data ?? []); setCount(c ?? 0)
    }, 200)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, cat, status, sort, page, tick])
  async function setArchived(id: string, s: 'active' | 'archived') { try { await rpc('set_product_status', { p_id: id, p_status: s }); setTick((t) => t + 1) } catch (e) { toast.err(e) } }
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Products" sub={`${count} ${status}`} actions={mgr && <><Link to="/staff/labels" className="btn-ghost"><BarIcon size={16} />Labels</Link><button className="btn-primary" onClick={() => setEdit('new')}><Plus size={16} />New product</button></>} />
      <div className="mb-3 grid gap-2 sm:grid-cols-[1fr_160px_130px_150px]">
        <div className="relative"><Search size={16} className="absolute left-3 top-3 text-ink-300" /><input className="input !pl-9" placeholder="Code, name, colour…" aria-label="Search products" value={q} onChange={(e) => { setQ(e.target.value); setPage(0) }} /></div>
        <select className="input" aria-label="Category" value={cat} onChange={(e) => { setCat(e.target.value); setPage(0) }}><option value="">All categories</option>{catOptions(cats).map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select>
        <select className="input" aria-label="Status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(0) }}><option value="active">Active</option><option value="archived">Archived</option></select>
        <select className="input" aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value)}><option value="created_at">Newest</option><option value="name">Name</option><option value="product_code">Code</option><option value="selling_price">Price</option></select>
      </div>
      {rows === null ? <Spinner /> : rows.length === 0 ? <div className="panel"><Empty text="No products found." /></div> : (
        <ul className="space-y-2">
          {rows.map((p) => (
            <li key={p.id} className="panel flex flex-wrap items-center gap-3 p-3">
              {photoUrl(p.photo_path) ? <img src={photoUrl(p.photo_path)!} alt="" className="h-14 w-14 rounded-md object-cover" /> : <div className="flex h-14 w-14 items-center justify-center rounded-md bg-ink-50 text-xs text-ink-300">No photo</div>}
              <div className="min-w-[180px] flex-1">
                <div className="text-sm font-semibold">{p.name}{p.name_bn ? <span className="font-normal text-ink-500"> · {p.name_bn}</span> : null}</div>
                <div className="text-xs text-ink-500">{p.product_code}{p.colour ? ` · ${p.colour}` : ''} · {fmtBDT(p.selling_price)}</div>
                <div className="mt-1 flex flex-wrap gap-1">{(p.product_variants as any[]).filter((v) => v.active).map((v) => <Badge key={v.id} tone={v.quantity === 0 ? 'brick' : v.quantity <= p.low_stock_threshold ? 'marigold' : 'leaf'}>{v.size ?? 'One size'}: {v.quantity}</Badge>)}</div>
              </div>
              {mgr && <div className="flex gap-1">
                <Link className="btn-ghost !px-2.5" to={`/staff/products/${p.id}`} aria-label="History"><History size={16} /></Link>
                <Link className="btn-ghost !px-2.5" to={`/staff/labels?product=${p.id}`} aria-label="Labels"><BarIcon size={16} /></Link>
                <button className="btn-ghost !px-2.5" onClick={() => setEdit(p)} aria-label="Edit"><Pencil size={16} /></button>
                {status === 'active' ? <button className="btn-ghost !px-2.5" aria-label="Archive" onClick={() => confirm(`Archive ${p.product_code}? Sales history is kept.`) && void setArchived(p.id, 'archived')}><Archive size={16} /></button>
                  : <button className="btn-ghost !px-2.5" aria-label="Restore" onClick={() => void setArchived(p.id, 'active')}><RotateCcw size={16} /></button>}
              </div>}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3 flex items-center justify-between text-sm"><button className="btn-ghost" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button><span>Page {page + 1} of {Math.max(1, Math.ceil(count / PAGE))}</span><button className="btn-ghost" disabled={(page + 1) * PAGE >= count} onClick={() => setPage(page + 1)}>Next</button></div>
      {edit && <ProductForm product={edit === 'new' ? null : edit} cats={cats} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); setTick((t) => t + 1) }} />}
    </div>
  )
}

function ProductForm({ product, cats, onClose, onSaved }: { product: any | null; cats: any[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast(); const isNew = !product
  const [f, setF] = useState({ prefix: '', product_code: '', name: product?.name ?? '', name_bn: product?.name_bn ?? '', category_id: product?.category_id ?? '', colour: product?.colour ?? '', description: product?.description ?? '',
    selling_price: product?.selling_price ?? '', low_stock_threshold: product?.low_stock_threshold ?? 3, supplier_id: product?.supplier_id ?? '', supplier_product_code: '' })
  const [sizes, setSizes] = useState<string[]>([]); const [custom, setCustom] = useState(''); const [file, setFile] = useState<File | null>(null); const [suppliers, setSuppliers] = useState<any[]>([]); const [newCat, setNewCat] = useState(''); const [newParent, setNewParent] = useState(''); const [busy, setBusy] = useState(false)
  useEffect(() => { void supabase.from('suppliers').select('id,name').eq('active', true).order('name').then(({ data }) => setSuppliers(data ?? [])) }, [])
  const set = (k: string, v: unknown) => setF((x) => ({ ...x, [k]: v }))
  const toggle = (s: string) => setSizes((l) => (l.includes(s) ? l.filter((x) => x !== s) : [...l, s]))
  const codePreview = f.product_code.trim().toUpperCase()
  async function save() {
    setBusy(true)
    try {
      let photo_path: string | undefined
      if (file) { const path = `${crypto.randomUUID()}.${file.name.split('.').pop()}`; const { error } = await supabase.storage.from('product-photos').upload(path, file, { contentType: file.type }); if (error) throw error; photo_path = path }
      let category_id = f.category_id || null
      if (newCat.trim()) category_id = await rpc<string>('upsert_category', { p_id: null, p_name: newCat, p_parent: newParent || null })
      const base = { name: f.name, name_bn: f.name_bn || null, category_id, colour: f.colour || null, description: f.description || null, selling_price: Number(f.selling_price), low_stock_threshold: Number(f.low_stock_threshold), supplier_id: f.supplier_id || null, ...(photo_path ? { photo_path } : {}) }
      if (isNew) {
        const r = await rpc<{ product_code: string }>('create_product', { p: { ...base, product_code: codePreview || null, prefix: f.prefix, supplier_product_code: f.supplier_product_code || null, variants: sizes.map((s) => ({ size: s })) } })
        toast.ok(`Created ${r.product_code}`)
      } else { await rpc('update_product', { p_id: product.id, p: base }); toast.ok('Saved') }
      onSaved()
    } catch (e) { toast.err(e) } finally { setBusy(false) }
  }
  return (
    <Modal title={isNew ? 'New product' : `Edit ${product.product_code}`} onClose={onClose} wide>
      <div className="grid gap-3 sm:grid-cols-2">
        {isNew && <>
          <Field label="Code prefix (auto-numbers)" hint="1–6 letters, e.g. RN → RN-0001"><input className="input uppercase" maxLength={6} value={f.prefix} disabled={!!codePreview} onChange={(e) => set('prefix', e.target.value.toUpperCase())} /></Field>
          <Field label="…or enter a code manually" hint={codePreview && !isProductCode(codePreview) ? 'Format must be like RN-0923' : 'Cannot be changed later'}><input className="input uppercase" value={f.product_code} onChange={(e) => set('product_code', e.target.value)} /></Field></>}
        <Field label="Name (English)"><input className="input" value={f.name} onChange={(e) => set('name', e.target.value)} /></Field>
        <Field label="নাম (বাংলা)"><input className="input" value={f.name_bn} onChange={(e) => set('name_bn', e.target.value)} /></Field>
        <Field label="Category / subcategory"><select className="input" value={f.category_id} onChange={(e) => set('category_id', e.target.value)}><option value="">None</option>{catOptions(cats).map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></Field>
        <Field label="…or create one" hint="Optionally under a parent category"><div className="flex gap-1"><input className="input" value={newCat} onChange={(e) => setNewCat(e.target.value)} /><select className="input !w-36" aria-label="Parent category" value={newParent} onChange={(e) => setNewParent(e.target.value)}><option value="">Top level</option>{cats.filter((c) => !c.parent_id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div></Field>
        <Field label="Colour"><input className="input" value={f.colour} onChange={(e) => set('colour', e.target.value)} /></Field>
        <Field label="Selling price (৳)"><input className="input" inputMode="decimal" value={f.selling_price} onChange={(e) => set('selling_price', e.target.value)} /></Field>
        <Field label="Low-stock threshold (per size)"><input className="input" inputMode="numeric" value={f.low_stock_threshold} onChange={(e) => set('low_stock_threshold', e.target.value)} /></Field>
        <Field label="Supplier"><select className="input" value={f.supplier_id} onChange={(e) => set('supplier_id', e.target.value)}><option value="">None</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        {isNew && <Field label="Supplier's product code"><input className="input" value={f.supplier_product_code} onChange={(e) => set('supplier_product_code', e.target.value)} /></Field>}
        <Field label="Photo"><input className="input !py-2" type="file" accept="image/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>
        <div className="sm:col-span-2"><Field label="Description"><textarea className="input !py-2" rows={2} value={f.description} onChange={(e) => set('description', e.target.value)} /></Field></div>
      </div>
      {isNew && <div className="mt-3"><div className="label">Sizes (each gets its own barcode)</div>
        <div className="flex flex-wrap gap-2">{Object.entries(SIZE_PRESETS).map(([k, list]) => <button key={k} className="btn-ghost !min-h-[34px] text-xs" onClick={() => setSizes(list)}>{k}</button>)}</div>
        <div className="mt-2 flex flex-wrap gap-1.5">{[...new Set([...SIZE_PRESETS.Apparel, ...SIZE_PRESETS.Numeric, 'Free Size', ...sizes])].map((s) => <button key={s} aria-pressed={sizes.includes(s)} onClick={() => toggle(s)} className={`rounded-md border px-3 py-1.5 text-sm ${sizes.includes(s) ? 'border-leaf bg-leaf-50 font-semibold text-leaf-700' : 'border-ink-100'}`}>{s}</button>)}
          <input className="input !w-28" placeholder="Custom + Enter" value={custom} onChange={(e) => setCustom(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && custom.trim()) { toggle(custom.trim()); setCustom('') } }} /></div>
        <p className="mt-1 text-xs text-ink-500">{sizes.length ? `Barcodes: ${sizes.slice(0, 4).map((s) => variantBarcode(codePreview || 'XX-0001', s)).join(', ')}${sizes.length > 4 ? '…' : ''}` : 'No size selected → one variant without a size.'}</p></div>}
      {!isNew && <AddSize productId={product.id} code={product.product_code} onAdded={onSaved} />}
      <button className="btn-primary mt-4 w-full" disabled={busy || !f.name.trim() || !(Number(f.selling_price) >= 0) || f.selling_price === ''} onClick={() => void save()}>{busy ? 'Saving…' : 'Save product'}</button>
    </Modal>
  )
}

function AddSize({ productId, code, onAdded }: { productId: string; code: string; onAdded: () => void }) {
  const toast = useToast(); const [size, setSize] = useState(''); const [colour, setColour] = useState(''); const [price, setPrice] = useState('')
  const vars = useAsync(async () => (await supabase.from('product_variants').select('id,size,colour,sku,barcode,price_override,active,quantity').eq('product_id', productId).order('size')).data ?? [], [productId])
  async function upd(id: string, patch: Record<string, unknown>) { try { await rpc('update_variant', { p_id: id, p: patch }); vars.reload() } catch (e) { toast.err(e) } }
  return (
    <div className="mt-3 space-y-2 rounded-md bg-ink-50 p-3">
      <div className="label">Sizes and variants</div>
      {(vars.data as any[] ?? []).map((v) => (
        <div key={v.id} className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[110px_1fr_1fr_1fr_auto]">
          <div className="text-sm"><b>{v.size ?? 'One size'}</b><div className="text-xs text-ink-500">{v.barcode}</div></div>
          <input className="input" aria-label="Colour" placeholder="Colour" defaultValue={v.colour ?? ''} onBlur={(e) => e.target.value !== (v.colour ?? '') && void upd(v.id, { colour: e.target.value })} />
          <input className="input" aria-label="SKU" placeholder="SKU" defaultValue={v.sku ?? ''} onBlur={(e) => e.target.value !== (v.sku ?? '') && void upd(v.id, { sku: e.target.value })} />
          <input className="input" aria-label="Variant price (blank = product price)" placeholder="Own price ৳" inputMode="decimal" defaultValue={v.price_override ?? ''} onBlur={(e) => e.target.value !== String(v.price_override ?? '') && void upd(v.id, { price_override: e.target.value })} />
          <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={v.active} onChange={(e) => void upd(v.id, { active: e.target.checked })} />Active</label>
        </div>))}
      <div className="grid gap-2 border-t border-ink-100 pt-2 sm:grid-cols-[1fr_1fr_1fr_auto]">
        <Field label="Add size" hint={size ? `Barcode: ${variantBarcode(code, size, colour)}` : 'Each size gets its own barcode'}><input className="input" value={size} onChange={(e) => setSize(e.target.value)} /></Field>
        <Field label="Colour (optional)"><input className="input" value={colour} onChange={(e) => setColour(e.target.value)} /></Field>
        <Field label="Own price ৳ (optional)"><input className="input" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
        <div className="flex items-end"><button className="btn-ghost" disabled={!size.trim() && !colour.trim()} onClick={async () => { try { await rpc('add_variant', { p_product: productId, p: { size, colour, price_override: price || null } }); toast.ok('Variant added'); setSize(''); setColour(''); setPrice(''); vars.reload(); onAdded() } catch (e) { toast.err(e) } }}>Add</button></div>
      </div>
    </div>
  )
}
