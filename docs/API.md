# API Design — OPDFlow

## 1. Conventions

- **Base path:** `/api`. The Express app is mounted behind the single Vercel function `api/[...path].js` (local dev proxy from Vite to `http://localhost:3001`).
- **Format:** JSON request/response bodies. Errors use one envelope (section 3). No XML. File bytes never pass through the API (direct-to-R2 upload/download).
- **Auth:** Better Auth session cookie (`HttpOnly`, `Secure` outside localhost, `SameSite=Lax`) for browser requests. The API resolves the session, user, platform role, active clinic membership, clinic role, and optional doctor profile on every request. Account creation is invitation-only; `/api/auth/sign-up/*` is disabled except for the invitation acceptance flow and initial bootstrap seed.
- **Tenancy context:** The active clinic is a server-side property of the session/user preference, set via `POST /api/me/active-clinic`. Requests never choose a clinic by passing a `clinicId` for authorization. Routes may include clinic-implied resources by ID, always verified against the active clinic and membership.
- **Validation:** every path/query/body is parsed with Zod at the route boundary. Unknown body fields are rejected (`.strict()` where practical). Validation errors return 400 with field details and stable error code.
- **Origin/CSRF:** unsafe methods (`POST`, `PUT`, `PATCH`, `DELETE`) require an allowed `Origin`/`Referer` matching `APP_ORIGIN` (or configured preview origin) and a JSON content type for JSON bodies. CORS is an allowlist with credentials, never `*`. Better Auth endpoints keep their own origin/CSRF protections.
- **Request ID:** each request receives a `requestId` (header `x-request-id` echoed or generated); logged with structured fields and included in error responses.
- **Content type:** JSON bodies limited to a small size (e.g. 1 MB; no base64 file uploads). Limits are documented in Phase 1.
- **Time/format:** timestamps are ISO 8601 UTC strings; dates in clinic scope are returned with the clinic timezone where relevant. Money as decimal strings plus currency code (e.g. `{ "amount": "500.00", "currency": "NPR" }`), never floats.
- **Pagination:** cursor-based for lists: `?limit=25&cursor=<opaque>` returns `{ items, nextCursor }`. Default and maximum limits are validated. Cards/summaries may return counts computed from the same authorized scope.
- **Idempotency and concurrency:** state transitions for queue, appointments, clinical records and invitations take `expectedVersion` where applicable. A stale version returns 409 with code `VERSION_CONFLICT`; the client refetches and shows an explanatory message. Mutations that create resources on retry accept an `Idempotency-Key` header where specified (e.g. queue entry creation, document upload initiation); duplicate keys return the original result. Realtime event delivery is at-least-once and deduped client-side; REST transitions are exactly-once via transactional state checks.
- **Versioning:** routes are unversioned in the MVP; breaking changes prefer additive fields and new routes, or an `/api/v2` prefix if unavoidable. Realtime payloads carry envelope `v: 1`. API changes are documented in `docs/CHANGELOG.md`.
- **Caching:** authenticated responses use `Cache-Control: no-store` unless explicitly safe; no PHI in shared caches or URL query strings.

## 2. Authorization and roles

Shorthand: `SA` = platform `SUPER_ADMIN`; clinic roles `CA` (CLINIC_ADMIN), `DR` (DOCTOR), `RN` (NURSE), `RC` (RECEPTIONIST), `LT` (LAB_TECHNICIAN). `Any` = any authenticated user. `Public` = no session. Full rules are in `docs/SECURITY.md`.

- Platform routes (`/api/platform/*`) require `SA`; clinic routes require an active membership with an allowed role in the active clinic. `SA` has no implicit clinic access.
- A user with no active clinic membership can still call `/api/me`, notification routes, clinic-switch (to choose an active membership), and invite-acceptance routes.
- Responses must not reveal whether a resource in another clinic exists: cross-tenant access returns 404 (or the same permission error as non-existent data) without sensitive details.

## 3. Error format

```json
{
  "error": {
    "code": "VERSION_CONFLICT",
    "message": "This queue entry was updated by someone else. Refresh to see the latest state.",
    "details": [{ "field": "expectedVersion", "message": "Expected version 3, current version 4" }],
    "requestId": "req_01J..."
  }
}
```

