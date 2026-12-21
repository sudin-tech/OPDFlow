# Implementation Status

Last updated: 2026-12-21

## Current state

- **Phase 0 — Discovery, architecture, planning, tooling: Complete** (committed `584a42c`, pushed to `origin/main`).
- **Phase 1 — Full-stack project foundation: Implemented; local gates green, hosted gates G1/G2/G4 Blocked on credentials.**
  - `npm run lint`, `npm run test` (124 tests), `npm run build`, `npm run test:e2e` (2 smoke tests) pass.
  - `npm run verify:realtime`: **G3 Passed** on local PostgreSQL 17.5 + test shim; **G1, G2, G4 Blocked** (see gate table). Phase 1 commit pending.
- Repository: `E:\opd`, branch `main`, remote `origin` = `https://github.com/sudin-tech/OPDFlow.git`.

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
- [ ] Commit `chore: establish full-stack project foundation`.

## Verification gates

| Gate | Requirement | Status | Evidence / blocker |
|---|---|---|---|
| **G1** | Custom HS256 JWT accepted by target Supabase Realtime (private channel subscribe + broadcast + denial checks) | **Blocked** | No hosted Supabase project credentials (`VITE_SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `SUPABASE_JWT_SECRET`, hosted DB) in `.env`; local placeholders only. Target project must expose a legacy HS256 JWT secret; if only asymmetric signing keys exist, stop and report per `docs/REALTIME.md` §11. |
| **G2** | Prisma interactive transaction through Supavisor pooler with `SET LOCAL ROLE authenticated` + local claims works reliably | **Blocked** | Needs hosted Supabase `DATABASE_URL` (pooler 6543) / `DIRECT_URL` (5432). `withTenant()` is implemented; local `tests/integration/db/with-tenant.test.js` and `verify-realtime` G3 probes pass against local PG17, but Supavisor compatibility itself is unverified until a hosted project is configured. |
| **G3** | Local migrations + RLS tests run with Docker Supabase stack or plain PostgreSQL 17 + `auth` shim | **Passed** | 2026-12-21 `verify:realtime` + `npm run test`: local PostgreSQL 17.5, test database `opdflow_test` with `scripts/local-supabase-shim.sql`; 3 migrations applied; roles `anon`/`authenticated`/`service_role` present; RLS enabled on all application tables and `realtime.messages`; publication contains exactly `appointments`, `queue_entries`, `doctor_availability`; `app.can_access_topic` (SECURITY DEFINER) and `app.is_api_transaction` present; realtime.messages select + presence-only insert policies verified; SET LOCAL ROLE + topic authorization + transaction guard probes pass. Docker daemon not running, so the plain-PG17 + shim path was used. |
| **G4** | Express + Prisma bundles and runs as single Vercel function (`api/[...path].js`) | **Blocked** (hosted) | No Vercel project/preview credentials configured. Local static checks pass (`api/[...path].js` only API function; `vercel.json` defines only that function; handler delegates to `createApp()`; `npm run build` and `dist/index.html` produced). Hosted function execution unverified. |

No realtime feature may be declared working until G1 and G2 are Passed or an owner-approved fallback is documented in `docs/REALTIME.md`/`docs/DECISIONS.md`.

## Environment and credentials status

- `.env` local: present and gitignored, with local development defaults only (local PostgreSQL `127.0.0.1:55432`, local placeholder secrets). `.env.example` lists every variable.
- Hosted Supabase: not configured/verified. Owner is expected to create a Supabase project (`ap-south-1` or `ap-southeast-1`) and place credentials in `.env` only; never paste secrets into chat.
- R2 bucket/credentials: not created/verified; local storage adapter used.
- Vercel: not linked/verified.
- Docker: installed, daemon not running; local DB cluster runs on `127.0.0.1:55432`.
- Playwright: Chromium build 1260 installed locally; E2E smoke passes.

## Known limitations / risks carried forward

- No production email delivery (development outbox only).
- No virus scanning for documents.
- Hosted production rate limits need platform/shared controls; local limiter is in-memory and for development only.
- No MFA/SSO/patient portal expansion in MVP.
- Nepal legal review and provider DPAs are tasks before real patient use (see `docs/COMPLIANCE.md`).
- Vercel Hobby limits and Supabase free-tier pause/limits must be verified before relying on them; commercial use needs appropriate plans.
- Hosted Supabase Realtime E2E and Supavisor compatibility (G1/G2) remain unverified until credentials exist.
- Tooling quirk: `npx skills add` clone failed via default HTTP/2 with connection reset; shallow HTTP/1.1 clone + manual placement succeeded. `TudeOrangBiasa/design-skill` master contains package 2.1.1; npm `agent-design-skill@2.1.2` was installed manually as v2.1.2.
- `vite build` emits a chunk-size advisory for the initial single bundle (~570 kB); code-splitting is deferred until routes/features land.

## Next actions

1. Commit Phase 1 as `chore: establish full-stack project foundation`.
2. Owner creates the Supabase project and fills `.env` (see `docs/SUPABASE_SETUP.md`), then runs `npm run verify:realtime` to close G1 and G2.
3. Link a Vercel project and verify the single function on a preview deployment to close G4.
4. Begin Phase 2 per `docs/ROADMAP.md`.
