# Implementation Status

Last updated: 2026-12-23

## Current state

- **Phase 0 — Discovery, architecture, planning, tooling: Complete** (committed `584a42c`, pushed to `origin/main`).
- **Phase 1 — Full-stack project foundation: Implemented and committed locally (`d3dfb6a`); local gates green, hosted G1/G2/G3 pass, G4 blocked.**
  - `npm run verify:realtime`: **G1 Passed** (custom HS256 JWT accepted on hosted Supabase Realtime), **G2 Passed** (hosted Supabase transaction pooler), **G3 Passed** (local PostgreSQL 17.5 + shim); **G4 Blocked** (no Vercel preview URL). See gate table.
- **Phase 2 — Design system, app shell, and public/display shells: Implemented and verified locally (committed on `main`).**
  - `npm run lint` (0 errors, 6 advisory react-refresh warnings), `npm run test` (15 files / 138 tests), `npm run build` (index 591.55 kB / 180.67 kB gzip, lazy routes for `/login`, `/app`, `/display/:slug`), `npm run test:e2e` (5 Playwright smoke tests) pass on 2026-12-21.
  - Design scanners: Unmistakable `detect_slop.py` clean on `src` (0 findings after documented UNM-29 waivers) and P0/P1 clean on `.` (3 P2 SEO items deferred until a production domain exists); agent-design-skill detector 0 findings on `dist`; Hallmark `sloplint` has no UI defects (only the skill-specific CSS stamp FAIL and token-palette warnings waived because `DESIGN.md` pins those tokens). Manual viewport review at 1440×900, 390×844, and display empty/404 states passed with no horizontal overflow.
- **Phase 3 — Authentication, sessions, active clinic context, realtime identity: Implemented and verified locally (committed on `main`).**
  - `npm run lint` (0 errors, 2 advisory react-refresh warnings), `npm run test` (22 files / 185 tests), `npm run build` (shared chunk 593.47 kB / 181.31 kB gzip; lazy route chunks for all auth pages and app shell), `npm run test:e2e` (13 Playwright tests: 8 auth + 5 smoke) pass on 2026-12-23.
  - Advisory design scanners: Unmistakable `detect_slop.py src` 0 findings and repo root P0=0/P1=0 (3 P2 SEO items still deferred); agent-design-skill detector 0 findings on `dist`; Hallmark `sloplint src` only the previously documented CSS-stamp FAIL and `DESIGN.md`-pinned palette warnings. Manual viewport review at 1440x900 and 390x844 for login, forgot/reset password, invitation acceptance, overview, mobile sheet, and clinic switcher: no horizontal overflow and no page errors.
- **Phase 4 — Clinics, onboarding, staff, invitations, storage foundation, doctor availability, clinic switcher: Implemented and verified locally (committed on `main`).**
  - `npm run lint` (0 errors, 2 advisory react-refresh warnings), `npm run test` (26 files / 224 tests), `npm run build` (shared chunk 596.77 kB / 182.34 kB gzip; lazy route chunks for platform, staff, settings, and doctor pages), `npm run test:e2e` (17 Playwright tests: 8 auth + 4 Phase 4 + 5 smoke) pass on 2026-12-23.
  - Advisory design scanners: Unmistakable `detect_slop.py src` 0 findings after documented file-level UNM-29 waivers for `Field`-wrapped inputs, logo image dimensions fixed, em-dash copy fixed; agent-design-skill detector 0 findings on `dist`; Hallmark `sloplint src` only previously waived CSS-stamp/palette items plus `#ffffff` surface reflex; new dash/middle-dot findings fixed; `check_foundations.py` new oversized-file finding for `platform.routes.js` waived in ADR-031. Manual viewport review at 1440x900 and 390x844 for clinic overview, settings tabs, staff directory/dialog, doctor settings, platform clinic list/dialog, audit, and realtime: no horizontal overflow.
- Repository: `E:\opd`, branch `main`, remote `origin` = `https://github.com/sudin-tech/OPDFlow.git`; local Phase 1, Phase 2, Phase 3, and Phase 4 commits are not pushed yet.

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

## Phase 3 checklist

