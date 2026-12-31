# Architecture — OPDFlow

## 1. Overview

OPDFlow is a single-page React application served from Vercel, backed by one Express API function on Vercel, a Supabase PostgreSQL database with Supabase Realtime, and a private Cloudflare R2 bucket for documents. There is no always-on server, no Redis, no Socket.IO, and no background worker.

```
┌──────────────────────────── Browser (Vite SPA) ────────────────────────────┐
│ React Router · TanStack Query · RHF + Zod · Radix · Motion · Tailwind v4   │
│  API client (same-origin /api)      Realtime registry (supabase-js)        │
└───────────────┬──────────────────────────────────────────────┬─────────────┘
                │ HTTPS (cookies)                              │ WSS (JWT from /api/realtime/token)
                ▼                                              ▼
┌─────────────────────────────────────────┐      ┌──────────────────────────────┐
│ Vercel                                   │      │ Supabase Realtime            │
│  static SPA + rewrite /api/*             │      │  private Broadcast channels  │
│  api/[...path].js ──► Express app        │      │  Postgres Changes (3 tables) │
│   middleware: requestId, CORS, origin,   │      │  Presence                    │
│   rate limits, auth session, RBAC, error │      └──────────────┬───────────────┘
└───────┬──────────────────┬───────────────┘                     │ RLS on realtime.messages
        │ Prisma           │ R2 SDK / signed URLs                 │
        ▼                  ▼                                      ▼
┌──────────────────┐  ┌──────────────────┐            ┌────────────────────────┐
│ Supabase Postgres│  │ Cloudflare R2    │◄──server───│ Broadcast REST publish │
│  pooler :6543    │  │ private bucket   │   only     │ (after commit)         │
│  RLS + constraints│  └──────────────────┘            └────────────────────────┘
└──────────────────┘
        ▲
        │ Postgres logical replication (realtime publication)
        └──────────────────────────── Supabase Realtime
```

Supabase project URL is shared by Postgres, Realtime, and client; the pooler port is `6543` for transaction mode and `5432` for direct migrations. Exact hostnames come from the Supabase dashboard and belong in `.env`, never in source.

## 2. Components

### 2.1 Web client

- **Build:** Vite with React plugin. JavaScript only; JSX files; Tailwind CSS v4 configured through `@theme` tokens in `src/styles/`.
- **Routing:** React Router with route groups for public, auth, app, platform, display.
- **Server state:** TanStack Query owns fetching, caching, invalidation. Realtime events trigger invalidation and resync; they never replace the query cache as a source of data.
- **Forms:** React Hook Form + Zod on the client. Server repeats validation with Zod; never trusts client validation.
- **Realtime client:** one `supabase-js` client per tab, configured with URL and publishable key, using `accessToken` callback to fetch a fresh server-minted JWT. A shared channel registry enforces at most three active channels and tears down subscriptions on route/clinic/user changes.
- **Document helpers:** Tesseract.js, PDF.js, OpenCV.js, and jsPDF are lazy-loaded only inside document workflows where needed, never on initial pages.
- **Icons and charts:** Lucide React; charts are hand-built SVG components with tokens.

### 2.2 API function

- **Deployment:** `api/[...path].js` exports the Express app. Vercel bundles the app and Prisma client; no listener is created in production. `server/index.js` is a local development adapter only.
- **App assembly:** `server/app.js` sets security headers, request IDs, JSON body limit, CORS allowlist, cookie parsing, and mounts routers under `/api`.
- **Auth integration:** Better Auth handler is mounted through the Express adapter (`toNodeHandler`) under `/api/auth/*`. A middleware resolves the session for other `/api/*` routes and attaches a server-derived request context: user, session, platform role, active clinic membership, role, and doctor profile ID when applicable.
- **Modules:** Express routers grouped by domain (`auth`, `realtime`, `clinics`, `staff`, `patients`, `appointments`, `queue`, `clinical`, `lab`, `documents`, `analytics`, `platform`). Each route validates input with Zod, checks policy, and calls a service.
- **Database access:** Prisma Client. Tenant-scoped work runs through `withTenant(ctx, fn)`: interactive transaction, `SET LOCAL ROLE authenticated`, transaction-local `app.api_transaction = 'true'` and JWT claims, execute Prisma queries under RLS, commit. Auth/session bookkeeping and platform-level operations use dedicated service-role paths with explicit policy checks. See `docs/DATABASE_MIGRATIONS.md`.
- **Realtime publishing:** service mutations insert a `realtime_events` row in the same transaction as the business write. After commit, a publisher sends the envelope to Supabase Broadcast REST with a 2-second timeout and two retries. Failures are recorded on the event row and never fail the HTTP response.
- **Storage:** a storage adapter interface with a Cloudflare R2 implementation and a local filesystem implementation for development. Presigned upload and download URLs are issued by the API only after authorization checks.

