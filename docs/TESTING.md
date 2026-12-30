# Testing Strategy and Quality Gates

## 1. Test levels

| Level | Tool | Scope | Where |
|---|---|---|---|
| Unit | Vitest | Pure functions: queue score/ordering/aging/re-entry credit, allocation load/eligibility/tie-breaks, waiting estimate, forecast thresholds/math, Zod schemas, formatting, JWT claim builder, payload builders, client dedupe/version filters, storage key/token helpers | `tests/unit/**/*.test.js` (or colocated `.test.js`) |
| Client unit/component | Vitest + jsdom + React Testing Library | UI primitives, Flow Rail, forms, guards, empty/error/loading states, role-shaped views | `tests/unit/client/**` |
| API integration | Vitest + Supertest + real Postgres | Express routes with auth cookies, RBAC matrix, tenant scoping, invitations, queue transactions, publish failure independence, storage adapter (local), analytics math | `tests/integration/**` |
| Database | Vitest + Postgres | Migrations from scratch, RLS policies, grants, `withTenant`, exclusion constraint, atomic counters, publication contents | `tests/integration/db/**` |
| End-to-end | Playwright (Chromium; webkit/firefox optional) | Real browser against the built production bundle (`vite preview`) + API + local Postgres (+ local storage; hosted Supabase only for realtime E2E): complete user journeys, multi-context realtime, cross-clinic isolation, suspension | `tests/e2e/**` |

Tests use synthetic data created through APIs/UI/factories. No fabricated metrics in fixtures for display tests: analytics tests compute expected values from the records they insert. Demo seed data is deterministic, labelled, and independent from tests where practical.

## 2. Commands

From `AGENTS.md` (defined in Phase 1):

| Command | Purpose |
|---|---|
| `npm run lint` | ESLint across app, server, tests, config |
| `npm run test` | Vitest unit + integration (uses test DB env) |
| `npm run test:watch` | Watch mode |
| `npm run test:e2e` | Playwright against built/dev app |
| `npm run build` | Vite production build |
| `npm run verify:realtime` | Print gate status G1–G4 with evidence summary |
| `npm run check` | lint + test + build |

Test database env uses a separate local database (default `opdflow_test` on `127.0.0.1:55432`, overridable via `TEST_DATABASE_URL`) and never the hosted production project. `.env.test` is gitignored; `.env.test.example` documents names. `tests/setup.js` points `DATABASE_URL`/`DIRECT_URL` at the test database.

Playwright E2E uses its own local database `opdflow_e2e` on `127.0.0.1:55432` and isolated local ports (API 3101, production preview 5174) started by `tests/e2e/start-api.js` and the `playwright.config.js` web servers; the web server runs `npm run preview:web` (Vite preview of `dist/`) to avoid cold-route development transform stalls. The starter refuses non-local database hosts, migrates the local DB, resets it, seeds deterministic synthetic fixtures (`.tmp/e2e-fixtures.json`), and clears `.tmp/outbox-e2e`; the browser never uses hosted Supabase or a running developer server. `E2E_BASE_URL` can point tests at an already-running isolated environment when explicitly configured.

## 3. Database test harness (Gate G3)

- **Option A (preferred when Docker runs):** Supabase CLI local stack (`supabase start`) providing Postgres, `auth.jwt()`, Realtime schema, and local Realtime for some tests.
- **Option B (currently used, Gate G3 Passed):** Local PostgreSQL 17 cluster on `127.0.0.1:55432` initialized with the test-only bootstrap shim `scripts/local-supabase-shim.sql`:
  - roles `anon`, `authenticated`, `service_role`,
  - `auth` schema with `auth.jwt()` reading the transaction-local `request.jwt.claims`,
  - minimal `realtime` schema (`realtime.messages` stub and `realtime.topic()`) for policy tests,
  - `scripts/setup-local-db.js [database]` creates the database, applies the shim, then runs `prisma migrate deploy` via `DIRECT_URL`.
- Document which harness was used per run. Hosted Supabase is still required to verify Realtime delivery/E2E (Gate G1). Docker daemon was not running during Phase 1, so Option B was used (`npm run db:local:setup`, `npm run db:local:setup:test`).

## 4. Required test coverage by area

