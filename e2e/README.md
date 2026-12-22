# Browser end-to-end tests (local)
Runs real headless Chromium against the built app, a local Postgres with all migrations, PostgREST, and a tiny auth shim (`harness/serve.mjs`) standing in for Supabase Auth. It does **not** touch your Supabase project.

```bash
# 1. PostgREST binary (https://github.com/PostgREST/postgrest/releases), e.g. v12.2.3 linux-static
# 2. build the app against the harness
VITE_SUPABASE_URL=http://127.0.0.1:54321 VITE_SUPABASE_ANON_KEY=$(node -e "import('./e2e/harness/jwt.mjs').then(m=>console.log(m.ANON_KEY))") npx vite build --outDir dist-e2e
# 3. start the harness (new terminal) and run the tests
export TEST_DATABASE_ADMIN_URL=postgres://postgres:password@127.0.0.1:5432/postgres PGREST=/path/to/postgrest
node e2e/harness/serve.mjs      # prints READY
node e2e/run.mjs
```
The storefront/payment tests call the **real deployed edge-function code** (`supabase/functions/_shared`) from the harness, so Node ≥ 22.18 is required (it runs the TypeScript directly). `ALLOW_MOCK_PAYMENTS=yes` is set only inside the harness.

Real-WebGL checks (software GL): `node e2e/webgl.mjs` (same harness, same prerequisites).

Not covered: real Supabase Auth email flows, Storage uploads, real printers/scanners, Safari/iOS.

