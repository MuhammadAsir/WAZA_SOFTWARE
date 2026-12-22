# Payments

## What is supported
| Method | How | Status |
|---|---|---|
| Cash on delivery | Order is held (stock reserved) until staff confirm it; customer pays the courier | Implemented, database- and browser-tested |
| Online payment: bKash, Nagad, Rocket, Upay, cards, internet banking | **SSLCOMMERZ** hosted payment page (one integration, many methods) | Implemented against the official v4 documentation and unit-tested with a fake gateway. **Not tested against the real SSLCOMMERZ sandbox** (that needs your merchant credentials) |
| "Test mode" provider | Built-in simulator for demos and development | Implemented and browser-tested; refuses to work unless the server secret `ALLOW_MOCK_PAYMENTS=yes` is set |

## Why SSLCOMMERZ
Researched from the official documentation (https://developer.sslcommerz.com/doc/v4). It is a Bangladeshi payment aggregator with a free sandbox, a hosted payment page (so your site never touches card or wallet details), a server-to-server validation API, IPN callbacks, a transaction-query API and a refund API. One integration covers the mobile wallets and cards customers use.

Direct integrations with bKash, Nagad, aamarPay or ShurjoPay were **not evaluated in depth**. The provider interface (`supabase/functions/_shared/payments.ts`) is small (`init`, `verifyCallback`, `query`, `refund`) so another provider can be added without touching orders, stock or the UI.

Limits from the documentation that are enforced: online totals must be between ৳10 and ৳500,000 (checked when the order is placed). Gateway **fees were not verified**; get current fees from SSLCOMMERZ.

## How an online payment flows
1. Customer places the order → `place_order` (database) validates everything, recomputes prices and stock on the server, **reserves** the stock for `reservation_minutes` (default 30) and creates the order as *pending payment*.
2. The Edge Function creates a payment attempt with a unique transaction id and asks SSLCOMMERZ for a session; the customer is redirected to the hosted page.
3. After paying, the gateway sends the **browser** back (success/fail/cancel URL) and separately calls the **IPN** URL.
4. For both, the function calls SSLCOMMERZ's **validation API** with the `val_id` and uses the *gateway's* amount, currency and status. Posted form values are never trusted.
5. `apply_payment_result` (database) is idempotent per gateway event: it checks amount, currency and transaction, then deducts stock, creates the sale record and marks the order paid, all in one transaction.
6. The customer lands on their order page, which re-checks for ~45 seconds in case the confirmation is a moment behind.

## Edge cases that are handled (and tested)
| Situation | Result |
|---|---|
| IPN and browser return both arrive | Applied once (same event key) |
| Browser claims success without paying | No `val_id` / validation fails → nothing changes |
| Gateway amount or currency differs from the order | Attempt marked *mismatch*, order **not** paid, staff see a red note |
| Payment fails or is cancelled | Order stays retryable (new transaction id) until the reservation expires |
| Customer never pays | Reservation expires; stock returns; order cancels itself |
| Payment arrives after expiry and stock is still free | Order is fulfilled |
| Payment arrives after expiry and the stock is gone | Order cancelled, flagged **Refund due**, never oversold |
| Same order paid twice | Second payment flagged for refund; stock not deducted twice |
| Provider is down at checkout | Order is saved; customer sees "try paying again"; nothing is charged |
| Repeated clicks / network retry | Same idempotency key → one order |
| Gateway flags a payment risky (`risk_level=1`) | Paid, with a staff note to verify before shipping |

## Refunds
Staff record refunds under **Staff → Orders**. For SSLCOMMERZ there is a "Refund through SSLCOMMERZ" button that calls the documented refund API. **Important:** the documentation says live refunds require the calling server's public IP to be registered with SSLCOMMERZ. Supabase Edge Functions do not have a fixed IP, so this button will most likely be refused in live mode. The reliable route is: refund from the SSLCOMMERZ merchant panel, then press **Record refund** so WAZA's books match. This was not tested against the real gateway.

## Going live checklist
1. Create an SSLCOMMERZ sandbox account, put the **sandbox** Store ID/password in the function secrets, leave `SSLCOMMERZ_SANDBOX` unset (sandbox is the default) and make a test payment with the sandbox wallet/card details from their docs.
2. In the SSLCOMMERZ panel set the IPN URL to `https://<project>.supabase.co/functions/v1/storefront/ipn`.
3. Apply for a live merchant account (their approval, your business documents). Put the **live** credentials in the secrets and set `SSLCOMMERZ_SANDBOX=false` (the value must be exactly `false`).
4. Make a small real payment, check it appears Paid in Orders, then refund it.
5. Reconcile daily: compare Orders marked Paid with the SSLCOMMERZ panel. The "Check payment with provider" button re-queries the gateway for one order.

Never set `ALLOW_MOCK_PAYMENTS` on a live shop. Secrets are stored only in Supabase; they never appear in the browser, GitHub or logs. Gateway responses are stored after removing card numbers and credentials.
