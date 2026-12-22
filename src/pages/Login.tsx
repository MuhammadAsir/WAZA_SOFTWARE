import { useState } from 'react'
import { supabase, configured, friendly } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { Clock } from 'lucide-react'

export function Login() {
  const [mode, setMode] = useState<'in' | 'up'>('in')
  const [email, setEmail] = useState(''); const [password, setPassword] = useState(''); const [name, setName] = useState('')
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null); const [busy, setBusy] = useState(false)
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setMsg(null)
    try {
      if (mode === 'in') { const { error } = await supabase.auth.signInWithPassword({ email, password }); if (error) throw error }
      else {
        if (password.length < 8) throw new Error('Use at least 8 characters for the password.')
        const { error } = await supabase.auth.signUp({ email, password, options: { data: { full_name: name }, emailRedirectTo: window.location.origin } }); if (error) throw error
        setMsg({ kind: 'ok', text: 'Account created. Confirm your email, then wait for the owner to approve your access.' })
      }
    } catch (err) { setMsg({ kind: 'err', text: friendly(err) }) } finally { setBusy(false) }
  }
  return (
    <div className="grid min-h-full md:grid-cols-2">
      <div className="hidden flex-col justify-between bg-ink p-10 text-white md:flex">
        <div className="text-3xl font-bold tracking-[0.3em]">WAZA</div>
        <div><p className="text-2xl font-semibold leading-snug">Every size, every sale,<br />every taka accounted for.</p><p className="mt-3 max-w-sm text-sm text-ink-300">Point of sale, inventory and finance for your clothing store.</p></div>
        <p className="text-xs text-ink-300">৳ BDT · Asia/Dhaka</p>
      </div>
      <div className="flex items-center justify-center p-6">
        <form onSubmit={submit} className="w-full max-w-sm space-y-3">
          <div className="text-2xl font-bold tracking-[0.3em] md:hidden">WAZA</div>
          <h1 className="text-xl font-semibold">{mode === 'in' ? 'Sign in' : 'Request staff access'}</h1>
          {!configured && <p className="rounded-md bg-marigold-50 p-2 text-sm text-[#8A5F00]">Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.</p>}
          {mode === 'up' && <div><label className="label" htmlFor="n">Full name</label><input id="n" className="input" required value={name} onChange={(e) => setName(e.target.value)} /></div>}
          <div><label className="label" htmlFor="e">Email</label><input id="e" type="email" autoComplete="email" className="input" required value={email} onChange={(e) => setEmail(e.target.value)} /></div>
          <div><label className="label" htmlFor="p">Password</label><input id="p" type="password" autoComplete={mode === 'in' ? 'current-password' : 'new-password'} className="input" required value={password} onChange={(e) => setPassword(e.target.value)} /></div>
          {msg && <p role="alert" className={`rounded-md p-2 text-sm ${msg.kind === 'ok' ? 'bg-leaf-50 text-leaf-700' : 'bg-brick-50 text-brick'}`}>{msg.kind === 'err' ? 'Error: ' : ''}{msg.text}</p>}
          <button className="btn-primary w-full" disabled={busy}>{busy ? 'Please wait…' : mode === 'in' ? 'Sign in' : 'Create account'}</button>
          <button type="button" className="w-full text-sm text-ink-500 underline" onClick={() => { setMode(mode === 'in' ? 'up' : 'in'); setMsg(null) }}>{mode === 'in' ? 'New staff? Request access' : 'Have an account? Sign in'}</button>
        </form>
      </div>
    </div>
  )
}

export function Pending() {
  const { profile, signOut, refresh } = useAuth()
  return (
    <div className="flex min-h-full items-center justify-center p-6">
      <div className="panel max-w-md space-y-3 p-6 text-center">
        <Clock className="mx-auto text-marigold" />
        <h1 className="text-lg font-semibold">{profile ? 'Waiting for approval' : 'Account not set up'}</h1>
        <p className="text-sm text-ink-500">{profile ? 'An owner must approve your account and assign a role before you can see any store data.' : 'Your profile could not be found. Contact the owner.'}</p>
        <div className="flex justify-center gap-2"><button className="btn-ghost" onClick={() => void refresh()}>Check again</button><button className="btn-ghost" onClick={() => void signOut()}>Sign out</button></div>
      </div>
    </div>
  )
}
