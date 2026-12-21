# Supabase Setup

This guide covers creating and configuring the hosted Supabase project used for OPDFlow development and deployment. Values go into `.env` locally and into Vercel environment variables for deployments. **Never paste secrets into chat, commits, or issue trackers.**

## 1. Create the project

1. Sign in at `https://supabase.com/dashboard` and create a new project.
2. Name: `opdflow`. Database password: generate a strong password and store it in a password manager.
3. Region: **Mumbai (`ap-south-1`)** or **Singapore (`ap-southeast-1`)** for Nepal latency. Pick one and keep the project there.
4. Wait for provisioning to complete.

## 2. Collect the values

From **Project Settings → API** (names may vary slightly by dashboard version):

| Value | Where | Goes to |
|---|---|---|
| Project URL | API settings | `VITE_SUPABASE_URL` |
| Publishable key (`sb_publishable_...`) | API settings | `VITE_SUPABASE_PUBLISHABLE_KEY` (safe for browser) |
| Secret key (`sb_secret_...`) or legacy `service_role` key | API settings (server-only) | `SUPABASE_SECRET_KEY` (never prefix with `VITE_`, never in client code) |
| Legacy **JWT secret** or shared-secret HS256 signing key | Project Settings → JWT Signing Keys (or API → JWT Settings) | `SUPABASE_JWT_SECRET` (server-only) |
| Key ID of the active shared-secret HS256 signing key | Project Settings → JWT Signing Keys (key details / `kid`) | `SUPABASE_JWT_KID` (server-only; may be unset for a legacy JWT secret) |

**JWT signing keys check (Gate G1):** OPDFlow mints custom HS256 JWTs signed with `SUPABASE_JWT_SECRET`. New Supabase projects (created after May 2025) default to an asymmetric ES256 signing key; the public JWKS endpoint (`/auth/v1/.well-known/jwks.json`) does not reveal whether a symmetric key exists. In the dashboard:

1. Open **Project Settings → JWT Signing Keys** and look for the legacy JWT secret or a shared-secret (HS256) key.
2. If a legacy HS256 secret is shown, copy it into `.env` as `SUPABASE_JWT_SECRET` and leave `SUPABASE_JWT_KID` unset.
3. If the project only has an asymmetric key, import a **shared secret (HS256)** signing key whose secret you generated locally (Supabase-generated shared secrets cannot be retrieved after creation): set `SUPABASE_JWT_SECRET` to the printable secret, derive the `oct` JWK `k` as base64url(UTF-8 secret), and set `SUPABASE_JWT_KID` to the key's UUID `kid`. Rotate to that key and allow the rotation throttle to clear before running G1.
4. Run `npm run verify:realtime`. If G1 still fails with no valid HS256 key available, **stop and report** — do not invent a workaround; the documented fallback in `docs/REALTIME.md` section 11 requires owner approval.

From **Connect** (or Database settings):

