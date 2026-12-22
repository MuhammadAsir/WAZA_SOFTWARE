# Security model

- **RLS on every table**; clients have no write grants. `0006_lockdown` revokes Supabase's automatic grants and re-grants only SELECT on listed tables and EXECUTE on public RPCs.
  Internal functions (name starts with `_`) and `provision_owner` are not executable by clients.
- **Cost/profit isolation:** costs live in tables whose policies require manager/owner. Cashier requests return zero rows. Receipt JSON and the cashier sales export contain no cost fields (tested).
- **Inactive users** read nothing (`auth_store()` returns NULL) and every RPC calls `_me()`, so deactivation is effective on the next request. The UI notices within about a minute.
- **Last owner protection** in `set_staff`. Email confirmation must stay enabled in Supabase Auth.
- **Owner provisioning:** sign up, confirm email, then run `select public.provision_owner('you@example.com');` in the Supabase SQL editor. It refuses to run if an active owner exists.
- **Secrets:** only the anon/publishable key is used in the browser. The service-role key and `GROQ_API_KEY` never appear in the frontend. The Edge Function uses the caller's JWT.
- **Audit log** is written only by database functions and is immutable. It records product/price changes, purchases, payments, stock changes, sales, returns, expenses, shifts, staff/settings changes, report views and exports. Passwords and API keys are never logged.
- **Rate limiting:** AI endpoint (8 requests/minute/user) in the database. Supabase Auth has its own limits; configure CAPTCHA/rate limits in the dashboard if you expose signup widely.
- **Known gaps / your decisions:** product photos live in a *public-read* bucket (URLs are unguessable but not secret); the discount-over-limit flow requires the owner to complete the sale (there is no PIN override);
  there is no database-level per-request rate limit on sales.
- **Review status:** reviewed by the author of this code and covered by the automated database tests. It has **not** had an independent security audit or penetration test.

---
# Public storefront security (v2)
- **Attack surface:** nine public read/verify functions (listed in `DATABASE.md`) and one Edge Function. Anonymous users have no table grants (tested, including in the browser: direct `GET /rest/v1/orders` etc. are refused).
- **Prices, stock and totals are server-side.** The checkout function whitelists the fields it forwards; client-sent prices/totals are ignored (tested). Quantity per line ≤ 10, ≤ 20 lines.
- **Abuse limits:** orders per IP (12/hour, IP is salted-hashed) and per phone number (6/hour); stock reservations expire; wrong order-lookup guesses are limited per order number; the AI endpoint is limited per user.
- **Payments:** amounts/currency verified against the gateway's own validation API and against the order; idempotent events; mismatches never mark an order paid; gateway payloads stored without card data or credentials; secrets only in Supabase function secrets; the mock provider needs an explicit server flag.
- **Privacy:** customers' phone/address are visible only to managers/owners; the public order page masks the phone number; no customer data is sent to the AI assistant.
- **Not done:** CAPTCHA on checkout (rate limits are the only bot defence; add Cloudflare Turnstile if you see abuse); a Content-Security-Policy header (the inline JSON-LD and font setup need tuning first); independent penetration test.
