export type Role = 'owner' | 'manager' | 'cashier'
export type Profile = { id: string; store_id: string | null; email: string | null; full_name: string | null; role: Role; active: boolean }
export type Settings = {
  shop_name: string; address: string | null; phone: string | null; logo_url: string | null; vat_registration_no: string | null
  tax_enabled: boolean; tax_rate: number; tax_label: string; invoice_prefix: string; cashier_discount_limit: number; manager_discount_limit: number
  loyalty_enabled: boolean; loyalty_earn_per_100: number; point_value: number; require_open_shift: boolean; expense_approval_threshold: number | null
  receipt_footer: string | null; slow_moving_days: number; new_arrival_days: number
  online_orders_enabled: boolean; cod_enabled: boolean; online_payment_provider: 'none' | 'sslcommerz' | 'mock'; reservation_minutes: number; cod_reservation_hours: number; contact_email: string | null; whatsapp: string | null
}
export type Variant = { id: string; product_id: string; size: string | null; colour: string | null; sku: string | null; barcode: string; price_override: number | null; quantity: number; active: boolean }
export type Product = {
  id: string; product_code: string; name: string; name_bn: string | null; category_id: string | null; colour: string | null; description: string | null
  supplier_id: string | null; supplier_product_code: string | null; selling_price: number; low_stock_threshold: number; photo_path: string | null
  status: 'active' | 'archived'; arrived_at: string; product_variants?: Variant[]
}
export const isManager = (r?: Role) => r === 'owner' || r === 'manager'