| HTTP | Typical codes | Meaning |
|---|---|---|
| 400 | `VALIDATION_ERROR`, `BAD_REQUEST` | Malformed or invalid input |
| 401 | `UNAUTHENTICATED`, `SESSION_EXPIRED` | No valid session; client signs in |
| 403 | `FORBIDDEN`, `CLINIC_CONTEXT_REQUIRED`, `CLINIC_ACCESS_DENIED`, `CLINIC_SUSPENDED`, `CLINIC_NOT_ACTIVE`, `MEMBERSHIP_INACTIVE`, `SIGN_IN_REQUIRED`, `EMAIL_MISMATCH`, `EMAIL_NOT_VERIFIED` | Authenticated but not allowed; explain without leaking other tenants |
| 404 | `NOT_FOUND` | Missing or not visible in the caller's scope |
| 409 | `VERSION_CONFLICT`, `ALREADY_EXISTS`, `ACCOUNT_EXISTS`, `INVALID_STATE_TRANSITION`, `SLOT_TAKEN`, `INVITATION_EXISTS` | State conflict; client refreshes and explains |
| 410 | `INVITATION_EXPIRED`, `INVITATION_REVOKED`, `INVITATION_ALREADY_ACCEPTED`, `SHARE_EXPIRED` | Resource no longer valid (uniform share errors may use 404) |
| 413 | `PAYLOAD_TOO_LARGE` | JSON body limit exceeded; files must use upload flow |
| 422 | `UNPROCESSABLE` | Domain rule violation where distinct from validation (for example doctor not eligible) |
| 429 | `RATE_LIMITED` | Includes `Retry-After` |
| 500 | `INTERNAL_ERROR` | Unexpected; request ID only, no stack/SQL |
| 503 | `SERVICE_UNAVAILABLE` | Dependency outage where safe to disclose generically |

## 4. Endpoint groups

This catalogue is the MVP contract; exact paths may be refined in phase implementation but must remain consistent with docs and tests. Every mutation lists an audit/event responsibility where relevant.

### 4.1 Health

| Method | Path | Access | Notes |
|---|---|---|---|
| GET | `/api/health` | Public | Liveness/readiness summary; no secrets or internal topology. Optionally checks DB connectivity with `SELECT 1` and reports `{ status: 'ok', db: 'up' | 'down' }` without stack traces |

### 4.2 Auth (Better Auth) and session

| Method | Path | Access | Notes |
|---|---|---|---|
| * | `/api/auth/*` | Public/varies | Better Auth handler (`toNodeHandler`): sign-in, sign-out, session, password reset request/confirm (generic reset response; dev outbox link, 30-minute single-use token, sessions revoked on reset). Public sign-up disabled |
| GET | `/api/me` | Any | Returns `{ user: { id, name, email, platformRole }, memberships: [...], activeClinic: { id, name, slug, role, status, ... } | null, realtime: { enabled, status } }` |
| POST | `/api/me/active-clinic` | Any active member | Body `{ clinicId }`; verifies active membership and ACTIVE clinic; persists active clinic; returns resolved context. Switching clears nothing server-side but changes the active context used by future requests |
| PATCH | `/api/me` | Any | Update own display name (and password via Better Auth where supported) |
| GET | `/api/me/notifications` | Any | Personal notifications, no clinical content |
| POST | `/api/me/notifications/:id/read` | Any (own) | Mark read |
| GET | `/api/realtime/token` | Any active member or SA platform context | Server-minted Realtime JWT; see `docs/REALTIME.md`. Not cached |

Public sign-up endpoints return 404/403 or are disabled by configuration. The first super admin and initial clinic admin are provisioned by seed/bootstrap script, not by a public route.

### 4.3 Platform console (`SA` only)