### Queue and allocation (Phase 6)
- Score = base + min(wait, 120), bases 240/120/0 at exact boundaries (0, 120, 121, daylight/timezone changes); ties by original waiting time then UUID; priority change affects order only after persisted.
- Skip preserves predecessor and re-entry creates linked new entry with wait credit computed from actual timestamps; duplicate active entries prevented; cancel/re-call transitions invalid from wrong state; concurrent call attempts with `expectedVersion` yield one winner and 409 for the loser.
- Token counter concurrency: N parallel queue creations produce N unique sequential tokens without gaps being reused; separate clinics/day boundaries independent; clinic timezone controls `counter_date`.
- Allocation: eligibility excludes inactive/not-accepting/unavailable/wrong service; load formula tested with `waiting`, `inConsultation`, `upcomingAppointmentsNextHour`; tie-break tested; explanation JSONB contains inputs/weights; manual override requires reason and records method MANUAL; no eligible doctor leaves entry waiting with no fake allocation.
- Waiting estimate returns insufficient-data response with fewer than one completed consultation, and median-based range otherwise.

### Auth and security (Phases 1, 3, 4)
- Sign-in sets cookie with HttpOnly/Secure(outside localhost)/SameSite=Lax; bad credentials uniform error; disabled sign-up; rate limit returns 429.
- Invitation token hashed at rest, expiry, single use, revoke; acceptance creates membership and cannot invite/set SUPER_ADMIN via clinic route.
- Origin check rejects mismatched/missing Origin on unsafe methods; CORS allows only configured origin.
- RBAC matrix: for every route group, allowed roles succeed and disallowed roles get 403 (or 404 for hidden resources); tests generated from shared expectation table to avoid drift.
- Cross-clinic IDOR: clinic B user with IDs from clinic A gets 404/denial for patients, appointments, queue entries, consultations, documents, shares, staff, audit.
- Active clinic switch rejects non-membership and suspended clinics; old-clinic caches not reused in client tests.
- Suspension: suspended clinic blocks API, token endpoint refuses mint; reactivation restores; platform routes: `SUPER_ADMIN` cannot access clinic patient/clinical routes; non-SA cannot access platform routes.
- Client bundle check: no server-only env values (`SUPABASE_SECRET_KEY`, `SUPABASE_JWT_SECRET`, `BETTER_AUTH_SECRET`, R2 secret, `DATABASE_URL`) appear in built client assets.

### Database and RLS (Phase 1+)
- `prisma migrate deploy` on empty database succeeds; re-running creates no drift; required extensions/tables exist.
- Grants and API guard: `anon`/`authenticated` have no table privileges except intentional grants; tenant-table grants are inert without the `app.api_transaction` flag enforced by restrictive `*_api_transaction_guard` policies; `app.is_api_transaction()` is false outside `withTenant`; the three publication tables remain `SELECT`-readable for Realtime RLS evaluation while writes require the flag; `app.can_access_topic` rejects malformed/absent claims; auth tables, `user_preferences`, `notifications`, `document_share_accesses`, and service-only tables are inaccessible to `anon`/`authenticated`.
- Policies: authenticated role with clinic A claims sees only clinic A rows; different role denied per matrix; forged/absent claims see nothing; cross-clinic update/insert denied; `app.can_access_topic` table tests for allowed/denied/malformed inputs; `realtime.messages` insert denied except presence; client broadcast denied.
- `withTenant`: inside transaction role is `authenticated` and claims set; after commit/rollback a fresh pooled connection is not contaminated.
- Exclusion constraint rejects overlapping active appointments for the same doctor; allows adjacent slots, other doctors, cancelled status.
- Publication contains exactly three tables.

### Realtime (Phases 1, 6+)
- Token claims: exact set, UUID sub, `role`/`aud` `authenticated`, 300s TTL, `doctor_id` only for doctors, platform token null clinic.
- Payload snapshot per event type + recursive forbidden-key check + envelope key-set assertion (see `docs/REALTIME.md` §4.3).
- Transaction: business change and event row commit together; rollback leaves neither; publish failure marks attempts/error but HTTP response still 2xx; drain republishes only unpublished rows beyond grace window and purges >7 days; drain forbidden to non-SA.
- Client helpers: dedupe by ID; ignore lower entity version; invalidation on `SUBSCRIBED`; channel count cap three; teardown removes subscriptions/callbacks; status transitions.

