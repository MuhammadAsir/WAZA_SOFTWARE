import { useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, Trash2, Upload } from 'lucide-react'
import { supabase, rpc } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { functionHealthy, optimizeImage } from '../lib/staffFn'
import { fmtBDT } from '../lib/finance'
import { Badge, Empty, Field, Modal, PageHeader, Spinner, Table, useAsync, useToast } from '../components/ui'

const TABS = ['Products', 'Collections', 'Promotions', 'Delivery', 'Content', 'Settings'] as const
const photo = (p: string) => supabase.storage.from('product-photos').getPublicUrl(p).data.publicUrl

export default function StorefrontAdmin() {
  const [tab, setTab] = useState<(typeof TABS)[number]>('Settings')
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Storefront" sub="Control what the public website shows, sells and charges. The shop is at the site's home page." actions={<a className="btn-ghost" href="/" target="_blank" rel="noreferrer">Open storefront</a>} />
      <div className="mb-4 flex gap-1 overflow-x-auto" role="tablist">{TABS.map((t) => <button key={t} role="tab" aria-selected={tab === t} className={`whitespace-nowrap rounded-md px-3 py-2 text-sm ${tab === t ? 'bg-ink text-white' : 'border border-ink-100 bg-white text-ink-700'}`} onClick={() => setTab(t)}>{t}</button>)}</div>
      {tab === 'Products' && <Publishing />}{tab === 'Collections' && <Collections />}{tab === 'Promotions' && <Promotions />}{tab === 'Delivery' && <Delivery />}{tab === 'Content' && <Content />}{tab === 'Settings' && <StoreSettings />}
    </div>
  )
}

function Publishing() {
  const toast = useToast(); const [q, setQ] = useState(''); const [edit, setEdit] = useState<any | null>(null)
  const d = useAsync(async () => { const s = q.trim().replace(/[,()%]/g, ' '); let qb = supabase.from('products').select('id,product_code,name,published,featured,compare_at_price,status,photo_path,selling_price,product_images(id,path,alt,colour,sort_order),product_collections(collection_id)').order('created_at', { ascending: false }).limit(100); if (s) qb = qb.or(`name.ilike.%${s}%,product_code.ilike.%${s}%`); const { data, error } = await qb; if (error) throw error; return data ?? [] }, [q])
  const cols = useAsync(async () => (await supabase.from('collections').select('id,name').order('sort_order')).data ?? [], [])
  const toggle = async (p: any, key: 'published' | 'featured') => { try { await rpc('set_product_storefront', { p_id: p.id, p: { [key]: !p[key] } }); d.reload() } catch (e) { toast.err(e) } }
  return (
    <div><input className="input mb-3 max-w-sm" placeholder="Find a product" aria-label="Find product" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="panel">{d.loading ? <Spinner /> : (d.data as any[] ?? []).length === 0 ? <Empty text="No products." /> : <Table head={['Product', 'Photos', 'Price', 'Published', 'Featured', '']}>{(d.data as any[]).map((p) => (
        <tr key={p.id}><td className="td font-medium">{p.name}<div className="text-xs text-ink-500">{p.product_code}{p.status === 'archived' ? ' · archived' : ''}</div></td><td className="td">{p.product_images.length || (p.photo_path ? 1 : 0)}</td><td className="td">{fmtBDT(p.selling_price)}</td>
          <td className="td"><label className="flex items-center gap-2"><input type="checkbox" checked={p.published} onChange={() => void toggle(p, 'published')} aria-label={`Publish ${p.name}`} />{p.published ? <Badge tone="leaf">Live</Badge> : <Badge>Hidden</Badge>}</label></td>
          <td className="td"><input type="checkbox" checked={p.featured} onChange={() => void toggle(p, 'featured')} aria-label={`Feature ${p.name}`} /></td><td className="td"><button className="btn-ghost !min-h-[34px]" onClick={() => setEdit(p)}>Photos &amp; details</button></td></tr>))}</Table>}</div>
      <p className="mt-2 text-xs text-ink-500">A product is shown on the website only when it is published, active, has at least one photo and has an active size. Prices come from the Products page.</p>
      {edit && <ProductPublish p={edit} cols={cols.data as any[] ?? []} onClose={() => { setEdit(null); d.reload() }} />}
    </div>
  )
}