| Method | Path | Notes |
|---|---|---|
| GET | `/api/platform/clinics` | List clinics with status, slug, onboarding step, created date, and aggregate active-staff/pending-invite counts only |
| POST | `/api/platform/clinics` | Create clinic + initial onboarding state and default opening hours (Sun–Fri 09:00–17:00, Sat closed) in a transaction; accepts `{ name, displayName, slug, phone?, email?, address?, timezone, currency }`; status `ONBOARDING`, step `PROFILE`; audit `clinic.created` + platform event |
| GET | `/api/platform/clinics/:id` | Clinic detail, onboarding state, aggregate counts; no patient rows |
| PATCH | `/api/platform/clinics/:id` | Update clinic metadata and `onboardingStep` (`PROFILE`, `HOURS`, `DEPARTMENTS`, `SERVICES`, `TEAM`, `COMPLETE`); `COMPLETE` on an onboarding clinic activates it and audits `clinic.updated` + `clinic.activated` |
| POST | `/api/platform/clinics/:id/invite-admin` | Body `{ email, name?, title? }`; creates a `CLINIC_ADMIN` invitation with hashed token (7-day TTL), device outbox email, duplicate-pending and suspended-clinic guards; audits `invitation.created` |
| POST | `/api/platform/invitations/:id/resend` | Rotate token and extend expiry by 7 days; audit `invitation.resent` |
| DELETE | `/api/platform/invitations/:id` | Revoke a pending platform invitation; audit `invitation.revoked` |
| POST | `/api/platform/clinics/:id/suspend` | Body `{ confirm: true, reason? }`; rejects without explicit confirmation; sets status `SUSPENDED`/`suspendedAt`, audits `clinic.suspended`, emits `clinic.status_changed` on `platform:clinics`, notifies active members; API access and realtime token minting are blocked on the next request |
| POST | `/api/platform/clinics/:id/reactivate` | Body `{}`; restores `ACTIVE`, audits `clinic.reactivated`, emits status event and notifies active members |
| GET | `/api/platform/metrics` | Aggregate counts by clinic/date range (max 366 days): active memberships, appointments, queue entries; never patient-level data |
| GET | `/api/platform/audit` | Platform audit log (clinic lifecycle, invitations, suspension, drain), filters by allowed action/clinic, paginated; platform audit actions are allowlisted |
| GET | `/api/platform/realtime/status` | Counts of unpublished/failed events in last 7 days (no payloads, topics, or patient data) |
| POST | `/api/platform/realtime/drain` | Rate limited (6/min); republishes unpublished events older than a 30-second grace window within 7 days (batches of 100), purges rows older than 7 days (batches of 500); audits `platform.realtime.drained` |

### 4.4 Clinic settings (`CA` manages; some reads for clinic staff)

| Method | Path | Access | Notes |
|---|---|---|---|
| GET | `/api/clinic` | Clinic staff (read subsets by role) | Current clinic profile, hours, onboarding step, and short-lived signed `logoUrl`/`logoExpiresAt` when a logo exists |
| PATCH | `/api/clinic` | CA | Update clinic profile fields (display name, name, phone, email, address, timezone, currency); computes the actual diff and audits `clinic.updated` only when fields change |
| POST | `/api/clinic/logo` | CA | Initiate a logo upload: image-only (PNG/JPEG/WebP), max 512 KB, key `clinics/{clinicId}/branding/logo/{randomUUID}.{ext}`; returns `{ uploadId, uploadUrl, method, headers, expiresAt, maxBytes }` without exposing the key |
| POST | `/api/clinic/logo/complete` | CA | Body `{ uploadId }`; verifies object existence, size, content type, and magic bytes, updates `clinic.logoKey`, deletes the previous logo, audits `clinic.logo_updated`; returns fresh signed `logoUrl` |
| GET/PUT | `/api/clinic/hours` | CA write; staff read | Opening hours per weekday (`dayOfWeek` 0–6, `HH:mm`, closed flag); PUT replaces the week atomically and audits `clinic.hours_updated` |
| GET | `/api/clinic/departments` | Staff | List departments |
| POST/PATCH/DELETE | `/api/clinic/departments[/:id]` | CA | Manage departments; DELETE soft-deactivates (`isActive: false`); audits `department.created`/`updated`/`deactivated` |
| GET | `/api/clinic/services` | Staff | List services |
| POST/PATCH | `/api/clinic/services[/:id]` | CA | Manage services, durations, optional price (`NUMERIC(12,2)` strings); audits service actions |
| GET | `/api/clinic/audit` | CA | Clinic audit log, paginated, no secrets; actor details resolved as `{ id, name, email }` |

