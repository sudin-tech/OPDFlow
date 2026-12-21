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
| Legacy **JWT secret** (HS256) | Project Settings → API → JWT Settings (legacy) | `SUPABASE_JWT_SECRET` (server-only) |

**JWT signing keys check (Gate G1):** OPDFlow mints custom HS256 JWTs signed with the legacy JWT secret. If your project only exposes asymmetric signing keys and has no legacy HS256 JWT secret, **stop and report** — do not invent a workaround. The documented fallback in `docs/REALTIME.md` section 11 applies.

From **Connect** (or Database settings):

| Value | Use | Goes to |
|---|---|---|
| Transaction pooler URI (`...pooler.supabase.com:6543/postgres`) | API runtime Prisma (serverless, many short-lived connections) | `DATABASE_URL` (append `?pgbouncer=true&connection_limit=1&sslmode=require`) |
| Direct connection (`db.<ref>.supabase.co:5432`) **or** Session pooler (`...pooler.supabase.com:5432`) | Migrations/seed via Prisma CLI | `DIRECT_URL` (append `?sslmode=require` if not present) |

Use the **transaction pooler** for runtime and the **direct connection or session pooler** for migrations — never the transaction pooler for migrations. Supabase's direct connection is IPv6-only unless the project has the IPv4 add-on; if `psql`/Prisma CLI cannot reach `db.<ref>.supabase.co:5432` from your network, use the session pooler URI instead (IPv4, port 5432, username `postgres.<project-ref>`) and note it in `docs/IMPLEMENTATION_STATUS.md`. Session mode keeps session state, so it supports migrations; transaction mode does not support prepared statements or query pipelining and is not suitable for migration tooling.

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
SUPABASE_JWT_SECRET=<legacy-jwt-secret>
DATABASE_URL=postgresql://postgres.<project-ref>:<db-password>@aws-0-<region>.pooler.supabase.com:6543/postgres?pgbouncer=true&connection_limit=1&sslmode=require
DIRECT_URL=postgresql://postgres:<db-password>@db.<project-ref>.supabase.co:5432/postgres?sslmode=require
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
| Realtime connection closes immediately | JWT not accepted / wrong secret / missing `role: authenticated` | Confirm legacy JWT secret is used and G1 token claims match `docs/REALTIME.md` |
| Channel subscribes but receives nothing | RLS policy/topic mismatch or table not in publication | Check policies, `app.can_access_topic`, publication membership |
| Permission denied reading a table from API | `withTenant` role/claims or grants wrong | Run G2 check; confirm `SET LOCAL ROLE authenticated` and local claims |
| `psql`/direct connection times out but pooler works | IPv6/direct network restriction | Use session pooler URI for `DIRECT_URL` |

Record any deviations or gate failures in `docs/IMPLEMENTATION_STATUS.md`.
