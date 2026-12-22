import { createHmac } from 'node:crypto'
export const SECRET = 'waza-e2e-secret-waza-e2e-secret-0123456789'
const b64 = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url')
export function mint(claims, ttl = 3600) {
  const h = b64({ alg: 'HS256', typ: 'JWT' }); const p = b64({ aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + ttl, ...claims })
  return `${h}.${p}.${createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url')}`
}
export const ANON_KEY = mint({ role: 'anon', iss: 'waza-e2e' }, 86400 * 365)
