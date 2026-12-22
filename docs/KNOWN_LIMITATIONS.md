# Known limitations and what was / was not verified

## Verified in the build environment
- ~52 unit/component tests (money rules, edge function + SSLCOMMERZ adapter with a fake gateway, storefront components), **80 database tests** on PostgreSQL 16 laid out like Supabase (pgcrypto in the `extensions` schema, Supabase-style roles), **93 real-browser checks** (headless Chromium: staff + storefront end to end, including guest checkout, double-click protection, COD, simulated online payment success/failure/retry, order tracking, stock changes under a shopper, API isolation, responsive overflow at 390 px and 820 px on every page) and **7 real-WebGL checks** (software GL: cloth renders, scroll story advances, no shader errors, phone "lite" mode).
- The browser tests run against a local stand-in for Supabase (Postgres + PostgREST + a small auth shim) and the same edge-function code that gets deployed. They do not touch your Supabase project.

## NOT verified — please check on your own accounts/hardware
- **SSLCOMMERZ:** the integration follows the official v4 docs and is tested against a fake gateway only. It has **not** been run against the real sandbox or live gateway (needs your merchant credentials), nor have IPN delivery to Supabase or the refund API.
- **Your Supabase project:** real Auth emails, Storage uploads (product photos, expense receipts) and policies, deploying the Edge Functions (including the GitHub Action, which was not run), and Supabase's own API gateway behaviour.
- **Vercel deployment** and production domain/redirect URLs.
- **3D on real devices:** frame rate on low-end Android and on iOS Safari is unmeasured; the page falls back to a CSS texture on weak devices, with reduced motion, or without WebGL.
- **Hardware:** receipt/label printers, scanners, camera scanning (needs `BarcodeDetector`: Chrome/Android; not iOS Safari).
- **Browsers:** only Chromium was exercised (no Safari, Firefox).
- **Load, accessibility audit (axe/screen readers) and an independent security review.**

## Business / legal
- Receipts are **not** NBR-compliant tax invoices. Tax is off by default and no VAT rate is assumed. Confirm VAT/BIN and fiscal-device rules with your accountant.
- bKash, Nagad and card payments are recorded by hand; WAZA does not verify them with providers.

## Design limits
- Online only: no offline selling. If the connection drops the checkout shows an error; retrying is safe (same idempotency key).
- Held bills live in the browser on one device and never reserve stock.
- Closed shifts cannot be edited (a mistake is handled in the next shift and the audit log).
- Exchange credit is applied inside the exchange; there are no stored credit notes.
- Excel exports are plain tables of the report data; PDF is produced with the browser's print dialog ("Print / Save PDF").
- Supplier payments are applied to one purchase at a time.
- One store in the UI; the schema carries `store_id` for a future multi-store version.
- Reports are computed live from transactions (fine for one shop; add summary tables if volume grows a lot).
- Product photos are in a public-read bucket; expense attachments are private (signed links).

## Storefront-specific limits
- Single-page app: no server-side rendering, so search-engine visibility is limited (titles and product structured data are set in the browser).
- No customer accounts or wishlist (guest checkout + order link only), no coupon codes (automatic promotions only), no reviews, no email/SMS notifications (customers follow orders on their order page; staff phone them).
- Delivery charges are not included in revenue reports; promotions do not apply at the POS; online prices are treated as tax-inclusive.
- CAPTCHA is not implemented (rate limits only).
- Live SSLCOMMERZ API refunds probably need a registered server IP, which Edge Functions do not have; use the merchant panel and "Record refund".
- No 3D garment models; the 3D is a procedural woven cloth.
