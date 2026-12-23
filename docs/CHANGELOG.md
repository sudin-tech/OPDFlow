# Changelog

All notable changes to OPDFlow are recorded here. The project follows phase-based releases during the academic build and Conventional Commits in git.

## [Unreleased]

### Added
- Phase 4 clinics, onboarding, staff, invitations, storage foundation, and doctor availability:
  - Platform console APIs (`server/modules/platform/platform.routes.js`): `SUPER_ADMIN`-only service-role routes with metadata/aggregate selects only — clinic create with default hours (`ONBOARDING`/`PROFILE`), detail/patch onboarding steps (`COMPLETE` activates), invite clinic admin, resend/revoke platform invitations, suspend requiring `{ confirm: true }` and explaining consequences, reactivate, aggregate metrics (max 366 days), allowlisted platform audit, realtime status counts, and rate-limited drain (30s grace, 7-day purge, audited). Platform/user events and notifications contain no PHI.
  - Platform console UI (`/platform`, `/platform/clinics/:id`, `/platform/audit`, `/platform/realtime`): clinic list with aggregate counts, create-clinic review dialog, onboarding/profile editor, invite-admin form and invitation table, typed-confirmation suspend dialog and reactivate dialog, filterable paginated audit, and realtime queue counts + drain; shell shares tokens without clinic navigation or patient data.
  - Clinic settings APIs/UI (`/app/settings`): diff-audited profile update, opening-hours week replace, departments (list/create/update/soft-deactivate), services (list/create/update with optional price), paginated clinic audit with post-commit actor lookup, and logo upload via storage adapter (`POST /api/clinic/logo`, PUT bytes, `POST /api/clinic/logo/complete`) with image-only 512 KB limit, magic-byte verification, replacement cleanup, and signed `logoUrl`.
  - Storage adapter foundation (`server/lib/storage/`): shared constants/interface with R2 S3-SDK presigner and local dev adapter (AES-256-GCM sealed expiring tokens with `BETTER_AUTH_SECRET`, traversal/symlink refusal, attachment + `no-store` downloads, extension-derived content type); dev-only local upload/download routes mounted outside production; `STORAGE_DRIVER=local` refused in production; server env `SUPABASE_URL`; origin guard/security header updates.
  - Staff/invitation lifecycle APIs/UI (`/app/staff`): roster + counts, invitations + counts, invite/resend/revoke with outbox email, role/title/status changes, suspend/revoke member with last-admin protection (`LAST_CLINIC_ADMIN`), auto doctor profile creation on promotion/acceptance, audit and `membership.changed`/`notification.created` events; `invitedById` serializer avoids joining `auth_users` inside tenant transactions.
  - Doctor profile/availability APIs/UI (`/app/doctor`): own/clinic profile reads, doctor-only profile updates, availability CRUD with HH:mm validation, overlap rejection, version increments, optional `expectedVersion` conflict, audit, and `doctor.availability.updated` realtime event added to the allowlisted payload snapshot/forbidden-key tests and `docs/REALTIME.md`.
  - Post-commit Realtime publisher (`server/lib/realtime-publish.js`): Broadcast REST POST with server-only key, 2s timeout and 250/750 ms retries, publish metadata updates, failure isolation, test stub hook; `enqueueRealtimeEvent`/`nextEntityVersion` helpers; raw-insert event and audit rows for restricted tenant roles.
  - Client Realtime identity reset (`resetRealtimeIdentity()`, epoch, channel removal, reset event) wired into clinic switching and sign-out; clinic switch clears non-`me` query caches and refetches `/api/me`; new routes and role gates for staff/settings/doctor/platform.
  - Tests: integration `platform` (12), `clinic-settings` (8), `staff` (9), `doctor` (6); unit `supabase` Realtime identity reset; updated realtime payload snapshot/forbidden-key tests; Playwright `tests/e2e/phase4.spec.js` (4 tests) with platform admin fixture covering onboarding/suspension/audit, staff invite + doctor acceptance/profile/availability/roster, settings/audit, and clinic-switch cache/role isolation.
