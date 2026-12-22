import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { storeApi, imageUrl, type Collection } from './api'
import { useStore } from './info'
import { DEFAULT_CONTENT } from './defaults'
import { ErrorNote, Skel, useTitle } from './ui'

export function Collections() {
  useTitle('Collections'); const [cols, setCols] = useState<Collection[] | null>(null)
  useEffect(() => { storeApi.collections().then(setCols).catch(() => setCols([])) }, [])
  return (
    <div className="mx-auto max-w-7xl px-4 py-16 md:px-8"><p className="eyebrow">Browse by story</p><h1 className="display mt-2 text-5xl md:text-7xl">Collections</h1>
      <div className="mt-12 grid gap-6 md:grid-cols-2">{cols === null ? [0, 1].map((i) => <Skel key={i} className="h-80" />) : cols.length === 0 ? <p className="col-span-full text-[var(--mute)]">Collections will appear here soon. <Link className="underline" to="/shop">Browse all products</Link>.</p> : cols.map((c) => (
        <Link key={c.id} to={`/collections/${c.slug}`} className="sf-woven group relative flex h-80 items-end overflow-hidden p-8 text-[var(--paper)]" style={{ ['--wv-a' as string]: c.accent }}>
          {c.hero && <img src={imageUrl(c.hero) ?? ''} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover opacity-60 transition-transform duration-700 group-hover:scale-105" />}
          <div className="absolute inset-0 bg-gradient-to-t from-[#16130fcc] to-transparent" aria-hidden="true" /><div className="relative"><h2 className="display text-4xl !text-[var(--paper)] md:text-5xl">{c.name}</h2>{c.description && <p className="mt-2 max-w-sm text-sm opacity-90">{c.description}</p>}<p className="eyebrow mt-3 !text-[var(--turmeric)]">{c.count} piece{c.count === 1 ? '' : 's'}</p></div></Link>))}</div></div>
  )
}

export function ContentPage({ k }: { k: 'about' | 'contact' | 'delivery_policy' | 'return_policy' | 'privacy' | 'terms' }) {
  const { info } = useStore(); const c = { ...DEFAULT_CONTENT[k], ...(info?.content?.[k] ?? {}) } as { title: string; body: string }
  useTitle(c.title)
  const blocks = String(c.body ?? '').split(/\n{2,}/)
  return (
    <div className="mx-auto max-w-3xl px-4 py-16 md:px-8"><h1 className="display text-5xl md:text-6xl">{c.title}</h1>
      <div className="mt-8 space-y-5 text-lg leading-relaxed">{blocks.map((b, i) => b.split('\n').every((l) => l.startsWith('- ')) ? <ul key={i} className="list-disc space-y-1 pl-6">{b.split('\n').map((l, j) => <li key={j}>{l.slice(2)}</li>)}</ul> : <p key={i} className="whitespace-pre-line">{b}</p>)}</div>
      {k === 'delivery_policy' && info && info.delivery.length > 0 && <div className="mt-10 border-t sf-rule pt-6"><h2 className="display text-2xl">Delivery options</h2><ul className="mt-4 space-y-2">{info.delivery.map((o) => <li key={o.id}>{o.name}: {o.fee > 0 ? `৳${o.fee}` : 'free'}{o.eta ? ` · ${o.eta}` : ''}{o.free_over ? ` · free for items ৳${o.free_over}+` : ''}</li>)}</ul></div>}
      {k === 'contact' && <dl className="mt-10 space-y-4 border-t sf-rule pt-6 text-lg">{info?.phone && <div><dt className="eyebrow">Phone</dt><dd><a className="sf-link" href={`tel:${info.phone}`}>{info.phone}</a></dd></div>}{info?.whatsapp && <div><dt className="eyebrow">WhatsApp</dt><dd>{info.whatsapp}</dd></div>}{info?.email && <div><dt className="eyebrow">Email</dt><dd><a className="sf-link" href={`mailto:${info.email}`}>{info.email}</a></dd></div>}{info?.address && <div><dt className="eyebrow">Visit</dt><dd>{info.address}</dd></div>}</dl>}
      <p className="mt-12"><Link to="/shop" className="sf-btn sf-btn-line">Continue shopping</Link></p></div>
  )
}

/** Local simulator for the "mock" payment provider. Only functional when the server has ALLOW_MOCK_PAYMENTS=yes. */
export function MockPay() {
  const { info } = useStore(); const [sp] = useSearchParams(); const nav = useNavigate(); const tran = sp.get('tran') ?? ''; const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false)
  useTitle('Test payment')
  const run = async (o: 'success' | 'failed' | 'cancelled') => { setBusy(true); try { const r = await storeApi.mockComplete(tran, o); nav(`/order/${r.order_no}?t=${r.token}&from=payment&outcome=${o}`) } catch (e) { setErr((e as Error).message) } finally { setBusy(false) } }
  if (info && info.payment_provider !== 'mock') return <div className="mx-auto max-w-md py-24 text-center"><h1 className="display text-4xl">Not available</h1></div>
  return (
    <div className="mx-auto max-w-md px-4 py-20"><div className="border-2 border-dashed border-[var(--madder)] p-8"><p className="eyebrow !text-[var(--madder)]">Test mode</p><h1 className="display mt-2 text-4xl">Demo payment page</h1><p className="mt-3 text-sm">No real money is taken. This stands in for the payment provider's page while the store is being set up.</p>
      <div className="mt-6 space-y-3"><button className="sf-btn sf-btn-dark w-full" disabled={busy} onClick={() => void run('success')}>Simulate successful payment</button><button className="sf-btn sf-btn-line w-full" disabled={busy} onClick={() => void run('failed')}>Simulate failed payment</button><button className="sf-btn sf-btn-line w-full" disabled={busy} onClick={() => void run('cancelled')}>Cancel</button></div>{err && <div className="mt-4"><ErrorNote>{err}</ErrorNote></div>}</div></div>
  )
}

export function NotFound() {
  const loc = useLocation(); useEffect(() => { document.title = 'Page not found' }, [])
  return <div className="mx-auto max-w-xl px-4 py-32 text-center"><p className="eyebrow">404</p><h1 className="display mt-2 text-6xl">Page not found</h1><p className="mt-3 text-[var(--mute)]">We could not find {loc.pathname}.</p><Link to="/shop" className="sf-btn sf-btn-dark mt-8">Go to shop</Link></div>
}
