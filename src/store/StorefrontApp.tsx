import { lazy, Suspense } from 'react'
import { Route, Routes } from 'react-router-dom'
import '@fontsource-variable/fraunces'
import '@fontsource-variable/inter'
import './store.css'
import { CartProvider } from './cart'
import { StoreInfoProvider } from './info'
import Layout from './Layout'
import { Skel } from './ui'

const Home = lazy(() => import('./Home'))
const Shop = lazy(() => import('./Shop'))
const CollectionPage = lazy(() => import('./Shop').then((m) => ({ default: m.CollectionPage })))
const ProductPage = lazy(() => import('./ProductPage'))
const Checkout = lazy(() => import('./Checkout'))
const CartPage = lazy(() => import('./Checkout').then((m) => ({ default: m.CartPage })))
const OrderPage = lazy(() => import('./OrderPage'))
const Track = lazy(() => import('./OrderPage').then((m) => ({ default: m.Track })))
const Collections = lazy(() => import('./Misc').then((m) => ({ default: m.Collections })))
const MockPay = lazy(() => import('./Misc').then((m) => ({ default: m.MockPay })))
const NotFound = lazy(() => import('./Misc').then((m) => ({ default: m.NotFound })))
const Content = lazy(() => import('./Misc').then((m) => ({ default: m.ContentPage })))

export default function StorefrontApp() {
  return (
    <StoreInfoProvider><CartProvider>
      <Suspense fallback={<div className="sf min-h-screen p-10"><Skel className="h-96" /></div>}>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<Home />} />
            <Route path="shop" element={<Shop />} />
            <Route path="collections" element={<Collections />} />
            <Route path="collections/:slug" element={<CollectionPage />} />
            <Route path="product/:slug" element={<ProductPage />} />
            <Route path="cart" element={<CartPage />} />
            <Route path="checkout" element={<Checkout />} />
            <Route path="order/:orderNo" element={<OrderPage />} />
            <Route path="orders" element={<Track />} />
            <Route path="track" element={<Track />} />
            <Route path="pay/mock" element={<MockPay />} />
            <Route path="about" element={<Content k="about" />} />
            <Route path="contact" element={<Content k="contact" />} />
            <Route path="delivery" element={<Content k="delivery_policy" />} />
            <Route path="returns-policy" element={<Content k="return_policy" />} />
            <Route path="privacy" element={<Content k="privacy" />} />
            <Route path="terms" element={<Content k="terms" />} />
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
      </Suspense>
    </CartProvider></StoreInfoProvider>
  )
}