function ProductPublish({ p, cols, onClose }: { p: any; cols: any[]; onClose: () => void }) {
  const toast = useToast(); const [imgs, setImgs] = useState<any[]>([...p.product_images].sort((a, b) => a.sort_order - b.sort_order)); const [busy, setBusy] = useState(false)
  const [f, setF] = useState({ compare_at_price: p.compare_at_price ?? '', collection_ids: (p.product_collections as any[]).map((x) => x.collection_id) as string[] })
  const reload = async () => { const { data } = await supabase.from('product_images').select('*').eq('product_id', p.id).order('sort_order'); setImgs(data ?? []) }
  async function upload(files: FileList | null) {
    if (!files?.length) return; setBusy(true)
    try { for (const file of Array.from(files)) { const blob = await optimizeImage(file); const path = `products/${p.id}/${crypto.randomUUID()}.webp`; const { error } = await supabase.storage.from('product-photos').upload(path, blob, { contentType: 'image/webp', cacheControl: '31536000' }); if (error) throw error; await rpc('add_product_image', { p_product: p.id, p_path: path, p_alt: p.name, p_colour: null }) }; toast.ok('Photos uploaded'); await reload() } catch (e) { toast.err(e) } finally { setBusy(false) }
  }
  const swap = async (i: number, d: number) => { const a = imgs[i], b = imgs[i + d]; if (!b) return; try { await rpc('update_product_image', { p_id: a.id, p: { sort_order: b.sort_order } }); await rpc('update_product_image', { p_id: b.id, p: { sort_order: a.sort_order } }); await reload() } catch (e) { toast.err(e) } }
  const del = async (im: any) => { if (!confirm('Delete this photo?')) return; try { const path = await rpc<string>('delete_product_image', { p_id: im.id }); await supabase.storage.from('product-photos').remove([path]); await reload() } catch (e) { toast.err(e) } }
  const save = async () => { try { await rpc('set_product_storefront', { p_id: p.id, p: { compare_at_price: f.compare_at_price === '' ? null : Number(f.compare_at_price), collection_ids: f.collection_ids } }); toast.ok('Saved'); onClose() } catch (e) { toast.err(e) } }
  return (
    <Modal title={`${p.name} · storefront`} onClose={onClose} wide>
      <div className="space-y-4">
        <div><div className="mb-1 flex items-center justify-between"><span className="label !mb-0">Photos (first photo is the main one)</span><label className="btn-ghost cursor-pointer"><Upload size={15} />{busy ? 'Uploading…' : 'Add photos'}<input type="file" accept="image/*" multiple className="hidden" disabled={busy} onChange={(e) => void upload(e.target.files)} /></label></div>
          {imgs.length === 0 ? <p className="rounded-md bg-ink-50 p-4 text-sm text-ink-500">No photos yet. Photos are resized to 1600px WebP automatically.</p> : <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">{imgs.map((im, i) => (
            <li key={im.id} className="rounded-md border border-ink-100 p-2"><img src={photo(im.path)} alt={im.alt ?? ''} className="aspect-[4/5] w-full rounded object-cover" loading="lazy" />
              <input className="input mt-2 !min-h-[34px] text-xs" aria-label="Photo colour" placeholder="Colour (optional)" defaultValue={im.colour ?? ''} onBlur={async (e) => { if (e.target.value !== (im.colour ?? '')) { try { await rpc('update_product_image', { p_id: im.id, p: { colour: e.target.value } }) } catch (er) { toast.err(er) } } }} />
              <div className="mt-2 flex justify-between"><button className="btn-ghost !min-h-[32px] !px-2" disabled={i === 0} onClick={() => void swap(i, -1)} aria-label="Move earlier"><ArrowUp size={14} /></button><button className="btn-ghost !min-h-[32px] !px-2" disabled={i === imgs.length - 1} onClick={() => void swap(i, 1)} aria-label="Move later"><ArrowDown size={14} /></button><button className="btn-ghost !min-h-[32px] !px-2 text-brick" onClick={() => void del(im)} aria-label="Delete photo"><Trash2 size={14} /></button></div></li>))}</ul>}</div>
        <Field label="“Was” price for strike-through (৳, optional)" hint="Shown only when it is higher than the selling price. For a real discount use Promotions."><input className="input max-w-xs" inputMode="decimal" value={f.compare_at_price} onChange={(e) => setF({ ...f, compare_at_price: e.target.value })} /></Field>
        <div><div className="label">Collections</div><div className="flex flex-wrap gap-3">{cols.length === 0 ? <span className="text-sm text-ink-500">Create collections first.</span> : cols.map((c) => <label key={c.id} className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={f.collection_ids.includes(c.id)} onChange={(e) => setF({ ...f, collection_ids: e.target.checked ? [...f.collection_ids, c.id] : f.collection_ids.filter((x) => x !== c.id) })} />{c.name}</label>)}</div></div>
        <button className="btn-primary" onClick={() => void save()}>Save</button>
      </div>
    </Modal>
  )
}

