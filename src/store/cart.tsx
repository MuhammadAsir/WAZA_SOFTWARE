import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { storeApi, type Quote } from './api'

export type CartLine = { variantId: string; slug: string; name: string; size: string | null; colour: string | null; image: string | null; qty: number }
const KEY = 'waza.cart.v1'
const read = (): CartLine[] => { try { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v.filter((l) => l && typeof l.variantId === 'string' && l.qty > 0).slice(0, 20) : [] } catch { return [] } }
const write = (l: CartLine[]) => { try { localStorage.setItem(KEY, JSON.stringify(l)) } catch { /* storage unavailable: cart lives in memory */ } }

type Ctx = { lines: CartLine[]; count: number; add: (l: Omit<CartLine, 'qty'>, qty?: number) => void; setQty: (id: string, q: number) => void; remove: (id: string) => void; clear: () => void; open: boolean; setOpen: (b: boolean) => void }
const CartCtx = createContext<Ctx>(null as unknown as Ctx)
export const useCart = () => useContext(CartCtx)

export function CartProvider({ children }: { children: ReactNode }) {
  const [lines, setLines] = useState<CartLine[]>(read); const [open, setOpen] = useState(false)
  useEffect(() => { write(lines) }, [lines])
  useEffect(() => { const h = (e: StorageEvent) => e.key === KEY && setLines(read()); window.addEventListener('storage', h); return () => window.removeEventListener('storage', h) }, [])
  const add = useCallback((l: Omit<CartLine, 'qty'>, qty = 1) => { setLines((ls) => { const i = ls.findIndex((x) => x.variantId === l.variantId); if (i >= 0) return ls.map((x, k) => (k === i ? { ...x, qty: Math.min(10, x.qty + qty) } : x)); return [...ls, { ...l, qty: Math.min(10, qty) }].slice(0, 20) }); setOpen(true) }, [])
  const value = useMemo<Ctx>(() => ({ lines, count: lines.reduce((a, l) => a + l.qty, 0), add, setQty: (id, q) => setLines((ls) => (q <= 0 ? ls.filter((l) => l.variantId !== id) : ls.map((l) => (l.variantId === id ? { ...l, qty: Math.min(10, q) } : l)))), remove: (id) => setLines((ls) => ls.filter((l) => l.variantId !== id)), clear: () => setLines([]), open, setOpen }), [lines, add, open])
  return <CartCtx.Provider value={value}>{children}</CartCtx.Provider>
}

/** Server-authoritative prices and stock for the current cart (re-checked whenever the cart or delivery option changes). */
export function useQuote(deliveryId?: string) {
  const { lines } = useCart(); const [quote, setQuote] = useState<Quote | null>(null); const [loading, setLoading] = useState(false); const [error, setError] = useState<string | null>(null)
  const sig = lines.map((l) => `${l.variantId}:${l.qty}`).join(',')
  useEffect(() => {
    if (!lines.length) { setQuote(null); return }
    let live = true; setLoading(true)
    const t = setTimeout(() => { storeApi.quote(lines.map((l) => ({ variant_id: l.variantId, quantity: l.qty })), deliveryId).then((q) => live && (setQuote(q), setError(null))).catch(() => live && setError('Could not update prices. Check your connection.')).finally(() => live && setLoading(false)) }, 150)
    return () => { live = false; clearTimeout(t) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, deliveryId])
  return { quote, loading, error }
}