### 4.5 Staff and invitations (`CA` full; `SA` can invite clinic admin through platform route)

| Method | Path | Access | Notes |
|---|---|---|---|
| GET | `/api/staff` | CA | Returns `{ staff, counts: { total, active, suspended, revoked, admins } }`; memberships with user, role, title, status, doctor profile summary |
| GET | `/api/staff/invitations` | CA | Returns `{ invitations, counts }` with `PENDING|ACCEPTED|REVOKED|EXPIRED` (never raw tokens); expired is derived from `expiresAt` |
| POST | `/api/staff/invitations` | CA | Body `{ email, role, title?, displayName? }`; rejects `SUPER_ADMIN` and duplicate pending/active memberships (`INVITATION_PENDING`, `ALREADY_A_MEMBER`); creates hashed token (7-day TTL), returns metadata only (raw token only in dev outbox/never logged in production); audit + user event |
| POST | `/api/staff/invitations/:id/resend` | CA | Rotates token and extends expiry; refuses non-revivable states; audits `invitation.resent` |
| DELETE | `/api/staff/invitations/:id` | CA | Revoke pending invitation; audits `invitation.revoked` |
| GET | `/api/invitations/:token` | Public with token | Sanitized invitation preview: clinic display name/timezone, role, title, invited email, expiry. Rate limited 60/min/IP; 404 `INVITATION_INVALID`, 410 revoked/used/expired, 403 clinic suspended/not active |
| POST | `/api/invitations/accept` | Public with token; signed-in session for existing accounts | Body `{ token, name?, password? }`; validates hash/expiry/status, atomically creates a new user/credential account/membership/preference for new emails, or links a matching signed-in account without a password; creates a doctor profile for `DOCTOR` invitations; `SIGN_IN_REQUIRED`/`EMAIL_MISMATCH` 403 for existing accounts; single-use conditional claim; audit + user event. Rate limited 15/15min/IP |
| PATCH | `/api/staff/:membershipId` | CA | Body `{ role?, title?, status?: 'ACTIVE'|'SUSPENDED' }`; auto-creates a doctor profile when promoted to `DOCTOR`; refuses last active admin demotion/suspension/revocation (`LAST_CLINIC_ADMIN`) and already-revoked memberships (`MEMBERSHIP_REVOKED`); audits membership changes and emits `membership.changed` on `user:{userId}` |
| DELETE | `/api/staff/:membershipId` | CA | Revoke membership (`REVOKED`), cannot target/remove the last active clinic admin; audits and emits `membership.changed` |
| GET | `/api/doctor/profile?doctorId=` | DR own; CA requires `doctorId` | Returns `{ profile }` with specialty, registration number, consultation minutes, accepting queue; doctors can only read their own profile |
| PUT | `/api/doctor/profile` | DR only | Updates own `{ specialty?, registrationNumber?, consultationMinutes (5–240), isAcceptingQueue }`; audits `doctor.profile_updated` |
| GET | `/api/doctor/availability` | DR own; CA clinic-wide | Availability blocks with day, `HH:mm` start/end, slot minutes, active flag, and version |
| POST/PATCH/DELETE | `/api/doctor/availability[/:id]` | DR own; CA manage clinic-wide | Validate `end > start`, `slotMinutes` 5–240 (default 15), rejects overlaps (`AVAILABILITY_OVERLAP`) and stale `expectedVersion` (`409 VERSION_CONFLICT`); versions increment; writes realtime event `doctor.availability.updated`; audits `doctor.availability_created|updated|deleted` |

### 4.6 Patients