function Collections() {
  const toast = useToast(); const d = useAsync(async () => (await supabase.from('collections').select('*').order('sort_order')).data ?? [], []); const [edit, setEdit] = useState<any | null>(null)
  return (
    <div><button className="btn-primary mb-3" onClick={() => setEdit({ name: '', name_bn: '', slug: '', description: '', accent: '#A32A1F', published: false, featured: false, sort_order: 0 })}>New collection</button>
      <div className="panel">{d.loading ? <Spinner /> : (d.data as any[]).length === 0 ? <Empty text="No collections yet. Collections group products into stories, like “Eid Edit”." /> : <Table head={['Collection', 'Colour', 'Status', '']}>{(d.data as any[]).map((c) => <tr key={c.id}><td className="td font-medium">{c.name}<div className="text-xs text-ink-500">/collections/{c.slug}</div></td><td className="td"><span className="inline-block h-5 w-5 rounded-full border border-ink-100 align-middle" style={{ background: c.accent }} /> {c.accent}</td><td className="td">{c.published ? <Badge tone="leaf">Live</Badge> : <Badge>Hidden</Badge>}</td><td className="td"><button className="btn-ghost !min-h-[34px]" onClick={() => setEdit(c)}>Edit</button></td></tr>)}</Table>}</div>
      {edit && <Modal title={edit.id ? 'Edit collection' : 'New collection'} onClose={() => setEdit(null)}><div className="space-y-3">
        <Field label="Name"><input className="input" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field><Field label="নাম (বাংলা)"><input className="input" value={edit.name_bn ?? ''} onChange={(e) => setEdit({ ...edit, name_bn: e.target.value })} /></Field>
        <Field label="Web address (English letters, numbers, dashes)" hint="Leave blank to generate from the name."><input className="input" value={edit.slug} onChange={(e) => setEdit({ ...edit, slug: e.target.value })} /></Field>
        <Field label="Description"><textarea className="input !py-2" rows={3} value={edit.description ?? ''} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></Field>
        <Field label="Accent colour" hint="Colours the cloth animation and the collection page."><div className="flex items-center gap-2"><input type="color" aria-label="Accent colour" value={edit.accent} onChange={(e) => setEdit({ ...edit, accent: e.target.value })} className="h-10 w-14 cursor-pointer" /><input className="input !w-32" value={edit.accent} onChange={(e) => setEdit({ ...edit, accent: e.target.value })} /></div></Field>
        <Field label="Cover photo (optional)"><input type="file" accept="image/*" className="input !py-2" onChange={async (e) => { const file = e.target.files?.[0]; if (!file) return; try { const blob = await optimizeImage(file, 1800); const path = `collections/${crypto.randomUUID()}.webp`; const { error } = await supabase.storage.from('product-photos').upload(path, blob, { contentType: 'image/webp' }); if (error) throw error; setEdit({ ...edit, hero_image_path: path }); toast.ok('Photo ready; press Save') } catch (er) { toast.err(er) } }} /></Field>
        <div className="flex gap-6 text-sm"><label className="flex items-center gap-2"><input type="checkbox" checked={edit.published} onChange={(e) => setEdit({ ...edit, published: e.target.checked })} />Published</label><label className="flex items-center gap-2"><input type="checkbox" checked={edit.featured} onChange={(e) => setEdit({ ...edit, featured: e.target.checked })} />Featured</label></div>
        <div className="flex gap-2"><button className="btn-primary flex-1" disabled={!edit.name.trim()} onClick={async () => { try { await rpc('upsert_collection', { p: edit }); setEdit(null); d.reload() } catch (e) { toast.err(e) } }}>Save</button>{edit.id && <button className="btn-danger" onClick={async () => { if (!confirm('Delete this collection? Products stay.')) return; try { await rpc('delete_collection', { p_id: edit.id }); setEdit(null); d.reload() } catch (e) { toast.err(e) } }}>Delete</button>}</div></div></Modal>}
    </div>
  )
}

