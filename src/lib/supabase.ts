import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined
export const configured = Boolean(url && key)
export const supabase = createClient(url ?? 'http://localhost:54321', key ?? 'missing-key', { auth: { persistSession: true, autoRefreshToken: true } })

const MESSAGES: Array<[RegExp, string]> = [
  [/NOT_AUTHORIZED/, 'You do not have permission for this action.'],
  [/OWNER_APPROVAL_REQUIRED/, 'This needs owner approval. Ask the owner to complete it.'],
  [/INSUFFICIENT_STOCK/, 'Not enough stock for one of the items.'],
  [/NO_OPEN_SHIFT/, 'Open a cash shift first.'],
  [/SHIFT_ALREADY_OPEN/, 'A shift is already open.'],
  [/PAYMENT_SHORT/, 'The payment does not cover the total.'],
  [/RETURN_EXCEEDS_SOLD/, 'That quantity is more than what is left to return.'],
  [/CODE_EXISTS/, 'That product code has already been used and cannot be reused.'],
  [/OVERPAYMENT/, 'The payment is more than the outstanding amount.'],
  [/LAST_OWNER/, 'At least one active owner is required.'],
  [/RATE_LIMITED/, 'Too many requests. Wait a minute and try again.'],
  [/ITEM_UNAVAILABLE/, 'An item in the cart is archived or inactive.'],
  [/duplicate key|unique/i, 'That value already exists.'],
]
export function friendly(e: unknown): string {
  const raw = e instanceof Error ? e.message : typeof e === 'object' && e && 'message' in e ? String((e as any).message) : String(e)
  if (/Failed to fetch|NetworkError|Load failed/i.test(raw)) return 'No connection. Nothing was changed — check your internet and try again.'
  const v = raw.match(/VALIDATION: ?(.*)/); if (v) return v[1]
  for (const [re, msg] of MESSAGES) if (re.test(raw)) return msg
  return raw
}

export async function rpc<T = any>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw new Error(error.message)
  return data as T
}
export const newKey = (): string => crypto.randomUUID()