| Value | Use | Goes to |
|---|---|---|
| Transaction pooler URI (`...pooler.supabase.com:6543/postgres`) | API runtime Prisma (serverless, many short-lived connections) | `DATABASE_URL` (append `?pgbouncer=true&connection_limit=1&sslmode=require`; use `sslmode=verify-full&sslrootcert=certs/supabase-root-2021.crt` when the pooler presents Supabase's private CA) |
| Direct connection (`db.<ref>.supabase.co:5432`) **or** Session pooler (`...pooler.supabase.com:5432`) | Migrations/seed via Prisma CLI | `DIRECT_URL` (append `?sslmode=require` if not present, or the same pinned `sslmode=verify-full&sslrootcert=...` settings) |

Use the **transaction pooler** for runtime and the **direct connection or session pooler** for migrations — never the transaction pooler for migrations. Supabase's direct connection is IPv6-only unless the project has the IPv4 add-on; if `psql`/Prisma CLI cannot reach `db.<ref>.supabase.co:5432` from your network, use the session pooler URI instead (IPv4, port 5432, username `postgres.<project-ref>`) and note it in `docs/IMPLEMENTATION_STATUS.md`. Session mode keeps session state, so it supports migrations; transaction mode does not support prepared statements or query pipelining and is not suitable for migration tooling.

**Pinned CA (current hosted project):** the pooler presents a private CA chain (`Supabase Root 2021 CA`). The verified root certificate is committed at `certs/supabase-root-2021.crt` (SHA-256 fingerprint `80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA`). Use `sslmode=verify-full&sslrootcert=certs/supabase-root-2021.crt` in both database URLs; do not disable TLS verification or use `uselibpqcompat=true`. `vercel.json` includes `certs/**` in the API function bundle. From repo root the relative path resolves; in Vercel serverless it resolves under the included function files.

## 3. Auth settings

- **Disable public sign-ups** in Authentication → Providers/Settings. OPDFlow accounts are invitation-only and Better Auth is the identity system; Supabase Auth is not used.
- Do not configure Supabase Auth providers or email templates for application login.
- Keep the Supabase `anon`/publishable key for Realtime transport only; the app authenticates people with Better Auth.

## 4. Local environment file

Copy `.env.example` to `.env` and fill the Supabase values. Example shape (placeholders only):

```dotenv
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_<...>
SUPABASE_SECRET_KEY=sb_secret_<...>
SUPABASE_JWT_SECRET=<legacy-jwt-secret-or-shared-secret-hs256-key>
SUPABASE_JWT_KID=<key-id-of-active-shared-secret-hs256-key; omit-for-legacy-secret>
DATABASE_URL=postgresql://postgres.<project-ref>:<db-password>@aws-1-<region>.pooler.supabase.com:6543/postgres?pgbouncer=true&connection_limit=1&sslmode=verify-full&sslrootcert=certs/supabase-root-2021.crt
DIRECT_URL=postgresql://postgres.<project-ref>:<db-password>@aws-1-<region>.pooler.supabase.com:5432/postgres?sslmode=verify-full&sslrootcert=certs/supabase-root-2021.crt
```

Also generate `BETTER_AUTH_SECRET` locally (at least 32 random bytes; for example `openssl rand -base64 32` or a PowerShell RNG) and set `BETTER_AUTH_URL` / `APP_ORIGIN` to the app origin (`http://localhost:5173` in development). `.env` is gitignored.

## 5. Database setup

The Prisma migrations create all application tables, indexes, constraints, RLS policies, grants, helper functions, and the Realtime publication setup. Two people should not run migrations against the same hosted database simultaneously.

```bash
npm run db:generate
npm run db:deploy      # applies committed migrations via DIRECT_URL
npm run db:seed        # only after migrations; synthesizes labelled demo data
```

- Never run `db:reset` or `prisma migrate reset` against the hosted project.
- The seed script refuses to run in production or against a target it cannot confirm is safe.
- If you need to enable `btree_gist` manually, use the SQL editor only as a fallback and record the SQL in a migration; the committed migration must reproduce the state from an empty project.
- **`realtime.messages` ownership:** hosted Supabase owns `realtime.messages` as `supabase_realtime_admin` and already enables RLS on it. The `postgres` role cannot `ALTER TABLE` that table (`42501 must be owner of table messages`), but can create/drop its policies through `supautils`. Do not include `ALTER TABLE realtime.messages ...` in migrations; keep policies idempotent (`DROP POLICY IF EXISTS`). The local test shim enables RLS when creating its stand-in table.
- If a hosted migration fails after `prisma migrate deploy`, inspect the failure before resolving; if it is a rolled-back pre-release migration, use `prisma migrate resolve --rolled-back <name>` only when no partial state committed, then redeploy. Never edit an applied migration; write a forward migration for future fixes.

### Realtime setup verification

After the RLS/grants/publication migrations are applied:

1. Confirm `supabase_realtime` publication contains only `appointments`, `queue_entries`, `doctor_availability`.
2. Confirm `anon`/`authenticated` have no grants on service-only tables, and that tenant-table grants are guarded by the restrictive `app.is_api_transaction()` policies from `20261220090200_api_transaction_guard` (`app.api_transaction` is false outside `withTenant()`, including direct PostgREST calls with a Realtime JWT).
3. Confirm `realtime.messages` policies exist and reject a client broadcast insert.
4. Run `npm run verify:realtime` with the hosted env to record gates G1 and G2 (see `docs/REALTIME.md` section 11).

## 6. Free-tier and plan notes

Supabase projects on the free tier can pause after a period of inactivity, which will stop the database and Realtime until restored. Free-tier limits on connections, database size, Realtime messages/connections, and backups may change; check the current Supabase pricing page before relying on any number. Production use needs an appropriate paid plan and backup policy. Do not quote plan limits as fixed in project documentation without checking.

## 7. Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Prisma cannot connect on `6543` | Missing `pgbouncer=true` or wrong username/region | Re-copy pooler string; ensure `connection_limit=1` |
| Migrations fail through pooler | Using transaction pooler for `migrate deploy` | Use `DIRECT_URL` on `5432` or session pooler |
| Realtime connection closes immediately | JWT not accepted / missing valid HS256 secret or `kid` / missing `role: authenticated` | Confirm `SUPABASE_JWT_SECRET` is a valid legacy/shared-secret HS256 key (not the JWKS URL or the key ID), `SUPABASE_JWT_KID` matches the active signing key when it is an imported shared-secret key, and G1 token claims match `docs/REALTIME.md` |
| `must be owner of table messages` during migration | Migration contains `ALTER TABLE realtime.messages ...` | Hosted Supabase owns the table and already enables RLS; remove the `ALTER TABLE` and keep policy DDL only |
| `self-signed certificate in certificate chain` / `unable to verify the first certificate` | Pooler uses Supabase private CA chain | Use `sslmode=verify-full&sslrootcert=certs/supabase-root-2021.crt` with the committed root cert; do not disable TLS verification |
| `/auth/v1/.well-known/jwks.json` returns only an ES256 key | New project defaulted to asymmetric signing keys | Import a shared-secret HS256 signing key with a locally generated secret, set `SUPABASE_JWT_SECRET` and `SUPABASE_JWT_KID`, rotate to it, and verify with G1 (see section 2) |
| Channel subscribes but receives nothing | RLS policy/topic mismatch or table not in publication | Check policies, `app.can_access_topic`, publication membership |
| Permission denied reading a table from API | `withTenant` role/claims or grants wrong | Run G2 check; confirm `SET LOCAL ROLE authenticated` and local claims |
| `psql`/direct connection times out but pooler works | IPv6/direct network restriction | Use session pooler URI for `DIRECT_URL` |

Record any deviations or gate failures in `docs/IMPLEMENTATION_STATUS.md`.
