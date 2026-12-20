# AGENTS.md — OPDFlow Contributor and Agent Guide

This file is the operating manual for every human or AI agent working in this repository. Read it fully before changing anything. Then read [`DESIGN.md`](DESIGN.md) before any UI work and [`docs/REALTIME.md`](docs/REALTIME.md) before touching realtime.

When this file and another document disagree, the order of authority is:

1. Explicit instruction from the project owner in the current task.
2. This file (`AGENTS.md`).
3. Domain specifications: `docs/REALTIME.md`, `docs/SECURITY.md`, `docs/DATABASE.md`, `docs/API.md`, `docs/COMPLIANCE.md`.
4. `DESIGN.md`.
5. Other documents in `docs/`.
6. External skill guidance.

## 1. Project identity

OPDFlow (Outpatient Department — Framework for Logical and Optimized Workflow) is a multi-clinic OPD management and universal digital health records platform for Nepal. It is a BCA 6th-semester project with commercial intent, so it is built to production standards from the first commit.

Success means a clinic can run its outpatient day end to end: register a patient, book or check in, queue by priority with a fair explanation, allocate a doctor, record the consultation and prescriptions, manage documents and lab steps, and read analytics computed from real activity. A platform operator can onboard, suspend, and overview multiple clinics without ever reading patient records.

Reject anything that only looks finished: fake metrics, invented testimonials, dead buttons, generic dashboards, placeholder copy, unused routes presented as features, or claims of legal compliance that have not been established.

## 2. Non-negotiables

These rules are not waived for speed, demo, or convenience.

1. **JavaScript only.** No `.ts` or `.tsx` files, no `tsconfig`, no TypeScript syntax. JSDoc comments are allowed for clarity.
2. **Stack is fixed for the MVP:** Vite + React + Tailwind CSS v4 + Radix/shadcn-style primitives + Motion + React Router + TanStack Query + React Hook Form + Zod on the client; Node.js + Express on the server; Prisma ORM with PostgreSQL; Better Auth; Supabase PostgreSQL + Supabase Realtime; Cloudflare R2 for private files; Vercel for deployment.
3. **No alternative realtime infrastructure.** No Socket.IO, no Redis, no Pusher/Ably, no separate WebSocket server, no background worker or cron. Supabase Realtime plus REST polling fallback is the only realtime mechanism.
4. **Database is the source of truth.** Realtime messages are disposable notifications. Every mutation is validated and persisted by the API in a transaction first. Never write state that exists only in a broadcast, a socket, or client memory.
5. **No PHI or PII in realtime payloads.** Events carry IDs, enum statuses, version numbers, timestamps, and safe operational numbers only. Never names, phone numbers, dates of birth, addresses, diagnoses, prescriptions, document titles, storage keys, or share tokens. The payload test suite must include a forbidden-key snapshot test.
6. **Tenant isolation is enforced in depth.** Every request resolves the user, active clinic membership, and role server-side. Every tenant query is scoped by `clinic_id`. Tenant database transactions run under RLS via `withTenant()`. Channel access is checked by Realtime RLS. Client-supplied clinic IDs are never trusted.
7. **Sensitive data stays private.** R2 bucket is private; keys are opaque; downloads are short-lived signed URLs; share tokens are stored hashed; RLS is fail-closed; no secrets in code, logs, responses, or git.
8. **Compliance claims are honest.** Document Nepal privacy and health-record obligations in `docs/COMPLIANCE.md`, design toward them, and do not write "compliant", "certified", or "HIPAA-compliant" anywhere as a product claim.
9. **Real data only.** No fabricated statistics, KPIs, testimonials, logos, customer counts, ratings, or activity charts. Where there is no data, show an empty state that explains what will appear and how it is computed. Forecasts are labelled projections and are not shown with fewer than 14 days of clinic data.
10. **Every control works.** No dead buttons, no `href="#"` navigation, no forms that pretend to submit. Loading, empty, error, disabled, and success states are part of "done".
11. **One API function on Vercel.** The Express app is exported through `api/[...path].js`. Do not add a second API function, a long-running server, or a database connection held at module scope outside Prisma's managed client.
12. **No secrets, no real patient data in the repository.** `.env` files, dumps, documents, and generated patient data are gitignored. Seed data is synthetic and clearly labelled.
13. **Do not silently change the architecture.** Decisions of record live in `docs/DECISIONS.md`. If a verification gate fails, stop and follow the documented fallback in `docs/REALTIME.md`, recording the outcome.

