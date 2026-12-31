# Security and Privacy Controls — OPDFlow

This document defines the threat model and security requirements for OPDFlow. It describes controls the implementation must provide; it is not evidence that a deployed system is secure. Evidence lives in tests and `docs/IMPLEMENTATION_STATUS.md`.

## 1. Assets and classification

| Class | Examples | Handling |
|---|---|---|
| Public | Landing page copy, clinic public display name, token numbers on the waiting-room display | No patient data; display tokens are intentionally public within the clinic's screen |
| Internal | Aggregate metrics, clinic configuration, service pricing, audit metadata | Authenticated clinic or platform staff only; never indexed publicly |
| Confidential (PII) | Staff names/emails, patient names, phone numbers, addresses, DOB, patient codes, appointment details | Access on need-to-know within clinic; never in realtime payloads; encrypted in transit; strict authorization |
| Restricted (PHI/secrets) | Clinical notes, diagnosis, prescriptions, lab results, document contents, passwords, session tokens, Realtime JWTs, R2 keys, share tokens | Least-privilege access; never logged or broadcast; encrypted at rest (managed by providers); hashed where storage of tokens/secrets is unavoidable |

## 2. Threat model summary

| Threat | Vector | Primary controls |
|---|---|---|
| Cross-tenant data access | Guessing IDs, changing active clinic, forged clinic IDs in requests, cached data from another clinic | Server-resolved active clinic, tenant-scoped queries with `clinic_id`, composite FKs, RLS in API tenant transactions and Realtime, cache clearing on switch, tests for cross-clinic IDOR |
| Role escalation | Calling admin routes as lower role, inviting super admin, editing membership role | Explicit per-route RBAC, invitation role allowlist, platform role only settable by service, audit |
| `SUPER_ADMIN` overreach | Platform console reading patient data | Platform endpoints select aggregate/metadata only; separate service queries; RLS policies deny clinic tables to platform JWT; review/tests |
| Session hijacking / fixation | Stolen cookie, XSS, insecure cookie settings | HttpOnly/Secure/SameSite=Lax cookies, no tokens in localStorage, CSP and escaping, session rotation on auth, short-lived sensitive flows, HTTPS |
| Credential stuffing / brute force | Public login | Invitation-only accounts, Argon2id, rate limits, uniform errors, audit of failures, lockout/backoff policy |
| Forged realtime token / channel eavesdropping | Client-created JWT, subscribing to another clinic/role channel, reading broadcasts | HS256 secret server-only, 5-min token, RLS on `realtime.messages`, private channels, deny-by-default topic function, RLS on publication tables, tests |
| PHI leak in Realtime or logs | Broadcasting raw rows, logging request bodies/cookies/URLs | Envelope allowlist builders, forbidden-key snapshot tests, logging filters, no PHI in URL query strings, signed URLs not logged |
| Document theft or unauthorized sharing | Enumerating keys, reusing share links, leaked tokens in logs/referrer | Private bucket, opaque keys, 60s signed downloads, share token in URL fragment, hashed at rest, expiry/revocation/access limits, audit |
| Malicious upload | Fake MIME, HTML/script upload, oversized file, path traversal | MIME allowlist + size limits before signing and on completion, magic-byte checks, no HTML/SVG, `Content-Disposition: attachment`, local adapter root confinement |
| CSRF and cookie abuse | Cross-site form/fetch with cookies | SameSite=Lax, Origin/Referer checks on unsafe methods, JSON content type requirement, CORS allowlist without `*`, Better Auth origin validation |
| Injection | SQL/NoSQL/command injection, XSS | Prisma parameterization, raw SQL with tagged params, Zod validation, React escaping (no unsafe HTML), allowlist chart/rendering, no user-controlled HTML |
| Clinic suspension bypass | Existing session/token continuing after suspension | Membership/clinic status checked per API request; token endpoint refuses suspended; 5-min token bounds old sessions; tests |
| Publish-path abuse or failure | Broadcast failures, spamming events, unauthorized replay | Server-only publisher key, bounded retries, admin-only drain, rate limit, payload allowlists, event dedupe |
| Supply chain | Malicious/outdated dependencies | Minimal dependency set, lockfile, audit, review, no TypeScript-dependent packages |
| Insider misuse | Staff exporting/viewing beyond role | Role matrix, clinic audit log, least privilege for clinical notes, separate super admin role, no bulk export of PHI in MVP |