### Storage foundation and logo upload (Phase 4) / Storage and shares (Phase 8)
- As listed in `docs/STORAGE.md` §10. Phase 4 covers the storage adapter interface (R2 presigning + local dev adapter), local-only signed upload/download routes (production 404, traversal/symlink refusal, encrypted expiring tokens), and clinic logo upload/complete/download/replace with magic-byte and size checks and no storage keys in responses/audit/realtime. Document upload/share endpoints remain Phase 8.

### Analytics and forecast (Phase 9)
- Aggregates over known inserted dataset: counts, medians/percentiles, completion/no-show rates, doctor load inputs, date-range boundaries in `Asia/Kathmandu`; empty range returns zeros/empty with sampleSize 0.
- Forecast unavailable <14 daily observations; returns labelled projection at ≥14 with deterministic expected coefficients on synthetic series; Holt/SES selection rule tested.

### Browser E2E (phases where flows land; full suite Phase 11)
- Login/logout, invite acceptance, clinic switcher, settings/staff CRUD.
- Patient create/search, appointment book/reschedule/cancel, check-in, double-booking conflict shown.
- Walk-in/queue ordering with priority/aging, call/skip/re-enter credit, start/complete, manual override dialog reason, conflict refresh.
- Consultation notes/vitals/prescription save and reload; role denial for receptionist/lab tech on clinical routes.
- Document upload (local adapter), download URL, share link open/expire/revoke; lab order status flow.
- Analytics reflecting real actions in same test; insufficient-data states on fresh clinic.
- Super Admin create clinic, invite admin, suspend (access denied in separate context), reactivate; platform cannot open patient routes.
- Realtime (hosted G1): two browser contexts see queue update live; fallback polling test by disabling realtime; display shows tokens but no names.

## 5. Design and accessibility checks

External skills are advisory validators; `DESIGN.md` wins. Never run commands that overwrite root `DESIGN.md`.

- Hallmark floor rules; `sloplint` against built public UI when `puppeteer-core`/Chrome available.
- Unmistakable: `python3 scripts/detect_slop.py <target>` (and `--json`), `python3 scripts/check_foundations.py <root>` where applicable. Python 3.12 is available on the development machine.
- agent-design-skill: `node scripts/detector.mjs <target>` (v2.1.2 installed at `~/.agents/skills/design-skill`).
- Manual viewport review for each UI phase: 1440×900, 1280×800, 390×844; display at 1920×1080 and 1280×720. Keyboard pass for dialogs/menus/forms/queue actions. Contrast check on semantic tints and muted copy.
- Record findings and waivers (with reason, e.g., Inter pinned by `DESIGN.md`) in the phase report/`docs/DECISIONS.md` if structural.

## 6. Realtime verification gates

Commands and procedure in `docs/REALTIME.md` §11 and `npm run verify:realtime`. The gate table in `docs/IMPLEMENTATION_STATUS.md` is the single status record. A gate can be `Blocked` (credentials/harness not available), which is not a pass; realtime features cannot be declared working until G1/G2 are Passed or a documented fallback is approved.

## 7. CI and local gate order

1. `npm run lint`
2. `npm run test` (unit + integration against local test DB; migrations applied fresh)
3. `npm run build`
4. `npm run test:e2e` (for UI phases; requires browsers installed)

Tests must not be skipped, loosened, or deleted to get green. When a failure is environmental (missing Docker, no hosted credentials), record it as Blocked with the exact failing check and continue with what can be verified; do not simulate a pass.

## 8. Current evidence log

