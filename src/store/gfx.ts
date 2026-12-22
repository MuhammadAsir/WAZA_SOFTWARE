import { useEffect, useState } from 'react'
export type GfxMode = 'full' | 'lite' | 'static'

export function webglAvailable(): boolean {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')) } catch { return false }
}
/** Decide how much 3D to run. The page is fully usable in every mode; 3D is an enhancement. */
export function pickMode(): GfxMode {
  if (typeof window === 'undefined') return 'static'
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } }
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return 'static'
  if (nav.connection?.saveData) return 'static'
  if (!webglAvailable()) return 'static'
  if ((nav.deviceMemory && nav.deviceMemory <= 2) || (nav.hardwareConcurrency && nav.hardwareConcurrency <= 2)) return 'static'
  if (window.innerWidth < 768 || (nav.deviceMemory && nav.deviceMemory <= 4) || (nav.hardwareConcurrency && nav.hardwareConcurrency <= 4)) return 'lite'
  return 'full'
}
export function useGfxMode(): GfxMode {
  const [m, setM] = useState<GfxMode>('static')
  useEffect(() => {
    setM(pickMode())
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)'); const h = () => setM(pickMode()); mq.addEventListener('change', h); return () => mq.removeEventListener('change', h)
  }, [])
  return m
}