### 2.3 Database

- Supabase PostgreSQL, Prisma migrations, raw SQL for RLS policies, grants, helper functions, exclusion constraints, and realtime publication membership.
- Multi-tenant by `clinic_id`, with platform aggregates separated from clinic records.
- RLS enabled on tenant tables. Runtime application transactions run as role `authenticated` with JWT claims set locally so Postgres enforces the same rules as the service layer.
- Migration connection uses `DIRECT_URL`; runtime Prisma uses `DATABASE_URL` through the transaction pooler with `?pgbouncer=true&connection_limit=1`.

### 2.4 Supabase Realtime

- **Transport:** Supabase Realtime (WebSocket) for private Broadcast, Presence, and limited Postgres Changes.
- **Identity:** server-only HS256 JWT signed with `SUPABASE_JWT_SECRET`, 5-minute expiry, minted by `GET /api/realtime/token` for the active membership.
- **Authorization:** RLS on `realtime.messages` calls `app.can_access_topic(topic)`; the function reads `auth.jwt()` and allows topics by clinic, role, doctor/user ID, and platform role. Clients cannot insert broadcast messages; presence is the only client write. RLS on the three publication tables permits `SELECT` under matching clinic claims; writes to those tables and all access to API-only tenant tables require the transaction-local `app.api_transaction` flag set only by `withTenant()`.
- **Delivery model:** Broadcast carries ID/status-only change notifications and domain events for queues, appointments, clinical workflow, lab, doctor, display, user, and platform. Postgres Changes is limited to `appointments`, `queue_entries`, and `doctor_availability` as change hints. Clients always refetch authorized data through the API.

### 2.5 Storage and email

- Cloudflare R2 private bucket, server-side generated opaque keys, presigned PUT for upload with content-type/size constraints, confirmation HEAD check, presigned GET for 60 seconds. Document shares use hashed tokens with expiry/access limits and an append-only access log.
- Email is a development outbox (files or `.tmp/outbox` with a test endpoint/preview in dev) only. Invitation and reset links are visibly logged in development. No production email provider is wired in the MVP.

## 3. Key request flows

### 3.1 Sign-in

1. Browser posts credentials to `/api/auth/sign-in/email` (Better Auth).
2. Better Auth verifies Argon2id hash, creates a database session, and sets the session cookie (`HttpOnly`, `Secure` off only on localhost, `SameSite=Lax`).
3. Client calls `GET /api/me` to obtain user, platform role, memberships, and the server-resolved active clinic.
4. All subsequent API calls send the cookie; the server resolves context on every request. TanStack Query caches data per query key including `clinicId`.

### 3.2 Active clinic switching

1. User selects a clinic in the switcher. Client calls `POST /api/me/active-clinic` with the target membership.
2. Server verifies an active membership in that clinic, persists the active clinic on the session/user preference, and returns context.
3. Client cancels/clears clinic-scoped query caches, tears down realtime channels, requests a new realtime token, and resubscribes using the new clinic claims. If the user lacks access, the switch fails and the old clinic remains active.

### 3.3 Queue mutation and realtime event

1. Request enters API, session resolved, role and clinic checked, body validated.
2. `withTenant` transaction:
   - lock/read relevant queue rows and validate transition (for example `WAITING → CALLED`),
   - perform business writes (update entry, append `queue_events`, increment counters if needed, insert `realtime_events` with a sanitized envelope),
   - commit.
3. After commit, publisher sends the envelope privately to the relevant channels. Failure is retried twice and recorded; the HTTP response still reflects the committed change.
4. Subscribed clients receive the event, invalidate the relevant query keys, and refetch through the API. Disconnected clients poll the matching REST query until resubscription.

### 3.4 Document upload and share

1. Client requests upload (metadata, size, MIME) via `POST /api/documents/uploads`.
2. Server validates patient access, allowed MIME types, size limit, and rate limits; creates a `PENDING` document row with opaque key; returns presigned PUT URL and headers.
3. Client uploads directly to R2, then calls `POST /api/documents/:id/complete`.
4. Server performs a HEAD check on R2 (size/MIME), marks document `READY`, writes audit log and event.
5. Download request checks authorization and returns a 60-second signed GET URL. Share request creates a hashed token with expiry/max accesses; accessing the share page resolves the token, checks expiry/revocation/limit, logs access, and redirects to a short-lived signed URL. Raw tokens are never stored or logged.