- [x] Server auth helpers: opaque 256-bit tokens with SHA-256 hashing (`server/lib/tokens.js`), development JSON outbox (`server/lib/outbox.js`), password-reset email builder (`server/lib/email.js`), append-only audit writer (`server/lib/audit.js`), and typed `409`/`410` error helpers (`server/lib/errors.js`).
- [x] Better Auth password reset: request endpoint returns a generic response for known and unknown emails, writes the reset link to the dev outbox, records `password_reset.requested` and `password_reset.completed` audit entries (IDs only), expires links after 30 minutes, is single-use, and revokes existing sessions on reset (`revokeSessionsOnPasswordReset: true`).
- [x] Invitation endpoints: `GET /api/invitations/:token` returns only sanitized preview fields (clinic display name/timezone, role, title, invited email, expiry) with a 60/min/IP rate limit; `POST /api/invitations/accept` (15/15min/IP) validates token state (`INVITATION_INVALID` 404; `INVITATION_REVOKED`/`INVITATION_ALREADY_ACCEPTED`/`INVITATION_EXPIRED` 410), allows `ACTIVE` and `ONBOARDING` clinics (`CLINIC_SUSPENDED`/`CLINIC_NOT_ACTIVE` 403), atomically creates a new user/credential account/membership/preference for new emails, links a matching signed-in user without a password, requires sign-in for an existing account email (`SIGN_IN_REQUIRED`), refuses mismatched sessions (`EMAIL_MISMATCH`), and claims invitations once with a conditional update inside the transaction.
- [x] Active clinic persistence: `POST /api/me/active-clinic` validates a strict `{ clinicId }` UUID body, verifies membership and clinic status server-side (`CLINIC_ACCESS_DENIED`/`MEMBERSHIP_INACTIVE`/`CLINIC_SUSPENDED`/`CLINIC_NOT_ACTIVE`), upserts `user_preferences.active_clinic_id`, and returns the resolved `/api/me` shape.
- [x] RBAC helpers and middleware: frozen capability-role matrix (`server/lib/rbac.js`) covering clinic capabilities and platform-only capabilities with no cross-grant between `SUPER_ADMIN` and clinic roles; `requireClinicContext(allowedRoles)`, `requirePermission(capability)`, and `requirePlatformAdmin` (`server/middleware/authorize.js`) attach `req.tenant`/`req.platform` after `assertClinicContext`/`assertPlatformAdmin` enforcement.
- [x] Client auth UI: shared centred 400px `AuthShell`; `/accept-invitation` (preview clinic/role/email/expiry, new-account or signed-in join flows, sign-out on email mismatch, invalid/expired/revoked/suspended/rate-limited states), `/forgot-password` (generic success message, dev outbox note, rate-limit wait text), `/reset-password` (token check, inline password/confirm validation, invalid-link retry path), and `/login` with forgot-password link, `next` safe redirect, `expired`/`reset`/`invited` banners, `Retry-After` wait messages, and real loading/error states.
- [x] Route guards and session expiry: `apiFetch` exposes `retryAfterSeconds` and emits `opdflow:unauthorized` on non-auth 401 responses; `useMe` refetches on window focus; `RequireSession` tracks an active-session marker, redirects to `/login?next=...&expired=1` when a previously active session expires, keeps the plain "Sign in to continue" state for fresh unauthenticated visits, and clears state on sign-out.
- [x] Clinic switching UI: `ClinicSwitcher` lists real memberships in a Radix dropdown when there is more than one, shows role/status and disables inactive/suspended/onboarding clinics with the reason, persists the selection through `POST /api/me/active-clinic`, shows pending and error states, updates/clears cached queries, and closes the mobile sheet. Overview shows a limited-access notice for suspended clinics or inactive memberships.
- [x] Realtime client foundation: `src/lib/supabase.js` lazy singleton using `createClient(url, publishableKey, { accessToken })` with no persisted Supabase session; the access token callback fetches `GET /api/realtime/token` and returns the short-lived JWT; Supabase Auth methods are disabled (identity remains Better Auth). Channel registry and subscriptions remain Phase 6.
- [x] Tests: unit (`tokens`, `rbac`, `navigation`, `supabase`), integration (`auth` password reset, `invitations`, `me-active-clinic`, `rbac` middleware), and Playwright E2E (`tests/e2e/auth.spec.js`: sign-in/wrong password/clinic switch/expiry/sign-out, forgot/reset via outbox, bad reset token, new invitee acceptance and sign-in, existing-user join without password, mismatched-email stop, inactive membership notice + token endpoint 403, invalid/missing invitation link).
- [x] E2E isolation: dedicated local database `opdflow_e2e` on `127.0.0.1:55432` with isolated API (3101) and Vite (5174) ports, deterministic fixtures, and `.tmp/outbox-e2e`; Playwright refuses to start against hosted Supabase or a developer server. All 13 E2E tests pass on 2026-12-23.
- [x] Design checks: scanners and manual 1440x900/390x844 viewport review completed (see current state and evidence log); no P0/P1 findings. Advisory `check_foundations.py` findings are recorded as waivers in ADR-029.
- [x] Commit Phase 3 (`feat(auth): ...`).