| Date | Phase | Check | Result | Notes |
|---|---|---|---|---|
| 2026-12-20 | 0 | Documentation consistency review | Passed | Docs set authored; no app code to lint/test/build yet |
| 2026-12-20 | 0 | Design skills installed | Passed | Hallmark 2.0.0 (commit 04977e15f3dfd6ee4b74c887dac3eb52665d6c92), Unmistakable 1.2.1 (commit c65eddbd81bc7611fcc1fbe555d81769d9fd69bb), agent-design-skill 2.1.2 npm tarball; verified SKILL.md present |
| 2026-12-20 | 0 | awesome-design-md vendored | Passed | 12 brand folders + LICENSE from commit f263c872e7ca1d41581cfee762df0017ce9018cc (~0.36 MB) |
| 2026-12-21 | 1 | `npm run lint` | Passed | ESLint clean across app, server, scripts, tests, config |
| 2026-12-21 | 1 | `npm run test` | Passed | 12 files, 124 tests (unit + Supertest integration + migrations/RLS/constraints against local PG17 + test shim). Fixed one malformed test expression (`env.test.js` wrapped `.STORAGE_DRIVER` in an arrow function) and removed deprecated `test.poolOptions`. |
| 2026-12-21 | 1 | `npm run build` | Passed | Vite 8 production build (dist ~570 kB JS / 17 kB CSS; chunk-size advisory only). Client bundle contains no server secrets. |
| 2026-12-21 | 1 | `npm run test:e2e` | Passed | 2 Playwright Chromium smoke tests (health + foundation/404); pinned Vite `host: 127.0.0.1` to match Playwright; installed matching Chromium build. |
| 2026-12-21 | 1 | `npm run verify:realtime` | Passed (G3) / Blocked (G1, G2, G4) | G3 Passed on local PostgreSQL 17.5 + test shim (3 migrations, RLS, publication, topic authorization, transaction guard). G1/G2/G4 Blocked: no hosted Supabase/Vercel credentials; G4 local static single-function checks passed. Docker daemon not running. |
| 2026-12-21 | 1 | Hosted Supabase migrations | Passed | Connected hosted project `vwhoduxbzlhfbxvdzyyq` via `aws-1-eu-west-1.pooler.supabase.com` (session pooler `:5432` for `DIRECT_URL`; direct host unreachable IPv6-only) with `sslmode=verify-full&sslrootcert=certs/supabase-root-2021.crt`. All 3 migrations applied on PostgreSQL 17.12. First `security_baseline` attempt rolled back because hosted `realtime.messages` is owned by `supabase_realtime_admin` and cannot be altered; corrected pre-release migration to omit `ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY`, resolved rolled-back migration, redeployed. Hosted data empty (0 clinics); no seed run. |
| 2026-12-21 | 1 | `npm run verify:realtime` (hosted) | G2/G3 Passed; G1 Failed; G4 Blocked | G2: `withTenant()` through hosted Supabase transaction pooler set local `authenticated` role/claims/API flag, second transaction consistent, pooled connection clean after transaction. G3 passed on local PG17.5 + shim. G1 Failed: `Allowed private channel was not accepted with the minted HS256 token`; project JWKS exposes only ES256 (P-256) and `.env` `SUPABASE_JWT_SECRET` is not a valid shared secret. G4 Blocked: no Vercel preview URL. |
| 2026-12-21 | 1 | `npm run lint` / `npm run test` / `npm run build` / `npm run test:e2e` (after migration correction + CA bundle) | Passed | ESLint clean; 124 tests / 12 files pass; Vite production build passes; 2 Playwright Chromium smoke tests pass. |
| 2026-12-21 | 1 | `npm run verify:realtime` (hosted, after HS256 signing-key import/rotation) | G1/G2/G3 Passed; G4 Blocked | G1: imported shared-secret HS256 key active; minted token `alg HS256`, `kid 7a7c96f0-e0ad-483c-b609-4d1b41bd7826`; allowed private channel `SUBSCRIBED`; server Broadcast delivered with matching nonce; unauthorized topic denied; client Broadcast not delivered. G2: hosted transaction pooler `withTenant()` checks passed. G3: local PG17.5 + shim checks passed. G4 Blocked: no Vercel preview URL. |
| 2026-12-21 | 1 | `npm run lint` / `npm run test` / `npm run build` / `npm run test:e2e` (after `SUPABASE_JWT_KID` + `kid` header support) | Passed | ESLint clean; 127 tests / 12 files pass (including `kid` header and env parsing tests); Vite production build passes; 2 Playwright Chromium smoke tests pass. |
| 2026-12-21 | 2 | `npm run lint` | Passed | 0 errors, 6 advisory `react-refresh/only-export-components` warnings (Button `buttonClassName`, Toast `useToast`, router lazy component consts). |
| 2026-12-21 | 2 | `npm run test` | Passed | 15 files / 138 tests pass. New: `public-display.test.js` (5 tests: sanitized payload, empty lists, suspended/unknown 404, malformed slug 400, 120/min rate limit 429), `clinic-time.test.js` (3 tests), `format.test.js` (3 tests). |
| 2026-12-21 | 2 | `npm run build` | Passed | Vite 8 production build; lazy route chunks for SignInPage, AppLayout, OverviewPage, DisplayPage; shared initial chunk 591.55 kB (180.67 kB gzip); chunk-size advisory remains (documented). |
| 2026-12-21 | 2 | `npm run test:e2e` | Passed | 5 Playwright Chromium smoke tests: health, landing Flow Rail + sign-in route + validation, unauthenticated clinic shell redirect, waiting-room display 404 dark surface, app 404. |
| 2026-12-21 | 2 | Manual viewport + visual review | Passed | Chromium screenshots reviewed at 1440×900 and 390×844 for landing, sign-in, waiting-room display (empty state), display 404, 404 page, signed-in clinic overview, and mobile navigation sheet; no horizontal overflow (`scrollWidth === innerWidth`) at any checked viewport; display checked at 1440×900 and 390×844. |
| 2026-12-21 | 2 | Advisory design scanners | Passed with documented waivers | Unmistakable `detect_slop.py src --report-unused-ignores`: 0 findings (3 UNM-29 waivers because `Field`/`Label` associate inputs via `htmlFor`/`id` inside the wrapper components); `detect_slop.py .`: P0=0, P1=0, 3 P2 SEO items deferred until a production domain exists. agent-design-skill `detector.mjs dist`: 0 findings. Hallmark `sloplint src --genre modern-minimal --scope app`: 1 skill-specific stamp FAIL waived (root `DESIGN.md` is canonical and must not be replaced), 2 palette warnings waived (`#F8FAFC`/`#64748B` pinned by `DESIGN.md` §3.1), 1 non-interactive Avatar `:active` REFLEX not applicable, 2 prose ellipsis warnings fixed to `…`. |

