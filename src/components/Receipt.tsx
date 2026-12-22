import { fmtBDT, fmtDate } from '../lib/finance'

export type ReceiptData = { sale: any; items: any[]; payments: any[]; customer: { name: string } | null; store: any; cashier: string | null }
const METHOD: Record<string, string> = { cash: 'Cash', card: 'Card', bkash: 'bKash', nagad: 'Nagad', exchange_credit: 'Exchange credit' }

/** 80 mm thermal-style receipt. Never shows cost or profit. Not presented as an NBR-compliant tax invoice. */
export function Receipt({ data, copy, duplicate }: { data: ReceiptData; copy: 'Customer copy' | 'Store copy'; duplicate?: boolean }) {
  const { sale, items, payments, store } = data
  return (
    <div className="print-area bg-white p-3 text-[12px] leading-tight text-black" style={{ width: '80mm', fontFamily: 'ui-monospace, Menlo, monospace' }}>
      <div className="text-center">
        {store.logo_url && <img src={store.logo_url} alt="" className="mx-auto mb-1 max-h-12" />}
        <div className="text-base font-bold">{store.shop_name}</div>
        {store.address && <div>{store.address}</div>}{store.phone && <div>{store.phone}</div>}
        {store.vat_registration_no && <div>BIN: {store.vat_registration_no}</div>}
        <div className="mt-1 font-bold">{copy}{duplicate ? ' — DUPLICATE' : ''}</div>
      </div>
      <hr className="my-1 border-dashed border-black" />
      <div>Invoice: {sale.invoice_no}</div><div>Date: {fmtDate(sale.created_at)}</div>
      {data.cashier && <div>Cashier: {data.cashier}</div>}{data.customer && <div>Customer: {data.customer.name}</div>}
      <hr className="my-1 border-dashed border-black" />
      {items.map((i, k) => (
        <div key={k} className="mb-1">
          <div>{i.name}{i.size ? ` (${i.size})` : ''}{i.colour ? ` ${i.colour}` : ''}</div>
          <div className="flex justify-between"><span>{i.quantity} × {fmtBDT(i.unit_price)}</span><span>{fmtBDT(i.line_gross)}</span></div>
          {Number(i.discount) > 0 && <div className="flex justify-between"><span>Discount</span><span>-{fmtBDT(i.discount)}</span></div>}
        </div>
      ))}
      <hr className="my-1 border-dashed border-black" />
      <div className="flex justify-between"><span>Subtotal</span><span>{fmtBDT(sale.subtotal)}</span></div>
      {Number(sale.discount_total) > 0 && <div className="flex justify-between"><span>Total discount</span><span>-{fmtBDT(sale.discount_total)}</span></div>}
      {Number(sale.tax_amount) > 0 && <div className="flex justify-between"><span>{store.tax_label} ({sale.tax_rate}%)</span><span>{fmtBDT(sale.tax_amount)}</span></div>}
      <div className="flex justify-between text-sm font-bold"><span>TOTAL</span><span>{fmtBDT(sale.total)}</span></div>
      {payments.map((p, k) => <div key={k} className="flex justify-between"><span>{METHOD[p.method] ?? p.method}{p.reference ? ` (${p.reference})` : ''}</span><span>{fmtBDT(p.amount)}</span></div>)}
      {Number(sale.cash_tendered) > 0 && <div className="flex justify-between"><span>Cash received</span><span>{fmtBDT(sale.cash_tendered)}</span></div>}
      {Number(sale.change_given) > 0 && <div className="flex justify-between"><span>Change</span><span>{fmtBDT(sale.change_given)}</span></div>}
      {sale.loyalty_earned > 0 && <div className="mt-1">Points earned: {sale.loyalty_earned}</div>}
      <hr className="my-1 border-dashed border-black" />
      <div className="text-center">{store.receipt_footer ?? 'Thank you for shopping with us.'}</div>
    </div>
  )
}