## 3. Authentication

- **Identity system:** Better Auth only. Supabase Auth is not used. No custom password-checking endpoint bypassing Better Auth.
- **Accounts:** invitation-only; public sign-up disabled. Initial super admin and bootstrap clinic admin are created by a guarded seed/bootstrap script with no default production credentials.
- **Passwords:** hashed with Argon2id via `hash-wasm` (tuned to a documented OWASP-aligned configuration in Phase 1, for example memory ≥ 19 MiB, iterations 2, parallelism 1; benchmark and record chosen parameters). Minimum length 10–12 characters with a reasonable maximum (128), allow passphrases, no forced composition. Never log or return passwords.
- **Sessions:** database-backed (`auth_sessions`); opaque session token in an `HttpOnly`, `Secure` (except localhost dev), `SameSite=Lax`, `Path=/` cookie; expiry/refresh configured in Better Auth (for example 7-day sessions with rotation/extend rules recorded in Phase 1). Sign-out deletes the server session and clears the cookie. Revoking/suspending a membership blocks access on the next request.
- **Account enumeration:** sign-in and password-reset responses do not reveal whether an email exists. Invitation acceptance shows clinic name/role only to the holder of a valid unguessable token.
- **Invitations:** 256-bit random token, stored SHA-256 hashed, expiry (default 7 days), single-use, revocable, bound to invited email. Resending rotates the token and invalidates the old one. Acceptance requires matching email or explicit verified sign-in. The public preview endpoint returns only sanitized clinic/role/email/expiry fields to the token holder; existing-account emails must sign in with the invited address before joining, and new-account acceptance creates the account, membership, and active-clinic preference in one transaction with a conditional single-use claim.
- **Password reset:** same token discipline, short expiry (for example 30 minutes), single-use, audit logged. In development, reset links go to the dev outbox only.
- **Origin checks:** unsafe requests must carry an `Origin` matching `APP_ORIGIN` (or configured preview origin) and the session cookie; missing/mismatched origin is rejected. CORS allowlist is explicit.
- **Rate limits:** see section 8. Sensitive endpoints fail with 429 and `Retry-After`; failed attempts logged without passwords.

## 4. Authorization and RBAC matrix

Authorization is checked server-side on every route and re-checked by RLS in tenant transactions. The active clinic comes from the server-side session context, never from a request body field. `SUPER_ADMIN` is a platform role and does not grant clinic data access. Phase 3 implements the capability-role matrix in `server/lib/rbac.js` (clinic and platform capabilities with no cross-grants) and route middleware `requireClinicContext`, `requirePermission`, and `requirePlatformAdmin` in `server/middleware/authorize.js`, which call `assertClinicContext`/`assertPlatformAdmin` to enforce membership status, clinic status, and role before handlers run.

Legend: `F` full (create/read/update where applicable), `R` read, `W` write/update (no destructive unless stated), `O` own/assigned scope, `–` none, `A` aggregate/anonymized analytics only.

| Capability | SUPER_ADMIN | CLINIC_ADMIN | DOCTOR | NURSE | RECEPTIONIST | LAB_TECH |
|---|---|---|---|---|---|---|
| Platform clinics create/suspend/reactivate, platform metrics, platform audit | F (no patient records) | – | – | – | – | – |
| Clinic profile, hours, departments, services | – | F | R | R | R | R |
| Staff list, invitations, roles, suspend/revoke | – (platform can invite clinic admin only) | F | – | – | – | – |
| Own profile, own sessions/devices | F (own) | F (own) | F (own) | F (own) | F (own) | F (own) |
| Doctor availability | – | F | O (own) | R | R | R |
| Patient demographics (create/edit) | – | F | R (own/panel) | W | W | – |
| Patient clinical records (notes, diagnosis, prescriptions) | – | – | F (own/covering) | W vitals/triage, R | – | – |
| Appointments | – | F | O (own schedule and status) | W | F | – |
| Queue view and operations (create, call, skip, re-enter, cancel) | – | F | O (assigned/call/start/complete) | F | F | – |
| Manual doctor allocation override | – | F + reason | O + reason | – | F + reason | – |
| Lab order create/cancel | – | R | F (own patients) | – | – | – |
| Lab order status updates | – | R | O read/update status? | W sample/status | – | W |
| Documents (view/upload/share) | – | F metadata/share | F for own patients | Upload/view own patients | Upload/view non-clinical docs; no clinical notes | Upload/view lab reports; lab orders |
| Clinic analytics (aggregate only) | – | F | R aggregate | – | – | – |
| Clinic analytics CSV export (aggregates only) | – | F | – | – | – | – |
| Clinic audit log | – | R | – | – | – | – |
| Notifications | Own | Own | Own | Own | Own | Own |

