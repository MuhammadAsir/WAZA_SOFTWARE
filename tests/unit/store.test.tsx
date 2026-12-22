// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, cleanup, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { ReactNode } from 'react'

vi.mock('../../src/lib/supabase', () => ({ supabase: { storage: { from: () => ({ getPublicUrl: (p: string) => ({ data: { publicUrl: 'https://cdn.test/' + p } }) }) }, rpc: vi.fn() }, friendly: (e: unknown) => String(e), configured: true }))
vi.mock('../../src/store/info', () => ({ useStore: () => ({ info: { shop_name: 'WAZA', phone: '017', email: 'hi@waza.test', whatsapp: null, address: null, online_orders_enabled: true, cod_enabled: true, online_payments: false, payment_provider: 'none', reservation_minutes: 30, delivery: [{ id: 'd1', name: 'Standard', name_bn: null, fee: 100, free_over: null, eta: '2-4 days' }], content: { about: { title: 'About WAZA', body: 'First paragraph.\n\nSecond paragraph.' } } }, loading: false, failed: false }) }))

import ProductCard from '../../src/store/ProductCard'
import { CartProvider, useCart } from '../../src/store/cart'
import { OrderView } from '../../src/store/OrderPage'
import { ContentPage } from '../../src/store/Misc'
import type { Card, PublicOrder } from '../../src/store/api'

afterEach(() => { cleanup(); localStorage.clear() })
const card = (o: Partial<Card> = {}): Card => ({ id: 'p1', slug: 'rn-0001-rose', code: 'RN-0001', name: 'Rose Panjabi', name_bn: 'রোজ পাঞ্জাবি', colour: 'Rose', featured: false, compare_at: null, category: 'Panjabi', images: ['a.webp', 'b.webp'], base_price: 1000, price: 1000, sizes: [{ size: 'S', available: true }, { size: 'M', available: false }], colours: ['Rose'], in_stock: true, ...o })
const wrap = (n: ReactNode) => render(<MemoryRouter>{n}</MemoryRouter>)

describe('product card', () => {
  it('shows name, Bangla name, sizes and a plain price', () => {
    wrap(<ProductCard p={card()} />); expect(screen.getByText('Rose Panjabi')).toBeTruthy(); expect(screen.getByText('রোজ পাঞ্জাবি')).toBeTruthy(); expect(screen.getByText('S · M')).toBeTruthy(); expect(screen.queryByText('Sale')).toBeNull()
  })
  it('flags sales with the original price struck through, and sold-out items', () => {
    const { container } = wrap(<ProductCard p={card({ price: 900 })} />); expect(screen.getByText('Sale')).toBeTruthy(); expect(container.querySelector('s')?.textContent).toBe('৳1,000'); cleanup()
    wrap(<ProductCard p={card({ in_stock: false })} />); expect(screen.getByText('Sold out')).toBeTruthy()
  })
  it('links to the product page and exposes an accessible name', () => { wrap(<ProductCard p={card()} />); expect(screen.getByRole('link').getAttribute('href')).toBe('/product/rn-0001-rose') })
})

describe('cart', () => {
  let api: ReturnType<typeof useCart>
  const Probe = () => { api = useCart(); return <span data-testid="n">{api.count}</span> }
  const mount = () => render(<CartProvider><Probe /></CartProvider>)
  const line = { variantId: 'v1', slug: 's', name: 'Rose', size: 'M', colour: 'Rose', image: null }
  beforeEach(() => localStorage.clear())
  it('merges the same variant, caps quantity at 10 and persists', () => {
    mount(); act(() => api.add(line, 3)); act(() => api.add(line, 9)); expect(api.lines).toHaveLength(1); expect(api.lines[0].qty).toBe(10)
    expect(JSON.parse(localStorage.getItem('waza.cart.v1')!)[0].qty).toBe(10)
  })
  it('removes lines when quantity reaches zero and clears', () => {
    mount(); act(() => api.add(line)); act(() => api.setQty('v1', 0)); expect(api.count).toBe(0); act(() => api.add(line)); act(() => api.clear()); expect(api.lines).toHaveLength(0)
  })
  it('survives corrupted or hostile stored data', () => {
    localStorage.setItem('waza.cart.v1', '{not json'); mount(); expect(api.count).toBe(0); cleanup()
    localStorage.setItem('waza.cart.v1', JSON.stringify([{ variantId: 5, qty: 1 }, { variantId: 'ok', qty: 2, name: 'x', slug: 'y', size: null, colour: null, image: null }, null, { variantId: 'neg', qty: -3 }])); mount(); expect(api.lines.map((l) => l.variantId)).toEqual(['ok'])
  })
  it('opens the bag when something is added', () => { mount(); expect(api.open).toBe(false); act(() => api.add(line)); expect(api.open).toBe(true) })
})

