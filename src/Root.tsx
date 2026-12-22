import { lazy, Suspense } from 'react'
import { Route, Routes } from 'react-router-dom'
import { Spinner } from './components/ui'

const StaffApp = lazy(() => import('./staff/StaffApp'))
const StorefrontApp = lazy(() => import('./store/StorefrontApp'))

/** One deployment, two separate interfaces: the public storefront at / and the staff system at /staff. */
export default function Root() {
  return (
    <Suspense fallback={<Spinner />}>
      <Routes>
        <Route path="/staff/*" element={<StaffApp />} />
        <Route path="/*" element={<StorefrontApp />} />
      </Routes>
    </Suspense>
  )
}
