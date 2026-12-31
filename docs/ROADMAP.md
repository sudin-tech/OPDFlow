# Roadmap — Phases 0 to 11

Work proceeds sequentially. Each phase ends with green local gates (lint, tests, build, and E2E where user-facing), updated docs, a conventional commit, and a report of what is verified versus not. No phase starts by weakening a prior gate. Scope beyond the MVP is listed only as a non-goal unless the owner approves a change in writing.

| Phase | Theme | Status |
|---|---|---|
| 0 | Discovery, architecture, planning, tooling | **Complete** |
| 1 | Full-stack project foundation and verification gates | **Complete** (local gates + hosted G1/G2/G3; G4 Blocked) |
| 2 | Design system, app shell, public/auth/display shells | **Complete** |
| 3 | Authentication, sessions, active clinic context, realtime identity | **Complete** |
| 4 | Clinics, onboarding, staff, invitations, clinic switcher | **Complete** |
| 5 | Patients, appointments, availability, calendar | **Complete** |
| 6 | Queue engine, doctor allocation, live queue UI | **Complete** |
| 7 | Clinical workspace, prescriptions, history | **Complete** |
| 8 | Documents, sharing, lab workflow | **Complete** |
| 9 | Analytics, forecasting, audit views, platform aggregates | **Complete locally** (local gates green; docs updated; pushed with Phase 9 commits) |
| 10 | Landing page, waiting-room display live mode, Super Admin console, realtime polish | **Complete locally** (local gates green; docs updated; pushed `2f2bfbb`) |
| 11 | Hardening, full E2E, isolation/suspension verification, launch readiness | **Complete locally** (local gates green; docs updated; pushed `6d5867f`; audit clean) |

## Phase 0 — Discovery and architecture (complete)

Deliverables delivered in commit `chore: establish project architecture and planning`:

- `AGENTS.md`, `DESIGN.md`, `README.md`, `.gitignore`, `.env.example`.
- Full documentation set under `docs/` including realtime design of record, database design, migrations, Supabase/Vercel setup, storage, API, security, compliance, testing, roadmap, decisions, status, changelog.
- Installed design skills (Hallmark, Unmistakable, agent-design-skill v2) and vendored curated awesome-design-md references with provenance.
- Repository initialized and connected to `origin` (owner-managed).

Exit gate: documents complete and consistent; no application code yet.

## Phase 1 — Full-stack project foundation

Goal: a runnable, testable skeleton with the complete initial data model, security baseline, and verification gates recorded before feature work starts.

Deliverables:

1. **Toolchain:** `package.json` (ESM), Vite + React JavaScript-only app (`index.html`, `src/main.jsx`), Tailwind CSS v4 entry with design tokens from `DESIGN.md` (tokens only; full UI in Phase 2), ESLint flat config, Prettier optional, Vitest config (jsdom for unit/client, node for server), React Testing Library setup, Playwright config, npm scripts per `AGENTS.md`.
2. **API skeleton:** Express app in `server/app.js` with security headers, request IDs, CORS allowlist, origin checks, JSON limit, central error handler, `/api/health`; local dev entry `server/index.js`; Vercel entry `api/[...path].js`; Vite dev proxy for `/api`; `npm run dev` runs both processes.
3. **Environment config:** Zod-validated env loader reading `.env` in development; fail-fast in production for missing required values; `VITE_*` split between client and server modules; no secret imported into client code.
4. **Database foundation:** Prisma schema and `prisma.config.mjs`; migration 1 with the full MVP schema (auth tables, clinics, membership, invitations, clinical and queue tables, documents, audit, realtime events, notifications) and constraints; raw-SQL migration(s) for grants, RLS policies, `app.can_access_topic`, publication membership for exactly three tables, exclusion constraint; `withTenant()` helper and Prisma client singleton with runtime `DATABASE_URL`; seed skeleton (labelled demo, refuses production).
5. **Auth foundation:** Better Auth configured with Prisma adapter, email+password + Argon2id (`hash-wasm`), UUID user IDs, database sessions, cookie settings, invitation-only behavior, auth handler mounted at `/api/auth/*`; `/api/me` minimal; bootstrap seed for first super admin/clinic admin.
6. **Realtime identity foundation:** `GET /api/realtime/token` implementing claims and TTL; `GET /api/realtime/verify`-style script or test route (dev/test only) not exposed in production; `npm run verify:realtime` checking G1 (hosted, when env configured), G2 (pooler, when env configured), G3 (local DB harness), G4 (documented Vercel/build check helper); report results.
7. **Tests:** config/env unit tests, health integration test, auth cookie/login tests, RLS/`withTenant` DB tests, token claim/TTL test, payload forbidden-key test scaffold for Phase 6, smoke Playwright test.
8. **Verification gates G1–G4:** execute where environment permits; record Passed/Failed/Blocked with evidence in `docs/IMPLEMENTATION_STATUS.md` and `docs/TESTING.md`. Stop and report before Phase 2 if G1 or G2 fails and a fallback decision is needed.

