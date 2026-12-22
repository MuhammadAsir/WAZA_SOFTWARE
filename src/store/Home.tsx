import { Component, lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { ArrowRight } from 'lucide-react'
import { storeApi, type Card, type Collection } from './api'
import { useStore } from './info'
import { useGfxMode, type GfxMode } from './gfx'
import ProductCard from './ProductCard'
import { Reveal, Skel, useTitle } from './ui'
import { DEFAULT_CHAPTERS, DEFAULT_HOME } from './defaults'

gsap.registerPlugin(ScrollTrigger)
const FabricScene = lazy(() => import('./FabricScene'))
class Boundary extends Component<{ fallback: ReactNode; children: ReactNode }, { err: boolean }> {
  state = { err: false }; static getDerivedStateFromError() { return { err: true } }
  render() { return this.state.err ? this.props.fallback : this.props.children }
}
const Woven = ({ color = '#1E2A4A' }: { color?: string }) => <div className="sf-woven absolute inset-0" style={{ ['--wv-a' as string]: color }} aria-hidden="true" />
function Fabric({ mode, colors, progress }: { mode: GfxMode; colors: string[]; progress: React.MutableRefObject<number> }) {
  const fb = <Woven color={colors[0]} />
  if (mode === 'static') return fb
  return <Boundary fallback={fb}><Suspense fallback={fb}><FabricScene colors={colors} progress={progress} lite={mode === 'lite'} /></Suspense></Boundary>
}
const pad4 = (c: string[]) => { const o = [...c]; while (o.length < 4) o.push(o[o.length - 1] ?? '#1E2A4A'); return o.slice(0, 4) }

function Story({ chapters, mode }: { chapters: { slug: string; name: string; description: string | null; accent: string }[]; mode: GfxMode }) {
  const ref = useRef<HTMLDivElement>(null); const progress = useRef(0); const [active, setActive] = useState(0); const colors = useMemo(() => pad4(chapters.map((c) => c.accent)), [chapters])
  useEffect(() => {
    if (mode === 'static' || !ref.current) return
    const st = ScrollTrigger.create({ trigger: ref.current, start: 'top top', end: 'bottom bottom', onUpdate: (s) => { progress.current = s.progress; setActive(Math.min(chapters.length - 1, Math.floor(s.progress * chapters.length * 0.9999))) } })
    return () => st.kill()
  }, [mode, chapters.length])
  if (mode === 'static') return (
    <section aria-label="Our approach" className="space-y-px">{chapters.map((c, i) => (
      <div key={i} className="sf-woven relative px-6 py-24 text-[var(--paper)] md:px-16" style={{ ['--wv-a' as string]: c.accent }}><div className="mx-auto max-w-3xl"><p className="eyebrow !text-[var(--turmeric)]">Chapter {i + 1}</p><h2 className="display mt-3 text-5xl !text-[var(--paper)] md:text-7xl">{c.name}</h2><p className="mt-5 max-w-xl text-lg opacity-85">{c.description}</p>{c.slug && <Link to={`/collections/${c.slug}`} className="sf-btn sf-btn-light mt-8">Explore <ArrowRight size={16} /></Link>}</div></div>))}</section>
  )
  return (
    <section ref={ref} aria-label="Our approach" style={{ height: `${chapters.length * 100}vh` }} className="relative">
      <div className="sticky top-0 h-screen overflow-hidden bg-[var(--lamp)]">
        <Fabric mode={mode} colors={colors} progress={progress} />
        <div className="absolute inset-0 bg-gradient-to-r from-[#16130fd9] via-[#16130f66] to-transparent" aria-hidden="true" />
        <div className="relative mx-auto flex h-full max-w-7xl items-center px-6 md:px-12">
          <div className="max-w-xl text-[var(--paper)]">
            {chapters.map((c, i) => (
              <div key={i} aria-hidden={i !== active} className={`transition-all duration-700 ${i === active ? 'translate-y-0 opacity-100' : 'pointer-events-none absolute translate-y-6 opacity-0'}`}>
                <p className="eyebrow !text-[var(--turmeric)]">Chapter {i + 1} of {chapters.length}</p><h2 className="display mt-3 text-6xl !text-[var(--paper)] md:text-8xl">{c.name}</h2>
                <p className="mt-6 max-w-md text-lg opacity-90">{c.description}</p>
                {c.slug && <Link to={`/collections/${c.slug}`} tabIndex={i === active ? 0 : -1} className="sf-btn sf-btn-light mt-8">Explore the collection <ArrowRight size={16} /></Link>}
              </div>))}
          </div>
        </div>
        <div className="absolute bottom-8 left-6 flex gap-2 md:left-12" aria-hidden="true">{chapters.map((_, i) => <span key={i} className={`h-0.5 w-10 transition-all ${i === active ? 'bg-[var(--turmeric)]' : 'bg-white/30'}`} />)}</div>
      </div>
    </section>
  )
}

export default function Home() {
  const { info } = useStore(); const mode = useGfxMode(); const [featured, setFeatured] = useState<Card[] | null>(null); const [cols, setCols] = useState<Collection[]>([]); const heroProgress = useRef(0)
  const home = { ...DEFAULT_HOME, ...(info?.content?.home ?? {}) }
  useTitle(`${info?.shop_name ?? 'WAZA'} — ${home.headline}`, home.sub)
  useEffect(() => {
    storeApi.catalog({ featured: true, limit: 8, sort: 'featured' }).then(async (r) => { if (r.items.length >= 4) return setFeatured(r.items); const n = await storeApi.catalog({ limit: 8, sort: 'newest' }); setFeatured(n.items) }).catch(() => setFeatured([]))
    storeApi.collections().then(setCols).catch(() => setCols([]))
  }, [])
  // The hero fabric drifts slowly through the palette while the page loads/scrolls a little.
  useEffect(() => { if (mode === 'static') return; const on = () => { heroProgress.current = Math.min(1, window.scrollY / 700) * 0.35 }; window.addEventListener('scroll', on, { passive: true }); return () => window.removeEventListener('scroll', on) }, [mode])
  const chapters = useMemo(() => { const real = cols.slice(0, 4).map((c) => ({ slug: c.slug, name: c.name, description: c.description ?? '', accent: c.accent })); return [...real, ...DEFAULT_CHAPTERS.slice(0, Math.max(0, 3 - real.length))] }, [cols]) // always at least three chapters, real collections first
  const heroColors = useMemo(() => pad4(chapters.map((c) => c.accent)), [chapters])
  return (
    <>
      <section className="relative flex min-h-[100svh] items-end overflow-hidden bg-[var(--lamp)] text-[var(--paper)]" aria-label="Welcome">
        <Fabric mode={mode} colors={heroColors} progress={heroProgress} />
        <div className="absolute inset-0 bg-gradient-to-t from-[#16130fe6] via-[#16130f40] to-[#16130f80]" aria-hidden="true" />
        <div className="relative mx-auto w-full max-w-7xl px-4 pb-16 pt-40 md:px-8 md:pb-24">
          <p className="eyebrow sf-rise !text-[var(--turmeric)]">{info?.shop_name ?? 'WAZA'} · Bangladesh</p>
          <h1 className="display sf-rise mt-4 max-w-4xl text-[2.6rem] !leading-[1.02] !text-[var(--paper)] md:text-[5.2rem]" style={{ animationDelay: '120ms' }}>{home.headline}</h1>
          <p className="sf-rise mt-5 max-w-xl text-lg opacity-90" style={{ animationDelay: '240ms' }}>{home.sub}</p>
          <div className="sf-rise mt-9 flex flex-wrap gap-3" style={{ animationDelay: '360ms' }}><Link to="/shop" className="sf-btn sf-btn-light">Shop now <ArrowRight size={16} /></Link><Link to="/collections" className="sf-btn border-[var(--paper)] text-[var(--paper)] hover:bg-[var(--paper)] hover:text-[var(--lamp)]">Collections</Link></div>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 pt-24 md:px-8" aria-labelledby="feat">
        <div className="flex items-end justify-between"><div><p className="eyebrow">Selected</p><h2 id="feat" className="display mt-2 text-4xl md:text-5xl">New &amp; featured</h2></div><Link to="/shop" className="sf-link hidden text-sm uppercase tracking-widest md:block">View all</Link></div>
        <div className="mt-10 grid grid-cols-2 gap-x-4 gap-y-10 md:grid-cols-4 md:gap-x-6">
          {featured === null ? Array.from({ length: 4 }, (_, i) => <div key={i}><Skel className="aspect-[4/5]" /><Skel className="mt-3 h-4 w-2/3" /></div>)
            : featured.length === 0 ? <div className="col-span-full py-16 text-center"><p className="display text-3xl">Our collection is opening soon.</p><p className="mt-2 text-[var(--mute)]">Please check back shortly{info?.phone ? ` or call ${info.phone}` : ''}.</p></div>
            : featured.slice(0, 8).map((p, i) => <Reveal key={p.id} delay={(i % 4) * 70}><ProductCard p={p} eager={i < 4} /></Reveal>)}
        </div>
      </section>

      <div className="mt-28"><Story chapters={chapters} mode={mode} /></div>

      <section className="mx-auto grid max-w-7xl gap-12 px-4 pt-28 md:grid-cols-2 md:px-8" aria-labelledby="brand">
        <Reveal><p className="eyebrow">The idea</p><h2 id="brand" className="display mt-3 text-4xl md:text-6xl">{home.story_title}</h2></Reveal>
        <Reveal delay={120}><p className="text-lg leading-relaxed text-[var(--ink)]">{home.story_body}</p><Link to="/about" className="sf-link mt-6 inline-block text-sm uppercase tracking-widest">Read our story</Link></Reveal>
      </section>

      <section className="mx-auto mt-24 max-w-7xl px-4 md:px-8" aria-label="Shopping with us">
        <div className="grid gap-px border sf-rule bg-[var(--line)] md:grid-cols-3">
          {[['Know before you buy', 'Stock is tracked per size, so the sizes you can choose are the sizes we really have.'],
            ['Pay your way', info?.online_orders_enabled ? [info.cod_enabled && 'Cash on delivery', info.online_payments && 'bKash, Nagad, cards and internet banking'].filter(Boolean).join(' · ') || 'Payment options are shown at checkout.' : 'Ordering online opens soon.'],
            ['Follow your order', 'Track every step with your order number and phone number. No account needed.']].map(([t, b]) => <div key={t} className="bg-[var(--paper)] p-8"><h3 className="display text-2xl">{t}</h3><p className="mt-3 text-sm text-[var(--mute)]">{b}</p></div>)}
        </div>
      </section>
    </>
  )
}
