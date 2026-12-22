import { lazy, Suspense } from 'react'
import { Navigate, NavLink, Outlet, Route, Routes } from 'react-router-dom'
import { ShoppingBag, Store, BarChart3, Boxes, Banknote, LogOut, Package, ReceiptText, ScanLine, Sparkles, Truck, Undo2, Users, UserCog } from 'lucide-react'
import { AuthProvider, useAuth } from '../lib/auth'
import { isManager, type Role } from '../lib/types'
import { Login, Pending } from '../pages/Login'
import { Spinner } from '../components/ui'

const Pos = lazy(() => import('../pages/Pos'))
const Products = lazy(() => import('../pages/Products'))
const ProductHistory = lazy(() => import('../pages/ProductHistory'))
const Labels = lazy(() => import('../pages/Labels'))
const Inventory = lazy(() => import('../pages/Inventory'))
const Suppliers = lazy(() => import('../pages/Suppliers'))
const Sales = lazy(() => import('../pages/Sales'))
const Returns = lazy(() => import('../pages/Returns'))
const Customers = lazy(() => import('../pages/Customers'))
const Cash = lazy(() => import('../pages/Cash'))
const Dashboard = lazy(() => import('../pages/Dashboard'))
const Assistant = lazy(() => import('../pages/Assistant'))
const Admin = lazy(() => import('../pages/Admin'))
const Orders = lazy(() => import('../pages/Orders'))
const StorefrontAdmin = lazy(() => import('../pages/StorefrontAdmin'))

const NAV: { to: string; label: string; icon: typeof Package; min: Role }[] = [
  { to: '/staff/pos', label: 'Sell', icon: ScanLine, min: 'cashier' },
  { to: '/staff/sales', label: 'Invoices', icon: ReceiptText, min: 'cashier' },
  { to: '/staff/customers', label: 'Customers', icon: Users, min: 'cashier' },
  { to: '/staff/cash', label: 'Cash', icon: Banknote, min: 'cashier' },
  { to: '/staff/products', label: 'Products', icon: Package, min: 'cashier' },
  { to: '/staff/inventory', label: 'Stock', icon: Boxes, min: 'manager' },
  { to: '/staff/suppliers', label: 'Suppliers', icon: Truck, min: 'manager' },
  { to: '/staff/orders', label: 'Orders', icon: ShoppingBag, min: 'manager' },
  { to: '/staff/returns', label: 'Returns', icon: Undo2, min: 'manager' },
  { to: '/staff/storefront', label: 'Storefront', icon: Store, min: 'manager' },
  { to: '/staff/dashboard', label: 'Reports', icon: BarChart3, min: 'manager' },
  { to: '/staff/assistant', label: 'Assistant', icon: Sparkles, min: 'manager' },
  { to: '/staff/admin', label: 'Admin', icon: UserCog, min: 'owner' },
]
const allowed = (role: Role, min: Role) => (min === 'cashier' ? true : min === 'manager' ? isManager(role) : role === 'owner')

function Shell() {
  const { profile, signOut } = useAuth()
  const items = NAV.filter((n) => allowed(profile!.role, n.min))
  return (
    <div className="flex h-full flex-col md:flex-row">
      <aside className="hidden w-52 shrink-0 flex-col bg-ink text-white md:flex">
        <div className="px-4 py-5 text-xl font-bold tracking-[0.3em]">WAZA</div>
        <nav className="flex-1 space-y-0.5 px-2" aria-label="Main">
          {items.map(({ to, label, icon: I }) => (
            <NavLink key={to} to={to} className={({ isActive }) => `flex min-h-[40px] items-center gap-3 rounded-md px-3 text-sm ${isActive ? 'bg-white/15 font-medium' : 'text-ink-100 hover:bg-white/10'}`}><I size={17} />{label}</NavLink>
          ))}
        </nav>
        <div className="border-t border-white/10 p-3 text-xs text-ink-300"><div className="truncate">{profile!.full_name}</div><div className="capitalize">{profile!.role}</div>
          <button className="mt-2 flex items-center gap-2 text-ink-100 hover:text-white" onClick={() => void signOut()}><LogOut size={14} />Sign out</button></div>
      </aside>
      <header className="flex items-center justify-between bg-ink px-3 py-2 text-white md:hidden"><span className="font-bold tracking-[0.3em]">WAZA</span><button className="p-2" aria-label="Sign out" onClick={() => void signOut()}><LogOut size={18} /></button></header>
      <main className="min-h-0 flex-1 overflow-y-auto p-3 pb-24 md:p-6 md:pb-6"><Suspense fallback={<Spinner />}><Outlet /></Suspense></main>
      <nav className="fixed inset-x-0 bottom-0 z-30 flex overflow-x-auto border-t border-ink-100 bg-white md:hidden" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }} aria-label="Main mobile">
        {items.map(({ to, label, icon: I }) => (
          <NavLink key={to} to={to} className={({ isActive }) => `flex min-w-[68px] flex-1 flex-col items-center justify-center gap-0.5 py-2 text-[11px] ${isActive ? 'font-semibold text-leaf' : 'text-ink-500'}`}><I size={20} />{label}</NavLink>
        ))}
      </nav>
    </div>
  )
}

function Guard({ min, children }: { min: Role; children: React.ReactNode }) {
  const { profile } = useAuth()
  return allowed(profile!.role, min) ? <>{children}</> : <Navigate to="/staff/pos" replace />
}

function StaffRoutes() {
  const { session, profile, loading } = useAuth()
  if (loading) return <Spinner />
  if (!session) return <Login />
  if (!profile?.active) return <Pending />
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route path="pos" element={<Pos />} />
        <Route path="sales" element={<Sales />} />
        <Route path="customers" element={<Customers />} />
        <Route path="cash" element={<Cash />} />
        <Route path="products" element={<Products />} />
        <Route path="products/:id" element={<Guard min="manager"><ProductHistory /></Guard>} />
        <Route path="labels" element={<Guard min="manager"><Labels /></Guard>} />
        <Route path="inventory" element={<Guard min="manager"><Inventory /></Guard>} />
        <Route path="suppliers" element={<Guard min="manager"><Suppliers /></Guard>} />
        <Route path="orders" element={<Guard min="manager"><Orders /></Guard>} />
        <Route path="storefront" element={<Guard min="manager"><StorefrontAdmin /></Guard>} />
        <Route path="returns" element={<Guard min="manager"><Returns /></Guard>} />
        <Route path="dashboard" element={<Guard min="manager"><Dashboard /></Guard>} />
        <Route path="assistant" element={<Guard min="manager"><Assistant /></Guard>} />
        <Route path="admin" element={<Guard min="owner"><Admin /></Guard>} />
        <Route path="*" element={<Navigate to="/staff/pos" replace />} />
      </Route>
    </Routes>
  )
}

export default function StaffApp() { return <AuthProvider><StaffRoutes /></AuthProvider> }
