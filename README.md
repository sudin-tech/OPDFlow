<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/logo-dark.svg">
    <img src="public/logo.svg" alt="OPDFlow" width="300">
  </picture>
</p>

<p align="center">
  <strong>Outpatient Department — Framework for Logical and Optimized Workflow.</strong><br>
  A multi-clinic OPD management and digital health records platform built for Nepal.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/language-JavaScript-F7DF1E?logo=javascript&logoColor=111111" alt="JavaScript">
  <img src="https://img.shields.io/badge/Node.js-%E2%89%A524-5FA04E?logo=nodedotjs&logoColor=white" alt="Node.js 24 or newer">
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=0F172A" alt="React 19">
  <img src="https://img.shields.io/badge/PostgreSQL-17-4169E1?logo=postgresql&logoColor=white" alt="PostgreSQL 17">
  <img src="https://img.shields.io/badge/status-local%20MVP%20verified-0F766E" alt="Local MVP verified">
</p>

![OPDFlow landing page](docs/screenshots/landing.png)

> Screenshots are captured from the local development build using seeded, clearly labelled **synthetic demo data**. No real patient information appears here.

## What OPDFlow does

OPDFlow runs the full outpatient journey of a clinic — from appointment booking and front-desk check-in through priority queueing, doctor allocation, consultation records, lab coordination, document sharing, and operational analytics.

It is designed for multi-clinic use in the Nepali context: clinic timezone handling, patient flow that works when the network is weak, private-by-default records, and an honest public waiting-room display that shows tokens without patient names.

**Who it is for**

| Role | What they use OPDFlow for |
| --- | --- |
| Reception | Patient registration, appointment booking, check-in, walk-ins, queue management |
| Doctor | Own schedule and availability, called patients, consultations |
| Clinic admin | Patients, appointments, queue, staff, clinic settings, documents, lab, analytics, audit |
| Super admin | Clinic onboarding, suspension/reactivation, platform audit, realtime diagnostics |
| Patients and visitors | Public clinic landing page and waiting-room token display |

## Screenshots

### Clinic workspace

| Clinic overview | Priority queue and allocation |
| --- | --- |
| ![Clinic overview dashboard](docs/screenshots/overview.png) | ![Priority queue with called and waiting tokens](docs/screenshots/queue.png) |
| Operational snapshot for the active clinic. | Ranked waiting entries, assigned doctors, token calls, and queue actions. |

| Appointments calendar | Patient directory |
| --- | --- |
| ![Day and week appointment calendar](docs/screenshots/appointments.png) | ![Patient directory with synthetic demo records](docs/screenshots/patients.png) |
| Day and week calendar with booking, status transitions, check-in, and rescheduling. | Clinic-scoped patient records with synthetic demo identities. |

| Operational analytics | Sign in |
| --- | --- |
| ![Clinic analytics dashboard with charts](docs/screenshots/analytics.png) | ![OPDFlow sign-in page](docs/screenshots/login.png) |
| Aggregate clinic metrics, accessible charts, and clinic-admin CSV export. | Invitation-only accounts with role-aware access and active clinic selection. |

### Public waiting-room display

![OPDFlow waiting-room display on desktop](docs/screenshots/display-desktop.png)

The public display is a dark, large-type waiting-room board for TVs and monitors. It shows the current token, upcoming tokens, and doctor name — **never patient names**. Updates prefer private Realtime broadcasts and fall back to 5-second polling; the last confirmed board remains visible if polling fails.

<p align="center">
  <img src="docs/screenshots/landing-mobile.png" alt="OPDFlow landing page on a mobile viewport" width="300">
  &nbsp;&nbsp;&nbsp;
  <img src="docs/screenshots/display-mobile.png" alt="OPDFlow waiting-room display on a mobile viewport" width="300">
</p>

<p align="center"><em>Responsive public landing page and waiting-room display on a mobile viewport.</em></p>

## Core features

### Patients and appointments
- Clinic-scoped patient directory with synthetic demo records, atomic patient codes, search, patient detail, and timeline.
- Appointment booking, rescheduling, cancellation, confirmation, check-in, and no-show handling.
- Day and week calendar for clinic staff and doctors.
- PostgreSQL exclusion constraints prevent overlapping active appointments for the same doctor.
- Checking in an appointment creates a queue entry and links the patient to the visit flow.

