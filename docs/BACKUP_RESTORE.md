# Backup and restore runbook

Free Supabase projects do **not** guarantee point-in-time recovery or a particular backup retention. Take your own backups.

## Export (weekly at minimum, and before any migration)
```bash
# Connection string: Supabase Dashboard → Project Settings → Database → Connection string (use the "Session pooler" URI)
pg_dump "$SUPABASE_DB_URL" --no-owner --no-privileges --schema=public -Fc -f waza-$(date +%F).dump
```
Also export Storage (product photos) from the dashboard or with the Supabase CLI. Keep dumps **out of Git**; they contain customer data. Store them encrypted somewhere you control.

## Restore (into a NEW, empty Supabase project or local Postgres)
1. Create the project, enable email confirmation, apply `supabase/migrations/*.sql` in order (this recreates the schema, policies and grants).
2. Restore data only: `pg_restore --data-only --disable-triggers -d "$NEW_DB_URL" waza-YYYY-MM-DD.dump`
   (or restore the whole dump into a scratch database to inspect it first).
3. Users live in `auth.users`, which is *not* in the `public` dump. Ask staff to sign up again, then approve them under Admin → Staff, or restore `auth` using the Supabase CLI backup if you have it.
4. Run `select public.provision_owner('owner@example.com')` only if no active owner profile was restored.
5. Verify: product count, today's sales total vs. a report, `select count(*) from public.sales`.

## What was tested
On PostgreSQL 16 locally: migrations applied to a clean database → `pg_dump -Fc` → `pg_restore` into a fresh database; the restored database contained the owner profile and all 91 public functions.
A restore into a real Supabase project and a Storage backup were **not** tested.
