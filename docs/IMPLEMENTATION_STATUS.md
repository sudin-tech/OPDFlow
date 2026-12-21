# Implementation Status

Last updated: 2026-12-21

## Current state

- **Phase 0 — Discovery, architecture, planning, tooling: Complete** (committed `584a42c`, pushed to `origin/main`).
- **Phase 1 — Full-stack project foundation: Implemented and committed locally (`d3dfb6a`); local gates green, hosted G2/G3 pass, G1 failed, G4 blocked.**
  - `npm run lint`, `npm run test` (124 tests), `npm run build`, `npm run test:e2e` (2 smoke tests) pass after the hosted migration correction (re-run 2026-12-21).
  - `npm run verify:realtime`: **G3 Passed** (local PostgreSQL 17.5 + shim) and **G2 Passed** (hosted Supabase transaction pooler); **G1 Failed** (no valid HS256 signing secret); **G4 Blocked** (no Vercel preview URL). See gate table.
- Repository: `E:\opd`, branch `main`, remote `origin` = `https://github.com/sudin-tech/OPDFlow.git`; local Phase 1 commits are not pushed yet.

## Completed in Phase 0

- [x] Environment discovery (Node 24.22.1, npm 11.19.1, git 2.48.1, Python 3.12.1, Chrome available; Docker installed but daemon not running; PostgreSQL 17 on 5432 and 18 on 5433 running locally; `E:\opd` initially empty).
- [x] Architecture decisions recorded (`docs/DECISIONS.md`): JavaScript-only Vite/React + Express single function, Prisma, Supabase PostgreSQL + Realtime, Better Auth, R2, Vercel.
- [x] Design contract authored (`DESIGN.md`) and contributor rules (`AGENTS.md`).
- [x] Full docs set created under `docs/`.
- [x] Design skills installed:
  - Hallmark 2.0.0 (MIT), `nutlope/hallmark`, commit `04977e15f3dfd6ee4b74c887dac3eb52665d6c92` → `C:\Users\DELL\.agents\skills\hallmark`
  - Unmistakable 1.2.1 (MIT), `AntonioCardenas/unmistakable`, commit `c65eddbd81bc7611fcc1fbe555d81769d9fd69bb` → `C:\Users\DELL\.agents\skills\unmistakable`
  - agent-design-skill 2.1.2 (Apache-2.0), npm package from `TudeOrangBiasa/design-skill` → `C:\Users\DELL\.agents\skills\design-skill`
- [x] awesome-design-md curated subset vendored (MIT, commit `f263c872e7ca1d41581cfee762df0017ce9018cc`) under `docs/design-references/awesome-design-md/`; provenance in `docs/DESIGN_REFERENCES.md`.
- [x] `.env.example`, `.gitignore` added.
- [x] Skill availability confirmed by the harness (hallmark, unmistakable, design-skill listed).

## Phase 1 checklist

- [x] `package.json` scripts, exact-pinned dependencies, `package-lock.json`; `check`, `db:*`, `verify:realtime`, `test:e2e` scripts defined.
- [x] Vite React JS app + Tailwind v4 `@theme` token entry from `DESIGN.md`, ESLint flat config, Vitest config, Playwright config.
- [x] Express app (`server/app.js`), local entry (`server/index.js`), single Vercel function (`api/[...path].js`), `/api/health` and `/api/me`, central typed error handling, env validation (`server/config/env.js`), origin guard, CORS allowlist, request IDs/logging.
- [x] Prisma schema (`prisma/schema.prisma`) + `prisma.config.mjs` (DIRECT_URL for CLI) + pooled runtime client with `@prisma/adapter-pg`.
- [x] Three migrations: `20261220090000_init`, `20261220090100_security_baseline` (grants, RLS, `app.can_access_topic`, limited publication), `20261220090200_api_transaction_guard` (restrictive `app.api_transaction` guard and `SECURITY DEFINER` claim helper).
- [x] Local test harness: plain PostgreSQL 17 (`127.0.0.1:55432`) + `scripts/local-supabase-shim.sql` (G3); `scripts/setup-local-db.js`, `tests/integration/db/migrations.test.js` (fresh database), `scripts/db-reset.js` (local-only, guarded).
- [x] Better Auth 1.7 configuration (`/api/auth/*`), Argon2id via `hash-wasm`, invitation-only (sign-up disabled), database sessions, HttpOnly/SameSite=Lax/Secure-outside-localhost cookies, `/api/me` active-clinic resolution.
- [x] `GET /api/realtime/token` server-minted 5-minute HS256 JWT with rate limit, `server/lib/with-tenant.js` (`withTenant()`), and non-PHI payload builders/catalogue (`server/lib/realtime-payload.js`).
- [x] `prisma/seed.js` labelled synthetic demo data (refuses production/non-local targets unless explicitly allowed).
- [x] `verify:realtime` gate script and docs/evidence.
- [x] Tests: unit (env, rate limit, claims, realtime token, payload snapshot/forbidden keys), integration (auth, health, realtime token, Vercel entry), database (withTenant, RLS/grants/constraints/topic authorization, migrations from scratch), E2E smoke (health + foundation/404).
- [x] Gate results G1–G4 recorded below.
- [x] Commit `chore: establish full-stack project foundation` (`d3dfb6a`, local).