### Priority queue and doctor allocation
- Walk-in creation and check-in queue entry with per-clinic, per-day, timezone-aware token numbering.
- Deterministic queue score with priority base plus capped waiting minutes; aging and tie-breaks are persisted and testable.
- Token lifecycle: waiting, called, in consultation, completed, skipped, cancelled, and linked re-entry with wait credit.
- Deterministic eligible-doctor allocation using waiting load, active consultations, and upcoming appointments, with stored explanation data.
- Manual doctor overrides require a written reason and are recorded as manual allocations.
- Waiting-time estimate based on recent completed consultations; optimistic version checks protect concurrent queue actions.

### Consultations, lab, and documents
- Consultation records tied to the clinic visit workflow.
- Lab catalogue, orders, status transitions, results, and report attachments.
- Private document upload lifecycle: initiate, upload, complete, quarantine handling, download, and soft delete.
- Role-shaped document visibility and 60-second signed download URLs.
- Share links use hashed tokens, expiry, access limits, and an append-only access log.
- Local storage adapter for development; Cloudflare R2 adapter for deployed environments.
- Lazy-loaded document helpers for PDF, image, and OCR workflows where needed.

### Analytics and accountability
- Aggregate operational analytics for clinic admins and doctors with accessible SVG charts and table equivalents.
- Clinic-admin CSV export for aggregate clinic analytics.
- Deterministic SES/Holt forecasting with an explicit minimum of 14 observation days.
- Append-only audit log for security-relevant and clinic actions.
- Platform-level clinic management, platform audit, and realtime diagnostics without granting super admins access to clinical patient records.

### Realtime with graceful fallback
- Private Supabase Realtime Broadcast channels for queue, appointment, consultation, lab, document, display, staff, and platform updates.
- Postgres Changes limited to `appointments`, `queue_entries`, and `doctor_availability` as change hints.
- Short-lived HS256 Realtime JWTs (5 minutes) minted by the API for the active membership and clinic.
- Realtime events invalidate TanStack Query caches; the client always refetches authorised data through the API.
- Polling fallback and offline indicators keep core screens usable when Realtime is unavailable.

## Architecture

![OPDFlow system architecture diagram](docs/screenshots/architecture.svg)

OPDFlow is one SPA plus one serverless API — no always-on server, no Redis, no Socket.IO, and no background worker:

- **Web client:** Vite, React (JavaScript/JSX only), React Router, TanStack Query, React Hook Form + Zod, Tailwind CSS v4, Radix primitives, Motion, and Lucide icons.
- **API:** Node.js and Express, deployed as one Vercel function (`api/[...path].js`) in production and run locally through `server/index.js`.
- **Auth:** Better Auth email + password with Argon2id hashing, database sessions, invitation-only accounts, and role/clinic memberships.
- **Database:** Supabase PostgreSQL with Prisma ORM. Runtime tenant work runs through `withTenant()` inside a transaction using RLS and transaction-local claims; migrations use a direct connection.
- **Realtime:** Supabase Realtime private Broadcast, Presence, and limited Postgres Changes, authorised through RLS on `realtime.messages`.
- **Storage:** Cloudflare R2 private bucket with opaque keys and presigned upload/download URLs; a local filesystem adapter is used in development.
- **Email:** Development outbox only in this MVP; no production email vendor is wired yet.
- **Hosting:** Vercel for the static SPA and single API function, Supabase for PostgreSQL/Realtime, Cloudflare R2 for documents.

Deeper detail lives in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) and [`docs/REALTIME.md`](docs/REALTIME.md).

## Quick start

### Prerequisites

- **Node.js 24 or newer** and npm (`package.json` enforces `>=24.0.0`).
- **PostgreSQL 17** reachable locally. Local development defaults to `postgresql://postgres@127.0.0.1:55432/opdflow_dev?schema=public`; set `DATABASE_URL` and `DIRECT_URL` in `.env` if your local instance differs.
- Optional for hosted-style live checks: Supabase project, Cloudflare R2 bucket, and Vercel preview environment. Local development runs without them using the local storage adapter, development outbox, and polling fallback.

### Run locally

```bash
git clone <repository-url> opdflow
cd opdflow

# 1. Install dependencies (also generates the Prisma client)
npm install

# 2. Create the local environment file.
#    In development, blank server values fall back to local defaults.
#    Set the two browser-visible values below for local polling mode,
#    or use real hosted Supabase values for live Realtime.
cp .env.example .env

# 3. Create/update the local database, apply the local Supabase shim,
#    and run committed Prisma migrations.
npm run db:local:setup

# 4. Seed labelled synthetic demo data
npm run db:seed

# 5. Start the API and Vite dev server together
npm run dev
```

