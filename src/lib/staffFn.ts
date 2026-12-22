import { supabase } from './supabase'
export const FN_BASE = `${import.meta.env.VITE_SUPABASE_URL as string}/functions/v1/storefront`
/** Call a staff-only route of the storefront Edge Function with the signed-in user's token. */
export async function staffFn<T = any>(path: string, body: unknown): Promise<T> {
  const { data } = await supabase.auth.getSession(); const jwt = data.session?.access_token; if (!jwt) throw new Error('Please sign in again.')
  let r: Response
  try { r = await fetch(FN_BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}`, apikey: import.meta.env.VITE_SUPABASE_ANON_KEY as string }, body: JSON.stringify(body) }) } catch { throw new Error('Could not reach the server function. Is it deployed? See docs/DEPLOYMENT.md.') }
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.message ?? `Request failed (${r.status})`); return j as T
}
export async function functionHealthy(): Promise<boolean> { try { const r = await fetch(FN_BASE + '/health'); return r.ok } catch { return false } }
/** Shrink and convert a photo to WebP (max 1600px) before upload to keep the storefront fast. */
export async function optimizeImage(file: File, max = 1600): Promise<Blob> {
  if (!file.type.startsWith('image/')) throw new Error('Please choose an image file.')
  const bmp = await createImageBitmap(file); const scale = Math.min(1, max / Math.max(bmp.width, bmp.height))
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale); c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height)
  const blob: Blob | null = await new Promise((res) => c.toBlob(res, 'image/webp', 0.82)); if (!blob) throw new Error('Could not process that image.'); return blob
}
