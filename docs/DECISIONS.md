# Architecture and Tooling Decisions of Record

Decisions here are binding until superseded by a newer entry with the owner's approval. Record deviations with context, not silent edits.

## ADR-001 — Application stack (JavaScript-only)

- **Decision:** Frontend Vite + React (JSX, JavaScript only), Tailwind CSS v4, Radix/shadcn-style primitives, Motion, React Router, TanStack Query, React Hook Form, Zod. Server Node.js + Express on Vercel as one function. Prisma ORM. Vitest, React Testing Library, Supertest, Playwright. npm.
- **Rationale:** Owner requires JavaScript only (no `.ts`/`.tsx`/`tsconfig`); the chosen libraries cover routing, server state, forms, validation, accessible primitives, subtle motion, and real browser testing without extra frameworks.
- **Rejected:** TypeScript (explicitly overridden by owner), Next.js (single Vercel function constraint and simpler SPA + API separation), multiple serverless API functions.
- **Status:** Accepted (Phase 0).

## ADR-002 — Supabase PostgreSQL replaces Aiven; Prisma connection strategy

- **Decision:** Supabase PostgreSQL is the primary database. Runtime uses the Supabase transaction pooler (`DATABASE_URL`, `?pgbouncer=true&connection_limit=1`); Prisma CLI migrations use `DIRECT_URL` (direct connection or session pooler on 5432) through `prisma.config.mjs`.
- **Rationale:** One provider for database and Realtime, managed backups, region near Nepal (Mumbai/Singapore). Transaction pooling protects serverless connection limits; migrations require a session/direct connection.
- **Rejected:** Aiven PostgreSQL (earlier option superseded), running migrations through the pooler, ORM-less SQL layer.
- **Status:** Accepted (Phase 0).

## ADR-003 — Supabase Realtime only (Broadcast + Presence + limited Postgres Changes)

- **Decision:** Use Supabase Realtime with private Broadcast channels, Presence, and Postgres Changes restricted to `appointments`, `queue_entries`, and `doctor_availability`. No Socket.IO, Redis, Pusher, Ably, custom WebSocket server, or other realtime infrastructure. Database is the source of truth; realtime events are hints/notices.
- **Rationale:** No always-on server or extra infrastructure; fits Vercel serverless and Supabase; RLS provides channel/row authorization.
- **Rejected:** Socket.IO/Redis (earlier direction superseded, needs long-running state and extra infra), polling-only as primary, Realtime Postgres Changes on all tables (PHI exposure risk and scale).
- **Status:** Accepted (Phase 0).

## ADR-004 — Realtime identity: server-minted HS256 JWT

- **Decision:** `GET /api/realtime/token` verifies the Better Auth session and active membership, then signs a 5-minute HS256 JWT with `SUPABASE_JWT_SECRET` with claims `{ sub, role: 'authenticated', aud: 'authenticated', clinic_id, app_role, doctor_id?, iat, exp, jti }`. Supabase Auth is not used. `sub` must be a UUID. Platform context uses `app_role: 'SUPER_ADMIN'` with `clinic_id: null` for `platform:clinics` only. Client uses `createClient(url, publishableKey, { accessToken })`.
- **Rationale:** Keeps authorization claims server-controlled, avoids a second identity system, short TTL limits stale access after suspension, and matches Supabase Realtime's custom JWT support.
- **Risk/gate:** Depends on target Supabase project exposing a legacy HS256 JWT secret and accepting custom JWTs (Gate G1). If only asymmetric keys exist, stop and report; fallback per `docs/REALTIME.md` §11.
- **Status:** Accepted (Phase 0); verification pending G1.

## ADR-005 — Realtime RLS, grants, and topic authorization

- **Decision:** All channels private. Revoke all privileges on `public` from `anon`/`authenticated` and default privileges. Grant `SELECT` on the three publication tables and only the tenant-table DML the API needs as `authenticated`. Enable RLS everywhere; policies use `auth.jwt()` claims for `clinic_id`/`app_role`/`sub`; restrictive `app.is_api_transaction()` guard policies require the transaction-local flag set by `withTenant()` for API-only tenant tables and all publication-table writes (ADR-022). RLS on `realtime.messages` uses `app.can_access_topic(realtime.topic())`; client INSERT allowed only for presence; no client broadcast. Channel set: `clinic:{id}:{queue|appointments|clinical|lab|doctor:{doctorId}|presence|display}`, `user:{id}`, `platform:clinics`.
- **Rationale:** Defense in depth independent of Express checks; prevents eavesdropping across clinics and roles; limits blast radius of client bugs.
- **Rejected:** Public channels with sanitized payloads (rejected for privacy/metadata leakage), client broadcasts, wildcard authorization.
- **Status:** Accepted (Phase 0); SQL implemented in Phase 1.

