import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { storeApi, type StoreInfo } from './api'
const Ctx = createContext<{ info: StoreInfo | null; loading: boolean; failed: boolean }>({ info: null, loading: true, failed: false })
export const useStore = () => useContext(Ctx)
export function StoreInfoProvider({ children }: { children: ReactNode }) {
  const [s, setS] = useState<{ info: StoreInfo | null; loading: boolean; failed: boolean }>({ info: null, loading: true, failed: false })
  useEffect(() => { storeApi.info().then((info) => setS({ info, loading: false, failed: false })).catch(() => setS({ info: null, loading: false, failed: true })) }, [])
  return <Ctx.Provider value={s}>{children}</Ctx.Provider>
}