## 3. Architecture at a glance

- **Frontend** is a Vite-built React single-page app deployed on Vercel, routed by React Router. Server state is fetched and cached with TanStack Query. Forms use React Hook Form with Zod schemas shared conceptually with API validation.
- **API** is an Express app running as one Vercel serverless function (`api/[...path].js`); locally it runs through a small Node entry for development and Supertest for tests. Routes are mounted under `/api`. The Vercel rewrite sends `/api/*` to the function.
- **Auth** is Better Auth with the Prisma adapter, email + password only, Argon2id hashing via `hash-wasm`, database-backed sessions, and HttpOnly/Secure/SameSite=Lax cookies. Accounts are invitation-only; there is no public sign-up. User IDs are UUIDs.
- **Database** is Supabase PostgreSQL accessed with Prisma. Runtime uses the Supabase transaction pooler with a direct URL for migrations. Business invariants that Prisma cannot express (partial exclusion constraints, RLS policies, grants, publication membership, triggers) live in raw SQL migrations.
- **Realtime** uses Supabase Realtime GoTrue-compatible client auth with a custom HS256 JWT minted per session and active clinic by `GET /api/realtime/token`. Clients join private Broadcast channels. Postgres Changes is limited to `appointments`, `queue_entries`, and `doctor_availability` and used only as change hints. Server Broadcasts are published after commit, with the event row inserted in the same transaction as the change. See `docs/REALTIME.md`.
- **Storage** is private Cloudflare R2 with a local adapter for development. The API issues presigned uploads, confirms uploads, and issues 60-second signed download URLs through authenticated routes.
- **Email** is a development outbox only. There is no production email provider in the MVP.

```
Browser (Vite SPA) ──HTTPS──► Vercel: static SPA + /api/* Express function ──► Supabase Postgres (pooler)
        │                                     │                                  │
        └──────────── WSS ───────────────────┼──────► Supabase Realtime ◄───────┘
                                              └──────► Cloudflare R2 (private)
```

## 4. Repository map

Directories are created as their phase lands. This is the target layout.

```
/
├─ AGENTS.md
├─ DESIGN.md
├─ README.md
├─ .env.example
├─ .gitignore
├─ vercel.json
├─ vite.config.js
├─ eslint.config.js
├─ playwright.config.js
├─ vitest.config.js
├─ prisma.config.mjs
├─ api/
│  └─ [...path].js              # Vercel serverless entry (Express app)
├─ prisma/
│  ├─ schema.prisma
│  ├─ migrations/               # Prisma SQL migrations, including raw SQL objects
│  └─ seed.js
├─ server/
│  ├─ app.js                    # Express app assembly
│  ├─ index.js                  # Local Node entry only
│  ├─ config/                   # env parsing and validation
│  ├─ middleware/               # auth, tenant, rbac, error handler, rate limits, origin checks
│  ├─ lib/                      # db (withTenant), realtime signing/publish, storage, outbox, audit
│  ├─ modules/                  # auth, clinics, staff, patients, appointments, queue, clinical, lab, documents, analytics, platform
│  └─ validators/               # Zod request schemas
├─ src/
│  ├─ main.jsx, App.jsx, router.jsx
│  ├─ styles/                   # Tailwind v4 entry, @theme tokens
│  ├─ components/               # ui primitives, layout, Flow Rail, charts, states
│  ├─ features/                 # auth, clinic-switcher, patients, appointments, queue, consult, documents, lab, analytics, platform
│  ├─ lib/                      # api client, query client, supabase client, realtime registry, hooks
│  └─ pages/                    # public, auth, app, platform, display
├─ tests/
│  ├─ unit/, integration/       # Vitest + Supertest
│  └─ e2e/                      # Playwright
├─ docs/                        # project documentation (index below)
└─ docs/design-references/awesome-design-md/   # reference-only curated DESIGN.md samples
```