## ADR-006 — API tenant enforcement via `withTenant()` (Prisma/RLS) with G2 fallback

- **Decision:** Tenant API transactions use `withTenant()`: Prisma interactive transaction + `SET LOCAL ROLE authenticated` + `set_config('request.jwt.claims', ..., true)` + Prisma queries; service-layer authorization also applied. Gate G2 verifies compatibility with Supavisor transaction pooling. If G2 fails, stop and request approval for the documented fallback: service-layer guards on API queries while retaining RLS on the Realtime path; never weaken Realtime RLS.
- **Rationale:** Makes database RLS active in API paths without a separate DB connection per tenant; transaction-local settings are safe with pooling if supported.
- **Status:** Accepted (Phase 0); verification pending G2.

## ADR-007 — Realtime payload envelope and publish-after-commit path

- **Decision:** Versioned envelope `{v:1,id,type,clinicId,occurredAt,entity:{type,id,version},data}` with allowlisted non-PHI fields. Business write + `realtime_events` row in one transaction. After commit, POST to Supabase Broadcast REST `POST {SUPABASE_URL}/realtime/v1/api/broadcast` with `private: true`, `SUPABASE_SECRET_KEY` server-only, 2s timeout, 2 retries. Publish failure never fails the request. `realtime_events` retained 7 days; `POST /api/platform/realtime/drain` for super admin; no outbox worker/cron.
- **Rationale:** No dual-write atomicity gap with external systems; business success independent of Realtime availability; auditable retries; minimal infrastructure.
- **Rejected:** Publishing inside the transaction, failing the request on publish failure, background workers/cron, including row data/PHI in payloads.
- **Status:** Accepted (Phase 0).

## ADR-008 — Client realtime contract

- **Decision:** One Supabase client per tab; shared channel registry; `useRealtimeChannel()`; max three active channels; on `SUBSCRIBED` invalidate declared query keys and refetch; dedupe by event `id` and `entity.version`; statuses `live|reconnecting|offline`; polling fallback while not live; cleanup on unmount, route change, clinic switch, logout; token 401 refresh once then sign-out. Presence is staff-only metadata and never source of truth.
- **Rationale:** Prevent duplicate subscriptions/leaks, guarantee convergence after missed events, bound connections, and keep UI honest about connectivity.
- **Status:** Accepted (Phase 0).

## ADR-009 — Auth: Better Auth only, invitation-only accounts, Argon2id

- **Decision:** Better Auth with Prisma adapter, email + password, Argon2id hashing via `hash-wasm`, database sessions, UUID user IDs, HttpOnly/Secure/SameSite=Lax cookies, origin checks, rate limits, public sign-up disabled; initial accounts via invitation or guarded seed/bootstrap. Platform role is separate from clinic membership.
- **Rationale:** Single identity system, strong password hashing, server-revocable sessions, no self-registration for a clinic system.
- **Rejected:** Supabase Auth, custom JWT/session auth, public self-signup, bcrypt-only.
- **Status:** Accepted (Phase 0).

## ADR-010 — Multi-clinic scope and full console in MVP

- **Decision:** The MVP includes multi-clinic users, active clinic persistence, clinic switcher, invitation/staff management, clinic settings, platform Super Admin console (onboarding, suspend/reactivate, aggregate metrics, platform audit), and clinic-scoped data everywhere. Super Admin never reads patient records. Branding limited to logo + display name; fixed design tokens.
- **Rationale:** Owner selected full multi-clinic console; tenancy cannot be retrofitted cheaply; avoids a single-clinic UI that would need rewriting.
- **Status:** Accepted (Phase 0).

## ADR-011 — Document storage: Cloudflare R2 with local adapter

- **Decision:** Private R2 bucket, opaque keys, direct presigned uploads, HEAD + magic-byte completion check, 60-second signed downloads, hashed share tokens (token in URL fragment, posted in JSON body), expiry/access limits/revocation, append-only access log. Local filesystem adapter for development, refused in production. No virus scanning in MVP (documented limitation).
- **Rationale:** Keeps large files out of the Vercel function, preserves privacy via short-lived capabilities, and is testable locally.
- **Rejected:** Public buckets, sending files through API, storing raw share tokens.
- **Status:** Accepted (Phase 0).

## ADR-012 — Email: development outbox only

- **Decision:** Invitations and password resets in development are written to a local outbox (`.tmp/outbox`, gitignored) with optional dev preview; no Resend or other vendor in the MVP.
- **Rationale:** Avoids extra accounts/keys and accidental real emails during an academic build; production email requires a future decision and template review.
- **Status:** Accepted (Phase 0).

## ADR-013 — Queue and allocation algorithms

