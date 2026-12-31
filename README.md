# OPDFlow

**Outpatient Department — Framework for Logical and Optimized Workflow.**

OPDFlow is a multi-clinic outpatient department (OPD) management and digital health records platform designed for Nepal. It handles patient flow from appointment and check-in through priority queueing, doctor allocation, consultation records, documents, lab coordination, and real-data operational analytics.

> Current status: **Phase 11 hardening, end-to-end verification, and launch readiness implemented locally, plus manual maintenance cleanup for stale `PENDING` uploads and `idempotency_keys` retention** — local gates are run per phase and recorded in `docs/IMPLEMENTATION_STATUS.md` and `docs/TESTING.md`. Latest verified run (2026-12-31 maintenance follow-up): lint 0 errors (2 pre-existing advisory warnings), 45 test files / 350 tests, production build, and `npm run check:client-bundle` (101 text assets clean); E2E was last verified at 38/38 against the production bundle in Phase 11 and was not rerun for the script-only follow-up. Phases 0–11 are pushed through `6d5867f` (Phase 9 docs `9f13fa3`, Phase 10 `2f2bfbb`), with a follow-up dependency-audit commit (`effect@3.22.6` override; `npm audit` reports 0 vulnerabilities). Hosted realtime gates G1 and G2 pass on Supabase, G3 passes on local PostgreSQL 17 + test shim, while G4 remains Blocked pending a Vercel preview deployment and hosted live delivery still needs a hosted-environment check. R2 credentials are unverified so local storage is used; hosted display live delivery and design-skill scanners remain unverified/unavailable. All gaps are recorded honestly in [`docs/IMPLEMENTATION_STATUS.md`](docs/IMPLEMENTATION_STATUS.md).

## Academic and product context

OPDFlow is built as a BCA 6th-semester project with commercial potential. It is held to production standards:

- Real data only. No invented metrics, testimonials, or fake dashboards.
- Demo data is realistic Nepali-context data, always labelled as demo, never mixed into real clinics.
- Designed around privacy, tenant isolation, and accountability from the first migration.
- Nepal privacy and health-data compliance is documented honestly; OPDFlow does not claim compliance until verified through legal review.

## Stack

| Layer | Choice |
|---|---|
| Frontend | Vite, React (JavaScript/JSX only), Tailwind CSS v4, Radix/shadcn primitives, Motion, React Router, TanStack Query, React Hook Form, Zod |
| API | Node.js, Express, one Vercel serverless function (`api/[...path].js`) |
| Auth | Better Auth (email + password, Argon2id via `hash-wasm`), database sessions, invitation-only accounts |
| Database | Supabase PostgreSQL, Prisma ORM (transaction pooler for runtime, direct connection for migrations), raw SQL migrations for RLS, grants, exclusion constraints, and publication setup |
| Realtime | Supabase Realtime: private Broadcast channels plus Postgres Changes limited to `appointments`, `queue_entries`, `doctor_availability`; server-minted HS256 JWTs |
| Storage | Cloudflare R2 private bucket (opaque keys, presigned uploads, 60-second signed downloads) with a local adapter for development |
| Email | Development outbox only in this project; no production email vendor is wired yet |
| Testing | Vitest, React Testing Library, Supertest, Playwright |
| Hosting | Vercel (frontend + single API function); Supabase; Cloudflare R2 |

No TypeScript, no Socket.IO, no Redis, no second realtime provider, and no permanently running server process.

## Quick start

```bash
# 1. Install dependencies
npm install

# 2. Create local environment file
cp .env.example .env

# 3. Generate the Prisma client
npm run db:generate

# 4. Local database (PostgreSQL 17 on 127.0.0.1:55432)
#    Creates opdflow_dev, applies the local Supabase shim, then migrations
npm run db:local:setup
npm run db:seed

# 5. Run the app and API together
npm run dev

# 6. Quality gates
npm run lint
npm run test
npm run build
npm run check:client-bundle   # scans built dist for server-only env names/secrets
npm run test:e2e              # requires matching Playwright Chromium; stop the dev server first
npm run verify:realtime       # G1–G4; failures (not Blocked) exit nonzero
npm run maintenance:cleanup -- --dry-run   # count stale PENDING uploads / expired idempotency keys; omit --dry-run to clean
```

