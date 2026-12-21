# Implementation Status

Last updated: 2026-12-21

## Current state

- **Phase 0 — Discovery, architecture, planning, tooling: Complete** (committed `584a42c`, pushed to `origin/main`).
- **Phase 1 — Full-stack project foundation: Implemented and committed locally (`d3dfb6a`); local gates green, hosted G1/G2/G3 pass, G4 blocked.**
  - `npm run verify:realtime`: **G1 Passed** (custom HS256 JWT accepted on hosted Supabase Realtime), **G2 Passed** (hosted Supabase transaction pooler), **G3 Passed** (local PostgreSQL 17.5 + shim); **G4 Blocked** (no Vercel preview URL). See gate table.
- **Phase 2 — Design system, app shell, and public/display shells: Implemented and verified locally (committed on `main`).**
  - `npm run lint` (0 errors, 6 advisory react-refresh warnings), `npm run test` (15 files / 138 tests), `npm run build` (index 591.55 kB / 180.67 kB gzip, lazy routes for `/login`, `/app`, `/display/:slug`), `npm run test:e2e` (5 Playwright smoke tests) pass on 2026-12-21.
  - Design scanners: Unmistakable `detect_slop.py` clean on `src` (0 findings after documented UNM-29 waivers) and P0/P1 clean on `.` (3 P2 SEO items deferred until a production domain exists); agent-design-skill detector 0 findings on `dist`; Hallmark `sloplint` has no UI defects (only the skill-specific CSS stamp FAIL and token-palette warnings waived because `DESIGN.md` pins those tokens). Manual viewport review at 1440×900, 390×844, and display empty/404 states passed with no horizontal overflow.
- Repository: `E:\opd`, branch `main`, remote `origin` = `https://github.com/sudin-tech/OPDFlow.git`; local Phase 1 and Phase 2 commits are not pushed yet.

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

## Phase 2 checklist

- [x] `src/styles/app.css`: Tailwind v4 `@theme` tokens from `DESIGN.md` (light app/public palette, display palette, Inter/DM Sans type scale, 4/6/8/12 px radii, overlay shadow), base focus-visible, selection, scrollbar, reduced-motion, and `overflow-x: clip` rules.
- [x] Self-hosted fonts via `@fontsource/inter` (400/500/600/700) and `@fontsource/dm-sans` (600/700), latin + latin-ext subsets imported in `src/main.jsx`.
- [x] UI primitives in `src/components/ui/`: Button, Input, Textarea, Label, Field, Select, Card, Badge, Dialog, Sheet, DropdownMenu, Tabs, Toast, Tooltip, Table, Pagination, Skeleton, Spinner, EmptyState, ErrorState, Avatar, PageHeader, FlowRail (status + diagram variants, light + display tones), TokenBadge/TokenNumber, BrandMark.
- [x] App shell (`/app`): skip link, desktop sidebar, sticky topbar with clinic clock and account menu, mobile Sheet, `/api/me`-driven clinic context and memberships, honest empty state for queue/appointment modules, working sign-out via Better Auth, unavailable modules hidden; `RequireSession` handles pending, 401, and error/retry states.
- [x] Public landing (`/`) per `DESIGN.md` §8.1: real copy, Flow Rail diagram, how-the-day-runs steps, capability list, honest academic-project note, working sign-in CTA, footer; no fake metrics or proof.
- [x] Minimal working sign-in page (`/login`) with Zod validation, Better Auth email/password submission, inline/field errors, pending state, already-signed-in redirect; no dead forms.
- [x] Public waiting-room display (`/display/:clinicSlug`): dark display surface, live clinic clock, Flow Rail stage, large token numerals, current/upcoming lists, priority chips, empty state, connecting/offline/reconnecting states, 404 state, 5-second polling footer; never shows patient names.
- [x] Server `GET /api/public/display/:slug` in `server/modules/public/public.routes.js` with `server/lib/clinic-time.js`: public, 120/min/IP rate limit, active clinics only, sanitized clinic/time/current/upcoming fields, clinic-timezone day boundary, queue-score ordering for upcoming, 404 for unknown/suspended, 400 for invalid slug; mounted in `server/app.js`.
- [x] 404 page (`*`) with return-home link.
- [x] Route tree in `src/router.jsx`: static `/` and `*`, lazy `/login`, `/app` (+ overview index), `/display/:clinicSlug`; document titles on every page.
- [x] Tests: `tests/integration/public-display.test.js` (sanitized payload, empty lists, ordering/limits, invalid slug, unknown/suspended, 429 rate limit; no patient PII), `tests/unit/clinic-time.test.js`, `tests/unit/format.test.js`, and rewritten `tests/e2e/smoke.spec.js` covering health, landing → sign-in validation, unauthenticated shell redirect, display 404, and app 404.
- [x] Design checks: scanners run (see current state), manual viewport/screenshot review at 1440×900 and 390×844 for landing, sign-in, display, 404, and signed-in app shell plus mobile sheet; no horizontal overflow.
- [x] Commit Phase 2 (`feat(ui): ...`).