| Method | Path | Access | Notes |
|---|---|---|---|
| GET | `/api/patients?query=&cursor=` | CA, DR, RN, RC (demographic fields only as permitted) | Search by name/phone/patient code within active clinic; lab tech does not get general patient search |
| POST | `/api/patients` | CA, RN, RC | Create clinic-scoped profile; generates `patient_code` transactionally; audit + event if needed (no patient broadcasts) |
| GET | `/api/patients/:id` | CA, DR, RN, RC (fields shaped by role) | Demographics, allergy summary, recent visits summary; clinical notes included only for DR/RN |
| PATCH | `/api/patients/:id` | CA, RN, RC; DR limited | Update contact/demographics; audit |
| GET | `/api/patients/:id/timeline` | DR, RN, CA (non-clinical? see matrix) | Appointments, queue visits, consultations (clinical content only for DR/RN), documents metadata, lab orders. Role-filtered server-side |

### 4.7 Appointments and calendar

| Method | Path | Access | Notes |
|---|---|---|---|
| GET | `/api/appointments?from=&to=&doctorId=&status=` | CA, DR, RN, RC | Scoped to active clinic; doctor sees own by default (or clinic-wide if policy allows: own by default) |
| POST | `/api/appointments` | CA, RN, RC (DR for own patients?) | Validates slot, doctor eligibility, exclusion constraint; creates `SCHEDULED`; idempotent key supported; audit + event |
| GET | `/api/appointments/:id` | CA, DR, RN, RC | Role-shaped details |
| PATCH | `/api/appointments/:id` | creator roles/CA; DR for own status | Reschedule/status transitions with `expectedVersion`; check-in creates queue entry in one transaction; audit + event |
| POST | `/api/appointments/:id/check-in` | CA, RN, RC | Transaction: appointment → CHECKED_IN, create queue entry with token, queue event + realtime events; rejects if already checked in |
| POST | `/api/appointments/:id/cancel` | CA, RN, RC | Cancels with reason; audit + event |
| GET | `/api/appointments/slots?doctorId=&date=&serviceId=` | CA, RN, RC, DR | Slots from availability minus active appointments |

### 4.8 Queue and allocation

| Method | Path | Access | Notes |
|---|---|---|---|
| GET | `/api/queue?date=&doctorId=&status=` | CA, DR, RN, RC | Ordered by effective score; each item includes computed score, wait time, priority, token, assigned doctor, status, version |
| POST | `/api/queue/walk-ins` | CA, RN, RC | Body includes patient identity or patientId, priority, service/department, optional doctor; transaction creates queue entry, increments counter, optional allocation, writes `queue_events` + `realtime_events` |
| POST | `/api/queue/entries` | CA, RN, RC | Create from existing patient with optional appointmentId; same transaction rules |
| GET | `/api/queue/entries/:id` | CA, DR, RN, RC | Entry with timeline from `queue_events`, current allocation explanation |
| POST | `/api/queue/entries/:id/call` | CA, RN, RC (+ DR own if configured) | `WAITING → CALLED`; `expectedVersion`; audit + events |
| POST | `/api/queue/entries/:id/start` | DR, RN, CA | `CALLED → IN_CONSULTATION`; creates/links consultation as designed; audit + events |
| POST | `/api/queue/entries/:id/skip` | CA, RN, RC | `WAITING/CALLED → SKIPPED` with reason code; preserves data for re-entry; audit + events |
| POST | `/api/queue/entries/:id/reenter` | CA, RN, RC | Creates a new linked entry preserving wait credit; skip/re-entry business rules enforced; audit + events |
| POST | `/api/queue/entries/:id/complete` | DR, RN, CA | `IN_CONSULTATION → COMPLETED`; audit + events |
| POST | `/api/queue/entries/:id/cancel` | CA, RN, RC | Cancel with reason; audit + events |
| PATCH | `/api/queue/entries/:id/priority` | CA, RN, RC, DR | Change priority with reason; audit + events |
| POST | `/api/queue/entries/:id/allocate` | CA, DR, RC (RN as configured) | Manual allocation with mandatory `overrideReason`, `doctorId`, `expectedVersion`; stores `doctor_allocations` row; audit + events |
| GET | `/api/queue/counters?date=` | CA, DR, RN, RC | Token counter/current day summary (from real entries, no fabricated aggregates) |
| GET | `/api/queue/estimate?entryId=` | CA, DR, RN, RC | Waiting-time range from observed medians or explicit insufficient-data response |