## 5. Commands

The scripts below are the contract; Phase 1 defines them in `package.json`. Do not invent alternate commands in CI or docs.

| Command | Purpose |
|---|---|
| `npm run dev` | Run Vite and the local Express API together |
| `npm run dev:web` / `npm run dev:api` | Run either side only |
| `npm run build` | Production build of the frontend |
| `npm run lint` | ESLint across app, server, tests, and config |
| `npm run test` | Vitest unit and integration tests |
| `npm run test:watch` | Vitest in watch mode |
| `npm run test:e2e` | Playwright end-to-end tests |
| `npm run db:generate` | Generate Prisma client |
| `npm run db:migrate` | Apply migrations in development |
| `npm run db:deploy` | Apply migrations in deployment/CI |
| `npm run db:seed` | Seed labelled demo data (refuses to run against production) |
| `npm run db:reset` | Reset local database and reseed; development only |
| `npm run verify:realtime` | Run realtime verification gates G1–G4 and print a report |
| `npm run check` | `lint` + `test` + `build`; the local pre-commit gate |

Destructive database commands (`db:reset`, force push, dropping schemas) require explicit human confirmation and must never run against a hosted Supabase project without written approval in the task.

## 6. Coding standards

- **Language and modules:** modern ES modules in JavaScript. Server code uses `.js` with `"type": "module"`. Use explicit imports, no circular dependencies between modules.
- **Naming:** `camelCase` for values and functions, `PascalCase` for React components, files for components in PascalCase and other files in kebab-case. Database tables use `snake_case` plural names; Prisma models use `PascalCase` with `@@map`.
- **Validation at the boundary:** every route parses params, query, and body with a Zod schema. Never pass raw `req.body` into Prisma. Reject unknown fields where practical.
- **Errors:** use typed application errors (`AppError` with status, code, safe message) and one central error handler. Responses use the format in `docs/API.md` (`{ error: { code, message, details?, requestId } }`). Never leak stack traces, SQL, or secrets. Log with request IDs.
- **Authorization:** authenticate, then authorize, then load data. Role checks are explicit per route. Tenant scoping is mandatory in the query itself, not a post-filter.
- **Transactions:** any operation that changes more than one row, touches the queue, or publishes an event runs in one `prisma.$transaction` (or `withTenant` transaction). Write the realtime event row inside the same transaction. Publish only after commit.
- **Time:** store UTC `timestamptz`; format for `Asia/Kathmandu` in the UI. Queue "day" boundaries use the clinic timezone. Calculate elapsed time from server timestamps.
- **Money:** `NUMERIC(12,2)` in PostgreSQL and string/Decimal handling in Node; format as NPR in the UI. Never use floats for currency.
- **IDs:** UUIDs generated by the database or application (`gen_random_uuid()` as default). Never use sequential integers as public identifiers.
- **Logging:** structured logs with requestId, userId, clinicId, route, status, duration. Never log passwords, tokens, cookies, authorization headers, document contents, or patient clinical data.
- **Dependencies:** add only what is needed and justified. Ask before adding a second library for a job the chosen stack already covers. Pin versions via lockfile. No dependency that requires TypeScript.
- **Comments:** explain non-obvious why. Do not leave commented-out code, TODOs without an issue/phase reference, or placeholder handlers.

## 7. Security and privacy

Full detail is in `docs/SECURITY.md`. The rules an agent must never break:

- **Auth:** Better Auth is the only identity system. No Supabase Auth, no custom login endpoint that bypasses Better Auth. Passwords are hashed with Argon2id via `hash-wasm`. Sessions are database-backed; cookies are `HttpOnly`, `Secure` outside localhost, `SameSite=Lax`, and `Path=/`. State-changing requests are protected by origin checks and the session cookie; CORS is an allowlist, not `*`.
- **Roles:** platform roles are separate from clinic roles.
  - `SUPER_ADMIN` — platform console only: create clinics, suspend/reactivate, view aggregate metrics and platform audit log. **Never reads patient records, consultations, documents, or staff clinical activity.**
  - Clinic roles: `CLINIC_ADMIN`, `DOCTOR`, `NURSE`, `RECEPTIONIST`, `LAB_TECHNICIAN`. Access is granted by clinic membership; permissions are enforced server-side per route.
  - A user may belong to several clinics. The active clinic is part of the session/membership resolution and is never inferred from a request body alone.