## Hosted Supabase connection work (2026-12-21)

- [x] Hosted project `vwhoduxbzlhfbxvdzyyq` connected through `aws-1-eu-west-1.pooler.supabase.com` (transaction pooler `:6543` for `DATABASE_URL`, session pooler `:5432` for `DIRECT_URL` because the direct `db.<ref>.supabase.co` host is IPv6-only and unreachable from this network).
- [x] TLS verification pinned to `certs/supabase-root-2021.crt` (`sslmode=verify-full&sslrootcert=...`); certificate is committed and included in the Vercel function bundle through `vercel.json` `includeFiles`.
- [x] All three migrations applied on hosted PostgreSQL 17.12 (`20261220090000_init`, `20261220090100_security_baseline`, `20261220090200_api_transaction_guard`). Hosted data is currently empty (0 clinics); no seed was run.
- [x] Removed `ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY` from `20261220090100_security_baseline`: hosted `realtime.messages` is owned by `supabase_realtime_admin`, already has RLS enabled, and rejects `ALTER TABLE` from `postgres` while allowing policy DDL via Supabase's `supautils`. Local shim already enables RLS when creating its stand-in table; local synthetic DBs had the migration checksum realigned to the corrected pre-release file.
- [x] G1: imported a project-owned shared-secret HS256 signing key in Supabase JWT signing keys, rotated to it, set `SUPABASE_JWT_SECRET` (secret) and `SUPABASE_JWT_KID` (key ID) in `.env`, added `kid` protected-header support to token signing and the verification script, and reran `npm run verify:realtime` — G1 Passed.
- [ ] Dashboard hardening: disable Supabase Auth public sign-ups (OPDFlow uses Better Auth) and confirm no legacy `anon`/`service_role` usage is required.

## Verification gates

| Gate | Requirement | Status | Evidence / blocker |
|---|---|---|---|
| **G1** | Custom HS256 JWT accepted by target Supabase Realtime (private channel subscribe + broadcast + denial checks) | **Passed** | Hosted run 2026-12-21 after importing and rotating to a shared-secret HS256 signing key: minted token protected header `alg HS256, kid 7a7c96f0-e0ad-483c-b609-4d1b41bd7826`; allowed private channel `SUBSCRIBED`; server Broadcast via REST delivered with matching nonce; unauthorized clinic topic denied; client Broadcast attempt not delivered. Project JWKS still lists only the ES256 key (symmetric key is not exposed there). |
| **G2** | Prisma interactive transaction through Supavisor pooler with `SET LOCAL ROLE authenticated` + local claims works reliably | **Passed** | Hosted run 2026-12-21 through `aws-1-eu-west-1.pooler.supabase.com:6543` with pinned Supabase Root 2021 CA: `withTenant()` transaction ran as `authenticated` with transaction-local claims and `app.api_transaction=true`; a second transaction was consistent; a post-transaction pooled query was clean (no role/flag leak); hosted `clinics` count matched expected empty seed state. |
| **G3** | Local migrations + RLS tests run with Docker Supabase stack or plain PostgreSQL 17 + `auth` shim | **Passed** | 2026-12-21 `verify:realtime` + `npm run test`: local PostgreSQL 17.5, test database `opdflow_test` with `scripts/local-supabase-shim.sql`; 3 migrations applied; roles `anon`/`authenticated`/`service_role` present; RLS enabled on all application tables and `realtime.messages`; publication contains exactly `appointments`, `queue_entries`, `doctor_availability`; `app.can_access_topic` (SECURITY DEFINER) and `app.is_api_transaction` present; realtime.messages select + presence-only insert policies verified; SET LOCAL ROLE + topic authorization + transaction guard probes pass. Docker daemon not running, so the plain-PG17 + shim path was used. |
| **G4** | Express + Prisma bundles and runs as single Vercel function (`api/[...path].js`) | **Blocked** (hosted) | No Vercel project/preview credentials or `VERCEL_PREVIEW_URL` configured. Local static checks pass (`api/[...path].js` only API function; `vercel.json` defines only that function and includes `certs/**`; handler delegates to `createApp()`; `npm run build` and `dist/index.html` produced). Hosted function execution unverified. |