Queue mutation rules: all status transitions lock the entry row in the transaction, verify state and version, write `queue_events` and `realtime_events` atomically, and publish after commit. The server computes score at read time; clients never send scores.

### 4.9 Clinical workspace

| Method | Path | Access | Notes |
|---|---|---|---|
| GET | `/api/consultations?date=&doctorId=&status=` | DR (own default), RN, CA (scheduling metadata only?) | Clinical content returned only to DR/RN per security matrix |
| POST | `/api/consultations` | DR | Start consultation for appointment/queue entry/patient; enforces queue linkage and permissions; audit + clinical event |
| GET | `/api/consultations/:id` | DR (own or covering), RN (read), authoring DR | Full clinical record for authorized clinicians only |
| PATCH | `/api/consultations/:id` | authoring DR | Save notes/vitals/diagnosis/follow-up with `expectedVersion`; version increments; audit + realtime event (IDs/status only) |
| POST | `/api/consultations/:id/complete` | authoring DR | Complete consultation; validates required fields; updates linked queue entry if applicable in one transaction; audit + events |
| GET/PUT | `/api/consultations/:id/prescription` | DR | Prescription header and items; save with versioning; audit; never broadcast content |
| POST/PATCH | `/api/consultations/:id/lab-orders` | DR | Create/cancel lab orders from consultation |

### 4.10 Lab

| Method | Path | Access | Notes |
|---|---|---|---|
| GET | `/api/lab/tests` | DR, RN, LT, CA | Active catalog |
| POST/PATCH | `/api/lab/tests[/:id]` | CA, LT? | Manage catalog (CA; LT read) |
| GET | `/api/lab/orders?status=&date=` | DR, RN, LT, CA | Scoped to clinic; clinical notes filtered by role |
| POST | `/api/lab/orders` | DR, RN? (per matrix; Doctor primarily) | Create order with items, priority |
| GET | `/api/lab/orders/:id` | DR, RN, LT, CA | Details |
| PATCH | `/api/lab/orders/:id/status` | LT, RN, DR | Allowed transitions only (`ORDERED → SAMPLE_COLLECTED → PROCESSING → RESULT_READY`, cancel rules); `expectedVersion`; audit + lab event |
| POST | `/api/lab/orders/:id/items/:itemId/result` | LT, DR? (LT) | Save result fields; no broadcast; optional attach report document |

### 4.11 Documents and shares

| Method | Path | Access | Notes |
|---|---|---|---|
| POST | `/api/documents/uploads` | Permitted clinic staff roles | Authorize patient/clinic, validate MIME/size, create PENDING document, return presigned PUT; rate limited |
| POST | `/api/documents/:id/complete` | Uploader/clinic staff | HEAD + magic-byte verification; READY or QUARANTINED; audit + document event |
| GET | `/api/documents?patientId=&consultationId=&labOrderId=` | Clinic staff with patient access | Metadata only; never storage keys |
| GET | `/api/documents/:id` | Same | Metadata |
| GET | `/api/documents/:id/download-url` | Same | 60-second signed URL; audit optional; rate limited |
| DELETE | `/api/documents/:id` | CA, DR, uploader? | Soft delete `DELETED` with audit; does not delete audit/share history |
| POST | `/api/documents/:id/shares` | CA, DR, RN, LT (own lab reports), RC (non-clinical docs) | Create share token once; audit; returns URL with fragment token |
| GET | `/api/documents/:id/shares` | CA, creator | List shares metadata (no tokens) |
| DELETE | `/api/documents/:id/shares/:shareId` | CA, creator | Revoke |
| POST | `/api/share/resolve` | Public (token in JSON body) | Rate limited; uniform failures; logs access; returns share page metadata + 60s signed URL |

