// Entry point (Deno / Supabase Edge Functions). All logic lives in ../_shared/storefront.ts so it can be tested in Node.
import { createClient } from '@supabase/supabase-js'
import { handle } from '../_shared/storefront.ts'

Deno.serve((req: Request) => {
  const env = Deno.env.toObject()
  const opts = { auth: { persistSession: false, autoRefreshToken: false } }
  const admin = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, opts)
  const call = async (c: ReturnType<typeof createClient>, name: string, args?: Record<string, unknown>) => { const { data, error } = await c.rpc(name, args ?? {}); if (error) throw new Error(error.message); return data }
  return handle(req, {
    env, fetch,
    rpc: (name, args) => call(admin, name, args),
    userRpc: (jwt, name, args) => call(createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, { ...opts, global: { headers: { Authorization: `Bearer ${jwt}` } } }), name, args),
  })
})