- Phase 3 authentication and active clinic context:
  - Server helpers for opaque tokens/hashing, development JSON outbox, password-reset email links, append-only audit writes, and `409`/`410` errors.
  - Better Auth password reset request/confirm with generic responses, 30-minute single-use links written to the dev outbox, audit IDs only, and session revocation on reset.
  - `GET /api/invitations/:token` sanitized invitation preview (rate limited 60/min/IP) and hardened `POST /api/invitations/accept` (token state errors, clinic status guards, atomic new-account creation, signed-in matching-email join without password, `SIGN_IN_REQUIRED`/`EMAIL_MISMATCH`, single-use claim).
  - `POST /api/me/active-clinic` server-verified active clinic persistence returning the resolved `/api/me` context.
  - Capability-based RBAC matrix (`server/lib/rbac.js`) and `requireClinicContext`/`requirePermission`/`requirePlatformAdmin` middleware (`server/middleware/authorize.js`) with clinic/platform separation.
  - Auth UI: shared `AuthShell`; `/accept-invitation` preview and new-account/existing-join/sign-out mismatch flows; `/forgot-password` generic success + dev outbox note; `/reset-password` token/validation/retry states; expanded `/login` with forgot link, `next` safe redirect, expired/reset/invited banners, and `Retry-After` wait messages.
  - Client session expiry: `apiFetch` `retryAfterSeconds` + `opdflow:unauthorized` event, focus refetch for `/api/me`, and `RequireSession` redirect to `/login?next=...&expired=1` for expired active sessions while keeping the fresh-visit "Sign in to continue" state.
  - Real clinic switcher dropdown for multi-clinic users with role/status, disabled reasons for unavailable clinics, pending/error states, cached query updates, and mobile sheet close; overview limited-access notice for suspended clinics/inactive memberships.
  - `src/lib/supabase.js` lazy Realtime client factory with `accessToken` callback fetching `GET /api/realtime/token` and Supabase Auth disabled.
  - Tests: unit `tokens`, `rbac`, `navigation`, `supabase`; integration `invitations`, `me-active-clinic`, `rbac`, extended `auth` reset tests; Playwright `tests/e2e/auth.spec.js` with dedicated local `opdflow_e2e` database, fixtures, outbox, and isolated ports.
- Phase 2 design system: Tailwind v4 `@theme` tokens from `DESIGN.md` (light/public and display palettes, Inter + DM Sans type scale, radii, overlay shadow), self-hosted Fontsource Inter (400/500/600/700) and DM Sans (600/700) latin + latin-ext, base focus-visible, selection, scrollbar, reduced-motion, and `overflow-x: clip` styles.
- Reusable Radix/shadcn-style UI primitives in `src/components/ui/`: Button, Input, Textarea, Label, Field, Select, Card, Badge, Dialog, Sheet, DropdownMenu, Tabs, Toast, Tooltip, Table, Pagination, Skeleton, Spinner, EmptyState, ErrorState, Avatar, PageHeader, FlowRail (accessible ordered list with status and diagram variants in light/display tones), TokenBadge/TokenNumber, and BrandMark.
- Public landing page (`/`) per `DESIGN.md` §8.1 with real copy, Flow Rail diagram, how-the-day-runs steps, capability list, honest academic-project note, and working sign-in CTA; custom 404 page; favicon and apple-touch-icon.
- Minimal working sign-in page (`/login`) using Better Auth `POST /api/auth/sign-in/email` with Zod validation, field/inline errors, pending state, and already-signed-in redirect; working sign-out from the clinic shell.
- Authenticated clinic shell (`/app`): skip link, desktop sidebar, sticky topbar with clinic clock and account menu, mobile navigation Sheet, `/api/me`-driven clinic context and memberships, honest empty state for unavailable modules, and `RequireSession` pending/401/error-retry states.
- Public waiting-room display shell (`/display/:clinicSlug`) on the dark display surface: clinic clock, Flow Rail stage, large tabular token numerals, current/upcoming lists, priority chips, empty/connecting/offline/reconnecting/404 states, 5-second polling, and no patient names.
- Public API `GET /api/public/display/:slug` (`server/modules/public/public.routes.js`, `server/lib/clinic-time.js`): 120/min/IP rate limit, ACTIVE clinics only, clinic-timezone day boundary, sanitized clinic/day/serverTime/current (up to 3 called or in-consultation)/upcoming (up to 5 waiting ordered by queue score), 400 malformed slug, 404 unknown or suspended clinic, no patient identifiers or relations.
- New tests: `tests/integration/public-display.test.js` (5), `tests/unit/clinic-time.test.js` (3), `tests/unit/format.test.js` (3); rewritten `tests/e2e/smoke.spec.js` (5 Playwright smoke tests covering landing, sign-in validation, shell redirect, display 404, app 404).