Exit gate: `npm run lint`, `npm run test`, `npm run build` green; local database migrations and tests green (G3 via local harness); gate table updated; commit `chore: establish full-stack project foundation`.

## Phase 2 — Design system, app shell, and public/auth/display shells

- Implement tokens (`@theme`), Inter + DM Sans self-hosted fonts, base styles, focus-visible, reduced motion, `overflow-x: clip`, selection/scrollbar colors.
- UI primitives (Radix/shadcn style, JS): Button, Input, Select, Textarea, Label, Field/error, Card/Surface, Badge, Dialog, Sheet, DropdownMenu, Tabs, Toast, Table, Pagination, Skeleton, Spinner, EmptyState, ErrorState, Avatar, Tooltip.
- Flow Rail component (accessible ordered list + visual rail) and token badge.
- App shell: sidebar, topbar, mobile sheet, skip link, page header; clinic-switcher placeholder shell driven by `/api/me` (switcher actions land in Phase 4; avoid dead controls by hiding unavailable actions).
- Public landing page meeting `DESIGN.md` §8.1 (real copy, Flow Rail hero, working sign-in CTA); sign-in page shell wired in Phase 3 (no dead forms; can be added when auth UI is live); 404 page.
- Public waiting-room display static shell using `/api/public/display/:slug` (real empty/token states) with polling; live realtime in Phase 10.
- Design checks: run applicable skill scanners; manual viewport checks at 1440×900 and 390×844.
- E2E smoke for landing/display routes; commit.

## Phase 3 — Authentication, sessions, active clinic context, realtime identity

- Better Auth sign-in, sign-out, invitation acceptance, password reset (dev outbox links), session middleware, `/api/me`, active-clinic persistence (`POST /api/me/active-clinic`), role/platform-role resolution, account guards; no public sign-up.
- Auth UI: sign-in, accept-invitation, reset/forgot pages with real states and validation; route guards in React Router; session expiry handling.
- RBAC middleware and permission helpers with a documented matrix and tests; clinic context middleware; suspended-clinic and inactive-membership enforcement.
- Realtime token endpoint fully verified with hosted project (G1) and session error paths; client Supabase factory and token fetch stub (channel registry in Phase 6 when first live channel exists, or foundational registry now).
- Auth integration + E2E tests (login/logout/invite/reset), rate limit tests, cookie/origin tests; commit.

## Phase 4 — Clinics, onboarding, staff, invitations, and clinic switcher

- Platform APIs: create clinic + onboarding step tracking, invite clinic admin, suspend/reactivate, platform audit; platform role guards.
- Clinic settings APIs/UI: profile, hours, departments, services, logo upload (storage adapter foundation can start here if needed), audit list.
- Staff APIs/UI: list, invite, resend/revoke, role/title updates, suspend/revoke with last-admin protections; doctor profile and availability CRUD APIs (UI may continue in Phase 5).
- Clinic switcher wired: lists real memberships, persists active clinic server-side, clears query cache, tears down and recreates realtime identity on switch.
- Tests: invitation lifecycle, multi-clinic membership, role matrix, switch isolation, suspend blocks access; E2E clinic switch and invite accept; commit.

## Phase 5 — Patients, appointments, availability, and calendar

- Patient APIs/UI: search, create (atomic patient code), edit, role-shaped detail, timeline; synthetic demo seed extension (Nepali-context labelled demo).
- Appointment APIs/UI: slots from availability, book/reschedule/cancel, status lifecycle, check-in; exclusion constraint handling with friendly conflict error.
- Calendar/schedule view for staff and doctor (day/week), availability settings; mobile-friendly lists.
- Tests: patient code concurrency, cross-clinic patient IDOR, double-booking rejection (DB constraint + API), status transitions, E2E booking and check-in (queue creation can use service foundation); commit.

