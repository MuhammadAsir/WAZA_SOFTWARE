# Database

Migrations (run in order): `0001_schema` tables, constraints, immutability triggers · `0002_rls` helpers and policies · `0003_functions` business RPCs ·
`0004_reports` reporting functions · `0005_storage` photo bucket policies (skipped where `storage` is absent) · `0006_lockdown` final grants.

## Access matrix (client role `authenticated`)
| Data | Cashier | Manager | Owner |
|---|---|---|---|
| products, variants (qty, price), customers, sales, sale lines/payments, shifts, settings | read | read | read |
| variant costs, cost/price history, sale costs, suppliers, purchases, supplier payments, stock movements, stock counts, returns, expenses | **none** | read | read |
| audit log | none | none | read |
| profiles | own row | store staff | store staff |
| any write | only via RPC | via RPC | via RPC |

## Immutability
Triggers block UPDATE/DELETE on `audit_log`, `stock_movements`, `sale_payments`, `sale_item_costs`, `return_items`, `purchase_items`, `supplier_payments`; DELETE on `sales`,
`sale_items`, `returns`; edits of sale rows (except `print_count`); changes to `product_code`; any change to a closed shift. These apply even to superusers.
Corrections to sales are made with returns/exchanges. A closed shift cannot be reopened; record differences in the next shift's notes/audit.

## Key RPCs
`create_product`, `update_product`, `add_variant`, `set_product_status`, `receive_purchase`, `pay_supplier`, `adjust_stock`, `create_stock_count` / `apply_stock_count`,
`complete_sale`, `sale_receipt`, `mark_printed`, `process_return`, `open_shift` / `close_shift` / `shift_summary` / `record_cash_event`, `add_expense`,
`set_staff`, `update_settings`, `upsert_customer|supplier|category`, `report_summary|series|breakdowns`, `inventory_intelligence`, `product_history`, `supplier_balances`, `sales_export`, `log_export`, `ai_rate_check`.
`provision_owner(email)` is **not** granted to clients; run it in the SQL editor.

## Product codes
`^[A-Z]{1,6}-[0-9]{1,6}$`. `code_registry` remembers every code ever issued (archiving never frees a code). `code_sequences` hands out the next number per prefix (zero-padded to 4).
Variant barcode = `CODE-SIZE[-COLOUR]` (letters/digits only), unique per store. Barcodes never encode a price.

## Rules worth knowing
- Cashier discount limit 10%, manager 20% (both configurable). Over the limit, or selling below cost, requires the **owner** to complete the sale.
- bKash/Nagad payments require a reference; card reference is optional. No payment is verified with a provider.
- Loyalty: 1 point per ৳100 paid (configurable), 1 point = ৳1. Returns restore redeemed points and reverse earned points proportionally.
- A cash shift must be open to sell (configurable). Only one shift can be open per store.

---
# v2 additions (migrations 0007–0009)
Tables: `product_images`, `collections`, `product_collections`, `promotions`, `delivery_options`, `storefront_content`, `orders`, `order_items`, `stock_reservations`, `payment_attempts`, `payment_events`, `order_refunds`, `order_status_history`, `order_notes`, `return_requests`, `rate_hits`; new columns on `products` (`slug`, `published`, `featured`, `compare_at_price`, `sort_order`) and `store_settings` (online ordering, COD, provider, reservation windows, contact).

Access model:
| Caller | Can do |
|---|---|
| Public (anon) | Execute only: `store_info`, `store_catalog`, `store_product`, `store_collections`, `store_filters`, `store_quote`, `track_order`, `customer_cancel_order`, `request_return`. No table access. |
| Service role (Edge Function only) | `place_order`, `create_payment_attempt`, `record_payment_session`, `find_payment_attempt`, `latest_payment_attempt`, `order_for_payment`, `apply_payment_result`, `payment_config`, `sweep_orders` |
| Manager/owner | Read orders and storefront config; `staff_*` order functions; storefront admin functions |
| Cashier | No access to orders, payments or storefront configuration |

Integrity rules: orders, order items, status history, payment events and refunds cannot be edited or deleted (payment events allow only the `result` label to be set once processing finishes); orders cannot be deleted; payment results are idempotent per `(provider, event_key)`; order access without login needs the order number **and** phone (rate limited: 8 wrong guesses per order per hour) or the 128-bit secret link.
