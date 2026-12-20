# Testing Strategy and Quality Gates

## 1. Test levels

| Level | Tool | Scope | Where |
|---|---|---|---|
| Unit | Vitest | Pure functions: queue score/ordering/aging/re-entry credit, allocation load/eligibility/tie-breaks, waiting estimate, forecast thresholds/math, Zod schemas, formatting, JWT claim builder, payload builders, client dedupe/version filters, storage key/token helpers | `tests/unit/**/*.test.js` (or colocated `.test.js`) |
| Client unit/component | Vitest + jsdom + React Testing Library | UI primitives, Flow Rail, forms, guards, empty/error/loading states, role-shaped views | `tests/unit/client/**` |
| API integration | Vitest + Supertest + real Postgres | Express routes with auth cookies, RBAC matrix, tenant scoping, invitations, queue transactions, publish failure independence, storage adapter (local), analytics math | `tests/integration/**` |
| Database | Vitest + Postgres | Migrations from scratch, RLS policies, grants, `withTenant`, exclusion constraint, atomic counters, publication contents | `tests/integration/db/**` |
| End-to-end | Playwright (Chromium; webkit/firefox optional) | Real browser against running Vite + API + local Postgres (+ local storage; hosted Supabase only for realtime E2E): complete user journeys, multi-context realtime, cross-clinic isolation, suspension | `tests/e2e/**` |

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

Test database env uses a separate local database (for example `opfd_test` on local PostgreSQL 17) and never the hosted production project. `.env.test` is gitignored; `.env.test.example` documents names.

## 3. Database test harness (Gate G3)

- **Option A (preferred when Docker runs):** Supabase CLI local stack (`supabase start`) providing Postgres, `auth.jwt()`, Realtime schema, and local Realtime for some tests.
- **Option B:** Local PostgreSQL 17 (present in discovery on port 5432) initialized with a test-only bootstrap SQL shim:
  - roles `anon`, `authenticated`, `service_role` (NOSUPERUSER/NOBYPASSRLS except service as needed),
  - `auth` schema with `auth.jwt()` returning `coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb`,
  - minimal `realtime` schema for policy tests (messages table or function-level tests),
  - test database per run, migrations applied with `DIRECT_URL` pointed at local test DB.
- Document which harness was used per run. Hosted Supabase is still required to verify Realtime delivery/E2E (Gate G1).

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
- Grants: `anon`/`authenticated` have no table privileges except `SELECT` on the three publication tables; auth tables/realtime_events inaccessible.
- Policies: authenticated role with clinic A claims sees only clinic A rows; different role denied per matrix; forged/absent claims see nothing; cross-clinic update/insert denied; `app.can_access_topic` table tests for allowed/denied/malformed inputs; `realtime.messages` insert denied except presence; client broadcast denied.
- `withTenant`: inside transaction role is `authenticated` and claims set; after commit/rollback a fresh pooled connection is not contaminated.
- Exclusion constraint rejects overlapping active appointments for the same doctor; allows adjacent slots, other doctors, cancelled status.
- Publication contains exactly three tables.

### Realtime (Phases 1, 6+)
- Token claims: exact set, UUID sub, `role`/`aud` `authenticated`, 300s TTL, `doctor_id` only for doctors, platform token null clinic.
- Payload snapshot per event type + recursive forbidden-key check + envelope key-set assertion (see `docs/REALTIME.md` §4.3).
- Transaction: business change and event row commit together; rollback leaves neither; publish failure marks attempts/error but HTTP response still 2xx; drain republishes only unpublished rows beyond grace window and purges >7 days; drain forbidden to non-SA.
- Client helpers: dedupe by ID; ignore lower entity version; invalidation on `SUBSCRIBED`; channel count cap three; teardown removes subscriptions/callbacks; status transitions.

### Storage and shares (Phase 8)
- As listed in `docs/STORAGE.md` §10.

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
| 2026-12-20 | 1 | Lint / unit / integration / build / E2E | Not run | Phase 1 pending |
| 2026-12-20 | 1 | G1–G4 verification | Blocked | Requires app foundation, `.env` with hosted Supabase credentials, and/or Docker; see `docs/IMPLEMENTATION_STATUS.md` |

Add a row or section for every phase gate run, including what was blocked and why.