Storage foundation (Phase 4) implements the adapter interface (`server/lib/storage/`) and the provider-neutral upload/complete/download flow used by clinic logos; document endpoints remain Phase 8. In non-production with `STORAGE_DRIVER=local`, signed URLs resolve to local-only routes `PUT /api/storage/local/upload?token=...` (raw body, JSON Content-Type handled for JSON-bodied dev use) and `GET /api/storage/local/file?token=...` (`Content-Disposition: attachment`, `Cache-Control: no-store`). Both return 404 in production, reject path traversal/symlinks, and use encrypted short-lived tokens rather than raw storage keys.

### 4.12 Analytics and forecasting

| Method | Path | Access | Notes |
|---|---|---|---|
| GET | `/api/analytics/overview?from=&to=` | CA, DR (clinic aggregate, no patient rows) | Real counts: patients seen, appointments completed/cancelled/no-show, queue wait median/percentiles, consultations, doctor load; includes `sampleSize` and date range |
| GET | `/api/analytics/queue?from=&to=` | CA, DR | Wait-time distribution, volume by hour/day, skip/re-entry counts |
| GET | `/api/analytics/doctors?from=&to=` | CA, DR | Aggregate load/workload explanation inputs, not individual clinical content |
| GET | `/api/analytics/services?from=&to=` | CA, DR | Service mix counts/revenue metadata if prices exist |
| GET | `/api/analytics/forecast?metric=wait_time|volume&days=` | CA, DR | Requires ≥14 daily observations; returns `method`, `window`, projected dates, or `{ available: false, reason }`; labelled projection |
| GET | `/api/analytics/export` | CA | CSV of aggregates only; no patient-level rows unless a separate explicitly authorized clinical export exists (not in MVP) |

Analytics responses must include `range`, `generatedAt`, and `sampleSize`; empty datasets return zero/empty structures with the sample size, and UI renders honest empty states.

### 4.13 Public display

| Method | Path | Access | Notes |
|---|---|---|---|
| GET | `/api/public/display/:slug` | Public, rate limited | Returns clinic display name, room labels, current/upcoming token numbers and statuses, server time; never patient names or IDs. Used for polling fallback on the display route and sanitized data validation |
| GET | `/api/public/clinic/:slug` | Public, rate limited | Minimal clinic public info for the display/landing context if needed (name/logo URL) |

Authenticated clinic members can enable live realtime on the display via the `clinic:{id}:display` channel; unauthenticated displays poll `/api/public/display/:slug` (for example every 5 seconds) and show the connection timestamp.

## 5. Example request/response

`POST /api/queue/entries/:id/call`

```json
// request
{ "expectedVersion": 3 }

// 200 response
{
  "entry": {
    "id": "…",
    "tokenNumber": 17,
    "counterDate": "2026-12-20",
    "priority": "NORMAL",
    "status": "CALLED",
    "score": 42.5,
    "waitSeconds": 2550,
    "assignedDoctorId": "…",
    "version": 4,
    "calledAt": "2026-12-20T05:42:11.123Z"
  }
}
```

A 409 `VERSION_CONFLICT` is returned if another staff member changed the entry first. The API never returns a fabricated success.

`GET /api/realtime/token`

```json
{
  "token": "<compact JWS>",
  "expiresAt": "2026-12-20T05:47:11.000Z",
  "clinicId": "0f2c1d3e-…",
  "role": "RECEPTIONIST"
}
```

The token itself is a credential: return only over HTTPS, never cache, never log.

## 6. Rate limiting and abuse

| Surface | Suggested limit (verify/tune in security tests) |
|---|---|
| Sign-in / password reset | Per IP + per email, strict burst limit with progressive delay |
| Realtime token mint | Per session/user, e.g. 30/min burst |
| Invitation acceptance | Per IP and per token |
| Share resolve | Per IP and per token; uniform errors |
| Upload signing / download URL | Per user + clinic |
| Queue mutations | Per user per clinic burst limit, normal staff usage unaffected |
| Public display polling | Per IP; response cached briefly (e.g. 1–2s) without caching PHI (there is none) |
| Platform drain | Per SA user, e.g. a few per minute |

Hosted deployments need a shared limiter or platform-level controls; in-memory limits are acceptable only for local development and single-instance tests. See `docs/SECURITY.md`.