Notes:

- "Own/assigned" is enforced in the query: a doctor sees only patients/consultations/appointments/queue entries assigned to their `doctor_id` unless they have an additional role or explicit covering policy added in a documented phase decision. Clinic admins manage operations but do not read clinical note content by default.
- Receptionists and lab technicians never receive clinical notes, diagnoses, or prescriptions from any endpoint. Patient endpoints return role-shaped projections, not raw records with fields hidden only in the UI.
- Phase 9 capabilities: `clinic.analytics.read` = CA/DR (overview, queue, doctors, services, forecast; aggregate JSON only); `clinic.analytics.export` = CA only (CSV of the same aggregates); `clinic.audit.read` = CA only (`GET /api/clinic/audit` reused by the `/app/audit` page). Analytics responses never include patient rows, identifiers, notes, or document metadata, and the CSV has no patient-level rows.
- **Analytics database functions:** migration `20261227090000_phase9_analytics` adds six `SECURITY DEFINER` functions in `app` (`analytics_guard`, `analytics_overview`, `analytics_queue`, `analytics_doctors`, `analytics_services`, `analytics_daily_series`) with `SET search_path = ''`, `PUBLIC` execute revoked, and `EXECUTE` granted only to `authenticated`. Because they bypass tenant RLS to compute clinic-wide aggregates (needed for doctors and clinic admins under ADR-018), each checks `app.analytics_guard()` first: authenticated JWT, inside an API transaction (`app.is_api_transaction()`), clinic role `CLINIC_ADMIN` or `DOCTOR`, and returns only the clinic from `app.jwt_clinic_id()`. Functions return aggregate JSON only, accept range bounds as parameters, and validate `p_from < p_to` and required timezone. Integration tests call them outside a valid CA/DR API transaction and confirm denial, and verify outputs contain no patient identifiers.
- Every new route must add a row or update this matrix and have Supertest coverage for each role (allowed and denied).

## 5. Multi-tenancy and database enforcement

- **Active clinic:** `user_preferences.active_clinic_id`, validated against an active membership on each request. `POST /api/me/active-clinic` rejects non-memberships and suspended clinics.
- **Query scoping:** every clinic-scoped Prisma query includes `clinicId: ctx.clinicId`. Composite foreign keys and RLS back this up. Never load by ID alone and filter in JavaScript.
- **`withTenant`:** tenant transactions run `SET LOCAL ROLE authenticated`, set transaction-local `app.api_transaction = 'true'`, and set local JWT claims built from `ctx`; see `docs/DATABASE_MIGRATIONS.md`. RLS policies repeat the role and clinic rules, and restrictive `*_api_transaction_guard` policies require `app.is_api_transaction()` so a browser JWT cannot use PostgREST directly. Gate G2 must pass; if it fails, fallback is service-layer guards + Realtime-path RLS only, approved and recorded, never silent.
- **Service-role paths:** limited to auth bookkeeping (Better Auth tables), platform aggregate queries (which must not select patient rows), session/context resolution, and server Realtime publishing. Each such query is reviewed. The Prisma service client used for these paths is never exposed to tenant route handlers without explicit function boundaries.
- **Caches:** TanStack Query keys include `clinicId`; all clinic caches are cleared on clinic switch and logout. Server responses for authenticated data are `no-store`. No shared CDN cache of authenticated responses. On clinic switch the client removes every non-`me` query, resets the Realtime identity singleton (`resetRealtimeIdentity()`, removing all channels and bumping the identity epoch), and refetches `/api/me`; sign-out resets identity before clearing all caches.
- **Platform paths (Phase 4):** `/api/platform/*` routes use the service-role Prisma client with explicit allowlisted selects (clinic metadata, aggregate counts, platform audit, realtime counts) and never read patient, consultation, document, or staff clinical rows. The platform console shell uses the same design tokens without clinic navigation. Suspension requires an explicit confirmation naming the clinic or `{ confirm: true }` at the API and blocks clinic API access/realtime minting on the next request; platform audit actions are allowlisted and platform routes are `SUPER_ADMIN` only.
- **Cross-tenant errors:** do not reveal existence of another clinic's resources; return 404 or generic forbidden consistent with the endpoint. Tests attempt cross-clinic access by ID for every resource.