- **Decision:** Priority score `base + min(effective wait minutes, 120)` with bases Emergency 240, High 120, Normal 0; ties by original `waiting_since` then entry UUID. Skip/re-entry creates a new linked entry preserving wait credit. Token numbers atomically incremented per clinic/day. Doctor allocation greedy by queue order, eligibility (availability/department/service/active/capacity), minimize `load = waiting + 1.5 * inConsultation + 0.5 * upcomingAppointmentsNextHour`, ties by earliest availability then doctor UUID; explanation stored in JSONB; manual override requires a reason. Waiting estimate from observed median consultation durations with honest insufficient-data state.
- **Rationale:** Deterministic, explainable, fair aging prevents starvation, ties are reproducible, and decisions are auditable.
- **Status:** Accepted (Phase 0); unit tests in Phase 6.

## ADR-014 — Analytics and forecasting honesty

- **Decision:** Analytics computed from real transactional records; include date range and sample size; show empty states for missing data. Forecasts use SES/Holt only with ≥14 daily observations, labelled projection with method/window. No fake metrics, sample charts on fresh clinics, or default dashboards with invented numbers.
- **Rationale:** Owner requirement; aligns with academic integrity and commercial trust.
- **Status:** Accepted (Phase 0).

## ADR-015 — Design contract and visual system

- **Decision:** Root `DESIGN.md` is canonical. Light theme first; dark only for waiting-room display. Teal palette `#0F766E` family, Inter UI, DM Sans wordmark/display, radii 4/6/8/12, restrained shadows, Motion 120/180/240ms, Flow Rail as the single signature, hand-built accessible SVG charts. No gradients/glass/emoji/fake stats. No `docs/DESIGN_SYSTEM.md` (superseded by `DESIGN.md`).
- **Rationale:** Consistent distinctive design; prevents skill defaults or generic AI-slop dashboards.
- **Status:** Accepted (Phase 0).

## ADR-016 — Design skills and reference library

- **Decision:** Install Hallmark v2.0.0 (nutlope/hallmark, MIT), Unmistakable v1.2.1 (AntonioCardenas/unmistakable, MIT), and agent-design-skill v2.1.2 (npm package from TudeOrangBiasa/design-skill, Apache-2.0) into `~/.agents/skills/{hallmark,unmistakable,design-skill}`. Vendor a curated 12-brand subset of `VoltAgent/awesome-design-md` (MIT, commit `f263c872e7ca1d41581cfee762df0017ce9018cc`) under `docs/design-references/awesome-design-md/`. awesome-design-md is reference material, not an agent skill. Skills are audit/floor tools; `DESIGN.md` always wins; commands that overwrite `DESIGN.md` are prohibited. Waive conflicts (e.g., Inter flagged as default) with recorded reasons.
- **Rationale:** Owner requested these tools; they provide additional slop detection and accessibility/SEO checks while OPDFlow retains its own visual identity.
- **Status:** Accepted and installed (Phase 0). Paths and versions recorded in `AGENTS.md` §14.

## ADR-017 — Git and phase commits

- **Decision:** Work on `main` (owner-managed `origin`); conventional commits; Phase 0 commit `chore: establish project architecture and planning`; Phase 1 commit `chore: establish full-stack project foundation`; later phases use conventional messages. No force push or history rewrite.
- **Status:** Accepted (Phase 0).

## ADR-018 — Real doctor role access to clinic-wide data vs own/assigned scope

- **Decision (initial):** Doctors default to their own schedule, assigned queue entries, and own/covering consultations. Clinic-wide aggregate analytics are readable; clinical content of other doctors is not exposed through list/detail endpoints unless an explicit covering relationship is added in a later documented decision. Clinic admins manage operations and do not read clinical note content by default; receptionists and lab technicians never receive clinical notes.
- **Rationale:** Least privilege for PHI; matches `docs/SECURITY.md` matrix. Revisit with owner if clinic operations require broader doctor visibility; update matrix, tests, and docs together.
- **Status:** Accepted (Phase 0).

## ADR-019 — Waiting-room display authentication model

- **Decision:** Unauthenticated display route `/display/:slug` polls a sanitized public endpoint (`/api/public/display/:slug`) showing token numbers, rooms, and timestamps only. Live realtime on `clinic:{id}:display` is enabled only when the kiosk has an authenticated clinic staff session; no new anonymous realtime credential is invented. No patient names ever appear on the display or in display payloads.
- **Rationale:** Preserves "only server mints JWT from Better Auth session" and "all channels private" without adding a separate device-auth system. Polling at 5 seconds is adequate for waiting-room readability.
- **Status:** Accepted (Phase 0).

## ADR-020 — Local database testing harness (G3)