- **Suspension:** suspending a clinic or membership blocks API access and realtime immediately on the next request/token refresh. Existing realtime tokens are short-lived (5 minutes); channel access re-checks membership through token refresh and the API rejects new tickets for suspended clinics. The token endpoint refuses to mint for suspended clinics/memberships.
- **Rate limits:** login, invitation acceptance, share-token access, upload signing, and realtime token minting are rate limited. In-memory limits are acceptable only for local development; hosted limits must use a shared store or platform-level firewall rather than Socket.IO/Redis infrastructure. If no shared store exists, document the limitation and use Vercel/edge controls.
- **Uploads:** MIME and size checked before signing and again on confirmation. Files are untrusted content; never render them inline from the app origin. Downloads are via short-lived signed URLs with `Content-Disposition` where appropriate.
- **Audit:** append-only `audit_logs` for auth-sensitive actions, clinic lifecycle, staff changes, record changes, document shares and access, and manual queue allocation overrides. Audit entries never store secrets or clinical payloads.
- **No secrets in chat or git.** Environment variables are documented in `.env.example` without values. Real values live in the local `.env` or Vercel/Supabase settings.

## 8. Realtime rules

`docs/REALTIME.md` is the design of record. Key rules:

1. Only the server mints realtime tokens. `GET /api/realtime/token` verifies the Better Auth session, resolves the active clinic membership, and signs a 5-minute HS256 JWT. Claims include `sub`, `role: 'authenticated'`, `aud: 'authenticated'`, `clinic_id`, `app_role`, optional `doctor_id`, `iat`, `exp`, `jti`. No client-supplied clinic ID is accepted.
2. All channels are private. The allowed channel patterns are:
   - `clinic:{clinicId}:queue`
   - `clinic:{clinicId}:appointments`
   - `clinic:{clinicId}:clinical`
   - `clinic:{clinicId}:lab`
   - `clinic:{clinicId}:doctor:{doctorId}`
   - `clinic:{clinicId}:presence`
   - `clinic:{clinicId}:display`
   - `user:{userId}`
   - `platform:clinics` (SUPER_ADMIN only)
3. Realtime authorization is enforced by RLS on `realtime.messages` through `app.can_access_topic(topic)` and JWT claims. Clients may not broadcast. Only the server publishes, through the Supabase Broadcast REST endpoint with the server-only secret key. Presence (`extension = 'presence'`) is the only client write allowed.
4. Postgres Changes subscribes only to `appointments`, `queue_entries`, and `doctor_availability` as change hints. Waiting-room displays never subscribe to tables.
5. Every event uses the versioned envelope in `docs/REALTIME.md` and contains no PHI/PII. Add new event types to the payload snapshot test and the forbidden-key test.
6. Publish after commit only. `realtime_events` is written in the same transaction as the business change. Publish failure never fails the HTTP request; record the failure and expose it to admins via the drain endpoint. No outbox worker, queue, or cron.
7. Client consumption goes through the shared channel registry and `useRealtimeChannel()`. On `SUBSCRIBED`, resync by invalidating the relevant React Query keys. Dedupe by event `id` and entity `version`. Poll while disconnected. One realtime client per tab; at most three channels subscribed at once; tear down on route change, clinic switch, logout, and unmount.
8. Presence is never a source of truth. Show "live" only from successful channel state; show staff presence only as a convenience and derive availability from `doctor_availability`.
9. Verification gates **G1** (custom HS256 JWT accepted) and **G2** (Supavisor + `SET LOCAL ROLE` compatibility) must be reported before realtime features are declared working. If G1 fails, stop and follow the documented Broadcast-only development/polling fallback. If G2 fails, stop and follow the documented service-layer guard fallback rather than silently weakening RLS.

