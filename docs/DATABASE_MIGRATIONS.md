# Database Migrations — Workflow and Guardrails

## 1. Tooling

- **ORM and migration history:** Prisma. Schema at `prisma/schema.prisma`; migrations at `prisma/migrations/<timestamp>_<name>/migration.sql`.
- **CLI configuration:** `prisma.config.mjs` (JavaScript config supported by Prisma's config loader; established in Phase 1 with the pinned Prisma version). The CLI reads `DIRECT_URL` for migrations and introspection.
- **Runtime:** the API's Prisma client uses `DATABASE_URL`, the Supabase transaction pooler connection with `?pgbouncer=true&connection_limit=1`. The app never runs migrations through the pooler.
- **Raw SQL:** RLS policies, grants, helper functions, publication membership, `btree_gist` exclusion constraints, and triggers are added as SQL migrations (either `prisma migrate dev --create-only` then edit SQL, or a migration generated and reviewed in the same folder). Prisma's schema does not model RLS, so those objects must exist in migration files to be reproducible from an empty database.

## 2. Connection strings

| Variable | Source | Used by | Notes |
|---|---|---|---|
| `DATABASE_URL` | Supabase Dashboard → Connect → Transaction pooler | API runtime | Host `aws-0-<region>.pooler.supabase.com`, port `6543`, user `postgres.<project-ref>`, database `postgres`, query `?pgbouncer=true&connection_limit=1&sslmode=require` (use `sslmode=verify-full&sslrootcert=certs/supabase-root-2021.crt` when the pooler presents Supabase's private CA) |
| `DIRECT_URL` | Supabase Dashboard → Connect → Direct connection (session/direct) | Prisma CLI (`migrate`, `db push` never in prod, `studio` if needed), seed | Host `db.<project-ref>.supabase.co` (or session pooler on `5432` if direct IPv6 is unavailable), port `5432`, `sslmode=require` (or the same pinned `sslmode=verify-full&sslrootcert=...` settings) |

If the network does not route IPv6, use the Supabase **session pooler** URL for `DIRECT_URL` and keep `DATABASE_URL` on transaction pooler. Record any such deviation in `docs/IMPLEMENTATION_STATUS.md`. With the hosted pooler's private CA chain, pin `certs/supabase-root-2021.crt` and keep `verify-full`; never disable TLS verification or use `uselibpqcompat=true`.

## 3. Daily workflow

```bash
# 1. Edit prisma/schema.prisma
# 2. Create migration SQL without applying (for edits that include custom SQL)
npx prisma migrate dev --name add_queue_entries --create-only
# 3. Edit the generated migration.sql to add constraints/RLS/functions as needed
# 4. Apply and regenerate client
npx prisma migrate dev
npx prisma generate
```

- Never edit a migration that has been applied to a shared or hosted database. If a migration is wrong in local development, fix forward with a new migration or reset the local database only with explicit confirmation.
- In deployment/CI, apply committed migrations with `prisma migrate deploy` using `DIRECT_URL` (or the configured migrate datasource). Do not use `db push` in production.
- Keep each migration narrowly scoped and named for its change. Migration folders are part of the review.
- Seed scripts must check environment and target before writing; they refuse production.

## 4. Raw SQL patterns

### 4.1 Extensions and constraints

```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;
-- Example: no overlapping active appointments per doctor
ALTER TABLE appointments
  ADD CONSTRAINT appointments_no_overlap_active
  EXCLUDE USING gist (
    doctor_id WITH =,
    tstzrange(scheduled_start, scheduled_end, '[)') WITH &&
  )
  WHERE (status IN ('SCHEDULED', 'CONFIRMED', 'CHECKED_IN', 'IN_CONSULTATION'));
```

Check existing helpers available in Supabase before creating extensions; `btree_gist`, `pgcrypto`/`gen_random_uuid()` are standard on Supabase. Avoid extensions that are not enabled on the hosted plan.

### 4.2 Grants and default privileges

```sql
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
-- PostgREST/Realtime RLS evaluation on the limited publication
GRANT SELECT ON appointments, queue_entries, doctor_availability TO authenticated;
-- API tenant transactions also run as `authenticated`; grant the DML the API needs
GRANT SELECT, INSERT, UPDATE, DELETE ON <tenant tables> TO authenticated;
```

The broad tenant-table DML grants are inert outside the API. Migration `20261220090200_api_transaction_guard` adds restrictive `*_api_transaction_guard` policies requiring `app.is_api_transaction()` (`current_setting('app.api_transaction', true) = 'true'`) for every command on API-only tenant tables and for `INSERT`/`UPDATE`/`DELETE` on the three publication tables. Only `withTenant()` sets `app.api_transaction = 'true'` transaction-locally, so a browser holding a Realtime JWT cannot read or write tenant rows through PostgREST, while publication `SELECT` remains available for Realtime change hints. `app.claim_text()` is `SECURITY DEFINER` with `SET search_path = ''` so claim reads work regardless of `auth` schema grants.

Review function and sequence grants explicitly. Do not grant `CREATE` on `public` to application roles. Verify that Supabase's own roles (for example `supabase_realtime_admin`) retain what they need; test the migration on the hosted project before assuming.

### 4.3 RLS policy pattern

```sql
ALTER TABLE queue_entries ENABLE ROW LEVEL SECURITY;

CREATE POLICY queue_entries_select_same_clinic
ON queue_entries FOR SELECT TO authenticated
USING (
  clinic_id = (auth.jwt() ->> 'clinic_id')::uuid
  AND (auth.jwt() ->> 'app_role') IN ('CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST')
);
```

- Cast claims defensively or use helper functions that return `NULL` on malformed input rather than raising.
- Do not use `USING (true)` for tenant data.
- Write policies also check role permission and `clinic_id`; even though the service layer validates, RLS is the second layer.
- Service-role bypass is never an excuse to leave a table without RLS. If a table intentionally has no client access (auth tables, realtime_events), grant no privileges to `anon`/`authenticated` and keep RLS enabled.

### 4.4 Realtime authorization function

A migration creates a schema (for example `app`), the helper `app.can_access_topic(topic text)` as `SECURITY DEFINER` with `SET search_path = ''`, strict parsing of the allowed topic patterns, and `auth.jwt()` claims. Grant `EXECUTE` only as needed. Policies on `realtime.messages` reference it. A full pattern is in `docs/REALTIME.md` section 3. The migration must be idempotent where practical (`CREATE OR REPLACE FUNCTION`, `DROP POLICY IF EXISTS`) and tested by attempting unauthorized topic reads and client broadcast inserts.

Note: `realtime.messages` and publication metadata belong to Supabase's Realtime schema. On hosted Supabase, `realtime.messages` is owned by `supabase_realtime_admin`, RLS is already enabled, and the `postgres` role cannot run `ALTER TABLE` on it (it fails with `42501 must be owner of table messages`); policy statements work through `supautils`. Keep `ALTER TABLE realtime.messages ...` out of migrations and create only idempotent policies. The local `scripts/local-supabase-shim.sql` enables RLS when it creates its stand-in table. Verify policy DDL on the hosted project and record the result; if SQL editor is needed for a one-off check, capture the exact SQL back into a migration so the environment remains reproducible.

### 4.5 Realtime publication

```sql
-- Publication is created by Supabase (supabase_realtime).
ALTER PUBLICATION supabase_realtime ADD TABLE appointments;
ALTER PUBLICATION supabase_realtime ADD TABLE queue_entries;
ALTER PUBLICATION supabase_realtime ADD TABLE doctor_availability;
```

Guard with existence checks or test once on a clean database. Never add other tables to the publication without updating `docs/REALTIME.md`, channel policies, payload rules, and tests.

### 4.6 Tenant function / claims helper

The API sets local claims per tenant transaction:

```sql
SET LOCAL ROLE authenticated;
SELECT set_config('app.api_transaction', 'true', true);
SELECT set_config('request.jwt.claims', $1, true);
SELECT set_config('request.jwt.claim.sub', $2, true);
SELECT set_config('request.jwt.claim.role', 'authenticated', true);
```

`set_config(..., true)` is transaction-local (`SET LOCAL` semantics), important on the transaction pooler. In Prisma, use tagged SQL inside an interactive transaction; do not use session-level `SET ROLE` or session variables. The helper also sets `request.jwt.claim.sub`/`request.jwt.claim.role` compatibility settings; `auth.jwt()` reads `request.jwt.claims`. Validate the exact Supabase `auth.jwt()` behavior in a migration test.

## 5. `withTenant()` service helper

Implemented in `server/lib/with-tenant.js`:

```js
export async function withTenant(ctx, fn) {
  const claims = buildTenantClaims(ctx); // validates UUIDs and roles
  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('SET LOCAL ROLE authenticated');
    await tx.$executeRaw`SELECT set_config('app.api_transaction', 'true', true)`;
    await tx.$executeRaw`SELECT set_config('request.jwt.claims', ${JSON.stringify(claims)}, true)`;
    await tx.$executeRaw`SELECT set_config('request.jwt.claim.sub', ${claims.sub}, true)`;
    await tx.$executeRaw`SELECT set_config('request.jwt.claim.role', ${claims.role}, true)`;
    return fn(tx);
  });
}
```

`claims` is built only from the server-verified context (`sub`, `clinic_id`, `app_role`, optional `doctor_id`, `role: 'authenticated'`, `aud: 'authenticated'`). Never accept claims from client input. `SET LOCAL ROLE` and the `set_config(..., true)` settings are transaction-scoped and reset when the transaction ends, preventing role or flag leakage into the next pooled request. The transaction returns after commit; realtime publish happens after the `withTenant` promise resolves, using event rows selected inside the transaction.

**Gate G2:** verify this pattern against Supavisor transaction pooling before depending on it. If it fails, stop and report; the documented fallback is service-layer guards with RLS kept on the realtime path only, with explicit approval and status tracking.

## 6. Migration checklist

- [ ] Schema change matches `docs/DATABASE.md` or updates it in the same PR.
- [ ] New tenant tables have `clinic_id`, composite FKs where useful, RLS enabled, and policies mirroring the API role matrix.
- [ ] Default privileges remain revoked from `anon`/`authenticated`; only intentional grants added.
- [ ] Append-only tables have no update/delete routes; audit writes use server code.
- [ ] New realtime publication tables (should be rare/none) have `docs/REALTIME.md` and tests updated.
- [ ] Indexes cover new query patterns; no redundant duplicate indexes.
- [ ] Migration applies on a clean database and rolls back cleanly in tests (or has a documented forward-fix strategy).
- [ ] `npm run db:generate` produces the client; lint/tests/build pass.
- [ ] Migration tested locally (G3 harness) and on hosted Supabase before release.
- [ ] No `ALTER TABLE realtime.messages` in migrations (hosted ownership/RLS already configured); policies are idempotent.
- [ ] Database connections verify TLS with the pinned root CA when using a private-CA pooler.
- [ ] No secrets or real patient data in seed/migration files.
