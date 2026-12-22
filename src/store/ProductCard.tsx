import { Link } from 'react-router-dom'
import type { Card } from './api'
import { Img, Price } from './ui'

export default function ProductCard({ p, eager = false }: { p: Card; eager?: boolean }) {
  const sale = p.price < p.base_price
  return (
    <Link to={`/product/${p.slug}`} className="sf-card group block" aria-label={`${p.name}, ${p.in_stock ? '' : 'sold out, '}from ${p.price} taka`}>
      <div className="sf-card-img">
        <Img path={p.images[0]} alt={p.name} eager={eager} className="primary" />
        {p.images[1] && <Img path={p.images[1]} alt="" className="second" />}
        <div className="absolute left-2 top-2 flex gap-1.5 text-[10px] font-semibold uppercase tracking-widest">
          {!p.in_stock && <span className="bg-[var(--lamp)] px-2 py-1 text-[var(--paper)]">Sold out</span>}
          {p.in_stock && sale && <span className="bg-[var(--madder)] px-2 py-1 text-white">Sale</span>}
        </div>
      </div>
      <div className="mt-3 flex items-start justify-between gap-3">
        <div className="min-w-0"><h3 className="display truncate text-lg !leading-tight">{p.name}</h3>{p.name_bn && <p className="truncate text-sm text-[var(--mute)]">{p.name_bn}</p>}</div>
        <Price now={p.price} was={sale ? p.base_price : p.compare_at} className="shrink-0 text-sm" />
      </div>
      <p className="mt-1 text-xs tracking-wide text-[var(--mute)]">{p.sizes.length > 1 || p.sizes[0]?.size !== 'One size' ? p.sizes.map((s) => s.size).join(' · ') : p.colour ?? ''}</p>
    </Link>
  )
}
