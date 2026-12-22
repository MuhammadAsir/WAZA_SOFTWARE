import { describe, it, expect } from 'vitest'
import { allocate, cartTotals, cogsFor, discountAmount, fmtBDT, loyaltyEarned, needsOwnerApproval, refundFor, restockSuggestion, settlePayments, weightedAverage, availableStock, round2, discountPercent } from '../../src/lib/finance'
import { isProductCode, nextCode, variantBarcode } from '../../src/lib/codes'

describe('money', () => {
  it('rounds to 2dp without float drift', () => { expect(round2(1.005)).toBe(1.01); expect(round2(0.1 + 0.2)).toBe(0.3) })
  it('formats BDT', () => { expect(fmtBDT(1234.5)).toBe('৳1,234.5'); expect(fmtBDT(null)).toBe('৳0') })
})
describe('discounts', () => {
  it('percent and amount, never above base', () => {
    expect(discountAmount(2000, { type: 'percent', value: 10 })).toBe(200)
    expect(discountAmount(100, { type: 'amount', value: 500 })).toBe(100)
    expect(discountAmount(100, null)).toBe(0)
    expect(discountAmount(100, { type: 'percent', value: 150 })).toBe(100)
  })
  it('cashier limit', () => {
    expect(needsOwnerApproval(10, 10, 'cashier')).toBe(false)
    expect(needsOwnerApproval(10.5, 10, 'cashier')).toBe(true)
    expect(needsOwnerApproval(90, 10, 'owner')).toBe(false)
    expect(discountPercent(2000, 200)).toBe(10)
  })
})
describe('allocation and totals', () => {
  it('allocation always sums exactly', () => {
    const a = allocate(100, [1, 1, 1]); expect(round2(a.reduce((x, y) => x + y, 0))).toBe(100)
    expect(allocate(0, [5, 5])).toEqual([0, 0])
  })
  it('totals with order discount, line discount, tax and loyalty', () => {
    const t = cartTotals([{ price: 1000, qty: 2 }, { price: 500, qty: 1, lineDiscount: 50 }], { type: 'percent', value: 10 }, 5, 20)
    expect(t.subtotal).toBe(2500); expect(t.lineDiscounts).toBe(50); expect(t.orderDiscount).toBe(245)
    expect(t.net).toBe(round2(2500 - 50 - 245 - 20)); expect(t.tax).toBeCloseTo(t.net * 0.05, 1); expect(t.total).toBe(round2(t.net + t.tax))
  })
  it('no tax when rate is 0', () => { expect(cartTotals([{ price: 300, qty: 1 }], null, 0).total).toBe(300) })
})
describe('payments', () => {
  it('split payment with change', () => {
    expect(settlePayments(1800, [{ method: 'bkash', amount: 800, reference: 'TX1' }, { method: 'cash', amount: 1000 }])).toMatchObject({ ok: true, change: 0 })
    expect(settlePayments(500, [{ method: 'cash', amount: 1000 }])).toMatchObject({ ok: true, change: 500 })
  })
  it('rejects short, over-card and missing references', () => {
    expect(settlePayments(500, [{ method: 'cash', amount: 100 }]).ok).toBe(false)
    expect(settlePayments(500, [{ method: 'card', amount: 600 }]).ok).toBe(false)
    expect(settlePayments(500, [{ method: 'nagad', amount: 500 }]).ok).toBe(false)
  })
})
describe('costing, refunds, loyalty, stock', () => {
  it('weighted average', () => {
    expect(weightedAverage(10, 400, 10, 600)).toBe(500)
    expect(weightedAverage(0, 0, 5, 123.4567)).toBe(123.4567)
    expect(weightedAverage(18, 500, 10, 900)).toBe(642.8571)
  })
  it('COGS uses units sold', () => { expect(cogsFor(2, 642.8571)).toBe(1285.71) })
  it('refund is proportional to what was paid and never exceeds it', () => {
    expect(refundFor(1800, 2, 1, 0, 0)).toBe(900)
    expect(refundFor(1800, 2, 1, 900, 1)).toBe(900)
    expect(refundFor(100, 3, 1, 0, 0)).toBe(33.33)
    expect(refundFor(100, 3, 1, 66.66, 2)).toBe(33.34) // final unit takes the remainder
    expect(() => refundFor(1800, 2, 2, 900, 1)).toThrow()
  })
  it('loyalty: one point per ৳100', () => { expect(loyaltyEarned(1800)).toBe(18); expect(loyaltyEarned(99)).toBe(0) })
  it('stock availability and restock rules', () => {
    expect(availableStock(3, 5)).toBe(0); expect(availableStock(3, 1)).toBe(2)
    expect(restockSuggestion(0, 5)).toBeNull(); expect(restockSuggestion(30, 40)).toBeNull()
    expect(restockSuggestion(30, 5)?.qty).toBe(25)
    expect(restockSuggestion(30, 5)?.reason).toMatch(/30 days/)
  })
})
describe('product codes', () => {
  it('validates PREFIX-NUMBER', () => {
    expect(isProductCode('RN-0923')).toBe(true); expect(isProductCode('rn-0923')).toBe(false); expect(isProductCode('RNABCDEFG-1')).toBe(false); expect(isProductCode('RN-1234567')).toBe(false)
    expect(nextCode('RN', 923)).toBe('RN-0924')
  })
  it('size-specific barcodes', () => {
    expect(variantBarcode('RN-0923', 'S')).toBe('RN-0923-S'); expect(variantBarcode('RN-0923', 'Free Size')).toBe('RN-0923-FREESIZE')
    expect(variantBarcode('RN-0923')).toBe('RN-0923'); expect(variantBarcode('RN-0923', 'M', 'Red')).toBe('RN-0923-M-RED')
  })
})