## 9. Database rules

- Prisma is the schema and migration tool. Migration history lives in `prisma/migrations`. Every schema change is a committed migration; never edit an applied migration.
- Runtime Prisma connects through the Supabase transaction pooler (`DATABASE_URL`, with `?pgbouncer=true&connection_limit=1`). Migrations use `DIRECT_URL` (session/direct connection) via `prisma.config.mjs`. Never run migrations through the pooler.
- Tenant transactions use `withTenant()`: open an interactive transaction, `SET LOCAL ROLE authenticated`, set `request.jwt.claims` for the active membership, execute, commit. Do not use session-level `SET ROLE` on the pooler. If G2 shows this is incompatible with Supavisor, stop and use the documented service-layer guard fallback; do not downgrade RLS on the realtime path.
- Business invariants use database constraints where possible: foreign keys, unique constraints, check constraints, partial unique indexes, and an exclusion constraint preventing overlapping active appointments for the same doctor.
- Append-only tables (`audit_logs`, `queue_events`, `document_share_accesses`) are never updated or deleted by the application. `realtime_events` is retained for 7 days and purged opportunistically by the admin drain endpoint or a maintenance script, not by a cron.
- Queue token generation uses an atomic `queue_counters` increment inside the same transaction that creates the queue entry. Never read-max-then-insert.
- Soft deletion is used only where the domain requires history (for example staff/clinic lifecycle). Clinical records are not silently deleted; corrections are audited.
- Seed data is synthetic, Nepali-context, deterministic, and labelled demo. The seed script refuses to run when `NODE_ENV=production` or when the target database is not explicitly local/demo.

## 10. Frontend and design rules

`DESIGN.md` at the repository root is the canonical visual contract. Read it before writing any UI. The rules most often broken:

- **Signature:** the Flow Rail is OPDFlow's one distinctive visual element. Do not add competing gimmicks.
- **Palette:** only tokens from `DESIGN.md`. No default Tailwind indigo/violet/purple, no purple-blue gradients, no neon glows, no glassmorphism. Colour and font values come from declared tokens, not literals scattered through components.
- **Type:** Inter for UI, DM Sans for wordmark/display only, tabular numerals for tokens, timers, counts, and tables. No third typeface.
- **Radii:** 4 / 6 / 8 / 12 px from tokens only. No arbitrary radii.
- **Depth:** 1px borders and surface steps, not stacked shadows. Shadows only on genuinely floating layers (popover, dialog, toast).
- **Motion:** use Motion sparingly, 120/180/240 ms, transform/opacity only, never `transition: all`, and honour `prefers-reduced-motion: reduce`. No idle decorative animation loops.
- **Theme:** light theme first. Dark display surface for waiting-room TV only. Dark mode and branding beyond logo + display name are deferred.
- **States:** every screen and data view implements loading, empty, error, and populated states; every action shows pending and result. Empty states say what data will appear and where it comes from.
- **Accessibility:** semantic landmarks, labelled controls, visible focus, 44px minimum touch targets, contrast AA, keyboard-complete dialogs/menus/queue actions, status not communicated by colour alone.
- **Copy:** plain, specific clinic language (for example "Check in patient", not "Supercharge your workflow"). No filler marketing, no invented proof, no emoji as icons.
- **Icons and charts:** one icon family (Lucide), one stroke system, currentColor. Charts are hand-built accessible SVG using the design tokens, with text alternatives and tables where useful.
- **Shell:** desktop sidebar with clinic switcher; topbar; mobile sheet for navigation and clinic switching. Public landing, auth, app, display, and platform surfaces each have a clear mode; dashboards open into work and are not wrapped in marketing hero banners.

## 11. Quality gates and testing

See `docs/TESTING.md` for the full strategy.