## 6. Realtime security

Full design in `docs/REALTIME.md`. Security-critical points:

- Server-only HS256 secret; claims are built from server-side session/membership; token TTL 5 minutes; `sub` is a UUID.
- RLS on `realtime.messages`: select via `app.can_access_topic(realtime.topic())`; only presence inserts allowed; client broadcast inserts denied.
- Grants: revoke all from `anon`/`authenticated` on public tables. Tenant tables receive the DML grants `withTenant()` needs as `authenticated`, but restrictive `*_api_transaction_guard` policies require the transaction-local `app.api_transaction` flag (`app.is_api_transaction()`). `SELECT` on `appointments`, `queue_entries`, and `doctor_availability` remains readable for PostgREST/Realtime RLS evaluation with the caller's JWT; writes to them require the flag. RLS policies restrict rows by `clinic_id` and role.
- No PHI/PII in envelopes; allowlisted builders, snapshot tests, forbidden-key tests.
- Server publish uses the secret key only after commit; publish failure does not alter business result; drain is `SUPER_ADMIN` only, rate limited and audited.
- Client subscriptions are torn down on unmount, route change, clinic switch, and logout; max three channels; old-clinic events ignored.
- **Display surface (Phase 10):** `/display/:slug` and `GET /api/public/display/:slug` never expose patient names, patient IDs/codes, phone numbers, clinical text, doctor/user IDs, or internal room IDs. Both the REST snapshot and `display.state.changed` derive from `app.load_display_queue_rows(uuid, date)`, a `SECURITY DEFINER` helper returning only token numbers, statuses, priorities, room/doctor display labels, and called/started/waiting timestamps. Because it is executable by `authenticated`, when any `request.jwt.claims` is present it requires `app.is_authenticated_jwt()`, `app.is_api_transaction()`, and `app.jwt_clinic_id() = p_clinic_id`, rejecting mismatches with `42501 not authorized` (verified manually); server-side public display calls without claims remain allowed. The display realtime topic `clinic:{id}:display` is private; the client enables it only for a signed-in active member whose active clinic is `ACTIVE` and slug matches. The broadcast payload allows only `{ currentToken, currentRoom, upcomingTokens, updatedAt }`; tests assert E2E fixture patient names, codes, and phones never appear in API, DOM, or realtime payloads. Unauthenticated displays poll the rate-limited public endpoint (120/min/IP) every 5 seconds while visible and show an explicit connection state/timestamp, retaining last confirmed tokens on refresh error.

## 7. Storage and document security

See `docs/STORAGE.md`. Key controls: private R2 bucket; opaque keys; upload MIME/size validation before signing and again at completion including magic bytes; 5-minute upload and 60-second download URL TTLs; `Content-Disposition: attachment`; share tokens random 256-bit, stored hashed, transported in URL fragment to the app and posted in a JSON body, expiry/access limits/revocation, atomic access counting, append-only access log; no document titles, storage keys, or tokens in Realtime, logs, or analytics. No virus scanning in MVP (documented limitation).

Phase 4 storage foundation (`server/lib/storage/`): one adapter interface with an R2 implementation (S3 SDK presigning) and a dev-only local implementation. Local signed URLs carry AES-256-GCM sealed tokens (key derived from `BETTER_AUTH_SECRET`) rather than raw keys, reject path traversal and symlinks, send attachment downloads with `Cache-Control: no-store`, and are never mounted in production; `STORAGE_DRIVER=local` is rejected when `NODE_ENV=production`. Clinic logos are image-only (PNG/JPEG/WebP) up to 512 KB, keys follow `clinics/{clinicId}/branding/logo/{randomUUID}.{ext}`, and completion verifies HEAD metadata and magic bytes before updating `clinic.logoKey` and deleting the previous object. Storage keys are never returned to clients, logged, or placed in realtime payloads.

## 8. Rate limiting and abuse

