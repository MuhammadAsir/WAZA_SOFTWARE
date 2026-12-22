import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from './supabase'
import type { Profile, Settings } from './types'

type Ctx = { session: Session | null; profile: Profile | null; settings: Settings | null; loading: boolean; refresh: () => Promise<void>; signOut: () => Promise<void> }
const AuthCtx = createContext<Ctx>(null as unknown as Ctx)
export const useAuth = () => useContext(AuthCtx)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [settings, setSettings] = useState<Settings | null>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async (s: Session | null) => {
    if (!s) { setProfile(null); setSettings(null); return }
    const { data: p } = await supabase.from('profiles').select('*').eq('id', s.user.id).maybeSingle()
    setProfile((p as Profile) ?? null)
    if (p?.active) {
      const { data: st } = await supabase.from('store_settings').select('*').maybeSingle()
      setSettings((st as Settings) ?? null)
    } else setSettings(null)
  }, [])

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); return load(data.session) }).finally(() => setLoading(false))
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => { setSession(s); void load(s) })
    return () => sub.subscription.unsubscribe()
  }, [load])

  // A deactivated or re-roled account is noticed within a minute (the database enforces it immediately regardless).
  const refresh = useCallback(async () => { const { data } = await supabase.auth.getSession(); await load(data.session) }, [load])
  useEffect(() => {
    const t = setInterval(() => void refresh(), 60000)
    const v = () => document.visibilityState === 'visible' && void refresh()
    document.addEventListener('visibilitychange', v)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', v) }
  }, [refresh])

  const value = useMemo(() => ({ session, profile, settings, loading, refresh, signOut: async () => { await supabase.auth.signOut() } }), [session, profile, settings, loading, refresh])
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>
}