No realtime feature may be declared working until G1 and G2 are Passed or an owner-approved fallback is documented in `docs/REALTIME.md`/`docs/DECISIONS.md`.

## Environment and credentials status

- `.env` local: present and gitignored, with hosted Supabase project URL, publishable key, secret key, Better Auth secret, pooler database URLs, pinned CA path, imported shared-secret HS256 key (`SUPABASE_JWT_SECRET`) and its active key ID (`SUPABASE_JWT_KID`). `.env.example` lists every variable.
- Hosted Supabase: project `vwhoduxbzlhfbxvdzyyq` connected and migrated; G1 and G2 passed. Realtime migrations applied; hosted data is empty.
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
- Hosted Supabase Realtime delivery is verified by G1 (allowed subscribe, server Broadcast delivery, denial checks); realtime user-facing flows and multi-browser E2E are verified in later phases.
- Hosted Vercel function execution (G4) remains unverified until a preview deployment is linked and `VERCEL_PREVIEW_URL` is set.
- Supabase project settings still need owner review in the dashboard (disable unused Supabase Auth sign-ups); the imported shared-secret HS256 key is the active signing key and rotation/standby keys should be reviewed before production.
- Tooling quirk: `npx skills add` clone failed via default HTTP/2 with connection reset; shallow HTTP/1.1 clone + manual placement succeeded. `TudeOrangBiasa/design-skill` master contains package 2.1.1; npm `agent-design-skill@2.1.2` was installed manually as v2.1.2.
- Phase 2 public display polls `GET /api/public/display/:slug` every 5 seconds in unauthenticated mode; the 120/min/IP limiter is the in-memory local limiter (per-instance on serverless), so hosted deployment needs platform/WAF rate limiting before relying on it. Live authenticated display via `clinic:{id}:display` is Phase 10.
- `vite build` still emits the 500 kB chunk-size advisory: the shared initial chunk is 591.55 kB (180.67 kB gzip) for React 19, React Router 8, TanStack Query, and base UI code; `/login`, `/app`, and `/display/:slug` are already lazy-loaded. Further vendor chunking is deferred until more routes report real measured need.
- Phase 2 sign-in is the minimal email/password form at `/login`; invitation acceptance, password reset, route guards beyond `/app`, and explicit auth rate-limit messaging are Phase 3.
- Unmistakable P2 SEO findings (canonical, og:image, JSON-LD) on `index.html` are deferred until a production domain exists; P0/P1 are clean. Hallmark `sloplint`'s CSS-stamp FAIL and default-Tailwind-palette warnings are waived because `DESIGN.md` owns tokens (including `#F8FAFC`/`#64748B`) and forbids skill-driven overwrites of `DESIGN.md`.

## Next actions

1. Link a Vercel project, deploy a preview, set `VERCEL_PREVIEW_URL`, and rerun `verify:realtime` to close G4.
2. Harden the hosted Supabase dashboard: disable unused Supabase Auth public sign-ups and review signing-key rotation/standby state.
3. Continue with Phase 3 per `docs/ROADMAP.md`: invitation acceptance, password reset (dev outbox links), active-clinic persistence, auth route guards, RBAC middleware/helpers, session/rate-limit error paths, auth integration + E2E tests.