## Hosted Supabase connection work (2026-12-21)

- [x] Hosted project `vwhoduxbzlhfbxvdzyyq` connected through `aws-1-eu-west-1.pooler.supabase.com` (transaction pooler `:6543` for `DATABASE_URL`, session pooler `:5432` for `DIRECT_URL` because the direct `db.<ref>.supabase.co` host is IPv6-only and unreachable from this network).
- [x] TLS verification pinned to `certs/supabase-root-2021.crt` (`sslmode=verify-full&sslrootcert=...`); certificate is committed and included in the Vercel function bundle through `vercel.json` `includeFiles`.
- [x] All three migrations applied on hosted PostgreSQL 17.12 (`20261220090000_init`, `20261220090100_security_baseline`, `20261220090200_api_transaction_guard`). Hosted data is currently empty (0 clinics); no seed was run.
- [x] Removed `ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY` from `20261220090100_security_baseline`: hosted `realtime.messages` is owned by `supabase_realtime_admin`, already has RLS enabled, and rejects `ALTER TABLE` from `postgres` while allowing policy DDL via Supabase's `supautils`. Local shim already enables RLS when creating its stand-in table; local synthetic DBs had the migration checksum realigned to the corrected pre-release file.
- [ ] G1: provide a valid HS256 secret in `.env` `SUPABASE_JWT_SECRET` (legacy JWT secret or a shared-secret HS256 signing key in Supabase JWT signing keys), then rerun `npm run verify:realtime`. The current local `.env` value is not a shared secret and the project's public JWKS advertises only an ES256 key.
- [ ] Dashboard hardening: disable Supabase Auth public sign-ups (OPDFlow uses Better Auth) and confirm no legacy `anon`/`service_role` usage is required.

## Verification gates

| Gate | Requirement | Status | Evidence / blocker |
|---|---|---|---|
| **G1** | Custom HS256 JWT accepted by target Supabase Realtime (private channel subscribe + broadcast + denial checks) | **Failed** | Hosted repo run 2026-12-21: `Allowed private channel was not accepted with the minted HS256 token`. Hosted Supabase is connected; project JWKS exposes only an ES256 (P-256) key and `.env` `SUPABASE_JWT_SECRET` is not a valid HS256 secret. Per `docs/REALTIME.md` §11, stopped realtime work and reported to owner for a valid legacy/shared-secret signing key or an approved fallback. |
| **G2** | Prisma interactive transaction through Supavisor pooler with `SET LOCAL ROLE authenticated` + local claims works reliably | **Passed** | Hosted run 2026-12-21 through `aws-1-eu-west-1.pooler.supabase.com:6543` with pinned Supabase Root 2021 CA: `withTenant()` transaction ran as `authenticated` with transaction-local claims and `app.api_transaction=true`; a second transaction was consistent; a post-transaction pooled query was clean (no role/flag leak); hosted `clinics` count matched expected empty seed state. |
| **G3** | Local migrations + RLS tests run with Docker Supabase stack or plain PostgreSQL 17 + `auth` shim | **Passed** | 2026-12-21 `verify:realtime` + `npm run test`: local PostgreSQL 17.5, test database `opdflow_test` with `scripts/local-supabase-shim.sql`; 3 migrations applied; roles `anon`/`authenticated`/`service_role` present; RLS enabled on all application tables and `realtime.messages`; publication contains exactly `appointments`, `queue_entries`, `doctor_availability`; `app.can_access_topic` (SECURITY DEFINER) and `app.is_api_transaction` present; realtime.messages select + presence-only insert policies verified; SET LOCAL ROLE + topic authorization + transaction guard probes pass. Docker daemon not running, so the plain-PG17 + shim path was used. |
| **G4** | Express + Prisma bundles and runs as single Vercel function (`api/[...path].js`) | **Blocked** (hosted) | No Vercel project/preview credentials or `VERCEL_PREVIEW_URL` configured. Local static checks pass (`api/[...path].js` only API function; `vercel.json` defines only that function and includes `certs/**`; handler delegates to `createApp()`; `npm run build` and `dist/index.html` produced). Hosted function execution unverified. |