Edit `.env` and set the two `VITE_*` values (the browser client validates them at startup; with the local placeholders it initialises and falls back to polling because no Realtime server is running):

```dotenv
VITE_SUPABASE_URL=http://127.0.0.1:54321
VITE_SUPABASE_PUBLISHABLE_KEY=local-placeholder-not-a-real-key
```

Open **http://localhost:5173**. The API runs at **http://localhost:3001**; check `GET http://localhost:3001/api/health`.

Useful scripts:

| Command | What it does |
| --- | --- |
| `npm run dev` | Run API (`:3001`) and web app (`:5173`) together |
| `npm run db:local:setup` | Create local database, apply shim, deploy migrations |
| `npm run db:seed` | Seed synthetic demo clinics, accounts, patients, and appointments |
| `npm run build` | Production Vite build into `dist/` |
| `npm run preview:web` | Preview the production web build |
| `npm run maintenance:cleanup -- --dry-run` | Count stale `PENDING` uploads and expired idempotency keys; omit `--dry-run` to delete them |

### Demo accounts

The seed creates **synthetic demo data only** and refuses production targets. All local demo accounts use the password **`OpdflowDemo!2026`** unless `SEED_DEMO_PASSWORD` overrides it.

| Role | Email |
| --- | --- |
| Super admin | `superadmin@demo.opdflow.local` |
| Clinic admin | `admin@demo.opdflow.local` |
| Doctor | `doctor@demo.opdflow.local` |
| Receptionist | `reception@demo.opdflow.local` |

Local demo routes after sign-in:

- Clinic workspace: `http://localhost:5173/app`
- Platform workspace (super admin): `http://localhost:5173/platform`
- Public waiting-room display: `http://localhost:5173/display/demo-lalitpur-clinic` and `http://localhost:5173/display/demo-pokhara-clinic`

### Environment and hosted services

`.env.example` documents every variable. For hosted setup use:

- [`docs/SUPABASE_SETUP.md`](docs/SUPABASE_SETUP.md) — Supabase project, keys, Realtime JWT secret/key ID, and pooler URLs.
- [`docs/STORAGE.md`](docs/STORAGE.md) — Cloudflare R2 bucket, CORS, and storage adapter configuration.
- [`docs/VERCEL_DEPLOYMENT.md`](docs/VERCEL_DEPLOYMENT.md) — Vercel project, environment, and preview verification.

Only `VITE_*` variables reach the browser. Server secrets are validated on startup and must never be exposed in client bundles.

## Quality and verification

```bash
npm run lint                 # ESLint
npm run test                 # Vitest unit, component, integration, and database tests
npm run build                # Vite production build
npm run check                # lint + test + build
npm run check:client-bundle  # Scan dist for server-only env names/secrets
npm run test:e2e             # Playwright against isolated local DB + production preview
npm run verify:realtime      # Report realtime gates G1–G4
```

Playwright E2E uses its own local database (`opdflow_e2e`), isolated API/preview ports (`3101`/`5174`), deterministic fixtures, and a matching installed Chromium (`npx playwright install chromium` if needed). It does not reuse the developer server or hosted Supabase.

### Latest verified local run

Updated **31 December 2026** after the maintenance cleanup change:

- **Lint:** 0 errors, 2 pre-existing advisory warnings.
- **Unit/component/integration/database tests:** 45 test files, 350 tests passing.
- **Production build:** passing.
- **Client bundle scan:** 101 text assets checked, clean.
- **Playwright E2E:** last verified at **38/38** against the production bundle in Phase 11; not rerun for the script-only maintenance follow-up.
- **Dependency audit:** `npm audit` reported 0 vulnerabilities at the Phase 11 follow-up (`effect@3.22.6` and `mysql2@3.27.0` overrides).

The maintenance script supports manual cleanup of stale `PENDING` uploads and expired idempotency keys. It is intentionally operator-invoked (no cron in this MVP). Run it with `npm run maintenance:cleanup -- --dry-run` first.

## Project status and known gaps

OPDFlow is implemented through **Phase 11 hardening and launch readiness** locally, plus the maintenance cleanup follow-up. Local gates and verification are recorded in [`docs/IMPLEMENTATION_STATUS.md`](docs/IMPLEMENTATION_STATUS.md) and [`docs/TESTING.md`](docs/TESTING.md).