- For each phase: `npm run lint`, `npm run test`, and `npm run build` must pass. E2E is required for user-facing flows in that phase.
- **Unit:** queue scoring and ordering, aging, skip/re-entry, doctor allocation scoring and tie-breaks, waiting-time estimation, forecasting thresholds, Zod schemas, formatting helpers.
- **Integration (Supertest + real Postgres):** auth and session cookie behaviour, RBAC matrix per role, clinic scoping, invitation lifecycle, appointment/queue transactions, idempotent mutations, realtime event persistence, suspension blocking, R2 adapter with local fake.
- **Database tests:** migrations apply from scratch, RLS blocks cross-tenant reads, `withTenant` sets role/claims correctly, exclusion constraint rejects double-booking, token counters are atomic under concurrency.
- **Realtime tests:** token claims and expiry, private-channel authorization allowed/denied per role and clinic, payload forbidden-key snapshot, publish-after-commit, publish failure does not fail the request, dedupe and resync behaviour, no subscriptions on public pages or waiting-room display tables.
- **E2E (Playwright):** login, clinic switcher, invite staff, create appointment, check-in, queue ordering, call/start/complete, consultation save, document upload and share, analytics from real activity, Super Admin onboarding/suspension, cross-clinic isolation, suspended-clinic access denial, realtime update arriving on a second browser context. Tests must use real state created through the UI/API, never mocked metrics.
- **Design checks:** before shipping UI, run the skill scanners in section 14 where applicable. P0/P1 findings block or require a recorded waiver in the phase summary. Manual viewport check at 1440×900 and 390×844.
- **Definition of green:** tests are not skipped or loosened to pass. If a gate fails, fix the cause or stop and report with evidence.

## 12. Git and commits

- Work happens on the repository's main branch unless the owner asks for a feature branch. Do not rewrite published history or force push.
- Commits use Conventional Commits: `type(scope): summary` with types `feat`, `fix`, `chore`, `docs`, `test`, `refactor`, `perf`. One logical change per commit. Phase boundaries get their own commit.
- Do not commit: `.env`, credentials, generated clients, build output, Playwright artifacts, or database dumps. Check `git status` before staging.
- Phase 0 commit message is `chore: establish project architecture and planning`. Phase 1 is `chore: establish full-stack project foundation`. Later phases use `feat(scope): ...` or `chore(phase-n): ...` consistent with prior commits.
- Never claim a push or deployment succeeded without checking the command output.

## 13. Agent workflow and ownership

1. **Locate the phase.** Read `docs/IMPLEMENTATION_STATUS.md` and `docs/ROADMAP.md`. Work only on the current phase unless the owner asks otherwise.
2. **Read the relevant documents** for the phase before coding. For realtime, `docs/REALTIME.md`; for schema, `docs/DATABASE.md` and `docs/DATABASE_MIGRATIONS.md`; for UI, `DESIGN.md`.
3. **Plan within scope.** Keep changes aligned with the phase deliverables. Do not add speculative infrastructure or alternative stacks.
4. **Implement in slices:** schema and migration, server module and validation, tests, client feature, E2E, docs.
5. **Run gates** for the slice. Fix failures before moving on.
6. **Update docs:** `docs/IMPLEMENTATION_STATUS.md`, `docs/TESTING.md` results or coverage notes, `docs/CHANGELOG.md`, and `docs/DECISIONS.md` for any decision that a future contributor could reverse by accident.
7. **Commit** with the phase's conventional message when the phase gate passes. Report what was done, what was verified, what was not, and any blocker.
8. **Stop and report** when a verification gate fails (G1–G4), when credentials are required, or when a decision conflicts with an established rule.

Subagents may be used for exploration, documentation, or independent review. The agent that makes the change owns its tests and verification. Never ask a subagent to make architectural decisions or to bypass these rules.

## 14. Tooling and design references

OPDFlow uses four external design resources, installed/vendored in Phase 0:

| Tool | Source | Installed at / path | Role |
|---|---|---|---|
| Hallmark v2.0.0 (MIT) | `nutlope/hallmark` | `~/.agents/skills/hallmark` | Floor rules and `sloplint` browser checks |
| Unmistakable v1.2.1 (MIT) | `AntonioCardenas/unmistakable` | `~/.agents/skills/unmistakable` | 57-rule offline scanner and 18 ship-readiness foundations |
| agent-design-skill v2.1.2 (Apache-2.0) | npm `agent-design-skill` from `TudeOrangBiasa/design-skill` | `~/.agents/skills/design-skill` | 10 AI-slop tells and detector |
| awesome-design-md (MIT) | `VoltAgent/awesome-design-md` | `docs/design-references/awesome-design-md/` | Curated reference `DESIGN.md` samples; not a skill |

