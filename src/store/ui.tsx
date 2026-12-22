import { useEffect, useRef, useState, type ReactNode } from 'react'
import { fmtBDT } from '../lib/finance'
import { imageUrl } from './api'

export const Taka = ({ v }: { v: number | string }) => <>{fmtBDT(v)}</>
export function Price({ now, was, className = '' }: { now: number; was?: number | null; className?: string }) {
  const sale = was != null && was > now
  return <span className={className}>{sale && <s className="mr-2 text-[var(--mute)]" aria-label={`Original price ${fmtBDT(was!)}`}>{fmtBDT(was!)}</s>}<span className={sale ? 'text-[var(--madder)]' : ''}>{fmtBDT(now)}</span></span>
}
/** Responsive-safe image with reserved space (no layout shift) and a quiet placeholder. */
export function Img({ path, alt, className = '', eager = false, ratio = '4/5' }: { path?: string | null; alt: string; className?: string; eager?: boolean; ratio?: string }) {
  const src = imageUrl(path); const [err, setErr] = useState(false)
  if (!src || err) return <div className={`sf-woven ${className}`} style={{ aspectRatio: ratio, ['--wv-a' as string]: '#3a342b' }} role="img" aria-label={alt} />
  return <img src={src} alt={alt} loading={eager ? 'eager' : 'lazy'} decoding="async" className={className} onError={() => setErr(true)} />
}
export const Skel = ({ className = '' }: { className?: string }) => <div className={`sf-skel ${className}`} aria-hidden="true" />

/** Fade-up on first view (CSS only; respects reduced motion). */
export function Reveal({ children, delay = 0, className = '' }: { children: ReactNode; delay?: number; className?: string }) {
  const ref = useRef<HTMLDivElement>(null); const [seen, setSeen] = useState(false)
  useEffect(() => {
    const el = ref.current; if (!el) return
    if (typeof IntersectionObserver === 'undefined') { setSeen(true); return }
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setSeen(true); io.disconnect() } }, { rootMargin: '0px 0px -8% 0px' }); io.observe(el); return () => io.disconnect()
  }, [])
  return <div ref={ref} className={`${seen ? 'sf-rise' : 'opacity-0'} ${className}`} style={{ animationDelay: `${delay}ms` }}>{children}</div>
}
export function useTitle(t: string, desc?: string) {
  useEffect(() => {
    document.title = t; if (desc) { let m = document.querySelector('meta[name=description]'); if (!m) { m = document.createElement('meta'); m.setAttribute('name', 'description'); document.head.appendChild(m) } m.setAttribute('content', desc) }
  }, [t, desc])
}
export const ErrorNote = ({ children }: { children: ReactNode }) => <p role="alert" className="border border-[var(--madder)] bg-[#a32a1f12] px-4 py-3 text-sm text-[var(--madder)]">{children}</p>