- **Decision:** Prefer Supabase CLI local stack when Docker is running; otherwise test with local PostgreSQL 17 plus a minimal `auth` schema shim (`auth.jwt()` reading `request.jwt.claims`, roles `anon`/`authenticated`, `realtime.messages` stub table) and test-only grants. Hosted Supabase remains required for real Realtime E2E (G1).
- **Rationale:** Docker daemon was not running in discovery; plain PG17 is available. Enables RLS/migration tests locally without blocking on Docker.
- **Status:** Accepted (Phase 0); harness built in Phase 1.

## ADR-021 — Compliance claims and Nepal privacy posture

- **Decision:** Document obligations from Nepal's Constitution, Privacy Act 2075 (2018), Electronic Transactions Act 2063 (2008), and sector public-health rules in `docs/COMPLIANCE.md`; never claim compliance or certification; mark legal review tasks before real patient use; keep synthetic demo data clearly labelled.
- **Rationale:** Honest representation, privacy-by-design, and avoiding fabricated legal assurance. Not legal advice.
- **Status:** Accepted (Phase 0).

## ADR-022 — API transaction guard for RLS (`app.api_transaction`)

- **Decision:** Tenant tables carry the DML grants `withTenant()` needs for role `authenticated`, because PostgREST/Realtime RLS evaluation and API tenant transactions share that role. Migration `20261220090200_api_transaction_guard` adds restrictive RLS policies requiring `app.is_api_transaction()` (`current_setting('app.api_transaction', true) = 'true'`) for all commands on API-only tenant tables, and for `INSERT`/`UPDATE`/`DELETE` on `appointments`, `queue_entries`, and `doctor_availability`. `withTenant()` sets that flag transaction-locally before any query. Publication-table `SELECT` remains available for Realtime change hints. `app.claim_text()` is `SECURITY DEFINER` with `SET search_path = ''`.
- **Rationale:** A browser holding a Realtime JWT executes as `authenticated` with `request.jwt.claims`; without the guard it could read or write other tenant tables (and writes on publication tables) through PostgREST. The transaction-local flag separates API transactions from direct PostgREST calls without weakening RLS on the Realtime path or relying on grants alone.
- **Rejected:** `SELECT`-only grants on publication tables (API transactions could not read/write tenant data as `authenticated`; RLS would be bypassed by a service-role connection instead), relying only on service-layer checks, session-level flags on the pooler.
- **Status:** Accepted (Phase 1); verified under G3 locally. Must be re-probed against hosted Supabase under G2.

## ADR-023 — Phase 1 implementation choices

- **Decision:** Prisma 7.10.1 with `prisma-client-js` generated to `server/generated/prisma` (gitignored, regenerated via `npm run db:generate`) and `@prisma/adapter-pg` in `server/lib/prisma.js` (pool `max: 1` in production, `max: 5` otherwise). Local development/test PostgreSQL 17 cluster runs on `127.0.0.1:55432` with databases `opdflow_dev`/`opdflow_test`; `scripts/setup-local-db.js` applies the test-only Supabase shim before migrations. Better Auth is mounted at `/api/auth/{*splat}` before `express.json()`; the origin guard runs before Better Auth and exempts only its routes from the JSON content-type check. `GET /api/realtime/token` accepts `?context=platform` only for `SUPER_ADMIN`, enforces 30 tokens/min/user, and returns `Cache-Control: no-store`. Realtime token signing/verification uses `jose` (`SignJWT`/`jwtVerify`) with an explicit `HS256` algorithm allowlist, rejecting `none`/algorithm confusion, wrong audience, and future `iat`; `node:crypto` only supplies random `jti` values.
- **Rationale:** Keeps runtime compatible with Supavisor transaction pooling, keeps generated code out of git, allows a fresh clone to boot and test against local PostgreSQL, and avoids extra dependencies for JWT signing where Node crypto suffices.
- **Status:** Accepted (Phase 1).

## ADR-024 — Local verification harness and tooling quirks

- **Decision:** Use plain local PostgreSQL 17 + `scripts/local-supabase-shim.sql` for G3 while Docker is unavailable (`docs/REALTIME.md` §11). Vite dev/preview servers bind `127.0.0.1` so Playwright health checks and `APP_ORIGIN` localhost match. `tests/setup.js` sets test-only env and the test database URL (`TEST_DATABASE_URL`, documented in `.env.test.example`). Vitest runs files serially (`fileParallelism: false`) because database tests share a test database.
- **Rationale:** Unblocks local verification without hosted services; avoids IPv6/IPv4 localhost mismatch on Windows; avoids Vitest 4 pool-option deprecation.
- **Status:** Accepted (Phase 1).

## ADR-025 — Hosted Supabase TLS, connection modes, and `realtime.messages` ownership