**Precedence:** user brief → root `DESIGN.md` → skill gates/scanners as advisory floor → reference library. Reference material is never copied as OPDFlow's own palette, type, logo, content, or layout.

**Prohibited invocations:** never run skill commands that write or replace root `DESIGN.md` — Unmistakable `init`, `system`, and `document`; agent-design-skill `shape` and `craft --document`; Hallmark theme deals. OPDFlow's `DESIGN.md` is authored and canonical. Waive a skill rule that conflicts with `DESIGN.md` only with a recorded reason (for example, Unmistakable flags Inter as a default; OPDFlow pins Inter deliberately in `DESIGN.md`).

**Allowed verification commands (advisory, additive):**

- Hallmark: `sloplint` against built/public UI when `puppeteer-core` and Chrome are available.
- Unmistakable: `python3 scripts/detect_slop.py <target>` and `python3 scripts/check_foundations.py <root>`. Python 3.8+ is present on the development machine; CI runs these only where Python is available.
- agent-design-skill: `node scripts/detector.mjs <target>`.

Resolve P0/P1 findings or record a waiver with the reason. Do not re-interview the owner with grilling-style workflows on an already approved plan.

## 15. Definition of done

A task is done only when:

- The change matches the phase scope and the documents above.
- Code is JavaScript-only and follows the stack and patterns already in the repo.
- Every new route validates input and enforces auth, role, and clinic scope.
- New multi-row business operations are transactional; realtime event rows are written in-transaction and published after commit; no PHI is in the payload.
- UI work follows `DESIGN.md`, includes all states, works at mobile and desktop widths, and is keyboard accessible.
- Tests cover the new behaviour at the appropriate level and `npm run lint`, `npm run test`, `npm run build` pass. E2E covers user-facing flows.
- No dead controls, placeholder metrics, or unlabelled demo content exist.
- `docs/IMPLEMENTATION_STATUS.md` and `docs/CHANGELOG.md` are updated. Decisions and deviations are recorded in `docs/DECISIONS.md`.
- Changes are committed with a conventional message. Nothing is pushed or deployed unless verified.

## 16. Documentation index

| Document | Read when |
|---|---|
| `DESIGN.md` | Any UI, layout, chart, token, or copy work |
| `docs/DESIGN_REFERENCES.md` | Provenance and rules for vendored reference samples |
| `docs/PROJECT_SPEC.md` | Understanding requirements, users, scope, algorithms |
| `docs/ARCHITECTURE.md` | System shape, request flows, deployment topology, constraints |
| `docs/REALTIME.md` | Any realtime token, channel, RLS, payload, publish, or client subscription work |
| `docs/DATABASE.md` | Schema, entities, constraints, indexing, retention |
| `docs/DATABASE_MIGRATIONS.md` | Creating or reviewing migrations, `withTenant`, pooler rules |
| `docs/SUPABASE_SETUP.md` | Creating or configuring the hosted Supabase project |
| `docs/VERCEL_DEPLOYMENT.md` | Deploying, environment variables, Vercel limits |
| `docs/STORAGE.md` | Uploads, downloads, shares, R2 and local adapters |
| `docs/API.md` | Endpoint groups, conventions, errors, auth requirements |
| `docs/SECURITY.md` | Threat model, auth, RBAC matrix, tenancy, RLS, privacy controls |
| `docs/COMPLIANCE.md` | Nepal privacy/health-record obligations and honest claims |
| `docs/ROADMAP.md` | Phases, deliverables, gates, schedule intent |
| `docs/DECISIONS.md` | Architecture and tooling decisions of record |
| `docs/TESTING.md` | Test levels, commands, design checks, gate evidence |
| `docs/IMPLEMENTATION_STATUS.md` | What exists now, what is verified, what is blocked |
| `docs/CHANGELOG.md` | History of notable changes |