### 3.5 Clinic suspension

1. `SUPER_ADMIN` suspends a clinic via platform endpoint after confirmation; `clinics.status = SUSPENDED`, `suspended_at` set, audit log written, event queued for platform channel and clinic display.
2. Every authenticated request resolves membership status; suspended clinic memberships are rejected with a clear 403 code. Realtime token endpoint refuses minting for suspended clinics; existing tokens expire within 5 minutes and clients lose reconnection until reactivation.
3. Reactivation restores access and records audit. Super admins never gain patient-data access through platform endpoints.

## 4. Security architecture summary

Detailed in `docs/SECURITY.md`.

- Authentication by Better Auth only; passwords Argon2id; database sessions; HttpOnly cookies; origin/referrer checks on unsafe methods; rate limits on sensitive endpoints.
- Authorization server-side per route and per tenant: session → membership → role permission → data scoped by `clinic_id`. RLS provides a second independent layer in tenant transactions and realtime.
- Service-role operations are limited to auth bookkeeping, cross-tenant platform aggregates (no patient rows), migration/seed, and realtime publishing. Every service-role query is reviewed.
- Secrets live only in `.env` locally and platform environment variables in deployment. Publishable Supabase values are the only client-exposed keys.
- Audit log is append-only for security-relevant events.

## 5. Deployment topology

| Component | Local development | Production (Vercel) |
|---|---|---|
| SPA | Vite dev server (`:5173`) proxying `/api` | Static Vite build served by Vercel |
| API | Local Node HTTP server running Express (`:3001`) | Single Vercel function `api/[...path].js` |
| Database | Local PostgreSQL 17 (or Supabase CLI Docker stack when available) | Supabase PostgreSQL via transaction pooler; migrations via direct connection |
| Realtime | Optional hosted Supabase project; otherwise polling fallback in UI is exercised | Supabase Realtime with private channels and RLS |
| Storage | Local storage adapter (`uploads/` or `.dev-storage/`, plus signed-URL simulation) | Cloudflare R2 private bucket |
| Email | Dev outbox files + console preview | None in MVP (outbox disabled or logged safely) |

Vercel Hobby limits (verify current values before relying on them): single function limit, request/response body size around 4.5 MB, limited function duration, and non-commercial use terms. The single API function and direct-to-R2 uploads stay within these constraints. Production commercial deployment requires an appropriate Vercel plan. See `docs/VERCEL_DEPLOYMENT.md`.

## 6. Constraints and verification gates

Architecture choices depend on four verification gates. They are reported in `docs/IMPLEMENTATION_STATUS.md` and `docs/TESTING.md`:

| Gate | Verifies | If it fails |
|---|---|---|
| **G1** | A custom HS256 JWT minted with `SUPABASE_JWT_SECRET` is accepted by Supabase Realtime for the target project | Stop and follow the documented Broadcast-only/polling fallback; do not use a second realtime provider |
| **G2** | Prisma through Supavisor transaction pooler works with `withTenant` (`SET LOCAL ROLE authenticated` + local JWT claims + interactive transaction) | Stop and present the service-layer guard fallback with RLS retained on the realtime path; do not silently drop RLS |
| **G3** | Local database testing works with Docker/Supabase CLI stack or plain PostgreSQL 17 plus the `auth` shim | Provide an alternative local Postgres test harness; document limitations |
| **G4** | The Express app plus Prisma client bundles and runs as the single Vercel function | Rework bundling or runtime adapter before realtime features depend on it; report |

No phase may claim realtime is working until G1 and G2 are recorded as passed or an approved fallback is documented. Details and fallback procedures are in `docs/REALTIME.md` and `docs/IMPLEMENTATION_STATUS.md`.

## 7. Operational concerns

- **Logging:** request ID, user ID, clinic ID, route, status, duration. Clinical content, tokens, and credentials never logged.
- **Error handling:** central Express error handler; client shows actionable errors and never fails silently. API returns stable error codes.
- **Backups and recovery:** Supabase managed backups per plan; R2 versioning/backup policy documented for production. Local dev data is disposable.
- **Retention:** `realtime_events` seven days (platform drain and purge); audit logs retained per clinic policy; document shares revocable with expiry. Stale `PENDING` document uploads and expired `idempotency_keys` are cleaned by manual maintenance (`npm run maintenance:cleanup`, default 24h windows, bounded batches; `--dry-run` first) rather than a cron or background worker, with storage-object deletion and batch rollback on failure.
- **Monitoring:** Vercel function logs, Supabase logs, and realtime publish failure records visible to platform admins. No external APM vendor in MVP.