- **Decision:** For hosted Supabase `vwhoduxbzlhfbxvdzyyq`, runtime uses the transaction pooler (`DATABASE_URL` on `aws-1-eu-west-1.pooler.supabase.com:6543` with `?pgbouncer=true&connection_limit=1`); migrations use the session pooler on the same host `:5432` (`DIRECT_URL`) because the direct `db.<ref>.supabase.co` host resolves IPv6-only and is unreachable from this network (documented ADR-002 fallback). Both URLs use `sslmode=verify-full&sslrootcert=certs/supabase-root-2021.crt` against the pinned Supabase Root 2021 CA certificate (SHA-256 fingerprint `80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA`), and `vercel.json` includes `certs/**` in the single API function bundle. Do not disable TLS verification or use `uselibpqcompat=true`.
- **Migration correction:** Before any production data existed, `20261220090100_security_baseline` was corrected to remove `ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY`. Hosted Supabase owns `realtime.messages` as `supabase_realtime_admin`, has RLS enabled already, and `postgres` cannot alter the table but can manage its policies through `supautils`. The local `auth`/`realtime` shim enables RLS when creating its stand-in table, so the migration remains reproducible on a fresh local database. Local dev/test migration checksums were realigned; hosted migration history records one rolled-back attempt followed by a finished migration. Future edits to applied migrations must be forward migrations.
- **Rationale:** Preserves fail-closed RLS and host identity verification on the pooler while keeping runtime compatible with Supavisor transaction pooling; avoids a migration that cannot run on hosted Supabase.
- **Status:** Accepted and applied (Phase 1, 2026-12-21); G2 verified on hosted transaction pooler.

## ADR-026 — Shared-secret HS256 signing key and `kid` header for Realtime tokens

- **Decision:** For hosted Supabase projects that default to an asymmetric signing key and do not expose a legacy shared JWT secret, import a project-owned `oct` JWK (`alg: HS256`, `use: sig`, `key_ops: [sign, verify]`, base64url(UTF-8 printable secret) in `k`, UUID `kid`) as a shared-secret signing key, rotate to it as the active key, and store the secret in `SUPABASE_JWT_SECRET` and the key ID in `SUPABASE_JWT_KID`. `signRealtimeToken`/`GET /api/realtime/token` set the protected header `{ alg: 'HS256', typ: 'JWT', kid }` when `SUPABASE_JWT_KID` is configured and omit `kid` for a legacy JWT secret. `SUPABASE_JWT_KID` is trimmed, max 128 chars, and blank means unset. Verification uses `SUPABASE_JWT_SECRET`; the `kid` selects the matching key on Supabase Realtime. The `verify:realtime` G1 runner tolerates supabase-js's provisional `CHANNEL_ERROR` before its async `accessToken` callback applies, waiting for `SUBSCRIBED`, `CLOSED`, or timeout.
- **Rationale:** Supabase-generated shared secrets cannot be retrieved after creation; the first imported/rotated key's UUID in `.env` was the key ID, not the secret. Importing a locally generated secret makes the active key usable by OPDFlow's server-side HS256 signer without switching algorithms or weakening token verification. The protected `kid` follows Supabase's current signing-key resolution and remains optional for legacy secrets.
- **Rejected:** Treating the key UUID as an HMAC secret; switching to ES256/JWKS verification without owner approval (not allowed by `docs/REALTIME.md` §2.3/§11); disabling Realtime verification.
- **Status:** Accepted and verified (Phase 1, 2026-12-21); Gate G1 Passed against hosted Supabase.

## ADR-027 - Phase 2 design system, fonts, and minimal sign-in slice

- **Decision:** Implement the Phase 2 visual layer strictly from `DESIGN.md` tokens in `src/styles/app.css` (Tailwind v4 `@theme`): light public/app palette, display palette, Inter UI/DM Sans display type scale, 4/6/8/12 px radii, and overlay shadow only. Self-host Inter 400/500/600/700 and DM Sans 600/700 via Fontsource with only `latin` and `latin-ext` CSS subsets imported in `src/main.jsx`. Keep Toast and Tooltip providers inside `AppLayout` so public routes do not load Radix overlay code. The Flow Rail uses `variant="diagram"` for the landing illustration (ordered labels, never implies live progress) and `variant="status"` for live display/status surfaces. Add a real minimal sign-in page at `/login` using Better Auth `POST /api/auth/sign-in/email` and sign-out at `/api/auth/sign-out` so the landing CTA and clinic shell controls are not dead; defer invitation acceptance, password reset, route guards beyond `/app`, and explicit rate-limit messaging to Phase 3. The clinic overview only links real routes and shows an honest unavailable-modules empty state; the clinic switcher is a read-only `/api/me` panel until Phase 4.
- **Rationale:** `DESIGN.md` is canonical and the external design skills are advisory. Self-hosting only latin/latin-ext weights keeps the initial payload smaller while covering the English UI and Nepali romanised names without a third typeface. A small working sign-in slice follows "every control works" without pretending Phase 3 auth features exist. Lazy-loading route chunks keeps public pages light.
- **Advisory scanner waivers (recorded):** Hallmark `sloplint` CSS-stamp FAIL is waived because root `DESIGN.md` must not be overwritten by skill commands; its `#F8FAFC`/`#64748B` Tailwind-palette warnings are waived because those exact colours are pinned in `DESIGN.md` §3.1; its Avatar `:active` REFLEX is not applicable to a non-interactive `<span>`. Unmistakable UNM-29 findings on `Input`/`SignInPage` are waived with inline `unmistakable-disable` comments because `Field`/`Label` associate the input through `htmlFor`/`id` in the wrapper component. Unmistakable P2 SEO findings (canonical, `og:image`, JSON-LD) are deferred until a production domain exists.
- **Status:** Accepted (Phase 2).

