import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Check, ChevronLeft, ChevronRight, X } from 'lucide-react'
import { storeApi, imageUrl, type ProductPage as PP } from './api'
import { useCart } from './cart'
import { useStore } from './info'
import ProductCard from './ProductCard'
import { Img, Price, Skel, useTitle } from './ui'
import { DEFAULT_CONTENT } from './defaults'

function Gallery({ images, name, active, setActive }: { images: PP['images']; name: string; active: number; setActive: (i: number) => void }) {
  const [zoom, setZoom] = useState<{ x: number; y: number } | null>(null); const [lightbox, setLightbox] = useState(false); const [broken, setBroken] = useState<Record<string, boolean>>({}); const n = images.length
  const go = (d: number) => setActive((active + d + n) % n)
  useEffect(() => { const h = (e: KeyboardEvent) => { if (!lightbox) return; if (e.key === 'Escape') setLightbox(false); if (e.key === 'ArrowRight') go(1); if (e.key === 'ArrowLeft') go(-1) }; window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h) })
  if (!n) return <Img path={null} alt={name} className="w-full" />
  return (
    <div className="grid gap-3 md:grid-cols-[84px_1fr]">
      <div className="order-2 flex gap-2 overflow-x-auto md:order-1 md:flex-col" role="tablist" aria-label="Product photos">
        {images.map((im, i) => <button key={i} role="tab" aria-selected={i === active} aria-label={`Photo ${i + 1}`} onClick={() => setActive(i)} className={`w-16 shrink-0 border-2 md:w-full ${i === active ? 'border-[var(--lamp)]' : 'border-transparent opacity-70 hover:opacity-100'}`}><Img path={im.path} alt="" className="w-full object-cover" /></button>)}
      </div>
      <div className="relative order-1 md:order-2">
        <div className="sf-card-img cursor-zoom-in !overflow-hidden" onMouseMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); setZoom({ x: ((e.clientX - r.left) / r.width) * 100, y: ((e.clientY - r.top) / r.height) * 100 }) }} onMouseLeave={() => setZoom(null)} onClick={() => setLightbox(true)} role="button" tabIndex={0} aria-label="Open photo full screen" onKeyDown={(e) => e.key === 'Enter' && setLightbox(true)}>
          {broken[images[active].path] ? <div className="sf-woven h-full w-full" style={{ ['--wv-a' as string]: '#3a342b' }} role="img" aria-label={images[active].alt || name} /> : <img src={imageUrl(images[active].path) ?? ''} alt={images[active].alt || name} decoding="async" fetchPriority="high" onError={() => setBroken((b) => ({ ...b, [images[active].path]: true }))} style={zoom ? { transform: 'scale(1.9)', transformOrigin: `${zoom.x}% ${zoom.y}%`, transition: 'transform .08s' } : undefined} className="h-full w-full object-cover" />}
        </div>
        {n > 1 && <><button aria-label="Previous photo" className="absolute left-2 top-1/2 -translate-y-1/2 bg-[var(--paper)]/80 p-2" onClick={() => go(-1)}><ChevronLeft size={20} /></button><button aria-label="Next photo" className="absolute right-2 top-1/2 -translate-y-1/2 bg-[var(--paper)]/80 p-2" onClick={() => go(1)}><ChevronRight size={20} /></button></>}
      </div>
      {lightbox && <div className="fixed inset-0 z-[70] flex items-center justify-center bg-[#16130ff2] p-4" role="dialog" aria-modal="true" aria-label="Photo viewer" onClick={() => setLightbox(false)}><button aria-label="Close" className="absolute right-4 top-4 text-white"><X size={28} /></button><img src={imageUrl(images[active].path) ?? ''} alt={images[active].alt || name} className="max-h-full max-w-full object-contain" onClick={(e) => e.stopPropagation()} /></div>}
    </div>
  )
}

