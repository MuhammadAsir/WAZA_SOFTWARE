import { useEffect, useMemo, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { SlidersHorizontal } from 'lucide-react'
import { storeApi, type Card, type Collection } from './api'
import ProductCard from './ProductCard'
import { Skel, useTitle, ErrorNote } from './ui'

const PAGE = 12
type Filters = Awaited<ReturnType<typeof storeApi.filters>>
const SORTS: [string, string][] = [['newest', 'Newest'], ['featured', 'Featured'], ['price_asc', 'Price: low to high'], ['price_desc', 'Price: high to low'], ['name', 'Name A–Z']]

export function Grid({ params, title, intro, accent }: { params: Record<string, unknown>; title: string; intro?: string | null; accent?: string }) {
  const [sp, setSp] = useSearchParams(); const [items, setItems] = useState<Card[]>([]); const [total, setTotal] = useState(0); const [loading, setLoading] = useState(true); const [err, setErr] = useState(false); const [filters, setFilters] = useState<Filters | null>(null); const [cols, setCols] = useState<Collection[]>([]); const [open, setOpen] = useState(false)
  const q = sp.get('q') ?? '', size = sp.get('size') ?? '', colour = sp.get('colour') ?? '', category = sp.get('category') ?? '', sort = sp.get('sort') ?? 'newest', collection = (params.collection as string) ?? sp.get('collection') ?? ''
  const key = JSON.stringify([q, size, colour, category, sort, collection])
  useEffect(() => { storeApi.filters().then(setFilters).catch(() => {}); storeApi.collections().then(setCols).catch(() => {}) }, [])
  useEffect(() => {
    let live = true; setLoading(true); setErr(false)
    storeApi.catalog({ q, size, colour, category, sort, collection, limit: PAGE, offset: 0 }).then((r) => { if (live) { setItems(r.items); setTotal(r.total) } }).catch(() => live && setErr(true)).finally(() => live && setLoading(false))
    return () => { live = false }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  const more = async () => { setLoading(true); try { const r = await storeApi.catalog({ q, size, colour, category, sort, collection, limit: PAGE, offset: items.length }); setItems((x) => [...x, ...r.items]) } catch { setErr(true) } finally { setLoading(false) } }
  const set = (k: string, v: string) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n, { replace: true }) }
  const active = [q && `“${q}”`, size && `Size ${size}`, colour, category].filter(Boolean)
  const pill = (k: string, v: string, label?: string) => <button key={k + v} aria-pressed={(sp.get(k) ?? '') === v} onClick={() => set(k, (sp.get(k) ?? '') === v ? '' : v)} className={`min-h-[40px] border px-3.5 text-sm transition-colors ${(sp.get(k) ?? '') === v ? 'border-[var(--lamp)] bg-[var(--lamp)] text-[var(--paper)]' : 'sf-rule hover:border-[var(--lamp)]'}`}>{label ?? v}</button>
  return (
    <div>
      <header className="sf-woven px-4 py-16 text-[var(--paper)] md:px-8 md:py-24" style={{ ['--wv-a' as string]: accent ?? '#2a251e' }}>
        <div className="mx-auto max-w-7xl"><p className="eyebrow !text-[var(--turmeric)]">{collection ? 'Collection' : q ? 'Search' : 'Shop'}</p><h1 className="display mt-2 text-5xl !text-[var(--paper)] md:text-7xl">{title}</h1>{intro && <p className="mt-4 max-w-xl opacity-90">{intro}</p>}</div>
      </header>
      <div className="mx-auto max-w-7xl px-4 py-8 md:px-8">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b sf-rule pb-5">
          <button className="sf-btn sf-btn-line !min-h-[44px] md:hidden" aria-expanded={open} onClick={() => setOpen(!open)}><SlidersHorizontal size={16} />Filters{active.length ? ` (${active.length})` : ''}</button>
          <p className="text-sm text-[var(--mute)]" aria-live="polite">{loading && !items.length ? 'Loading…' : `${total} product${total === 1 ? '' : 's'}`}{active.length ? ` · ${active.join(' · ')}` : ''}</p>
          <label className="flex items-center gap-2 text-sm"><span className="sr-only md:not-sr-only">Sort</span><select className="sf-input !min-h-[44px] !w-auto" value={sort} onChange={(e) => set('sort', e.target.value)}>{SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        </div>
        <div className="mt-6 grid gap-10 md:grid-cols-[220px_1fr]">
          <aside className={`${open ? 'block' : 'hidden'} space-y-7 md:block`} aria-label="Filters">
            {!params.collection && cols.length > 0 && <div><div className="sf-label">Collection</div><div className="flex flex-wrap gap-2">{cols.map((c) => pill("collection", c.slug, c.name))}</div></div>}
            {filters && filters.categories.length > 0 && <div><div className="sf-label">Category</div><div className="flex flex-wrap gap-2">{filters.categories.map((c) => pill("category", c.name))}</div></div>}
            {filters && filters.sizes.length > 0 && <div><div className="sf-label">Size</div><div className="flex flex-wrap gap-2">{filters.sizes.map((s) => pill("size", s))}</div></div>}
            {filters && filters.colours.length > 0 && <div><div className="sf-label">Colour</div><div className="flex flex-wrap gap-2">{filters.colours.map((s) => pill("colour", s))}</div></div>}
            {(active.length > 0) && <button className="text-sm underline" onClick={() => setSp(new URLSearchParams(), { replace: true })}>Clear all filters</button>}
          </aside>
          <div>
            {err && <ErrorNote>We could not load products. Please check your connection and try again.</ErrorNote>}
            <div className="grid grid-cols-2 gap-x-4 gap-y-10 lg:grid-cols-3 lg:gap-x-6">
              {items.map((p, i) => <ProductCard key={p.id} p={p} eager={i < 3} />)}
              {loading && !items.length && Array.from({ length: 6 }, (_, i) => <div key={i}><Skel className="aspect-[4/5]" /><Skel className="mt-3 h-4 w-2/3" /></div>)}
            </div>
            {!loading && !err && items.length === 0 && <div className="py-20 text-center"><p className="display text-3xl">Nothing matches yet.</p><p className="mt-2 text-[var(--mute)]">Try removing a filter or searching for something else.</p>{active.length > 0 && <button className="sf-btn sf-btn-line mt-6" onClick={() => setSp(new URLSearchParams(), { replace: true })}>Clear filters</button>}</div>}
            {items.length < total && <div className="mt-12 text-center"><button className="sf-btn sf-btn-line" disabled={loading} onClick={() => void more()}>{loading ? 'Loading…' : `Show more (${total - items.length} left)`}</button></div>}
          </div>
        </div>
      </div>
    </div>
  )
}
export default function Shop() { const [sp] = useSearchParams(); const q = sp.get('q'); useTitle(q ? `Search: ${q}` : 'Shop all', 'Browse all clothing.'); return <Grid params={{}} title={q ? `Results for “${q}”` : 'All products'} /> }
export function CollectionPage() {
  const { slug } = useParams(); const [c, setC] = useState<Collection | null | undefined>(undefined)
  useEffect(() => { storeApi.collections().then((l) => setC(l.find((x) => x.slug === slug) ?? null)).catch(() => setC(null)) }, [slug])
  useTitle(c ? c.name : 'Collection', c?.description ?? undefined)
  const params = useMemo(() => ({ collection: slug }), [slug])
  if (c === undefined) return <div className="mx-auto max-w-7xl p-16"><Skel className="h-40" /></div>
  if (c === null) return <div className="mx-auto max-w-xl py-32 text-center"><h1 className="display text-5xl">Collection not found</h1></div>
  return <Grid params={params} title={c.name} intro={c.description} accent={c.accent} />
}