## ADR-028 - Public waiting-room display endpoint contract

- **Decision:** `GET /api/public/display/:slug` is public and rate limited to 120 requests/minute/IP with the local in-memory limiter. It returns data only for `ACTIVE` clinics, using the clinic timezone to compute the queue `day` boundary. Response shape: `clinic { slug, displayName, timezone }`, `day`, `serverTime`, `current` (up to 3 `CALLED`/`IN_CONSULTATION` entries with `tokenNumber`, `status`, `priority`, `roomLabel` from department-or-service name, `doctorLabel` from the assigned doctor membership display name, `calledAt`, `startedAt`) and `upcoming` (up to 5 `WAITING` entries ordered by queue score, each with `tokenNumber`, `status`, `priority`). Unknown or suspended clinics return 404; malformed slugs return 400. The query selects display fields only and never loads patient relations, names, IDs, phone numbers, or clinical data. The unauthenticated display route polls this endpoint every 5 seconds and shows a last-updated time; live authenticated realtime on `clinic:{id}:display` remains Phase 10 per ADR-019.
- **Rationale:** Satisfies "public display shows tokens and rooms, never names" while keeping tenant isolation and a narrow sanitized contract; polling is the documented fallback until live display mode lands. Upcoming ordering previews the queue-score algorithm without exposing score internals or patient identity.
- **Limitation:** The in-memory limiter is per-instance and suitable only for local/single-instance development; hosted deployment requires platform/WAF-level rate controls (documented in `docs/IMPLEMENTATION_STATUS.md` and `docs/SECURITY.md`).
- **Status:** Accepted (Phase 2); covered by `tests/integration/public-display.test.js`.

## ADR-029 - Phase 3 authentication, invitation, password reset, RBAC, and active-clinic contract

- **Decision:** Implement invitation preview as `GET /api/invitations/:token` (sanitized clinic display name/timezone, role, title, invited email, expiry; 60/min/IP) and acceptance as `POST /api/invitations/accept` (15/15min/IP). Invalid tokens return 404 `INVITATION_INVALID`; revoked/already-accepted/expired tokens return 410; suspended/not-active clinics return 403; existing-account emails require a signed-in matching session (`SIGN_IN_REQUIRED`/`EMAIL_MISMATCH`); new accounts create user + credential account + membership + active-clinic preference atomically, claim the invitation once with a conditional update inside the transaction, and require the user to sign in afterwards; matching signed-in users join without a password. Password reset uses Better Auth `request-password-reset` with a generic response, a 30-minute single-use reset token written to the development JSON outbox (`EMAIL_DRIVER=outbox`, `OUTBOX_DIR`) and audit metadata (`password_reset.requested`/`password_reset.completed`) containing IDs only; `revokeSessionsOnPasswordReset` is enabled and no raw reset token is logged in production or stored in audit. `POST /api/me/active-clinic` accepts only `{ clinicId }` UUID, checks membership/clinic status server-side, and persists `user_preferences.active_clinic_id`. Authorization uses a frozen capability-role matrix (`server/lib/rbac.js`) with no cross-grant between `SUPER_ADMIN` and clinic roles and middleware (`requireClinicContext`, `requirePermission`, `requirePlatformAdmin`) that attaches `req.tenant`/`req.platform` after `assertClinicContext`/`assertPlatformAdmin`. Client auth uses one centred 400px `AuthShell` per task; sign-in `next` targets are restricted to internal `/app` paths via `safeNextPath`; `RequireSession` distinguishes fresh unauthenticated visits ("Sign in to continue") from expired active sessions (`/login?next=...&expired=1`) using a sessionStorage marker, an `opdflow:unauthorized` event from `apiFetch`, and focus refetch of `/api/me`. The browser Supabase Realtime client is a lazy singleton configured with an `accessToken` callback that fetches `GET /api/realtime/token`; Supabase Auth is disabled and Better Auth remains the only identity system.
- **Rationale:** Satisfies "invitation-only accounts", "single-use hashed tokens", "no account enumeration", "server-resolved active clinic", and "one auth task per page" while keeping the server authoritative for every state transition. Conditional claim inside the transaction prevents double acceptance; creating a new account only for new emails avoids silent account takeover or password overwrite; disabling Supabase Auth in the Realtime client prevents a second identity system from appearing later.
- **Advisory scanner waivers (recorded):** Hallmark `sloplint` CSS-stamp FAIL and `#f8fafc`/`#64748b` palette warnings remain waived for the reasons in ADR-027; the new `ClinicSwitcher` `:active` reflex was fixed and the long forgot-password label was shortened. Unmistakable P2 SEO items (canonical, `og:image`, JSON-LD) remain deferred until a production domain exists. `check_foundations.py` findings are waived: `secrets-out-of-repo` flags the untracked gitignored `.env` (no secrets are committed; the scanner does not honor gitignore), `not-found-route` is a Next.js-style path check while OPDFlow has a tested React Router 404 page, `no-giant-files` flags gitignored generated Prisma client `.d.ts` artifacts under `server/generated`, and `social-previews`/`canonical-and-meta`/`structured-data-jsonld`/`robots-and-sitemap`/`llms-geo-index`/`legal-routes`/`ci-verification` are production-domain/CI/legal items intentionally deferred in this academic local build (recorded in `docs/IMPLEMENTATION_STATUS.md`).
- **Status:** Accepted (Phase 3); covered by unit/integration tests and `tests/e2e/auth.spec.js`.

