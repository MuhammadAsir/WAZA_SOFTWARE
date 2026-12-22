# WAZA — product summary

Retail management and POS for a Bangladeshi clothing business: POS, size-level inventory, barcode labels, purchasing, returns/exchanges, customers/loyalty, cash shifts and expenses, finance reports, inventory intelligence and an optional AI assistant.
Roles: Owner, Manager, Cashier (enforced in the database). Currency ৳ BDT, timezone Asia/Dhaka, English and Bangla product names.

| Requirement area | Status |
|---|---|
| Auth, roles, staff approval, last-owner protection, RLS | Implemented, DB-tested |
| Products, variants, code convention, size barcodes, archive/restore, search/filter/paginate | Implemented; browser-tested locally |
| Purchasing, supplier balances/payments, weighted-average costing, adjustments, counts, movement history | Implemented, DB-tested |
| Labels (4 sizes, copies, preview, print, PNG) | Implemented; printer behaviour unverified |
| POS: scan, search, camera (where supported), cart, discounts, split payments, held bills, atomic sale, idempotency, receipts | Implemented; sale logic DB-tested |
| Returns/exchanges with proportional refunds, restock decisions, loyalty reversal | Implemented, DB-tested |
| Customers/loyalty, shifts/reconciliation, expenses | Implemented, DB-tested |
| Dashboard, charts, period comparison, inventory intelligence, product history, CSV exports | Implemented; numbers DB-tested |
| Optional AI assistant (Edge Function) | Implemented; not run against Groq |
| **v2** Public storefront (home with 3D cloth hero + scroll story, shop, collections, product pages, bag, guest checkout, order tracking, policy pages) | Implemented; browser-tested incl. real WebGL |
| **v2** COD + online payment (SSLCOMMERZ adapter, test provider), stock reservation, order lifecycle, refunds/returns | Implemented; DB- and browser-tested with a simulated gateway; real gateway untested |
| **v2** Admin: Orders, Storefront (publishing, photos, collections, promotions, delivery, content, settings) | Implemented; browser-tested |
| Offline sales, SaaS billing, multi-tenant onboarding | Deliberately out of scope |

Decisions made where the brief was silent or conflicting: manager discount limit 20% (configurable); managers may view profit figures; over-limit or below-cost sales need the owner's approval PIN (or the owner completing the sale); an open shift is required to sell (configurable);
tax is exclusive and disabled by default; revenue reported excluding tax; loyalty points redeemed are treated as a discount; non-resellable returns do not reverse COGS.
