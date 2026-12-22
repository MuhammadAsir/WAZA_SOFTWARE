// Client-side mirrors of the server's money rules. They are used for previews only;
// the database functions are the authority for every total, discount, cost and stock check.
export type Discount = { type: 'amount' | 'percent'; value: number } | null

export const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100
export const round4 = (n: number): number => Math.round((n + Number.EPSILON) * 10000) / 10000

const bdt = new Intl.NumberFormat('en-BD', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
export const fmtBDT = (n: number | string | null | undefined): string => `৳${bdt.format(Number(n ?? 0))}`
export const fmtDate = (d: string | Date, withTime = true): string =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dhaka', dateStyle: 'medium', ...(withTime ? { timeStyle: 'short' } : {}) }).format(new Date(d))
export const dhakaToday = (offsetDays = 0): string => {
  const d = new Date(Date.now() + offsetDays * 86400000)
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(d)
}

export function discountAmount(base: number, d: Discount): number {
  if (!d || d.value <= 0) return 0
  const raw = d.type === 'percent' ? round2((base * Math.min(d.value, 100)) / 100) : d.value
  return Math.min(round2(raw), base)
}

/** Split `total` across weights; rounding remainder goes to the last entry so parts always sum to total. */
export function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0)
  let remaining = round2(total)
  return weights.map((w, i) => {
    if (i === weights.length - 1) return remaining
    const part = sum === 0 ? 0 : round2((total * w) / sum)
    remaining = round2(remaining - part)
    return part
  })
}

export type CartLine = { price: number; qty: number; lineDiscount?: number }
export type Totals = { subtotal: number; lineDiscounts: number; orderDiscount: number; loyalty: number; net: number; tax: number; total: number }

export function cartTotals(lines: CartLine[], discount: Discount, taxRate = 0, loyaltyValue = 0): Totals {
  const gross = lines.map((l) => round2(l.price * l.qty))
  const subtotal = round2(gross.reduce((a, b) => a + b, 0))
  const lineDiscounts = round2(lines.reduce((a, l) => a + (l.lineDiscount ?? 0), 0))
  const base = round2(subtotal - lineDiscounts)
  const orderDiscount = discountAmount(base, discount)
  const loyalty = Math.min(round2(loyaltyValue), round2(base - orderDiscount))
  const bases = lines.map((l, i) => round2(gross[i] - (l.lineDiscount ?? 0)))
  const od = allocate(orderDiscount, bases)
  const ly = allocate(loyalty, bases)
  let net = 0, tax = 0
  bases.forEach((b, i) => {
    const n = round2(b - od[i] - ly[i])
    net = round2(net + n)
    tax = round2(tax + round2((n * taxRate) / 100))
  })
  return { subtotal, lineDiscounts, orderDiscount, loyalty, net, tax, total: round2(net + tax) }
}

export type Payment = { method: 'cash' | 'card' | 'bkash' | 'nagad'; amount: number; reference?: string }
export function settlePayments(total: number, payments: Payment[]): { ok: boolean; due: number; change: number; error?: string } {
  const noncash = round2(payments.filter((p) => p.method !== 'cash').reduce((a, p) => a + p.amount, 0))
  const cashIn = round2(payments.filter((p) => p.method === 'cash').reduce((a, p) => a + p.amount, 0))
  if (payments.some((p) => !(p.amount > 0))) return { ok: false, due: total, change: 0, error: 'Payment amounts must be positive' }
  if (payments.some((p) => (p.method === 'bkash' || p.method === 'nagad') && !p.reference?.trim())) return { ok: false, due: total, change: 0, error: 'Transaction reference required' }
  if (noncash > total) return { ok: false, due: 0, change: 0, error: 'Card/mobile payments exceed the total' }
  const cashNeeded = round2(total - noncash)
  if (cashIn < cashNeeded) return { ok: false, due: round2(cashNeeded - cashIn), change: 0, error: 'Payment is short' }
  return { ok: true, due: 0, change: round2(cashIn - cashNeeded) }
}

export const discountPercent = (gross: number, discount: number): number => (gross <= 0 ? 0 : (discount / gross) * 100)
export const needsOwnerApproval = (pct: number, limitPct: number, role: 'owner' | 'manager' | 'cashier'): boolean => role !== 'owner' && pct > limitPct + 1e-4

export const loyaltyEarned = (total: number, per100 = 1): number => Math.floor((total / 100) * per100)

/** Perpetual weighted average: (q*avg + n*cost)/(q+n), 4 dp. */
export function weightedAverage(qty: number, avg: number, inQty: number, inCost: number): number {
  if (qty + inQty <= 0) return avg
  return round4((qty * avg + inQty * inCost) / (qty + inQty))
}
export const cogsFor = (qty: number, unitCost: number): number => round2(qty * unitCost)

/** Refund for returning `retQty` of a line: proportional share of what was actually paid (discounts included). */
export function refundFor(linePaid: number, qty: number, retQty: number, alreadyRefunded: number, alreadyReturnedQty: number): number {
  const remainingQty = qty - alreadyReturnedQty
  if (retQty <= 0 || retQty > remainingQty) throw new Error('Return exceeds quantity sold')
  const remainingValue = round2(linePaid - alreadyRefunded)
  return retQty === remainingQty ? remainingValue : Math.min(round2((linePaid * retQty) / qty), remainingValue)
}

export const availableStock = (onHand: number, inCart: number): number => Math.max(0, onHand - inCart)

export function restockSuggestion(sold30: number, onHand: number): { qty: number; reason: string } | null {
  if (sold30 <= 0 || onHand >= Math.ceil(sold30)) return null
  const perDay = sold30 / 30
  return { qty: Math.ceil(sold30) - onHand, reason: `Sold ${sold30} in 30 days (${round2(perDay)}/day); ${onHand} on hand covers about ${Math.round(onHand / perDay)} days. Rule: keep 30 days of cover.` }
}
