# Changelog

All notable changes to OPDFlow are recorded here. The project follows phase-based releases during the academic build and Conventional Commits in git.

## [Unreleased]

### Changed
- Hosted Supabase compatibility: removed the `ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY` statement from pre-release migration `20261220090100_security_baseline` (hosted Supabase owns `realtime.messages` with `supabase_realtime_admin`, already enables RLS, and allows `postgres` only policy statements through `supautils`); local shim already enables RLS on its stand-in table.
- Added `certs/supabase-root-2021.crt` (pinned Supabase Root 2021 CA) and `vercel.json` `includeFiles: "certs/**"` so hosted pooler connections can use `sslmode=verify-full&sslrootcert=certs/supabase-root-2021.crt`.
- Added optional `SUPABASE_JWT_KID` (validated env variable) and `kid` protected-header support in `signRealtimeToken` and the `verify:realtime` script so tokens signed with an imported shared-secret HS256 signing key select the active Supabase key; `GET /api/realtime/token` includes the `kid`. Legacy JWT secrets continue without `kid`.
- Documented hosted Supabase session-pooler usage, migration ownership constraints, CA pinning, HS256 signing-key import/rotation (`kid`), and current G1–G4 status.

### Verification
- Hosted Supabase: migrations applied; G1 Passed (imported shared-secret HS256 key, `kid` header, allowed subscribe + server Broadcast + denials), G2 Passed, G3 Passed; G4 Blocked (no Vercel preview URL).
- `npm run verify:realtime` (hosted): 3 Passed, 1 Blocked, 0 Failed.
- `npm run lint`, `npm run test` (127 tests), `npm run build`, `npm run test:e2e` (2 smoke tests) pass after the `kid` support change (2026-12-21).

### Planned
- Phase 2 onward per `docs/ROADMAP.md`.

## [0.2.0-phase1] — 2026-12-21

### Added
- Full-stack foundation: Vite + React (JSX) + Tailwind CSS v4 token entry (`src/styles/app.css` from `DESIGN.md`), React Router, TanStack Query, ESLint flat config, Vitest, Playwright config; foundation health page and 404 page with loading/error/degraded/success states.
- Express API (`server/app.js`), local Node entry (`server/index.js`), single Vercel function (`api/[...path].js`), `vercel.json` rewrite.
- Server config/validation: Zod env parsing (`server/config/env.js`) with fail-fast production checks and placeholder-secret rejection; origin guard; CORS allowlist; request IDs/logging; typed `AppError` and central error handler; `GET /api/health`.
- Prisma schema covering clinics, memberships, invitations, staff/doctor profiles, availability, patients, appointments, queue entries/events/counters, consultations, prescriptions, lab orders, documents/shares, audit logs, realtime events, and Better Auth models.
- Three migrations: `20261220090000_init`; `20261220090100_security_baseline` (grants, RLS, `app.can_access_topic`, limited publication, exclusion constraint); `20261220090200_api_transaction_guard` (restrictive `app.api_transaction` guard, `SECURITY DEFINER` `app.claim_text`).
- Better Auth 1.7 with Prisma adapter, Argon2id via `hash-wasm`, email + password, sign-up disabled, database sessions, HttpOnly/SameSite=Lax cookies, UUID IDs, in-memory rate limits; `GET /api/me` with active-clinic resolution; `GET /api/realtime/token` minting 5-minute HS256 JWTs with rate limiting.
- `withTenant()` tenant transaction helper (`SET LOCAL ROLE authenticated`, transaction-local API flag and claims), non-PHI realtime envelope builders/catalogue and event validation.
- Labelled synthetic demo seed (`prisma/seed.js`) with production/non-local guards and `scripts/db-reset.js` local-only reset.
- Test suite: 12 files / 124 tests (unit, Supertest integration, database migrations/RLS/grants/constraints) and 2 Playwright E2E smoke tests; test DB env in `tests/setup.js`.
- `scripts/verify-realtime.js` (`npm run verify:realtime`) reporting G1–G4; local PG17 + `scripts/local-supabase-shim.sql` G3 harness.

### Changed
- Documented that tenant tables carry DML grants for `authenticated` guarded by restrictive `app.is_api_transaction()` RLS policies, rather than `SELECT`-only grants on the three publication tables (`docs/REALTIME.md`, `docs/DATABASE.md`, `docs/DATABASE_MIGRATIONS.md`, `docs/SECURITY.md`, `docs/TESTING.md`).
- Vite dev/preview host pinned to `127.0.0.1`; removed deprecated `test.poolOptions` for Vitest 4.

### Verification
- `npm run lint`, `npm run test`, `npm run build`, `npm run test:e2e` pass (2026-12-21).
- `npm run verify:realtime`: G3 Passed on local PostgreSQL 17.5 + shim; G1, G2, G4 Blocked on hosted Supabase/Vercel credentials (G4 local static checks passed).

## [0.1.0-phase0] — 2026-12-20

### Added
- Project architecture and contributor guide: `AGENTS.md`, `DESIGN.md`, `README.md`.
- Specification, architecture, realtime design of record, database design, database migration guide, Supabase setup, Vercel deployment, storage, API design, security, compliance notes, roadmap, decisions, testing strategy, implementation status, and changelog under `docs/`.
- `.env.example` documenting every environment variable and `.gitignore` protecting secrets, dependencies, build output, and local data.
- Phase 0 tooling:
  - Hallmark 2.0.0 installed globally under `~/.agents/skills/hallmark`.
  - Unmistakable 1.2.1 installed globally under `~/.agents/skills/unmistakable`.
  - agent-design-skill 2.1.2 installed globally under `~/.agents/skills/design-skill`.
  - Curated 12-brand subset of `VoltAgent/awesome-design-md` vendored under `docs/design-references/awesome-design-md/` with provenance in `docs/DESIGN_REFERENCES.md`.

### Decisions
- JavaScript-only stack with Vite/React, Express single Vercel function, Prisma ORM, Supabase PostgreSQL + Realtime, Better Auth, and Cloudflare R2.
- Supabase Realtime design: private channels, server-minted 5-minute HS256 JWT, RLS on `realtime.messages` via `app.can_access_topic`, limited Postgres Changes publication, allowlisted non-PHI payload envelope, transactional `realtime_events` + post-commit Broadcast REST publish, admin drain with no worker/cron.
- Full multi-clinic console in MVP with server-resolved active clinic and a Super Admin constrained to aggregate/metadata-only platform access.
- Design system fixed on teal palette, Inter + DM Sans, Flow Rail signature, light-first with dark display surface only; external design skills used as advisory floor/auditors with `DESIGN.md` authoritative.

### Security
- `.env` excluded from git; no secrets or credentials present in the repository.
- Compliance documentation explicitly avoids compliance/certification claims.
