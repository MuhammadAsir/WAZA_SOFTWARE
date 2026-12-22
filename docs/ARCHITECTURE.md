# WAZA architecture

**Stack:** React + TypeScript + Vite + Tailwind (Vercel) · Supabase Postgres, Auth, Storage, RLS, one Edge Function (optional AI).

## Principle: the database is the authority
Clients have **SELECT-only** access (through RLS) to a limited set of tables and **no INSERT/UPDATE/DELETE grants anywhere**.
Every change to money or stock goes through a `SECURITY DEFINER` RPC that validates the caller's role, re-reads prices and stock,
and runs in a single transaction. The frontend shows previews (`src/lib/finance.ts`) but never decides totals.

| Concern | Where it lives |
|---|---|
| Roles, inactive users | `profiles`, helpers `auth_role()/is_manager()/is_owner()`, `_me()` inside each RPC |
| Sale (atomic) | `complete_sale` → `_create_sale` (migration 0003) |
| Idempotency | unique `(store_id, idempotency_key)` on sales, returns, purchases, supplier payments, expenses |
| Concurrency | row locks (`FOR UPDATE`) taken in `variant_id` order; stock checked and decremented under the lock |
| Costing | perpetual weighted average in `variant_costs`; per-sale snapshot in `sale_item_costs` (immutable) |
| Invoice numbers | `counters` row incremented inside the sale transaction (gap-free unless the transaction rolls back) |
| Reporting | internal view `_fin_lines` read only by manager-checked report functions |
| AI | Edge Function `ai-assistant`; calls report RPCs **as the user**; Groq key only in function secrets |

## Data model (see `docs/DATABASE.md`)
Every business row carries `store_id` so a future multi-store version does not need a rewrite. The initial release provisions exactly one store.

## Frontend
Route-level code splitting; role-based navigation is cosmetic only (the database enforces permissions). POS is scanner-first: an always-focused input,
Enter = exact barcode lookup, typing = search. Held bills are stored in the browser (`localStorage`) on that device and never reserve stock.

## Money rules
- Money columns are `numeric(14,2)`; average cost is `numeric(14,4)`, rounded half away from zero (Postgres `round`).
- Order discounts and loyalty redemption are allocated to lines proportionally; the last line absorbs the rounding remainder.
- Tax (if enabled in settings) is **exclusive**, computed per line on the discounted net. No default VAT rate is assumed.
- Revenue = net of discounts, excluding tax. COGS = snapshot cost of units sold, minus cost of **resellable** returned units.
- Operating profit = net revenue − COGS − recorded expenses. Stock write-offs are shown separately and are not included.

## Dates
All reporting buckets use `Asia/Dhaka`. Clients send `YYYY-MM-DD` ranges (Dhaka dates).

---
# Storefront and online orders (added in v2)

## Two interfaces, one backend
`src/Root.tsx` routes `/staff/*` to the staff app and everything else to the storefront. Both are lazy-loaded separately, so shoppers never download staff code (or the charts library) and staff never download the 3D code. They share **one** products/variants table and **one** stock count; there is no second inventory.

```
Browser (shopper) ──anon key──► store_* read functions (published data only)
        └──► Edge Function "storefront" ──service role──► place_order / payment functions
Payment gateway ──► Edge Function (return + IPN) ──verify with gateway──► apply_payment_result
Browser (staff, JWT) ──► RLS-protected tables + staff_* functions (+ Edge Function verify/refund)
```
The public never touches a table. Public reads are narrow `SECURITY DEFINER` functions that return only published, non-sensitive fields (never costs, suppliers, customers or stock beyond "up to 10 available"). All public **writes** go through the Edge Function, which whitelists fields, hashes the visitor IP for rate limiting, and calls service-only database functions.

## Stock: reserve, then deduct
`available = quantity − active unexpired reservations`. Placing an order **reserves**; stock is **deducted** only when the order is paid (online) or confirmed by staff (COD), at which moment a normal `sales` row (type *online*) with cost snapshot is created, so online sales flow into the same reports, COGS and profit as POS sales. The POS sale function also respects reservations. Both lock the variant rows in a fixed order, so concurrent shoppers and cashiers cannot oversell. Expired reservations free themselves (availability ignores them immediately; state cleanup runs on checkout, staff Orders load, and `sweep_orders`).

## Order lifecycle
| Status | Meaning | Next (staff) |
|---|---|---|
| `placed` | COD order waiting for confirmation (stock reserved) | confirm, cancel |
| `pending_payment` | Online order waiting for the gateway (stock reserved) | (becomes `paid`) or cancel/expire |
| `paid` | Verified payment; stock deducted; sale created | confirm, cancel |
| `confirmed` → `processing` → `packed` → `shipped` → `delivered` | Fulfilment | one step at a time |
| `return_requested` | Customer asked from their order page | reject (`delivered`) or return |
| `returned` | Items back (full return restocks via the normal return machinery) | record refund |
| `cancelled` / `refunded` | Terminal. Cancelling after stock was deducted reverses the sale, restocks, and flags **Refund due** if it was paid | — |
Every change is written to `order_status_history`; invalid jumps are rejected by the database (tested).

## Money notes
Online prices are final prices as displayed. **Delivery fees are tracked on the order but are not part of the sale record**, so reports' revenue/COGS cover goods only. Promotions apply to the website only. The POS tax setting does not add tax online (online prices are treated as tax-inclusive); confirm VAT treatment with your accountant.
