# Deployment guide (GitHub → Supabase → Vercel)

One repository, one Vercel project, one Supabase project. The public shop is at `/`; the staff system is at `/staff`.

## A. New installation
1. **Supabase project** (supabase.com): create it; keep *Confirm email* ON under Authentication → Sign In / Providers → Email.
   Data API settings: Data API **on**, "Grant API access to new tables automatically" **off**, "Enable RLS on new tables automatically" **on**.
2. **Database:** in SQL Editor run these files from `supabase/migrations/` **in order, one at a time, each in a new query tab**:
   `0001_schema` → `0002_rls` → `0003_functions` → `0004_reports` → `0005_storage` → `0006_lockdown` → `0007_storefront` → `0008_storefront_functions` → `0009_storefront_lockdown`.
   Run each file once. `0009` must be last.
3. **Owner:** sign up in the app at `/staff`, confirm the email, then run `select public.provision_owner('you@example.com');`.
4. **Vercel:** import the GitHub repo (Vite). Environment variables: `VITE_SUPABASE_URL` (like `https://abcd.supabase.co`, nothing after `.supabase.co`) and `VITE_SUPABASE_ANON_KEY` (publishable key). Use the "Config" type; make sure no trailing newline is pasted. Redeploy after any change.
5. **Supabase → Authentication → URL Configuration:** Site URL = your Vercel URL; add `https://YOUR-URL/**` to Redirect URLs.
6. Continue with **C. Checkout service** below to take online orders.

## B. Upgrading an existing WAZA (POS only) to add the storefront
Your data is kept. In the SQL Editor run **only** the three new files, in order, each in a new tab:
`0007_storefront.sql` → `0008_storefront_functions.sql` → `0009_storefront_lockdown.sql`.
Then push the new code to GitHub (Vercel redeploys). Existing products are **hidden from the website until you publish them** (Staff → Storefront → Products). Nothing about the POS changes for staff, except: units reserved by a customer who is checking out cannot be sold at the till at the same moment.

## C. Checkout service (Edge Function) — needed for online orders
The storefront browsing works without it; **placing orders and payments need it**.

**Deploy the function — option 1, no terminal (recommended):**
1. Supabase → Account (top right avatar) → Access Tokens → *Generate new token*; copy it.
2. GitHub repo → Settings → Secrets and variables → Actions → *New repository secret* twice:
   `SUPABASE_ACCESS_TOKEN` = the token, `SUPABASE_PROJECT_ID` = your project reference id (the letters in `https://<id>.supabase.co`).
3. GitHub → Actions → "Deploy Supabase functions" → *Run workflow*. When it is green, Supabase → Edge Functions should list `storefront` (and `ai-assistant`).
   *(This workflow could not be run in the build environment; if it fails, the log will say why. Option 2 is the fallback.)*

**Option 2, terminal:** `npx supabase login`, `npx supabase link --project-ref <id>`, `npx supabase functions deploy storefront`.

**Set the function secrets** (Supabase → Edge Functions → Secrets, or `supabase secrets set`):
| Secret | Value |
|---|---|
| `SITE_URL` | your public address, e.g. `https://waza-software.vercel.app` (no trailing slash) |
| `SSLCOMMERZ_STORE_ID`, `SSLCOMMERZ_STORE_PASSWORD` | from your SSLCOMMERZ account (sandbox first) |
| `SSLCOMMERZ_SANDBOX` | leave unset for sandbox; `false` only when live |
| `IP_HASH_SALT` | any random text (used to hash visitor IPs for rate limiting) |
| `FALLBACK_CUSTOMER_EMAIL` | optional; SSLCOMMERZ requires an email, used when the customer gives none |
| `ALLOW_MOCK_PAYMENTS` | `yes` **only** for demos/tests; never on a live shop |
`SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are provided to functions automatically by Supabase. The service-role key must never be put in Vercel or GitHub.

## D. Open the shop (Staff → Storefront)
1. **Settings → Delivery:** add the delivery options you really offer (nothing is pre-filled; checkout stays closed without one).
2. **Products:** upload photos, set collections, press *Published*. Optionally feature products.
3. **Content:** write your story, contact page, delivery/returns/privacy/terms (neutral starter text is shown until you do; have the policies reviewed for your business).
4. **Settings:** tick *Accept online orders*, choose *Cash on delivery* and/or a payment provider, press Save. "Check checkout service" should show *Reachable*.
5. Place a test COD order from your phone, confirm it in Staff → Orders, mark it delivered. Then test a sandbox online payment.

## E. Testing before go-live (sandbox)
- COD: order → Confirm → Processing → Packed → Shipped → Delivered; check stock and Reports.
- Online (sandbox): pay, fail, cancel, close the tab mid-payment and return; check each leaves the order in the right state.
- Cancel a paid order and check it shows **Refund due**; record a refund.
- Try to buy the last unit from two phones at once.
- Look at the shop on a real Android phone and iPhone (3D hero should fall back gracefully on weak devices).

## F. Local development and tests
See `README.md` and `e2e/README.md`. The browser tests need Node ≥ 22.18 (they import the TypeScript edge handler directly) and a PostgREST binary.
