# WAZA — Online Store + Retail Management & POS

Two interfaces on one backend and one stock: a **public storefront** (`/`) with a 3D woven-cloth hero, guest checkout, cash on delivery and online payment (bKash/Nagad/cards via SSLCOMMERZ), and the **staff system** (`/staff`) for POS, inventory, orders, purchasing, returns, cash and reports. React + TypeScript + Vite + Tailwind frontend, Supabase (Postgres, Auth, Storage, RLS, Edge Functions), deployed on Vercel. Costs nothing to start (free tiers). The AI assistant is optional.
Read `docs/KNOWN_LIMITATIONS.md` before going live: printers/scanners, real Supabase Auth/Storage, deployment and tax compliance are **unverified** (everything else is covered by roughly 270 automated checks).

> **Deploying?** Follow `docs/DEPLOYMENT.md` (new install and upgrade). Payments: `docs/PAYMENTS.md`. Design: `docs/DESIGN_RESEARCH.md`.

## 1. Run locally
```bash
node -v            # built and tested with Node 22
npm install
cp .env.example .env.local   # fill in VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY
npm run dev
```

## 2. Supabase setup (your own project)
1. Create a project at supabase.com. **Auth → Providers → Email: keep "Confirm email" enabled.**
2. Apply migrations in order from `supabase/migrations/` (`0001` … `0009`): paste each into **SQL Editor**, or `supabase link` + `supabase db push`.
3. **Create the owner:** open the app, sign up with the owner's email, confirm the email, then in SQL Editor run  
   `select public.provision_owner('owner@yourshop.com');`  
   Sign in again. Go to **Admin → Settings** to fill in shop name, address, discount limits and (only if confirmed with your accountant) tax. Set the **owner approval PIN** there too (lets staff finish over-limit discounts at the till). Categories and subcategories are created from the product form.
4. **Staff:** they sign up and confirm their email; they stay inactive until the owner approves them under **Admin → Staff**.
5. **Storage:** migration `0005` creates the public-read `product-photos` bucket (managers/owners can write). Verify under Storage → Policies.
6. Copy **Project URL** and the **anon/publishable key** (Settings → API) into the frontend env vars. Never use the `service_role` key in the frontend.

### Optional AI assistant
```bash
supabase functions deploy ai-assistant
supabase secrets set GROQ_API_KEY=your_key        # free Groq key from console.groq.com
supabase secrets set GROQ_MODEL=llama-3.1-8b-instant   # optional; choose any model available to your account
```
Without the key the assistant page shows "not configured" and everything else works. Model names and free-tier limits change; check Groq's current list.

## 3. Deploy to Vercel
1. Push this repository to your GitHub account (`.env*` files are git-ignored).
2. Vercel → Add New Project → import the repo. Framework: Vite. Build `npm run build`, output `dist`.
3. Add environment variables `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. Deploy. `vercel.json` handles SPA routing and basic security headers.
4. In Supabase → Auth → URL Configuration, add your Vercel URL as Site URL / redirect URL.

## 4. Tests
| Command | What it covers | Needs |
|---|---|---|
| `npm run typecheck` / `npm run lint` | strict TypeScript, ESLint | — |
| `npm test` | unit tests: money, discounts, tax, weighted average, COGS, refunds, loyalty, split payments, change, stock, codes | — |
| `npm run test:db` | 80 database tests incl. the storefront (reservations, concurrency, payments, tracking security, refunds) and: RLS and roles, inactive users, atomic sales, idempotency, concurrent last-item sale, purchasing/costing, supplier payments, returns/exchanges, shifts, reports, audit immutability, AI rate limit | a throwaway Postgres 15+; set `TEST_DATABASE_ADMIN_URL=postgres://user:pass@host:5432/postgres` (it creates and drops a `waza_test` database) |
| `npm run test:e2e` | 93 real-browser checks (staff + storefront) against a local harness; `node e2e/webgl.mjs` adds the real-WebGL 3D checks; see `e2e/README.md` | local Postgres, PostgREST binary, Node ≥ 22.18 |

The DB tests use `tests/db/bootstrap.sql`, a tiny stand-in for Supabase's `auth` schema and roles. They never touch your real project.

## 5. Daily use
- **Receive stock:** Stock → Receive stock (creates a purchase, updates weighted-average cost and quantities atomically).
- **Barcodes:** Products → Labels. One Code 128 barcode per size, e.g. `RN-0923-M`. Test one label with your scanner before printing a batch.
- **Selling:** Cash → open shift; Sell → scan. F2 focus scanner, F4 checkout, F8 hold. Completed sales can't be deleted; use Returns.
- **Backups:** see `docs/BACKUP_RESTORE.md`. Do this weekly.

## 6. Layout
`src/` app · `supabase/migrations` schema, RLS, functions · `supabase/functions/ai-assistant` · `tests/unit`, `tests/db` · `docs/` architecture, database, security, backup, limitations.