Commands, test database setup, and environment names are documented in [`docs/TESTING.md`](docs/TESTING.md) and [`.env.test.example`](.env.test.example). Cloud project setup is in [`docs/SUPABASE_SETUP.md`](docs/SUPABASE_SETUP.md) and [`docs/STORAGE.md`](docs/STORAGE.md). Demo seed accounts use synthetic data and local-only passwords; the seed refuses production targets.

## Documentation

Read [`AGENTS.md`](AGENTS.md) first if you are contributing or working with an AI agent. The canonical visual contract is [`DESIGN.md`](DESIGN.md).

| Document | Purpose |
|---|---|
| [`AGENTS.md`](AGENTS.md) | Rules for contributors and AI agents, repo map, workflow, definition of done |
| [`DESIGN.md`](DESIGN.md) | Canonical visual design system and quality gates |
| [`docs/PROJECT_SPEC.md`](docs/PROJECT_SPEC.md) | Problem statement, users, scope, requirements, algorithms |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | System architecture, request flows, deployment topology |
| [`docs/REALTIME.md`](docs/REALTIME.md) | Realtime design of record: channels, claims, RLS, payloads, failure matrix |
| [`docs/DATABASE.md`](docs/DATABASE.md) | Data model, tenancy, indexing, retention |
| [`docs/DATABASE_MIGRATIONS.md`](docs/DATABASE_MIGRATIONS.md) | Prisma + raw SQL migration workflow and guardrails |
| [`docs/SUPABASE_SETUP.md`](docs/SUPABASE_SETUP.md) | Supabase project and key setup |
| [`docs/VERCEL_DEPLOYMENT.md`](docs/VERCEL_DEPLOYMENT.md) | Vercel deployment, limits, environment configuration |
| [`docs/STORAGE.md`](docs/STORAGE.md) | Cloudflare R2 document storage and sharing design |
| [`docs/API.md`](docs/API.md) | API conventions, endpoint groups, error format, versioning |
| [`docs/SECURITY.md`](docs/SECURITY.md) | Threat model, auth, RBAC, tenancy, RLS, privacy controls |
| [`docs/COMPLIANCE.md`](docs/COMPLIANCE.md) | Nepal privacy and health-record obligations (not legal advice) |
| [`docs/ROADMAP.md`](docs/ROADMAP.md) | Phases 0 through 11 and delivery gates |
| [`docs/DECISIONS.md`](docs/DECISIONS.md) | Architecture decision records and tooling provenance |
| [`docs/TESTING.md`](docs/TESTING.md) | Test strategy, quality gates, realtime and isolation tests |
| [`docs/IMPLEMENTATION_STATUS.md`](docs/IMPLEMENTATION_STATUS.md) | Current phase, completed work, verification gates, known gaps |
| [`docs/CHANGELOG.md`](docs/CHANGELOG.md) | Notable changes by phase |

## Design references and skills

OPDFlow uses external design skills as audit and floor tools, never as an override of [`DESIGN.md`](DESIGN.md):

- Hallmark (`nutlope/hallmark`) — floor rules and `sloplint` browser checks.
- Unmistakable (`AntonioCardenas/unmistakable`) — 57-rule offline scanner and foundation checks.
- agent-design-skill v2 (`TudeOrangBiasa/design-skill`) — 10 AI-slop tells and detector.

Curated `DESIGN.md` samples from `VoltAgent/awesome-design-md` live in [`docs/design-references/awesome-design-md/`](docs/design-references/awesome-design-md/) for reference only. No brand identity, palette, or typeface from that library may be copied into OPDFlow.

## Licence

Project code is the work of the OPDFlow authors. Third-party skills and reference material retain their own licences; see [`docs/DECISIONS.md`](docs/DECISIONS.md).