function Promotions() {
  const toast = useToast(); const d = useAsync(async () => (await supabase.from('promotions').select('*').order('created_at', { ascending: false })).data ?? [], []); const cols = useAsync(async () => (await supabase.from('collections').select('id,name')).data ?? [], [])
  const [f, setF] = useState({ name: '', kind: 'percent', value: '', scope: 'all', scope_id: '', starts_at: '', ends_at: '' })
  const prods = useAsync(async () => (await supabase.from('products').select('id,name,product_code').order('name').limit(300)).data ?? [], [])
  return (
    <div className="space-y-4">
      <div className="panel space-y-3 p-4"><h2 className="font-semibold">New promotion</h2><p className="text-xs text-ink-500">Promotions lower the price on the website automatically while active. They do not change POS prices. If several apply, the best price wins.</p>
        <div className="grid gap-3 sm:grid-cols-3"><Field label="Name"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field><Field label="Type"><select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="percent">Percent off</option><option value="amount">Fixed ৳ off (per unit)</option></select></Field><Field label="Value"><input className="input" inputMode="decimal" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} /></Field>
          <Field label="Applies to"><select className="input" value={f.scope} onChange={(e) => setF({ ...f, scope: e.target.value, scope_id: '' })}><option value="all">Whole store</option><option value="collection">A collection</option><option value="product">One product</option></select></Field>
          {f.scope === 'collection' && <Field label="Collection"><select className="input" value={f.scope_id} onChange={(e) => setF({ ...f, scope_id: e.target.value })}><option value="">Choose…</option>{(cols.data as any[] ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>}
          {f.scope === 'product' && <Field label="Product"><select className="input" value={f.scope_id} onChange={(e) => setF({ ...f, scope_id: e.target.value })}><option value="">Choose…</option>{(prods.data as any[] ?? []).map((c) => <option key={c.id} value={c.id}>{c.product_code} {c.name}</option>)}</select></Field>}
          <Field label="Starts (optional)"><input type="datetime-local" className="input" value={f.starts_at} onChange={(e) => setF({ ...f, starts_at: e.target.value })} /></Field><Field label="Ends (optional)"><input type="datetime-local" className="input" value={f.ends_at} onChange={(e) => setF({ ...f, ends_at: e.target.value })} /></Field></div>
        <button className="btn-primary" disabled={!f.name.trim() || !(Number(f.value) > 0) || (f.scope !== 'all' && !f.scope_id)} onClick={async () => { try { await rpc('upsert_promotion', { p: { ...f, value: Number(f.value), starts_at: f.starts_at ? new Date(f.starts_at).toISOString() : null, ends_at: f.ends_at ? new Date(f.ends_at).toISOString() : null } }); setF({ ...f, name: '', value: '' }); d.reload(); toast.ok('Promotion created') } catch (e) { toast.err(e) } }}>Create</button></div>
      <div className="panel">{(d.data as any[] ?? []).length === 0 ? <Empty text="No promotions." /> : <Table head={['Name', 'Discount', 'Applies to', 'Window', 'Active', '']}>{(d.data as any[]).map((p) => <tr key={p.id}><td className="td font-medium">{p.name}</td><td className="td">{p.kind === 'percent' ? `${p.value}%` : fmtBDT(p.value)}</td><td className="td">{p.scope}</td><td className="td text-xs">{p.starts_at ? new Date(p.starts_at).toLocaleString() : 'now'} → {p.ends_at ? new Date(p.ends_at).toLocaleString() : 'no end'}</td>
        <td className="td"><input type="checkbox" checked={p.active} aria-label={`Activate ${p.name}`} onChange={async (e) => { try { await rpc('upsert_promotion', { p: { ...p, active: e.target.checked } }); d.reload() } catch (er) { toast.err(er) } }} /></td><td className="td"><button className="btn-ghost !min-h-[34px]" onClick={async () => { if (confirm('Delete promotion?')) { await rpc('delete_promotion', { p_id: p.id }); d.reload() } }}>Delete</button></td></tr>)}</Table>}</div>
    </div>
  )
}

function Delivery() {
  const toast = useToast(); const d = useAsync(async () => (await supabase.from('delivery_options').select('*').order('sort_order')).data ?? [], []); const [edit, setEdit] = useState<any | null>(null)
  return (
    <div><p className="mb-3 text-sm text-ink-500">Add the delivery options and charges you actually offer. Customers cannot check out until at least one active option exists. Nothing is pre-filled.</p>
      <button className="btn-primary mb-3" onClick={() => setEdit({ name: '', fee: '', free_over: '', eta_text: '', active: true, sort_order: 0 })}>Add delivery option</button>
      <div className="panel">{(d.data as any[] ?? []).length === 0 ? <Empty text="No delivery options yet." /> : <Table head={['Option', 'Charge', 'Free over', 'Estimate', 'Active', '']}>{(d.data as any[]).map((o) => <tr key={o.id}><td className="td font-medium">{o.name}</td><td className="td">{fmtBDT(o.fee)}</td><td className="td">{o.free_over ? fmtBDT(o.free_over) : '—'}</td><td className="td">{o.eta_text}</td><td className="td">{o.active ? <Badge tone="leaf">Yes</Badge> : <Badge>No</Badge>}</td><td className="td"><button className="btn-ghost !min-h-[34px]" onClick={() => setEdit(o)}>Edit</button></td></tr>)}</Table>}</div>
      {edit && <Modal title="Delivery option" onClose={() => setEdit(null)}><div className="space-y-3"><Field label="Name"><input className="input" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field><Field label="Charge (৳)"><input className="input" inputMode="decimal" value={edit.fee} onChange={(e) => setEdit({ ...edit, fee: e.target.value })} /></Field><Field label="Free when items total at least (৳, optional)"><input className="input" inputMode="decimal" value={edit.free_over ?? ''} onChange={(e) => setEdit({ ...edit, free_over: e.target.value })} /></Field><Field label="Estimated time (shown to customers)"><input className="input" value={edit.eta_text ?? ''} onChange={(e) => setEdit({ ...edit, eta_text: e.target.value })} /></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} />Active</label>
        <button className="btn-primary w-full" disabled={!edit.name.trim() || edit.fee === ''} onClick={async () => { try { await rpc('upsert_delivery_option', { p: { ...edit, fee: Number(edit.fee) } }); setEdit(null); d.reload() } catch (e) { toast.err(e) } }}>Save</button></div></Modal>}
    </div>
  )
}

