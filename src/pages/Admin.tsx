import { useState } from 'react'
import { supabase, rpc } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { fmtDate } from '../lib/finance'
import type { Role, Settings } from '../lib/types'
import { Badge, Field, PageHeader, Spinner, Table, useAsync, useToast } from '../components/ui'

export default function Admin() {
  const [tab, setTab] = useState<'staff' | 'settings' | 'audit'>('staff')
  return <div className="mx-auto max-w-5xl"><PageHeader title="Admin" actions={(['staff', 'settings', 'audit'] as const).map((t) => <button key={t} className={tab === t ? 'btn-primary' : 'btn-ghost'} onClick={() => setTab(t)}>{t === 'audit' ? 'Audit log' : t[0].toUpperCase() + t.slice(1)}</button>)} />{tab === 'staff' && <Staff />}{tab === 'settings' && <SettingsForm />}{tab === 'audit' && <Audit />}</div>
}
function Staff() {
  const { profile } = useAuth(); const toast = useToast(); const d = useAsync(async () => (await supabase.from('profiles').select('*').order('created_at')).data ?? [], [])
  async function save(id: string, role: Role, active: boolean) { try { await rpc('set_staff', { p_user: id, p_role: role, p_active: active }); toast.ok('Saved'); d.reload() } catch (e) { toast.err(e) } }
  if (d.loading) return <Spinner />
  return <div className="panel"><Table head={['Name', 'Email', 'Role', 'Status', '']}>{(d.data as any[]).map((p) => (
    <tr key={p.id}><td className="td">{p.full_name}{p.id === profile!.id && <span className="text-xs text-ink-500"> (you)</span>}</td><td className="td">{p.email}</td>
      <td className="td"><select className="input !w-32" aria-label={`Role for ${p.email}`} defaultValue={p.role} id={`r-${p.id}`}>{['cashier', 'manager', 'owner'].map((r) => <option key={r}>{r}</option>)}</select></td>
      <td className="td">{p.active ? <Badge tone="leaf">Active</Badge> : <Badge tone="marigold">Pending / inactive</Badge>}</td>
      <td className="td"><div className="flex gap-1"><button className="btn-leaf !min-h-[34px]" onClick={() => void save(p.id, (document.getElementById(`r-${p.id}`) as HTMLSelectElement).value as Role, true)}>{p.active ? 'Update' : 'Approve'}</button>
        {p.active && <button className="btn-ghost !min-h-[34px]" onClick={() => confirm(`Deactivate ${p.email}?`) && void save(p.id, p.role, false)}>Deactivate</button>}</div></td></tr>))}</Table></div>
}
function SettingsForm() {
  const toast = useToast(); const { settings, refresh } = useAuth(); const [f, setF] = useState<Settings | null>(settings)
  if (!f) return <Spinner />
  const set = (k: keyof Settings, v: unknown) => setF({ ...f, [k]: v } as Settings)
  const text = (k: keyof Settings, label: string) => <Field label={label}><input className="input" value={(f[k] as string) ?? ''} onChange={(e) => set(k, e.target.value)} /></Field>
  const num = (k: keyof Settings, label: string, hint?: string) => <Field label={label} hint={hint}><input className="input" inputMode="decimal" value={(f[k] as number) ?? ''} onChange={(e) => set(k, e.target.value === '' ? null : Number(e.target.value))} /></Field>
  return (
    <div className="panel space-y-4 p-4">
      <div className="grid gap-3 sm:grid-cols-2">{text('shop_name', 'Shop name')}{text('phone', 'Phone')}{text('address', 'Address')}{text('logo_url', 'Logo URL (shown on receipts)')}{text('vat_registration_no', 'VAT / BIN number (print only if verified)')}{text('receipt_footer', 'Receipt footer')}{text('invoice_prefix', 'Invoice prefix')}</div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Tax"><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.tax_enabled} onChange={(e) => set('tax_enabled', e.target.checked)} />Add tax to sales</label></Field>{num('tax_rate', 'Tax rate %', 'Confirm the correct rate and rules with your accountant.')}{text('tax_label', 'Tax label')}
        {num('cashier_discount_limit', 'Cashier discount limit %')}{num('manager_discount_limit', 'Manager discount limit %')}{num('expense_approval_threshold', 'Manager expense limit ৳ (blank = none)')}
        {num('loyalty_earn_per_100', 'Points per ৳100')}{num('point_value', 'Point value ৳')}<Field label="Options"><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.loyalty_enabled} onChange={(e) => set('loyalty_enabled', e.target.checked)} />Loyalty on</label><label className="mt-1 flex items-center gap-2 text-sm"><input type="checkbox" checked={f.require_open_shift} onChange={(e) => set('require_open_shift', e.target.checked)} />Require open shift to sell</label></Field>
        {num('slow_moving_days', 'Slow-moving after (days)')}{num('new_arrival_days', 'New-arrival window (days)')}</div>
      <p className="text-xs text-ink-500">Receipts are not labelled as legal tax invoices. Confirm VAT registration and NBR requirements before using them as such.</p>
      <ApprovalPin />
      <button className="btn-primary" onClick={async () => { try { await rpc('update_settings', { p: f }); await refresh(); toast.ok('Settings saved') } catch (e) { toast.err(e) } }}>Save settings</button>
    </div>
  )
}
function Audit() {
  const d = useAsync(async () => {
    const [{ data: log }, { data: ps }] = await Promise.all([supabase.from('audit_log').select('created_at,action,entity,details,user_id').order('created_at', { ascending: false }).limit(150), supabase.from('profiles').select('id,email')])
    const m = new Map((ps ?? []).map((p: any) => [p.id, p.email])); return (log ?? []).map((l: any) => ({ ...l, profiles: { email: m.get(l.user_id) } }))
  }, [])
  if (d.loading) return <Spinner />
  return <div className="panel"><Table head={['When', 'Who', 'Action', 'Details']}>{(d.data as any[]).map((a, i) => <tr key={i}><td className="td whitespace-nowrap">{fmtDate(a.created_at)}</td><td className="td">{a.profiles?.email ?? 'system'}</td><td className="td">{a.action}</td><td className="td max-w-xs truncate text-xs text-ink-500">{a.details ? JSON.stringify(a.details) : ''}</td></tr>)}</Table></div>
}

function ApprovalPin() {
  const toast = useToast(); const [pin, setPin] = useState('')
  return (
    <div className="flex flex-wrap items-end gap-2 rounded-md bg-ink-50 p-3"><div className="min-w-[220px] flex-1"><Field label="Owner approval PIN (4–8 digits)" hint="Lets staff complete over-limit or below-cost sales when you type it at the till. Stored hashed; 5 wrong tries lock the till for 10 minutes."><input className="input" type="password" inputMode="numeric" autoComplete="new-password" value={pin} onChange={(e) => setPin(e.target.value)} /></Field></div>
      <button className="btn-ghost" disabled={!/^[0-9]{4,8}$/.test(pin)} onClick={async () => { try { await rpc('set_approval_pin', { p_pin: pin }); setPin(''); toast.ok('PIN saved') } catch (e) { toast.err(e) } }}>Set PIN</button></div>
  )
}