export default function ProductPage() {
  const { slug } = useParams(); const { info } = useStore(); const { add } = useCart()
  const [d, setD] = useState<PP | null | undefined>(undefined); const [colour, setColour] = useState<string | null>(null); const [size, setSize] = useState<string | null>(null); const [active, setActive] = useState(0); const [guide, setGuide] = useState(false); const [added, setAdded] = useState(false); const [shake, setShake] = useState(false); const sizeRef = useRef<HTMLDivElement>(null)
  useEffect(() => { setD(undefined); setSize(null); storeApi.product(slug ?? '').then((r) => { setD(r); setColour(r?.variants[0]?.colour ?? null); setActive(0) }).catch(() => setD(null)) }, [slug])
  useTitle(d ? `${d.product.name} — ${info?.shop_name ?? 'WAZA'}` : 'Product', d?.product.description ?? undefined)
  const colours = useMemo(() => [...new Set((d?.variants ?? []).map((v) => v.colour).filter(Boolean))] as string[], [d])
  const forColour = useMemo(() => (d?.variants ?? []).filter((v) => !colour || v.colour === colour), [d, colour])
  const variant = forColour.find((v) => (v.size ?? 'One size') === size) ?? (forColour.length === 1 && !forColour[0].size ? forColour[0] : null)
  useEffect(() => { if (d && colour) { const i = d.images.findIndex((im) => im.colour && im.colour.toLowerCase() === colour.toLowerCase()); if (i >= 0) setActive(i) } }, [colour, d])
  useEffect(() => { if (!d) return; const s = document.createElement('script'); s.type = 'application/ld+json'; s.text = JSON.stringify({ '@context': 'https://schema.org', '@type': 'Product', name: d.product.name, sku: d.product.code, image: d.images.map((i) => imageUrl(i.path)), description: d.product.description ?? undefined, offers: { '@type': 'Offer', priceCurrency: 'BDT', price: d.product.price, availability: d.product.in_stock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock' } }); document.head.appendChild(s); return () => { s.remove() } }, [d])
  if (d === undefined) return <div className="mx-auto grid max-w-7xl gap-10 px-4 py-10 md:grid-cols-2 md:px-8"><Skel className="aspect-[4/5]" /><div className="space-y-4"><Skel className="h-10 w-2/3" /><Skel className="h-6 w-1/4" /><Skel className="h-40" /></div></div>
  if (!d) return <div className="mx-auto max-w-xl py-32 text-center"><h1 className="display text-5xl">We could not find that product</h1><Link to="/shop" className="sf-btn sf-btn-dark mt-8">Back to shop</Link></div>
  const p = d.product; const sale = variant ? variant.sale_price < variant.price : p.price < p.base_price
  const nowP = variant ? variant.sale_price : p.price; const wasP = sale ? (variant ? variant.price : p.base_price) : p.compare_at
  const stockLine = variant ? (variant.available <= 0 ? 'Sold out in this size' : variant.available <= 3 ? `Only ${variant.available} left` : 'In stock') : null
  const pick = () => { if (!variant) { setShake(true); setTimeout(() => setShake(false), 500); sizeRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }); return }; add({ variantId: variant.id, slug: p.slug, name: p.name, size: variant.size, colour: variant.colour, image: d.images.find((i) => i.colour && i.colour === variant.colour)?.path ?? d.images[0]?.path ?? null }); setAdded(true); setTimeout(() => setAdded(false), 1800) }
  const sg = d.size_guide ?? null
  return (
    <div className="mx-auto max-w-7xl px-4 pb-28 pt-8 md:px-8 md:pb-0">
      <nav aria-label="Breadcrumb" className="mb-6 text-xs uppercase tracking-widest text-[var(--mute)]"><Link to="/shop" className="sf-link">Shop</Link>{d.collections[0] && <> / <Link to={`/collections/${d.collections[0].slug}`} className="sf-link">{d.collections[0].name}</Link></>} / <span aria-current="page">{p.name}</span></nav>
      <div className="grid gap-10 md:grid-cols-[1.15fr_1fr] lg:gap-16">
        <Gallery images={d.images} name={p.name} active={active} setActive={setActive} />
        <div className="md:sticky md:top-24 md:self-start">
          <p className="eyebrow">{p.category ?? p.code}</p>
          <h1 className="display mt-2 text-4xl md:text-5xl">{p.name}</h1>{p.name_bn && <p className="mt-1 text-lg text-[var(--mute)]">{p.name_bn}</p>}
          <div className="mt-4 text-2xl"><Price now={nowP} was={wasP} /></div>
          {colours.length > 1 && <div className="mt-7"><div className="sf-label">Colour: <span className="font-normal normal-case tracking-normal">{colour}</span></div><div className="flex flex-wrap gap-2">{colours.map((c) => <button key={c} aria-pressed={c === colour} onClick={() => { setColour(c); setSize(null) }} className={`min-h-[44px] border px-4 text-sm ${c === colour ? 'border-[var(--lamp)] bg-[var(--lamp)] text-[var(--paper)]' : 'sf-rule hover:border-[var(--lamp)]'}`}>{c}</button>)}</div></div>}
          {(forColour.length > 1 || forColour[0]?.size) && <div ref={sizeRef} className={`mt-7 ${shake ? 'animate-pulse' : ''}`}>
            <div className="flex items-center justify-between"><div className="sf-label !mb-0">Size{size ? `: ${size}` : ''}</div>{sg && <button className="text-xs uppercase tracking-widest underline" onClick={() => setGuide(true)}>Size guide</button>}</div>
            <div className="mt-2 flex flex-wrap gap-2" role="radiogroup" aria-label="Size">
              {forColour.map((v) => { const s = v.size ?? 'One size'; const out = v.available <= 0; return <button key={v.id} role="radio" aria-checked={s === size} aria-label={`${s}${out ? ', sold out' : ''}`} disabled={out} onClick={() => setSize(s)} className={`relative min-h-[48px] min-w-[56px] border px-4 text-sm ${s === size ? 'border-[var(--lamp)] bg-[var(--lamp)] text-[var(--paper)]' : 'sf-rule hover:border-[var(--lamp)]'} ${out ? 'cursor-not-allowed text-[var(--mute)] line-through opacity-50' : ''}`}>{s}</button> })}
            </div>
            {shake && <p role="alert" className="mt-2 text-sm text-[var(--madder)]">Please choose a size.</p>}
          </div>}
          <p className="mt-4 min-h-5 text-sm" aria-live="polite">{stockLine && <span className={variant && variant.available <= 3 ? 'text-[var(--madder)]' : 'text-[var(--mute)]'}>{stockLine}</span>}</p>
          <button className="sf-btn sf-btn-dark mt-3 w-full" disabled={!p.in_stock || (variant?.available ?? 1) <= 0} onClick={pick}>{!p.in_stock ? 'Sold out' : added ? <><Check size={18} />Added to bag</> : size || forColour.length <= 1 ? 'Add to bag' : 'Choose a size'}</button>
          <div className="mt-10 divide-y border-y sf-rule text-sm">
            {p.description && <details open className="py-4"><summary className="cursor-pointer font-semibold uppercase tracking-widest text-xs">Details</summary><p className="mt-3 whitespace-pre-line leading-relaxed">{p.description}</p></details>}
            <details className="py-4"><summary className="cursor-pointer font-semibold uppercase tracking-widest text-xs">Delivery &amp; returns</summary><div className="mt-3 space-y-2 leading-relaxed">{info?.delivery.length ? info.delivery.map((o) => <p key={o.id}>{o.name}: {o.fee > 0 ? `৳${o.fee}` : 'free'}{o.eta ? ` · ${o.eta}` : ''}{o.free_over ? ` · free over ৳${o.free_over}` : ''}</p>) : <p>Delivery options are shown at checkout.</p>}<p><Link className="underline" to="/returns-policy">Returns policy</Link> · <Link className="underline" to="/delivery">Delivery details</Link></p></div></details>
            <div className="py-4 text-xs text-[var(--mute)]">Code {p.code}</div>
          </div>
        </div>
      </div>
      {d.related.length > 0 && <section className="mt-24" aria-labelledby="rel"><h2 id="rel" className="display text-3xl md:text-4xl">You may also like</h2><div className="mt-8 grid grid-cols-2 gap-x-4 gap-y-10 md:grid-cols-4 md:gap-x-6">{d.related.map((r) => <ProductCard key={r.id} p={r} />)}</div></section>}
      <div className="fixed inset-x-0 bottom-0 z-30 flex items-center justify-between gap-3 border-t sf-rule bg-[var(--paper)] px-4 py-3 md:hidden"><div><div className="display text-lg">{p.name}</div><Price now={nowP} was={wasP} className="text-sm" /></div><button className="sf-btn sf-btn-dark !px-6" disabled={!p.in_stock} onClick={pick}>{size || forColour.length <= 1 ? 'Add to bag' : 'Choose size'}</button></div>
      {guide && <div className="fixed inset-0 z-[70] flex items-center justify-center bg-[#16130fcc] p-4" role="dialog" aria-modal="true" aria-label="Size guide" onClick={() => setGuide(false)}><div className="max-h-[85vh] w-full max-w-lg overflow-y-auto bg-[var(--paper)] p-6" onClick={(e) => e.stopPropagation()}><div className="flex items-center justify-between"><h2 className="display text-3xl">{sg?.title ?? 'Size guide'}</h2><button aria-label="Close" onClick={() => setGuide(false)}><X /></button></div><p className="mt-4 whitespace-pre-line leading-relaxed">{sg?.body ?? DEFAULT_CONTENT.delivery_policy.body}</p></div></div>}
    </div>
  )
}