## Phase 6 — Queue engine, doctor allocation, and live queue

- Implement queue scoring/ordering with aging, tie-breaks, skip/re-entry wait credit, token counter atomic transaction, walk-in and check-in queue creation, transitions with row locks, `queue_events`, `realtime_events`.
- Doctor allocation greedy algorithm with stored explanation; manual override with reason; eligibility rules; waiting-time estimate from medians with insufficient-data response.
- Queue board UI: real counts, ordered list, priority labels, wait times, actions with pending/error/conflict states, manual allocation dialog with explanation display, re-entry flow.
- Realtime client registry + `useRealtimeChannel()`, token fetch/refresh, private channel subscriptions for queue/appointments/doctor/presence as needed, dedupe, resync on SUBSCRIBED, polling fallback, status chip; publish path for queue events with post-commit publisher; admin drain in Phase 9/10 (can expose early for tests).
- Tests: unit algorithm tests (aging bounds, ties, re-entry credit, allocation loads, no-eligible-doctor), integration transitions/concurrency, publish failure independence, payload snapshot/forbidden keys, client registry unit tests; E2E queue flow on one browser and realtime update across contexts if hosted Realtime verified (otherwise polling path explicit); commit.

## Phase 7 — Clinical workspace and prescriptions

- Consultation APIs (start from queue/appointment, save with versioning, complete), prescriptions + items, audit on amendments; field-level role shaping (no clinical content to reception/lab).
- Doctor workspace UI: today's list, patient context header, Flow Rail, vitals, notes, diagnosis, follow-up, prescription editor, lab order creation hooks, save/pending/error states, unsaved-change warnings.
- Clinical realtime hints (IDs/status only) through `:clinical`/`:doctor:{id}`; query invalidation.
- Optional prescription PDF using lazy-loaded jsPDF or print stylesheet (if implemented, must be real; otherwise not shown).
- Tests: version conflicts, role restrictions, audit logs, transaction complete with queue entry; E2E doctor consultation flow; commit.

## Phase 8 — Documents, sharing, and lab workflow

- Storage adapter (R2 + local), upload signing, completion verification (HEAD + magic bytes), download signed URLs (60s), soft delete, shares (hash, expiry, max accesses, revoke, resolve atomic increment), local dev routes; audit.
- Documents UI: per-patient list, upload with progress and errors, viewer (PDF.js lazy), download, share dialog with one-time link display/expiry, share landing page (`/share#token`).
- Lab: tests catalogue, order creation/status transitions, results, document attachment, lab UI lists/status actions; lab channel events.
- Tests: storage security suite, share atomicity/expiry, upload mismatch quarantine, lab transitions, role shaping, no PHI in events; E2E upload/download/share and lab status flow with local adapter; commit.

## Phase 9 — Analytics, forecasting, audit views, platform aggregates

- Analytics APIs from real transactions: overview, queue, doctors, services, CSV aggregates; sample sizes, date-range clinic timezone handling, empty datasets.
- Forecasting service: ≥14 daily observations threshold, SES/Holt selection, labels/method/window; unit tests with synthetic deterministic series and threshold tests.
- UI: analytics page with accessible hand-built SVG charts + table equivalents, sample-size notes, empty/insufficient states, forecast labelled projection.
- Clinic audit log page for CA; platform aggregate metrics API (real counts only, no patient rows) and realtime events status/drain endpoint with authorization.
- Tests: aggregation correctness on seeded synthetic data, timezone boundaries, forecast thresholds, platform aggregate excludes patient identifiers; E2E analytics reflects actions just performed; commit.

**Status: Complete locally (Phase 9).** Backend aggregate APIs, forecast service, CA-only CSV export, accessible `/app/analytics` workspace, `/app/audit` clinic audit page for CA, Phase 9 migration/RLS functions, unit/integration/database tests, and `tests/e2e/phase9.spec.js` are implemented. Platform aggregate metrics and realtime drain reuse the Phase 4 `SUPER_ADMIN` endpoints (`GET /api/platform/metrics`, realtime status/drain), documented in §4.3. Exact contracts are in `docs/API.md` §4.12 and the Phase 9 decision in ADR-035; gate evidence is in `docs/IMPLEMENTATION_STATUS.md` and `docs/TESTING.md`. Hosted G4 and hosted live services remain external blockers carried forward.

