import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { Minus, Plus, Search, ShoppingBag, X, Menu } from 'lucide-react'
import { fmtBDT } from '../lib/finance'
import { useCart, useQuote } from './cart'
import { useStore } from './info'
import { Img } from './ui'

function CartDrawer() {
  const { open, setOpen, lines, setQty, remove } = useCart(); const { quote } = useQuote(); const nav = useNavigate(); const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { if (!open) return; const h = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false); window.addEventListener('keydown', h); ref.current?.focus(); return () => window.removeEventListener('keydown', h) }, [open, setOpen])
  if (!open) return null
  const q = (id: string) => quote?.lines.find((l) => l.variant_id === id)
  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="Shopping bag">
      <button className="absolute inset-0 bg-[#16130f99]" aria-label="Close bag" onClick={() => setOpen(false)} />
      <div ref={ref} tabIndex={-1} className="absolute right-0 top-0 flex h-full w-full max-w-md flex-col bg-[var(--paper)] shadow-2xl outline-none">
        <div className="flex items-center justify-between border-b sf-rule px-5 py-4"><h2 className="display text-2xl">Your bag</h2><button onClick={() => setOpen(false)} aria-label="Close" className="p-2"><X size={20} /></button></div>
        <div className="flex-1 overflow-y-auto px-5">
          {lines.length === 0 ? <div className="py-16 text-center"><p className="display text-2xl">Your bag is empty</p><p className="mt-2 text-sm text-[var(--mute)]">Find something you will love to wear.</p><Link to="/shop" onClick={() => setOpen(false)} className="sf-btn sf-btn-dark mt-6">Shop now</Link></div> : (
            <ul className="divide-y sf-rule">
              {lines.map((l) => { const s = q(l.variantId); return (
                <li key={l.variantId} className="flex gap-4 py-5">
                  <Link to={`/product/${l.slug}`} onClick={() => setOpen(false)} className="w-20 shrink-0"><Img path={s?.image ?? l.image} alt={l.name} ratio="4/5" className="w-full object-cover" /></Link>
                  <div className="min-w-0 flex-1 text-sm">
                    <div className="font-medium text-[var(--lamp)]">{l.name}</div><div className="text-[var(--mute)]">{[l.size, l.colour].filter(Boolean).join(' · ')}</div>
                    {s && !s.ok && <p className="mt-1 text-[var(--madder)]">{s.issue === 'stock' ? `Only ${s.available} left` : 'No longer available'}</p>}
                    <div className="mt-3 flex items-center justify-between">
                      <div className="flex items-center border sf-rule"><button className="p-2.5" aria-label="Decrease quantity" onClick={() => setQty(l.variantId, l.qty - 1)}><Minus size={14} /></button><span className="w-8 text-center" aria-live="polite">{l.qty}</span><button className="p-2.5" aria-label="Increase quantity" onClick={() => setQty(l.variantId, l.qty + 1)}><Plus size={14} /></button></div>
                      <span className="font-medium">{s?.line_total != null ? fmtBDT(s.line_total) : ''}</span>
                    </div>
                    <button className="mt-2 text-xs underline text-[var(--mute)]" onClick={() => remove(l.variantId)}>Remove</button>
                  </div>
                </li>) })}
            </ul>)}
        </div>
        {lines.length > 0 && <div className="border-t sf-rule px-5 py-5">
          <div className="flex justify-between text-sm"><span>Subtotal</span><span className="display text-xl">{quote ? fmtBDT(quote.items_total) : '…'}</span></div>
          {quote && quote.discount > 0 && <p className="text-xs text-[var(--madder)]">You save {fmtBDT(quote.discount)}</p>}
          <p className="mt-1 text-xs text-[var(--mute)]">Delivery is calculated at checkout.</p>
          <button className="sf-btn sf-btn-dark mt-4 w-full" disabled={!quote?.ok} onClick={() => { setOpen(false); nav('/checkout') }}>Checkout</button>
          <Link to="/cart" onClick={() => setOpen(false)} className="mt-3 block text-center text-xs uppercase tracking-widest underline">View full bag</Link>
        </div>}
      </div>
    </div>
  )
}