## ADR-030 - Dedicated local E2E database and Playwright environment isolation

- **Decision:** Playwright E2E runs against a dedicated local PostgreSQL database `opdflow_e2e` on `127.0.0.1:55432` and isolated ports (API 3101, Vite 5174), started by `tests/e2e/start-api.js` and `playwright.config.js`. The starter refuses non-local database hosts, applies the local Supabase shim and committed migrations through `scripts/setup-local-db.js`, resets the database, creates deterministic synthetic fixtures under `.tmp/e2e-fixtures.json`, and points the outbox at `.tmp/outbox-e2e`. Playwright sets server env explicitly (`NODE_ENV=test`, local `DATABASE_URL`/`DIRECT_URL`, `APP_ORIGIN`/`BETTER_AUTH_URL=http://127.0.0.1:5174`, test-only auth/JWT secrets, local storage/outbox) and never reuses a developer server (`reuseExistingServer: false`). `E2E_BASE_URL` can be set for an explicitly running isolated environment.
- **Rationale:** The developer `.env` points at hosted Supabase; running E2E with inherited env could mutate hosted data or depend on network credentials. Isolated ports prevent collisions with local development, deterministic reset keeps tests repeatable, and synthetic fixtures avoid real patient data. Hosted Realtime delivery remains covered by G1 and later realtime phases.
- **Status:** Accepted (Phase 3); all 13 Playwright tests pass against the local harness on 2026-12-23.

## ADR-031 - Phase 4 platform console, clinic settings, staff lifecycle, doctor availability, storage foundation, and identity reset