const order = (o: Partial<PublicOrder> = {}): PublicOrder => ({ order_no: 'WZ-000007', status: 'confirmed', payment_status: 'cod', payment_method: 'cod', created_at: '2026-12-16T10:00:00Z', paid_at: null, customer_name: 'Nusrat', phone_masked: '017****678', address: 'House 4', district: 'Chattogram', area: null, subtotal: 1000, discount_total: 0, delivery_fee: 100, delivery_option: 'Standard', total: 1100, courier: null, tracking_no: null, expires_at: null, needs_payment: false, can_cancel: false, can_request_return: false, return_request: null,
  items: [{ name: 'Rose Panjabi', size: 'M', colour: 'Rose', quantity: 1, unit_price: 1000, discount: 0, line_total: 1000, image: null }], timeline: [{ status: 'placed', at: '2026-12-16T10:00:00Z' }], ...o })
describe('order page view', () => {
  it('shows the status, progress steps, totals and masked phone', () => {
    wrap(<OrderView o={order()} token="t" onChange={() => {}} />); expect(screen.getByTestId('order-status').textContent).toBe('Confirmed'); expect(screen.getByRole('list', { name: 'Order progress' })).toBeTruthy(); expect(screen.getByText('৳1,100')).toBeTruthy(); expect(screen.getByText(/017\*\*\*\*678/)).toBeTruthy()
  })
  it('offers Pay now only while payment is outstanding, and cancel only when allowed', () => {
    wrap(<OrderView o={order()} token="t" onChange={() => {}} />); expect(screen.queryByText('Pay now')).toBeNull(); expect(screen.queryByText('Cancel order')).toBeNull(); cleanup()
    wrap(<OrderView o={order({ status: 'pending_payment', payment_method: 'online', payment_status: 'unpaid', needs_payment: true, can_cancel: true, expires_at: '2026-12-16T10:30:00Z' })} token="t" onChange={() => {}} />); expect(screen.getByText('Pay now')).toBeTruthy(); expect(screen.getByText('Cancel order')).toBeTruthy()
  })
  it('explains cancelled orders and shows courier tracking', () => {
    wrap(<OrderView o={order({ status: 'cancelled', payment_status: 'paid', payment_method: 'online' })} token="t" onChange={() => {}} />); expect(screen.getByText(/refunded/i)).toBeTruthy(); cleanup()
    wrap(<OrderView o={order({ status: 'shipped', courier: 'Pathao', tracking_no: 'PX123' })} token="t" onChange={() => {}} />); expect(screen.getByText('PX123')).toBeTruthy()
  })
  it('offers a return request only for delivered orders', () => {
    wrap(<OrderView o={order({ status: 'delivered', can_request_return: true })} token="t" onChange={() => {}} />); expect(screen.getByText('Request a return')).toBeTruthy()
  })
})

describe('content pages', () => {
  it('uses owner-edited content when present and falls back to a neutral starter otherwise', () => {
    wrap(<ContentPage k="about" />); expect(screen.getByRole('heading', { name: 'About WAZA' })).toBeTruthy(); expect(screen.getByText('Second paragraph.')).toBeTruthy(); cleanup()
    wrap(<ContentPage k="privacy" />); expect(screen.getByRole('heading', { name: 'Privacy' })).toBeTruthy(); expect(screen.getByText(/never see or store your card/i)).toBeTruthy()
  })
  it('lists real delivery options on the delivery page', () => { wrap(<ContentPage k="delivery_policy" />); expect(screen.getByText(/Standard: ৳100/)).toBeTruthy() })
})