export default function Layout() {
  const { info } = useStore(); const { count, setOpen } = useCart(); const loc = useLocation(); const nav = useNavigate(); const [menu, setMenu] = useState(false); const [q, setQ] = useState('')
  useEffect(() => { setMenu(false); window.scrollTo({ top: 0 }) }, [loc.pathname])
  const name = info?.shop_name ?? 'WAZA'; const announce = info?.content?.announcement?.text as string | undefined
  const dark = loc.pathname === '/'
  const link = ({ isActive }: { isActive: boolean }) => `sf-link text-[.78rem] uppercase tracking-[.18em] ${isActive ? 'font-semibold' : ''}`
  return (
    <div className="sf flex min-h-full flex-col">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[60] focus:bg-[var(--lamp)] focus:px-4 focus:py-3 focus:text-[var(--paper)]">Skip to content</a>
      {announce && <div className="bg-[var(--lamp)] px-4 py-2 text-center text-xs tracking-wider text-[var(--paper)]">{announce}</div>}
      <header className={`z-40 ${dark ? 'absolute inset-x-0 top-0 text-[var(--paper)]' : 'sticky top-0 border-b sf-rule bg-[var(--paper)]/95 backdrop-blur'}`} style={dark && announce ? { top: 32 } : undefined}>
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 md:px-8">
          <div className="flex flex-1 items-center gap-8">
            <button className="md:hidden" aria-label="Open menu" aria-expanded={menu} onClick={() => setMenu(!menu)}><Menu size={22} /></button>
            <nav className="hidden gap-8 md:flex" aria-label="Primary"><NavLink to="/shop" className={link}>Shop</NavLink><NavLink to="/collections" className={link}>Collections</NavLink><NavLink to="/about" className={link}>Our story</NavLink></nav>
          </div>
          <Link to="/" className="display text-3xl font-semibold tracking-[.32em]" style={{ color: 'inherit' }} aria-label={`${name} home`}>{name.toUpperCase()}</Link>
          <div className="flex flex-1 items-center justify-end gap-5">
            <form className="hidden items-center md:flex" role="search" onSubmit={(e) => { e.preventDefault(); if (q.trim()) nav(`/shop?q=${encodeURIComponent(q.trim())}`) }}>
              <label htmlFor="sf-search" className="sr-only">Search products</label><input id="sf-search" className="w-36 border-b border-current bg-transparent py-1 text-sm outline-none placeholder:text-current placeholder:opacity-60 focus:w-52 transition-all" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
              <button aria-label="Search"><Search size={18} /></button></form>
            <Link to="/track" className="hidden text-[.78rem] uppercase tracking-[.18em] sf-link lg:block">Track order</Link>
            <button onClick={() => setOpen(true)} className="relative p-1" aria-label={`Open bag, ${count} item${count === 1 ? '' : 's'}`}><ShoppingBag size={22} />{count > 0 && <span className="absolute -right-1.5 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--madder)] px-1 text-[10px] font-semibold text-white">{count}</span>}</button>
          </div>
        </div>
        {menu && <nav className="border-t border-current/20 bg-[var(--paper)] px-4 py-4 text-[var(--lamp)] md:hidden" aria-label="Mobile">
          <form className="mb-4 flex border-b sf-rule" role="search" onSubmit={(e) => { e.preventDefault(); if (q.trim()) nav(`/shop?q=${encodeURIComponent(q.trim())}`) }}><input aria-label="Search products" className="flex-1 bg-transparent py-3 outline-none" placeholder="Search products" value={q} onChange={(e) => setQ(e.target.value)} /><button aria-label="Search"><Search size={18} /></button></form>
          {[['/shop', 'Shop'], ['/collections', 'Collections'], ['/about', 'Our story'], ['/track', 'Track your order'], ['/delivery', 'Delivery'], ['/contact', 'Contact']].map(([to, l]) => <NavLink key={to} to={to} className="block py-3 text-lg display">{l}</NavLink>)}
        </nav>}
      </header>
      <main id="main" className="flex-1"><Outlet /></main>
      <footer className="mt-24 bg-[var(--lamp)] text-[var(--paper)]">
        <div className="mx-auto grid max-w-7xl gap-10 px-4 py-14 md:grid-cols-4 md:px-8">
          <div className="md:col-span-2"><div className="display text-3xl tracking-[.32em] text-[var(--paper)]">{name.toUpperCase()}</div>{info?.address && <p className="mt-4 max-w-sm text-sm opacity-75">{info.address}</p>}
            <p className="mt-3 text-sm opacity-75">{[info?.phone, info?.email].filter(Boolean).join(' · ')}{info?.whatsapp ? ` · WhatsApp ${info.whatsapp}` : ''}</p></div>
          <div><div className="eyebrow !text-[var(--turmeric)]">Shop</div><ul className="mt-4 space-y-2 text-sm"><li><Link className="sf-link" to="/shop">All products</Link></li><li><Link className="sf-link" to="/collections">Collections</Link></li><li><Link className="sf-link" to="/track">Track your order</Link></li></ul></div>
          <div><div className="eyebrow !text-[var(--turmeric)]">Help</div><ul className="mt-4 space-y-2 text-sm"><li><Link className="sf-link" to="/delivery">Delivery</Link></li><li><Link className="sf-link" to="/returns-policy">Returns</Link></li><li><Link className="sf-link" to="/contact">Contact</Link></li><li><Link className="sf-link" to="/privacy">Privacy</Link></li><li><Link className="sf-link" to="/terms">Terms</Link></li></ul></div>
        </div>
        <div className="border-t border-white/10 px-4 py-5 text-center text-xs opacity-60">© {new Date().getFullYear()} {name}. Prices in Bangladeshi Taka (৳). <Link to="/staff" className="ml-2 opacity-60 hover:opacity-100">Staff</Link></div>
      </footer>
      <CartDrawer />
    </div>
  )
}