- **Decision:** Platform routes (`server/modules/platform/platform.routes.js`) are `SUPER_ADMIN`-only and use the service-role Prisma client with explicit allowlisted selects (clinic metadata, aggregate counts, platform audit, realtime counts) so platform operators never read patient, consultation, document, or staff clinical rows. Clinic creation seeds default opening hours (Sun-Fri 09:00-17:00, Sat closed) and starts `ONBOARDING` at `PROFILE`; setting `onboardingStep: COMPLETE` activates an onboarding clinic and audits `clinic.updated` + `clinic.activated`. Platform admin invitation uses a hashed opaque token with a 7-day TTL and the development outbox email; resend rotates/extends, revoke marks revoked. Suspension requires `{ confirm: true, reason? }` at the API and a typed clinic-name confirmation in the UI; both suspend and reactivate audit, emit `clinic.status_changed` on `platform:clinics`, and write a `notification` row plus `membership.changed` on `user:{userId}` for active members. Platform audit actions are a fixed allowlist (`clinic.created|updated|activated|suspended|reactivated`, `invitation.created|resent|revoked|accepted`, `platform.realtime.drained`). Clinic settings use `withTenant()`; profile PATCH computes the real diff and audits only changed fields; clinic audit actor details are resolved by service-role lookup after commit.
- **Storage foundation:** `server/lib/storage/` implements one adapter interface with an R2 S3-SDK presigner and a dev-only local adapter. Local signed URLs use AES-256-GCM sealed tokens keyed from `BETTER_AUTH_SECRET` (kind/key/MIME/expiry, never raw keys in URLs), reject path traversal and symlinks, derive download MIME from the validated extension, set `Content-Disposition: attachment` + `Cache-Control: no-store`, and are mounted only outside production (`STORAGE_DRIVER=local` is rejected in production). Local upload requests are raw-body PUTs mounted before `express.json`; `originGuard` applies to `/api` before Better Auth/JSON parsing, and the local upload special-case only tolerates JSON Content-Type while keeping origin enforcement. Server env adds `SUPABASE_URL` (required in production, falls back to `VITE_SUPABASE_URL`). Clinic logo upload is image-only (PNG/JPEG/WebP) up to 512 KB with key `clinics/{clinicId}/branding/logo/{randomUUID}.{ext}`, completed only after HEAD + magic-byte validation; replacing a logo deletes the old object and audits `clinic.logo_updated`; signed `logoUrl` is non-deterministic per request due to token random material.
- **Staff and doctor lifecycle:** Staff routes return `{ staff, counts }` / `{ invitations, counts }`, emit audit rows, and serialize `invitedById` without joining `auth_users` inside tenant transactions (that join fails RLS for clinic roles). Last-admin protection returns `LAST_CLINIC_ADMIN`; duplicate pending invitations and existing members are rejected (`INVITATION_PENDING`, `ALREADY_A_MEMBER`, `MEMBERSHIP_REVOKED`); promoting to `DOCTOR` or accepting a `DOCTOR` invitation ensures a doctor profile exists. Doctor availability validates `HH:mm` ranges, `slotMinutes` 5-240 (default 15), rejects overlaps (`AVAILABILITY_OVERLAP`) and stale `expectedVersion` (`409 VERSION_CONFLICT`), increments versions, audits, and emits the new allowlisted `doctor.availability.updated` event on `clinic:{id}:doctor:{doctorId}`/`doctor` topics with non-PHI fields.
- **Persistence and RLS:** `writeAuditLog` and realtime event insertion use raw `INSERT` without `RETURNING` because restricted tenant roles have insert but not select grants on append-only `audit_logs`/`realtime_events`; constructed rows are returned in memory and actor display details are fetched after commit via service role. The post-commit publisher (`server/lib/realtime-publish.js`) POSTs private Broadcast messages to `{SUPABASE_URL}/realtime/v1/api/broadcast` with the server-only secret key, 2-second timeout, 250 ms/750 ms retries, publish-field updates, and failure isolation; tests stub success via `configureRealtimePublisherForTests`. Platform drain selects unpublished rows older than 30s within 7 days in 100-row batches and purges >7d rows in 500-row batches, audit logged and rate limited to 6/min.
- **Client:** `ClinicSwitcher` persists the active clinic, removes every query except `['me']`, resets the Realtime identity (`resetRealtimeIdentity()` removing all channels, bumping the epoch, dispatching `opdflow:realtime-identity-reset`, clearing the singleton), and refetches `/api/me`; sign-out resets identity before clearing caches. Routes `/app/staff`, `/app/settings`, `/app/doctor` are role-gated; platform shell routes are `SUPER_ADMIN`-only and share tokens without clinic navigation. Form panels are split into query wrappers and keyed inner forms with initial state from props to satisfy `react-hooks/set-state-in-effect`. `safeNextPath` and auth navigation allow `/app` and `/platform` paths only.
- **Rationale:** Keeps platform access aggregate/metadata-only, makes suspension destructive action explicit and auditable, keeps storage keys and PHI out of client/log/realtime surfaces, and matches the documented no-worker/no-cron architecture. Raw-insert writes align RLS least privilege with append-only tables without weakening policies.
- **Advisory scanner waivers (recorded):** Unmistakable file-level `unmistakable-disable-file UNM-29` waivers added to the 9 form files because `Field` renders `<Label htmlFor>` and clones `id` onto child inputs (scanner cannot see the wrapper contract); logo `<img>` now sets explicit width/height (UNM-24 fixed); em-dash and dash/middle-dot copy findings fixed. Hallmark `sloplint` remaining findings are the previously waived CSS-stamp FAIL, `#ffffff` surface reflex, and `DESIGN.md`-pinned `#f8fafc`/`#64748b` palette warnings (ADR-027/ADR-029); root `DESIGN.md` is never overwritten. `check_foundations.py` flags `server/modules/platform/platform.routes.js` as oversized (~1164 lines); waived for Phase 4 because it is one cohesive platform module and splitting it now adds no functional value, to be revisited when a second platform feature grows it. Other `check_foundations.py` findings remain waived/deferred as in ADR-029.
- **Status:** Accepted (Phase 4); covered by integration `platform`, `clinic-settings`, `staff`, `doctor`, unit `supabase`/realtime payload tests, and `tests/e2e/phase4.spec.js`; `npm run lint`, `npm run test` (26 files / 224 tests), `npm run build`, and `npm run test:e2e` (17 tests) pass on 2026-12-23.