| 2026-12-23 | 3 | `npm run lint` | Passed | 0 errors, 2 advisory `react-refresh/only-export-components` warnings (`Button`, `Toast`). |
| 2026-12-23 | 3 | `npm run test` | Passed | 22 files / 185 tests pass. New Phase 3 coverage: unit `tokens`, `rbac`, `navigation` (safe `next` redirect + wait text), `supabase` (token fetch + lazy client); integration `invitations` (preview sanitization, new-account accept, existing-account link, email mismatch, single-use, expired/revoked/used/suspended, rate limits), `me-active-clinic` (membership/status guards + persistence), `rbac` middleware matrix, and extended `auth` (password reset request generic response, outbox link, single-use/expiry/revocation, audit metadata without tokens, origin checks). |
| 2026-12-23 | 3 | `npm run build` | Passed | Vite 8 production build; lazy chunks for SignIn/AcceptInvitation/ForgotPassword/ResetPassword/AppLayout; shared chunk 593.47 kB (181.31 kB gzip); chunk-size advisory remains documented. |
| 2026-12-23 | 3 | `npm run test:e2e` | Passed | 13 Playwright Chromium tests (8 `auth.spec.js` + 5 `smoke.spec.js`) against dedicated local `opdflow_e2e` DB: sign-in/wrong password, clinic switch persisted across reload, session expiry redirect, sign-out, forgot/reset password via dev outbox, bad reset token, invitation preview/new-account acceptance, signed-in second-clinic join, mismatched-email stop, inactive-membership notice + realtime token 403, invalid invitations, and existing smoke routes. |
| 2026-12-23 | 3 | Manual viewport + visual review | Passed | Chromium checks at 1440x900 and 390x844 for `/login`, `/forgot-password`, `/reset-password`, `/accept-invitation`, signed-in overview, mobile navigation sheet, and open clinic switcher menu: no horizontal overflow (`scrollWidth === innerWidth`), auth card widths 368px desktop / 358px mobile (<= 400px), switcher menu contained in the mobile viewport, no page errors. |
| 2026-12-23 | 3 | Advisory design scanners | Passed with documented waivers | Unmistakable `detect_slop.py src --report-unused-ignores`: 0 findings across 41 files; repo root P0=0, P1=0, 3 P2 SEO items deferred until a production domain exists. agent-design-skill `detector.mjs dist`: 0 findings. Hallmark `sloplint src --genre modern-minimal --scope app`: only the skill-specific CSS-stamp FAIL and `DESIGN.md`-pinned `#f8fafc`/`#64748b` palette warnings remain (waived in ADR-027/ADR-029); new long-label warning fixed and clinic-switcher `:active` reflex fixed. `check_foundations.py` findings waived in ADR-029 (untracked `.env`, generated Prisma artifacts, deferred production-domain SEO/legal/CI items). |
| 2026-12-23 | 4 | `npm run lint` | Passed | 0 errors, 2 advisory `react-refresh/only-export-components` warnings (`Button`, `Toast`). |
| 2026-12-23 | 4 | `npm run test` | Passed | 26 files / 224 tests pass. New Phase 4 coverage: integration `platform` (12 tests: platform role guards, clinic create/onboarding/activation, invite/resend/revoke admin, suspend confirmation/access blocking, reactivate, aggregate metrics/audit, realtime status/drain without payloads, platform event/notification payloads), `clinic-settings` (8 tests: profile diff/audit, hours, departments/services, logo upload/complete/signed download/replace/magic bytes, clinic audit), `staff` (9 tests: roster counts, invitation lifecycle/resend/revoke/outbox tokens, last-admin protection, membership role/title/status changes, doctor profile auto-create, suspension events), `doctor` (6 tests: own/clinic profile reads, profile update, availability CRUD/overlap/version conflict/events); unit `supabase` extended with Realtime identity reset and epoch; updated payload snapshot/forbidden-key tests for `doctor.availability.updated`. |
| 2026-12-23 | 4 | `npm run build` | Passed | Vite 8 production build; lazy chunks for PlatformLayout/PlatformClinics/PlatformClinicDetail/PlatformAudit/PlatformRealtime/StaffPage/SettingsPage/DoctorPage; shared chunk 596.77 kB (182.34 kB gzip); existing chunk-size advisory remains documented. |
| 2026-12-23 | 4 | `npm run test:e2e` | Passed | 17 Playwright Chromium tests (8 `auth.spec.js`, 4 `phase4.spec.js`, 5 `smoke.spec.js`) on the dedicated local `opdflow_e2e` DB: Phase 4 flows cover platform clinic create → onboarding → invite admin → suspend with typed confirmation → reactivate → audit; clinic admin invites doctor → doctor accepts via outbox link and updates profile/availability → roster reflects it; clinic profile + hours save and clinic audit; clinic switch clears clinic-scoped staff data and re-evaluates role gates. |
| 2026-12-23 | 4 | Manual viewport + visual review | Passed | Chromium checks at 1440x900 and 390x844 for clinic overview, settings tabs, staff directory + invite dialog, doctor settings, platform clinic list + create dialog, platform audit, and platform realtime: no horizontal overflow (`scrollWidth === innerWidth`); screenshots reviewed for mobile stacked lists and desktop layout. |
| 2026-12-23 | 4 | Advisory design scanners | Passed with documented waivers | Unmistakable `detect_slop.py src --json`: 0 findings after file-level UNM-29 waivers for the shared `Field` wrapper (label association is rendered through `Field` htmlFor/id) and fixes for UNM-24 logo dimensions and UNM-11 em-dashes. agent-design-skill `detector.mjs dist`: 0 findings. Hallmark `sloplint src --scope app`: only the previously waived CSS-stamp FAIL, `#ffffff` surface reflex, and `DESIGN.md`-pinned `#f8fafc`/`#64748b` warnings remain; new dash/middle-dot copy findings were fixed. `check_foundations.py` retains deferred production-domain/legal/CI findings (ADR-029) and flags `platform.routes.js` size (waived in ADR-031: single cohesive platform module pending later split). |
| 2026-12-24/25 | 5 | `npm run lint` | Passed | 0 errors, 2 advisory `react-refresh/only-export-components` warnings (`Button`, `Toast`). |
| 2026-12-24/25 | 5 | `npm run test` | Passed | 28 files / 234 tests pass. New Phase 5 coverage: `tests/integration/patients.test.js` (4 tests: atomic per-clinic codes/search/pagination, idempotency replay/mismatch/validation, version conflicts/role permissions, role-shaped detail/timeline/doctor panel/cross-clinic) and `tests/integration/appointments.test.js` (6 tests: doctors/slots, booking/idempotency/double-booking/DB exclusion, validation/permissions/cross-clinic/off-grid/partial overlaps, list scoping/reschedule/reassign/transitions/doctor limits, cancel reason/slot freeing, atomic check-in/idempotency/publish-failure isolation); `tests/integration/db/migrations.test.js` updated for 4 migrations. |
| 2026-12-24/25 | 5 | `npm run build` | Passed | Vite 8 production build; lazy chunks for `PatientsPage`, `PatientDetailPage`, and `AppointmentsPage`; shared chunk 598.40 kB (182.91 kB gzip); chunk-size advisory remains documented. |
| 2026-12-24/25 | 5 | `npm run test:e2e` | Passed | 21 Playwright Chromium tests (8 `auth.spec.js`, 5 `smoke.spec.js`, 4 `phase4.spec.js`, 4 `phase5.spec.js`) on the dedicated local `opdflow_e2e` DB. Phase 5 flows: clinic admin registers/searches/edits patient and sees empty timeline; receptionist registers without allergy fields, books, reschedules, and cancels; staff books then checks in once with token shown in calendar and patient timeline; doctor sees only panel patients, has allergy-only edit, and confirms/no-shows own appointment. |
| 2026-12-24/25 | 5 | Manual viewport + visual review | Passed | Chromium checks at 1440x900 and 390x844 for `/app/patients`, `/app/patients/:id`, `/app/appointments` (day and week, populated and empty), booking dialog, and check-in state: no horizontal overflow (`scrollWidth <= innerWidth`), table-to-stacked-card mobile layout, dialogs contained in viewport with scroll, no page errors. Screenshots reviewed under `.tmp/viewport-review/` (gitignored). |
| 2026-12-24/25 | 5 | Advisory design scanners | Passed with documented waivers | Unmistakable `detect_slop.py src --report-unused-ignores`: 0 findings across 72 files (removed stale inline UNM-29 waivers; added one targeted inline waiver for the `ToolbarLabel` date input on `AppointmentsPage.jsx`); repo root P0=0/P1=0, P2 SEO deferred. agent-design-skill `detector.mjs dist`: 0 findings. Hallmark `sloplint src --scope app`: previously waived CSS-stamp FAIL, `#ffffff` surface reflex, and `#f8fafc`/`#64748b` palette warnings remain; check70 on `BookingDialog.jsx` waived as false positive because the success toast fires only from `useMutation` `onSuccess` while the real `POST /api/appointments` call lives in the imported `bookAppointment()` API helper. `check_foundations.py` flags `appointments.routes.js` (~1560 lines) as oversized (waived ADR-032) plus previously deferred `.env` scan, generated Prisma artifacts, and production-domain/legal/CI items (ADR-029/031). |