Honest hosted status at the latest verification:

- **Passed:** hosted Supabase Realtime JWT gate G1, hosted Supabase transaction pooler gate G2, local PostgreSQL 17 test harness gate G3.
- **Blocked/unverified:** hosted Vercel function execution gate G4 (no Vercel preview credentials); hosted live Supabase Realtime/display delivery end to end; Cloudflare R2 credentials, bucket behavior, and hosted object deletion; production email delivery.
- **Not available:** advisory design-skill scanners were unavailable in this environment and not run. Accessibility evidence collected so far is heuristic, not WCAG certification.
- **Local only:** `STORAGE_DRIVER=local` is development-only and refused in production; email uses a development outbox; rate limiting is in-memory per instance and hosted deployment needs platform/WAF rate limiting.

These gaps are tracked with evidence and next actions in [`docs/IMPLEMENTATION_STATUS.md`](docs/IMPLEMENTATION_STATUS.md).

## Security and privacy

- Clinic isolation is enforced at two layers: per-route RBAC and tenant scoping in the API, plus PostgreSQL row-level security inside `withTenant()` transactions.
- The test suite includes an exhaustive route-authorisation matrix, cross-clinic IDOR matrix, suspended-clinic checks, and RLS policy tests.
- Passwords use Argon2id; sessions use database-backed cookies with `HttpOnly`, `SameSite=Lax`, and `Secure` outside localhost. Unsafe requests enforce origin checks.
- Invitations are single-use and hashed at rest. Document share tokens are hashed, expire, have access limits, and are logged.
- Public display payloads exclude patient names. The super-admin platform role cannot read clinic clinical records.
- Nepal privacy and health-record obligations are documented in [`docs/COMPLIANCE.md`](docs/COMPLIANCE.md). OPDFlow does **not** claim certified legal compliance until reviewed and verified.

See [`docs/SECURITY.md`](docs/SECURITY.md) for the threat model and controls.

## Documentation

Read [`AGENTS.md`](AGENTS.md) before contributing or working with an AI agent. The visual contract lives in [`DESIGN.md`](DESIGN.md).

| Document | Purpose |
| --- | --- |
| [`docs/PROJECT_SPEC.md`](docs/PROJECT_SPEC.md) | Problem statement, users, scope, requirements, algorithms |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | System architecture, request flows, deployment topology |
| [`docs/DATABASE.md`](docs/DATABASE.md) | Data model, tenancy, indexing, retention |
| [`docs/DATABASE_MIGRATIONS.md`](docs/DATABASE_MIGRATIONS.md) | Prisma + raw SQL migration workflow and guardrails |
| [`docs/REALTIME.md`](docs/REALTIME.md) | Realtime channels, claims, RLS, payloads, failure matrix |
| [`docs/API.md`](docs/API.md) | API conventions, endpoint groups, error format, versioning |
| [`docs/SECURITY.md`](docs/SECURITY.md) | Threat model, auth, RBAC, tenancy, RLS, privacy controls |
| [`docs/COMPLIANCE.md`](docs/COMPLIANCE.md) | Nepal privacy and health-record obligations (not legal advice) |
| [`docs/TESTING.md`](docs/TESTING.md) | Test strategy, quality gates, realtime and isolation tests |
| [`docs/IMPLEMENTATION_STATUS.md`](docs/IMPLEMENTATION_STATUS.md) | Current phase, completed work, verification gates, known gaps |
| [`docs/ROADMAP.md`](docs/ROADMAP.md) | Phases 0 through 11 and delivery gates |
| [`docs/DECISIONS.md`](docs/DECISIONS.md) | Architecture decision records and tooling provenance |
| [`docs/CHANGELOG.md`](docs/CHANGELOG.md) | Notable changes by phase |

## Academic and product context

OPDFlow is built as a **BCA 6th-semester project with commercial potential** and held to production standards:

- Real data only in real deployments. No invented metrics, testimonials, or fake dashboards.
- Demo data is realistic Nepali-context data, always labelled as synthetic demo data, and never mixed into real clinics.
- Privacy, tenant isolation, and accountability are built into the first migration, not added later.
- JavaScript only: no TypeScript, no Socket.IO, no Redis, and no second realtime provider.

## Licence

Project code is the work of the OPDFlow authors. Third-party skills and reference material retain their own licences; see [`docs/DECISIONS.md`](docs/DECISIONS.md).