### Changed
- Phase 4: `server/middleware/origin-guard.js` and `server/app.js` mount the local storage routes before the JSON parser only outside production, with raw PUT special-cased for JSON Content-Type while preserving origin enforcement; `securityHeaders` sets `/api` `Cache-Control: no-store` and global `Cache-Control: no-store` for API responses plus strict `default-src 'none'; frame-ancestors 'none'` CSP on API responses.
- Phase 4: `writeAuditLog` and realtime event insertion use raw `INSERT` without `RETURNING` so restricted tenant roles can write append-only rows without select grants; actor details are resolved via service-role lookup after commit.
- Phase 4: `.env.example` documents server-only `SUPABASE_URL`; `docs/API.md`, `docs/STORAGE.md`, `docs/SECURITY.md`, `docs/REALTIME.md`, `docs/DECISIONS.md` (ADR-031), `docs/TESTING.md`, and `docs/IMPLEMENTATION_STATUS.md` updated.
- Phase 3: sign-out now uses the shared `auth-api.js` client and clears the session-active marker; `AppLayout` guards the cleared `/api/me` cache during sign-out; Playwright config runs against a dedicated local database and isolated ports instead of the developer `.env` targets.
- Lazy-loaded client routes for `/login`, `/accept-invitation`, `/forgot-password`, `/reset-password`, `/app`, and `/display/:clinicSlug`; font CSS limited to latin/latin-ext subsets; Toast and Tooltip providers now wrap only the authenticated app shell to keep public routes lighter.
- Hosted Supabase compatibility: removed the `ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY` statement from pre-release migration `20261220090100_security_baseline` (hosted Supabase owns `realtime.messages` with `supabase_realtime_admin`, already enables RLS, and allows `postgres` only policy statements through `supautils`); local shim already enables RLS on its stand-in table.
- Added `certs/supabase-root-2021.crt` (pinned Supabase Root 2021 CA) and `vercel.json` `includeFiles: "certs/**"` so hosted pooler connections can use `sslmode=verify-full&sslrootcert=certs/supabase-root-2021.crt`.
- Added optional `SUPABASE_JWT_KID` (validated env variable) and `kid` protected-header support in `signRealtimeToken` and the `verify:realtime` script so tokens signed with an imported shared-secret HS256 signing key select the active Supabase key; `GET /api/realtime/token` includes the `kid`. Legacy JWT secrets continue without `kid`.
- Documented hosted Supabase session-pooler usage, migration ownership constraints, CA pinning, HS256 signing-key import/rotation (`kid`), Phase 2 decisions (ADR-027/ADR-028), and current G1–G4 status.

### Verification
- Phase 4 (2026-12-23): `npm run lint` (0 errors, 2 advisory warnings), `npm run test` (26 files / 224 tests), `npm run build`, and `npm run test:e2e` (17 Playwright Chromium tests) pass. Manual viewport review at 1440x900 and 390x844 passed with no horizontal overflow; advisory scanners clean/waived per ADR-031. Hosted Supabase G1–G3 remain passed; G4 remains blocked (no Vercel preview URL). R2 credentials remain unverified; local storage used.
- Phase 3 (2026-12-23): `npm run lint` (0 errors, 2 advisory warnings), `npm run test` (22 files / 185 tests), `npm run build`, and `npm run test:e2e` (13 Playwright Chromium tests) pass. Manual viewport review at 1440x900 and 390x844 passed with no horizontal overflow or page errors; advisory scanners clean with documented waivers (ADR-029).
- Hosted Supabase: migrations applied; G1 Passed (imported shared-secret HS256 key, `kid` header, allowed subscribe + server Broadcast + denials), G2 Passed, G3 Passed; G4 Blocked (no Vercel preview URL).
- `npm run verify:realtime` (hosted): 3 Passed, 1 Blocked, 0 Failed.
- `npm run lint` (0 errors, 6 advisory react-refresh warnings), `npm run test` (15 files / 138 tests), `npm run build` (591.55 kB / 180.67 kB gzip shared chunk; lazy routes), `npm run test:e2e` (5 Playwright smoke tests) pass (2026-12-21).
- Advisory scanners: Unmistakable `detect_slop.py src` clean (with documented UNM-29 waivers) and P0/P1 clean on repo root (3 P2 SEO items deferred pending production domain); agent-design-skill detector 0 findings on `dist`; Hallmark `sloplint` UI checks clean with documented waivers for the CSS stamp and `DESIGN.md`-pinned palette tokens. Manual viewport review passed at 1440×900 and 390×844 with no horizontal overflow.

### Planned
- Phase 3 onward per `docs/ROADMAP.md`.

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