const CONTENT: { key: string; label: string; fields: [string, string, boolean?][] }[] = [
  { key: 'announcement', label: 'Announcement bar', fields: [['text', 'Message (leave empty to hide)']] },
  { key: 'home', label: 'Home page', fields: [['headline', 'Headline'], ['sub', 'Sub-headline'], ['story_title', 'Story title'], ['story_body', 'Story text', true]] },
  { key: 'about', label: 'Our story', fields: [['title', 'Title'], ['body', 'Text (blank line = new paragraph)', true]] },
  { key: 'contact', label: 'Contact', fields: [['title', 'Title'], ['body', 'Text', true]] },
  { key: 'delivery_policy', label: 'Delivery policy', fields: [['title', 'Title'], ['body', 'Text', true]] },
  { key: 'return_policy', label: 'Returns policy', fields: [['title', 'Title'], ['body', 'Text', true]] },
  { key: 'privacy', label: 'Privacy policy', fields: [['title', 'Title'], ['body', 'Text', true]] },
  { key: 'terms', label: 'Terms of sale', fields: [['title', 'Title'], ['body', 'Text', true]] },
  { key: 'size_guide', label: 'Size guide', fields: [['title', 'Title'], ['body', 'Text (e.g. chest and length in inches per size)', true]] },
]
function Content() {
  const toast = useToast(); const d = useAsync(async () => Object.fromEntries(((await supabase.from('storefront_content').select('key,value')).data ?? []).map((r: any) => [r.key, r.value])), []); const [sel, setSel] = useState('announcement'); const [vals, setVals] = useState<Record<string, string>>({})
  const def = CONTENT.find((c) => c.key === sel)!
  useEffect(() => { setVals(Object.fromEntries(def.fields.map(([k]) => [k, String((d.data as any)?.[sel]?.[k] ?? '')]))) }, [sel, d.data]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="grid gap-4 md:grid-cols-[200px_1fr]"><ul className="panel divide-y divide-ink-100">{CONTENT.map((c) => <li key={c.key}><button className={`w-full px-3 py-2.5 text-left text-sm ${sel === c.key ? 'bg-ink-50 font-semibold' : ''}`} onClick={() => setSel(c.key)}>{c.label}{(d.data as any)?.[c.key] ? <span className="ml-1 text-leaf">●</span> : null}</button></li>)}</ul>
      <div className="panel space-y-3 p-4"><h2 className="font-semibold">{def.label}</h2>{def.fields.map(([k, label, multi]) => <Field key={k} label={label}>{multi ? <textarea className="input !py-2" rows={8} value={vals[k] ?? ''} onChange={(e) => setVals({ ...vals, [k]: e.target.value })} /> : <input className="input" value={vals[k] ?? ''} onChange={(e) => setVals({ ...vals, [k]: e.target.value })} />}</Field>)}
        <p className="text-xs text-ink-500">If left empty, the website shows a neutral starter text. Review the privacy policy and terms with your own advisor before relying on them.</p>
        <button className="btn-primary" onClick={async () => { try { await rpc('set_storefront_content', { p_key: sel, p_value: vals }); toast.ok('Saved'); d.reload() } catch (e) { toast.err(e) } }}>Save</button></div></div>
  )
}