| 2026-12-27 | 6 | `npm run lint` | Passed | 0 errors, 2 advisory `react-refresh/only-export-components` warnings (`Button`, `Toast`). |
| 2026-12-27 | 6 | `npm run test` | Passed | 33 files / 284 tests pass. New Phase 6 coverage: unit `queue-engine` (10: score/aging/carry credit/future wait/explanation/ordering/tie-breaks/transitions/re-entry limit), `queue-allocation` (11: load weights/missing counts/availability window/weekday/multiple blocks/eligibility reasons/no-now/active capacity/selection tie-breaks/no-eligible summary/AUTO, NO_ELIGIBLE and MANUAL explanations), `queue-estimate` (6: median/filtering+window/insufficient history/clinic fallback/service basis/doctor basis/zero active doctors), `realtime-registry` (9: sharing/ref-count, 3-channel cap + standby promotion, SUBSCRIBED live + resync, reconnect backoff, offline pause, event dedupe/stale version/gap resync, allowed-table Postgres hints, identity reset, binding rebuild/invalid topics), expanded `realtime-token` (5: cache expiry skew, in-flight dedupe, 401/403 retry/clear, force refresh/clear, shared cache reset); integration `queue` (14: walk-in/new patient/token/no false allocation, input + manual reason validation, deterministic auto-allocation/department eligibility, manual override explanation, existing patient/appointment idempotency, ordering/priority/version checks, call/start/complete with allocation release/audit/realtime, skip/re-entry credit/limits, manual allocate/reallocate/single active, doctor self-claim + RLS visibility, cancel reason/release, cross-clinic isolation, estimates insufficient-then-median, publish-failure independence); migrations test updated to 5 migrations. |
| 2026-12-27 | 6 | `npm run build` | Passed | Vite 8 production build; lazy chunk `QueuePage` (123.89 kB / 26.39 kB gzip) and shared `supabase` chunk (264.30 kB / 72.81 kB gzip); shared `index` chunk 598.94 kB (183.08 kB gzip); existing chunk-size advisory remains documented. |
| 2026-12-27 | 6 | `npm run test:e2e` | Passed | 25 Playwright Chromium tests (8 `auth.spec.js`, 5 `smoke.spec.js`, 4 `phase4.spec.js`, 4 `phase5.spec.js`, 4 `phase6.spec.js`) on the dedicated local `opdflow_e2e` DB. Phase 6 flows: clinic admin walk-in with manual override reason, detail Flow Rail/estimate/allocation, manual reassignment, call/start/complete; receptionist existing-patient entry, priority/skip/re-enter/cancel with required reasons; two-context polling fallback and stale-action conflict refresh; doctor limited view with own-entry actions. |
| 2026-12-27 | 6 | Manual viewport + visual review | Passed | Chromium checks at 1440x900, 1280x800, and 390x844 for `/app/queue` empty and populated states, desktop table, mobile stacked list, walk-in dialog, allocation dialog, and detail dialog (Flow Rail horizontal desktop / vertical mobile): no horizontal overflow (`scrollWidth <= innerWidth`), dialogs contained in viewport, row Enter activation and Escape close verified, no page errors. Screenshots reviewed under `.tmp/viewport-review/` (gitignored). |
| 2026-12-27 | 6 | Advisory design scanners | Passed with documented waivers | Unmistakable `detect_slop.py src --report-unused-ignores`: 0 findings across 80 files after fixing UNM-22 on `QueueBoardList` and adding a `WalkInDialog` UNM-29 file waiver for `Field`-wrapped inputs; repo root P0=0/P1=0, 3 P2 SEO items still deferred. agent-design-skill `detector.mjs dist`: 0 findings. Hallmark `sloplint src --scope app`: previously waived CSS-stamp FAIL, `#ffffff` surface reflex (2), `#f8fafc`/`#64748b` palette warnings (2), and check70 on `BookingDialog.jsx` (false positive; request is in the imported API helper). `check_foundations.py` retains waived/deferred items in ADR-029/031/032/033. |