## Phase 10 — Public landing, waiting-room display live mode, Super Admin console, realtime polish

- Finalize public landing per `DESIGN.md` (real capabilities, working CTA, responsive, performance, SEO meta, not found); no fake proof.
- Waiting-room display: live authenticated mode via `clinic:{id}:display` when a clinic session is present, unauthenticated polling mode, large tokens, Flow Rail stage, clock, connection indicator, never names; full-screen layout tests at 1920×1080/1280×720.
- Super Admin console UI: `/platform` shell, clinics list/create wizard, detail with suspend/reactivate confirmation, aggregate metrics, platform audit, realtime status/drain; never patient records.
- Realtime polish: channel limit UI handling, offline/reconnecting banners, logout/clinic-switch teardown, coalescing if needed, drain action feedback.
- Design skill scanners on built/public surfaces and manual accessibility review; E2E platform onboarding/suspension; commit.

**Status: Complete locally (Phase 10).** Landing metadata/coverage copy and responsive hero/Flow Rail fold, display live/polling connection model and sanitized `display.state.changed` broadcasts, Super Admin display link/realtime drain feedback, global offline banner, channel-standby UI handling, and Phase 10 E2E coverage (`tests/e2e/phase10.spec.js`, 4 tests) are implemented. Exact contracts are in `docs/API.md` §4.13, `docs/REALTIME.md`, and ADR-036; gate evidence is in `docs/IMPLEMENTATION_STATUS.md` and `docs/TESTING.md`. Hosted G4, hosted live Realtime/display delivery, R2/email verification, and design-skill scanners remain external/unavailable and are recorded honestly.

## Phase 11 — Hardening, end-to-end verification, and launch readiness

- Full Playwright E2E suite: login, clinic switcher, invite staff, patient/appointment/check-in, queue ordering, call/start/complete, consultation save, document upload/share, analytics from real activity, Super Admin onboarding/suspension, cross-clinic isolation, suspended clinic denial, realtime across browser contexts, reconnect/polling.
- Security verification: RBAC matrix exhaustive tests, IDOR attempts, RLS tests, authorization tests, rate limit verification, CSP/header checks, dependency audit, secret scan; fix findings.
- Performance and accessibility pass (keyboard, contrast, viewport checks, lazy-loaded document libraries).
- Deployment verification (G4 on Vercel, migrations via DIRECT_URL, smoke tests on preview), README realities, docs/status/changelog complete.
- Final commit/report; no feature outside MVP without owner approval.

**Status: Complete locally (Phase 11).** Hardening and launch-readiness locally verified: shared shell CSP/security headers with `vercel.json` parity, exhaustive capability/route/IDOR/suspension test matrices, client bundle secret scan, contrast token fix (`#5F6C82`), and deterministic signed-URL test fix. Sequential gates on 2026-12-31: lint 0 errors/2 pre-existing advisory warnings; targeted 6 files/25 tests; full `npm run test` 43 files/341 tests (606.80s); build; `npm run check:client-bundle` (101 text assets clean); full `npm run test:e2e` 38/38 (5.6m) against the production bundle with the dev server stopped. `npm audit` and `npm audit --omit=dev` report 0 vulnerabilities after the `mysql2@3.27.0` and `effect@3.22.6` overrides. Phase 11 is pushed (`6d5867f`). Remaining external/unverified: hosted G4 (Vercel function execution) blocked without preview credentials; hosted live Supabase Realtime/display delivery, R2, and email unverified locally; design-skill scanners unavailable and not run. Exact decisions in ADR-037; evidence in `docs/TESTING.md` and `docs/IMPLEMENTATION_STATUS.md`.

## Deferred (not in MVP)

Nepali localisation, full dark app theme, per-clinic theming beyond logo/name, pharmacy inventory, billing/claims, SMS/email vendors, patient self-service portal expansion, MFA/SSO, offline writes, voice calling on display, virus scanning, full-text/trigram search tuning, external APM, background jobs/cron.