- Sensitive surfaces: sign-in, password reset, invitation acceptance, realtime token mint, share resolve, upload signing, download URL, queue mutations, clinic creation, drain. See `docs/API.md` section 6 for suggested limits.
- Local development and single-process tests may use an in-memory limiter. Production must use edge/platform rate limits (for example Vercel Firewall/rules, Supabase controls) or a shared store appropriate to the approved architecture; do not add Redis/Socket.IO infrastructure without an approved decision. If no shared limiter exists at launch, the limitation and compensating platform controls must be recorded in `docs/IMPLEMENTATION_STATUS.md`.
- Limits return 429 with `Retry-After`; security events (repeated failures) are audit logged without credentials or tokens.

## 9. Input, output, and browser security

- Validate all input with Zod; reject unknown fields on bodies; cap string lengths and pagination limits.
- Use Prisma APIs; raw SQL only with tagged parameters (except migration DDL). Never concatenate user input into SQL.
- React escapes output by default; do not use `dangerouslySetInnerHTML` with user or stored content. Clinic names, patient names, notes, document titles, and filenames are untrusted display text.
- Security headers (API): `server/middleware/security-headers.js` sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`, a strict CSP `default-src 'none'; frame-ancestors 'none'`, `Cache-Control: no-store` on `/api` responses, and `Strict-Transport-Security: max-age=31536000; includeSubDomains` only when `NODE_ENV === 'production'`. `originGuard` runs on `/api` before Better Auth and the JSON parser; the local storage upload route is special-cased only for raw `PUT` with JSON Content-Type allowed in non-production while still enforcing Origin.
- Security headers (browser shell, Phase 11): `config/shell-security-headers.js` is the single source for HTML route headers, used by `vite.config.js` (`server.headers` dev variant, `preview.headers` production variant) and mirrored into `vercel.json` for the explicit SPA route sources in `SHELL_ROUTE_SOURCES` (`/`, `/index.html`, `/login`, `/accept-invitation`, `/forgot-password`, `/reset-password`, `/share`, `/app`, `/app/(.*)`, `/platform`, `/platform/(.*)`, `/display/(.*)`). Vercel rewrites non-API paths to `index.html`; attaching headers only to those sources keeps `/api/*` on the API CSP and `no-store` contract. Shell headers are `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`, and CSP `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob: https:; frame-src 'self' blob:; connect-src 'self' https://*.supabase.co wss://*.supabase.co http://127.0.0.1:54321 ws://127.0.0.1:54321 https://*.r2.cloudflarestorage.com; worker-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`. `style-src 'unsafe-inline'` is required because Radix primitives, toasts, and motion set inline style attributes; stylesheets remain self-only. Dev adds `'unsafe-inline'` to `script-src` and `ws://127.0.0.1:5173` to `connect-src` for Vite's React refresh preamble and HMR; preview stays on the strict production policy. `vercel.json` adds `Strict-Transport-Security: max-age=31536000; includeSubDomains` on the same shell routes; local HTTP servers omit HSTS. `tests/unit/shell-security-headers.test.js` asserts the policy and Vercel parity, and `tests/e2e/phase11.spec.js` checks live headers and absence of CSP violations on landing, login, and the clinic shell.
- No sensitive data in URL query strings or path segments (share tokens use fragment + POST, signed URLs are never logged).
- Third-party scripts: none in the app; no analytics/tracking scripts. Fonts self-hosted where possible.

## 10. Logging, audit, and monitoring

- Log fields: timestamp, level, requestId, route, method, status, duration, userId (UUID), clinicId (UUID), error code. Exclude: passwords, cookies, Authorization headers, tokens, signed URLs, patient names/phones/notes/diagnoses, document titles/keys, request bodies of clinical/auth routes.
- Audit log actions: sign-in success/failure summaries, sign-out? (optional), invitation created/accepted/resent/revoked, membership changes, clinic created/updated/activated/suspended/reactivated, clinic logo/hours/department/service changes, doctor profile/availability changes, patient created/updated, appointment transitions, queue transitions and manual allocation overrides, consultation created/amended/completed, prescription saved, lab status changes, document uploaded/completed/deleted, share created/revoked/accessed, platform drain. Metadata contains IDs and changed field names, not clinical values. Platform/clinic audit read endpoints resolve actor display fields server-side and never include secrets, tokens, or clinical payloads. Audit/realtime inserts from restricted tenant roles use raw `INSERT` without `RETURNING` because `authenticated` has insert but not select rights on those append-only tables; service-role actor lookup happens after commit.
- Audit rows are append-only; no application update/delete. Viewing audit is restricted (clinic admin for clinic, super admin for platform).
- Monitoring: Vercel function errors/latency, Supabase logs, realtime publish failures/status surfaced to platform admins, health endpoint. No external APM in MVP.
- Incident response and breach handling are documented in `docs/COMPLIANCE.md`; security contact placeholder is to be added before any real deployment.

## 11. Secrets and environment

- `.env` gitignored; `.env.example` documents required names without secrets. No default credentials in code or seed for production. Seed refuses production.
- Only `VITE_*` values reach the browser bundle; server-only values (`SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `SUPABASE_JWT_SECRET`, `DATABASE_URL`, `DIRECT_URL`, `BETTER_AUTH_SECRET`, R2 credentials) must never be referenced from `src/` code or prefixed with `VITE_`. `SUPABASE_URL` is the server-only Broadcast REST base URL and falls back to `VITE_SUPABASE_URL` when unset.
- Server configuration validated at startup; missing/invalid required secrets fail fast in production. Never print secret values in errors.
- Key rotation: rotate `BETTER_AUTH_SECRET` (invalidates sessions), `SUPABASE_JWT_SECRET` (short-lived Realtime tokens), Supabase secret key, R2 keys, and database password through provider dashboards; update Vercel env and redeploy/rotate as appropriate. Document a rotation runbook before production.

## 12. Secure development and verification

- Tests must cover: auth cookie flags, login throttling, origin rejection, RBAC allow/deny matrix per route, cross-clinic IDOR attempts, RLS tests, realtime channel authorization and no-PHI snapshots, upload validation and share security, suspension blocking, and no-secret-in-client-bundle checks.
- Phase 11 security coverage implemented: exhaustive capability × role matrix (`tests/unit/rbac.test.js`), 145-route authentication/RBAC/denial matrix (`tests/integration/route-authorization.test.js`), cross-clinic IDOR plus suspended-clinic/member/platform denial matrix (`tests/integration/cross-clinic-idor.test.js`), shell header/CSP and Vercel parity (`tests/unit/shell-security-headers.test.js`), client bundle secret scan (`scripts/check-client-bundle.js`, `tests/unit/check-client-bundle.test.js`, run against the built `dist` with `npm run check:client-bundle`), and production-bundle header/CSP/isolation/suspension/polling/overflow E2E (`tests/e2e/phase11.spec.js`, 6 tests). See `docs/TESTING.md` §8 for the gate evidence.
- Dependency review: minimal packages, `npm audit` (or equivalent) during phases, no TypeScript-dependent packages, lockfile committed. `package.json` overrides `mysql2` to `3.27.0`; `npm ls mysql2` resolves both `better-auth` and `prisma` to `3.27.0` (deduped). As of 2026-12-31 `npm audit` reports 3 high advisories (`effect`, `@prisma/config`, `prisma`) in the Prisma CLI chain; the only offered fix is the breaking `prisma@8.0.2` major upgrade, which is deferred rather than forced. `npm audit --omit=dev` reports the same three keys, so this is tracked as a launch limitation below.
- Security issues found during development are fixed before release and noted in `docs/IMPLEMENTATION_STATUS.md` without disclosing exploit details publicly until resolved.

## 13. Known MVP limitations (to track until resolved)

- No production email delivery; invitations/password resets use dev outbox only in development.
- No virus/malware scanning of uploaded documents; allowlist and attachment-only serving are compensating controls.
- In-memory rate limiting in local dev; hosted deployments depend on platform/shared rate limits as documented.
- No MFA/2FA, SSO, or passkeys in the MVP.
- No formal penetration test or third-party security audit yet.
- `npm audit` reports 3 high advisories (`effect`, `@prisma/config`, `prisma`) in the Prisma CLI tooling chain; the offered fix is the breaking `prisma@8.0.2` major upgrade and is deferred. Track and schedule the Prisma 8 upgrade before production exposure; `npm audit --omit=dev` still lists the same keys.
- Hosted G4 (Vercel function execution), hosted live Supabase Realtime delivery, R2 storage, and production email remain unverified locally; see `docs/IMPLEMENTATION_STATUS.md` verification gates.
- Nepal legal compliance is not certified; see `docs/COMPLIANCE.md`.