| 2026-12-30 | 7 | `npm run lint` | Passed | 0 errors, 2 advisory `react-refresh/only-export-components` warnings (`Button`, `Toast`). |
| 2026-12-30 | 7 | `npm run test` | Passed | 34 files / 292 tests pass. New Phase 7 coverage: integration `consultations.test.js` (8 tests: role access and doctor scoping, queue start linkage moving queue/appointment state, appointment/patient starts and validation, versioned patch with audit, atomic complete with linked queue/allocation/appointment updates, nurse queue auto-complete, prescription versioning with no broadcast of content, lab order create/cancel with active-test validation and safe events) and extended `queue.test.js` (doctor start creates linked consultation, doctor/nurse complete auto-completes, admin blocked while consultation in progress). |
| 2026-12-30 | 7 | `npm run build` | Passed | Vite 8 production build; lazy chunks `ConsultationsPage` (20.73 kB / 5.30 kB gzip) and `ConsultationDetailPage` (56.06 kB / 11.61 kB gzip); shared `index` chunk 608.91 kB (186.11 kB gzip); existing chunk-size advisory remains documented. |
| 2026-12-30 | 7 | `npm run test:e2e` | Passed | 26 Playwright Chromium tests (8 `auth.spec.js`, 5 `smoke.spec.js`, 4 `phase4.spec.js`, 4 `phase5.spec.js`, 4 `phase6.spec.js`, 1 `phase7.spec.js`) on the dedicated local `opdflow_e2e` DB, served from the production bundle via `vite preview` on port 5174. Phase 7 flow: doctor starts a consultation from a called queue entry, saves vitals/notes/diagnosis, creates a lab order, completes the consultation, and a dedicated clinical nurse signs in and reads the completed record back. Auth/Phase 4 breadcrumb/role locators aligned to the current shell; dedicated `clinicalNurse` fixture added because the password-reset test mutates `resetUser`. |

Add a row or section for every phase gate run, including what was blocked and why.