No realtime feature may be declared working until G1 and G2 are Passed or an owner-approved fallback is documented in `docs/REALTIME.md`/`docs/DECISIONS.md`.

## Environment and credentials status

- `.env` local: present and gitignored, with hosted Supabase project URL, publishable key, secret key, Better Auth secret, pooler database URLs, and pinned CA path. `SUPABASE_JWT_SECRET` is currently not a valid HS256 secret. `.env.example` lists every variable.
- Hosted Supabase: project `vwhoduxbzlhfbxvdzyyq` connected and migrated; G2 passed. G1 is failed pending a valid HS256 signing secret. Realtime migrations applied; hosted data is empty.
- R2 bucket/credentials: not created/verified; local storage adapter used.
- Vercel: not linked/verified; no deployment credentials (`VERCEL_PREVIEW_URL` unset).
- Docker: installed, daemon not running; local DB cluster runs on `127.0.0.1:55432`.
- Playwright: Chromium build 1260 installed locally; E2E smoke passes.

## Known limitations / risks carried forward

- No production email delivery (development outbox only).
- No virus scanning for documents.
- Hosted production rate limits need platform/shared controls; local limiter is in-memory and for development only.
- No MFA/SSO/patient portal expansion in MVP.
- Nepal legal review and provider DPAs are tasks before real patient use (see `docs/COMPLIANCE.md`).
- Vercel Hobby limits and Supabase free-tier pause/limits must be verified before relying on them; commercial use needs appropriate plans.
- Hosted Supabase Realtime delivery (G1) is unverified and currently failing because no valid HS256 signing secret is configured; do not declare realtime features working until G1 passes or an owner-approved fallback is recorded.
- Hosted Vercel function execution (G4) remains unverified until a preview deployment is linked and `VERCEL_PREVIEW_URL` is set.
- Supabase project settings still need owner review in the dashboard (disable unused Supabase Auth sign-ups; confirm JWT signing key setup).
- Tooling quirk: `npx skills add` clone failed via default HTTP/2 with connection reset; shallow HTTP/1.1 clone + manual placement succeeded. `TudeOrangBiasa/design-skill` master contains package 2.1.1; npm `agent-design-skill@2.1.2` was installed manually as v2.1.2.
- `vite build` emits a chunk-size advisory for the initial single bundle (~570 kB); code-splitting is deferred until routes/features land.

## Next actions

1. Owner provides a valid HS256 signing secret in `.env` `SUPABASE_JWT_SECRET` (copy the legacy JWT secret in Supabase Dashboard → JWT Signing Keys if shown; if the project only has an ES256 key, create a shared-secret HS256 signing key in that dashboard and use its secret — do not paste secrets in chat), then reruns `npm run verify:realtime` to close G1. If unavailable, choose the documented fallback in `docs/REALTIME.md` §11.
2. Link a Vercel project, deploy a preview, set `VERCEL_PREVIEW_URL`, and rerun `verify:realtime` to close G4.
3. Once G1/G2/G4 are recorded as Passed, begin Phase 2 per `docs/ROADMAP.md`.