function StoreSettings() {
  const toast = useToast(); const { settings, refresh } = useAuth(); const [f, setF] = useState<any>(settings); const [health, setHealth] = useState<boolean | null>(null)
  const checks = useAsync(async () => { const [dl, pr] = await Promise.all([supabase.from('delivery_options').select('id', { count: 'exact', head: true }).eq('active', true), supabase.from('products').select('id', { count: 'exact', head: true }).eq('published', true)]); return { delivery: dl.count ?? 0, products: pr.count ?? 0 } }, [])
  if (!f) return <Spinner />
  const set = (k: string, v: unknown) => setF({ ...f, [k]: v })
  const c = checks.data as any
  const ready = [[f.online_orders_enabled, 'Online ordering is switched on'], [(c?.delivery ?? 0) > 0, 'At least one active delivery option'], [(c?.products ?? 0) > 0, 'At least one published product'], [f.cod_enabled || f.online_payment_provider !== 'none', 'A payment method is enabled'], [!!(f.phone || f.contact_email), 'Contact details are filled in (Admin → Settings)']] as [boolean, string][]
  return (
    <div className="space-y-4"><div className="panel p-4"><h2 className="mb-2 font-semibold">Ready to take orders?</h2><ul className="space-y-1 text-sm">{ready.map(([ok, l]) => <li key={l} className={ok ? 'text-leaf' : 'text-ink-500'}>{ok ? '✓' : '○'} {l}</li>)}</ul>
      <div className="mt-3 flex items-center gap-3 text-sm"><button className="btn-ghost" onClick={async () => setHealth(await functionHealthy())}>Check checkout service</button>{health === true && <Badge tone="leaf">Reachable</Badge>}{health === false && <Badge tone="brick">Not reachable — deploy the “storefront” function (docs/DEPLOYMENT.md)</Badge>}</div></div>
      <div className="panel space-y-4 p-4">
        <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={f.online_orders_enabled} onChange={(e) => set('online_orders_enabled', e.target.checked)} />Accept online orders</label>
        <div className="grid gap-3 sm:grid-cols-3"><Field label="Cash on delivery"><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.cod_enabled} onChange={(e) => set('cod_enabled', e.target.checked)} />Offer COD</label></Field>
          <Field label="Online payment provider" hint="SSLCOMMERZ needs its keys saved as server secrets first."><select className="input" value={f.online_payment_provider} onChange={(e) => set('online_payment_provider', e.target.value)}><option value="none">None</option><option value="sslcommerz">SSLCOMMERZ (bKash, Nagad, cards, banks)</option><option value="mock">Test mode (no real payments)</option></select></Field>
          <Field label="Hold stock while paying (minutes)"><input className="input" inputMode="numeric" value={f.reservation_minutes} onChange={(e) => set('reservation_minutes', Number(e.target.value))} /></Field>
          <Field label="Hold COD orders (hours)" hint="Unconfirmed COD orders release their stock after this."><input className="input" inputMode="numeric" value={f.cod_reservation_hours} onChange={(e) => set('cod_reservation_hours', Number(e.target.value))} /></Field>
          <Field label="Contact email"><input className="input" value={f.contact_email ?? ''} onChange={(e) => set('contact_email', e.target.value)} /></Field><Field label="WhatsApp number"><input className="input" value={f.whatsapp ?? ''} onChange={(e) => set('whatsapp', e.target.value)} /></Field></div>
        {f.online_payment_provider === 'mock' && <p className="rounded-md bg-marigold-50 p-2 text-sm text-[#8A5F00]">Test mode needs the server secret ALLOW_MOCK_PAYMENTS=yes and takes no real money. Never leave it on for a live shop.</p>}
        <button className="btn-primary" onClick={async () => { try { await rpc('update_settings', { p: { online_orders_enabled: f.online_orders_enabled, cod_enabled: f.cod_enabled, online_payment_provider: f.online_payment_provider, reservation_minutes: Number(f.reservation_minutes), cod_reservation_hours: Number(f.cod_reservation_hours), contact_email: f.contact_email ?? '', whatsapp: f.whatsapp ?? '' } }); await refresh(); checks.reload(); toast.ok('Saved') } catch (e) { toast.err(e) } }}>Save</button></div></div>
  )
}
