// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import type { ReactNode } from 'react'

const state = vi.hoisted(() => ({ role: 'cashier' as 'cashier' | 'manager' | 'owner', session: true, active: true }))
vi.mock('../../src/lib/auth', () => ({
  useAuth: () => ({ session: state.session ? { user: { id: 'u1' } } : null, profile: { id: 'u1', role: state.role, active: state.active, full_name: 'Test User', email: 't@x.test', store_id: 's' }, settings: { shop_name: 'WAZA', tax_enabled: false, tax_rate: 0 }, loading: false, refresh: async () => {}, signOut: async () => {} }),
  AuthProvider: ({ children }: { children: ReactNode }) => children,
}))
vi.mock('../../src/lib/supabase', () => ({ configured: true, supabase: { auth: { signInWithPassword: async () => ({}), signUp: async () => ({}) } }, friendly: (e: unknown) => String(e), rpc: async () => ({}), newKey: () => 'k' }))

import StaffApp from '../../src/staff/StaffApp'
import { Receipt } from '../../src/components/Receipt'
import { Login } from '../../src/pages/Login'
import { ToastProvider } from '../../src/components/ui'

afterEach(cleanup)
const renderApp = () => render(<MemoryRouter initialEntries={['/staff/pos']}><ToastProvider><Routes><Route path="/staff/*" element={<StaffApp />} /></Routes></ToastProvider></MemoryRouter>)

describe('role-based navigation (cosmetic; the database enforces the real rules)', () => {
  it('cashier sees selling tools but no reports, stock, suppliers, returns or admin', () => {
    state.role = 'cashier'; state.session = true; state.active = true; renderApp()
    const nav = screen.getAllByRole('navigation', { name: 'Main' })[0]
    expect(nav.textContent).toMatch(/Sell/); expect(nav.textContent).toMatch(/Invoices/)
    for (const hidden of ['Reports', 'Stock', 'Suppliers', 'Returns', 'Admin', 'Assistant', 'Orders', 'Storefront']) expect(nav.textContent).not.toContain(hidden)
  })
  it('manager sees reports but not admin; owner sees admin', () => {
    state.role = 'manager'; renderApp(); let nav = screen.getAllByRole('navigation', { name: 'Main' })[0]
    expect(nav.textContent).toContain('Reports'); expect(nav.textContent).not.toContain('Admin'); cleanup()
    state.role = 'owner'; renderApp(); nav = screen.getAllByRole('navigation', { name: 'Main' })[0]; expect(nav.textContent).toContain('Admin')
  })
  it('signed-out users get the login form; inactive users get the pending screen', () => {
    state.session = false; renderApp(); expect(screen.getByRole('heading', { name: 'Sign in' })).toBeTruthy(); cleanup()
    state.session = true; state.active = false; renderApp(); expect(screen.getByText('Waiting for approval')).toBeTruthy()
  })
})
describe('login form', () => {
  it('has labelled fields and can switch to staff signup', () => {
    render(<Login />); expect(screen.getByLabelText('Email')).toBeTruthy(); expect(screen.getByLabelText('Password')).toBeTruthy()
    screen.getByText('New staff? Request access').click()
  })
})
describe('receipt', () => {
  const data = { sale: { invoice_no: 'INV-000001', created_at: '2026-12-16T10:00:00Z', subtotal: 2000, discount_total: 200, tax_amount: 0, tax_rate: 0, total: 1800, cash_tendered: 1000, change_given: 0, loyalty_earned: 18, print_count: 0 },
    items: [{ name: 'Rose Panjabi', size: 'M', quantity: 2, unit_price: 1000, line_gross: 2000, discount: 200 }], payments: [{ method: 'bkash', amount: 800, reference: 'TX1' }, { method: 'cash', amount: 1000 }], customer: { name: 'Rahim' },
    store: { shop_name: 'WAZA', address: 'Chattogram', phone: '017', tax_label: 'VAT', receipt_footer: null, vat_registration_no: null, logo_url: null }, cashier: 'Sara' }
  it('shows totals, payments and the copy label but never cost or profit', () => {
    const { container } = render(<Receipt data={data as any} copy="Customer copy" duplicate />)
    expect(container.textContent).toContain('INV-000001'); expect(container.textContent).toContain('৳1,800'); expect(container.textContent).toContain('bKash (TX1)'); expect(container.textContent).toContain('DUPLICATE')
    expect(container.textContent?.toLowerCase()).not.toMatch(/cost|profit/)
  })
})