## Phase 4 checklist

- [x] Platform APIs (`server/modules/platform/platform.routes.js`): `SUPER_ADMIN` only, service-role Prisma with explicit metadata/aggregate selects and no patient/clinical/document/staff clinical reads; `GET/POST /api/platform/clinics` (create with default hours, `ONBOARDING`/`PROFILE`), `GET/PATCH /api/platform/clinics/:id` (metadata + onboarding step; `COMPLETE` activates and audits `clinic.activated`), `POST /api/platform/clinics/:id/invite-admin` (hashed 7-day token, outbox email, duplicate/suspended guards), `POST /api/platform/invitations/:id/resend`, `DELETE /api/platform/invitations/:id`, `POST /api/platform/clinics/:id/suspend` (`{ confirm: true, reason? }`), `POST /api/platform/clinics/:id/reactivate`, `GET /api/platform/metrics` (aggregate date-range max 366 days), `GET /api/platform/audit` (allowlisted actions), `GET /api/platform/realtime/status`, `POST /api/platform/realtime/drain` (6/min, 30s grace, 100-row batches, 7-day purge in 500-row batches). Platform audit allowlist and payload-safe platform/user events.
- [x] Platform console UI: `/platform` clinic list with onboarding/status badges, aggregate counts, create-clinic review dialog; `/platform/clinics/:id` profile/onboarding editor, invite-admin form and invitation table, suspend confirmation dialog explaining consequences and requiring typed clinic name, reactivate confirmation; `/platform/audit` filterable paginated audit; `/platform/realtime` count status + drain. Platform shell shares design tokens and has no clinic navigation or patient records.
- [x] Clinic settings APIs/UI: `GET/PATCH /api/clinic` (diff-based audit + signed logo URL), `POST /api/clinic/logo` + `POST /api/clinic/logo/complete` (image-only ≤512 KB, magic-byte verification, replace/delete old object, audit), `GET/PUT /api/clinic/hours`, departments (list/create/update/soft-deactivate), services (list/create/update with optional price), `GET /api/clinic/audit` (actor details resolved after commit); `/app/settings` tabbed UI for profile/logo, opening hours, departments, services, audit log.
- [x] Storage foundation (`server/lib/storage/`): one adapter interface with R2 S3-SDK presigning and local dev adapter; local signed URLs use AES-256-GCM sealed expiring tokens, reject traversal/symlinks, send `Content-Disposition: attachment` + `no-store`, derive content type from extension; local routes mounted only outside production; `STORAGE_DRIVER=local` rejected in production; `SUPABASE_URL` server env with `VITE_SUPABASE_URL` fallback; magic-byte validation constants and upload/download TTL constants.
- [x] Staff APIs/UI: `GET /api/staff` + counts, `GET /api/staff/invitations` + counts, invite/resend/revoke, `PATCH /api/staff/:membershipId` (role/title/status with last-admin guard, auto doctor profile on promotion), `DELETE /api/staff/:membershipId` (revoke with last-admin guard), outbox invitation email with clinic/role/title/inviter link, audit + user events; `/app/staff` directory and invitations tabs with invite/resend/revoke/edit/revoke-member dialogs and states. Invitation acceptance creates a doctor profile for `DOCTOR` invitations and emits `notification.created`.
- [x] Doctor profile/availability APIs/UI: `GET/PUT /api/doctor/profile` (CA requires doctorId, DR own only; fields specialty, registration number, consultation 5–240 minutes, accepting queue), `GET/POST/PATCH/DELETE /api/doctor/availability` (HH:mm validation, end > start, slot 5–240 default 15, overlap `AVAILABILITY_OVERLAP`, optional `expectedVersion` → 409, version increments, `doctor.availability.updated` event, audit); `/app/doctor` profile and availability blocks UI with add/edit/delete and conflict states.
- [x] Clinic switcher and realtime identity: switcher persists active clinic, removes all queries except `['me']`, resets the Supabase Realtime identity singleton (`resetRealtimeIdentity()`, epoch bump, channel removal, event), refetches `/api/me`; sign-out resets identity before clearing caches. Router routes `/app/staff`, `/app/settings`, `/app/doctor` (role-guarded), `/platform`, `/platform/clinics/:id`, `/platform/audit`, `/platform/realtime`.
- [x] Realtime publisher and payload updates: post-commit Broadcast REST publisher with timeout/retries and failure isolation, raw-insert event rows for restricted tenant roles, `doctor.availability.updated` added to allowlisted builder/snapshot/forbidden-key tests and `docs/REALTIME.md`; audit writes also use raw insert without `RETURNING` for restricted tenant roles. Event tests cover payload snapshots and forbidden keys.
- [x] Tests: integration `platform` (12), `clinic-settings` (8), `staff` (9), `doctor` (6); unit `supabase` identity reset; updated payload snapshot; E2E `tests/e2e/phase4.spec.js` (4 tests) covering platform onboarding/suspend/reactivate/audit, staff invite → doctor accepts → profile/availability → roster, settings profile/hours/audit, and clinic switch cache/role isolation; existing auth/smoke suites remain green.
- [x] Design checks and manual 1440x900/390x844 viewport review completed; scanner waivers recorded in ADR-031; no P0/P1 findings.
- [x] Commit Phase 4 on `main` (local only; not pushed).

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
- Phase 3 completes invitation-only sign-in, invitation acceptance, password reset through the development outbox, active-clinic switching, RBAC matrix/middleware, and client session-expiry handling.
- Phase 4 completes platform clinic onboarding/suspension/audit, clinic settings (profile, hours, departments, services, logo), staff/invitation lifecycle, doctor profile/availability, storage adapter foundation (R2 presigning + local dev adapter), and clinic switcher realtime identity reset. Document uploads/shares, lab workflow, and live channel registry/subscriptions remain later phases (Phase 6/8). R2 credentials/bucket are still unverified; local storage is used for development/tests. Email remains the development outbox only (invitation/reset links are written to JSON files).
- `platform.routes.js` is a single cohesive module of ~1164 lines; `check_foundations.py` flags it as oversized (waived in ADR-031) and it should be split only when a second platform feature grows it further.
- E2E uses a dedicated local database (`opdflow_e2e`) and local API/web ports; it does not exercise hosted Supabase Realtime. Local rate limiting remains in-memory (per instance).
- Unmistakable P2 SEO findings (canonical, og:image, JSON-LD) on `index.html` are deferred until a production domain exists; P0/P1 are clean. Hallmark `sloplint`'s CSS-stamp FAIL and default-Tailwind-palette warnings are waived because `DESIGN.md` owns tokens (including `#F8FAFC`/`#64748B`) and forbids skill-driven overwrites of `DESIGN.md`.

## Next actions

1. Link a Vercel project, deploy a preview, set `VERCEL_PREVIEW_URL`, and rerun `verify:realtime` to close G4.
2. Harden the hosted Supabase dashboard: disable unused Supabase Auth public sign-ups and review signing-key rotation/standby state.
3. Continue with Phase 5 per `docs/ROADMAP.md`: patient APIs/UI, appointments/slots/check-in, doctor availability/calendar wiring, seed demo data extension, tests, and commit.
4. Before deploying storage features, provision and verify the private R2 bucket/CORS and set R2 credentials; `STORAGE_DRIVER=local` is development-only and refused in production.
