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
- **Idempotency and concurrency:** state transitions for queue, appointments, clinical records and invitations take `expectedVersion` where applicable. A stale version returns 409 with code `VERSION_CONFLICT`; the client refetches and shows an explanatory message. Mutations that create resources on retry accept an optional `Idempotency-Key` header (`^[A-Za-z0-9._:-]{8,128}$`) on `POST /api/patients`, `POST /api/appointments`, `POST /api/appointments/:id/check-in`, `POST /api/queue/entries`, and `POST /api/queue/walk-ins`. Claims and completed responses are stored in the clinic-scoped `idempotency_keys` ledger inside the same `withTenant()` transaction as the business change, so a failed transaction leaves no claim behind. A completed retry with the same key and request hash returns the original status and body with `Idempotent-Replayed: true`. Reusing a key with a different body returns 409 `IDEMPOTENCY_KEY_REUSED`; a key still in progress returns 409 `IDEMPOTENCY_IN_PROGRESS`. **Retention:** ledger rows (including stored response JSON) are deleted by manual maintenance (`npm run maintenance:cleanup`, default 24h retention, bounded batches) rather than a cron; run with `--dry-run` first to count candidates. They stay behind tenant RLS/API-transaction guards until deleted. Realtime event delivery is at-least-once and deduped client-side; REST transitions are exactly-once via transactional state checks.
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
| 403 | `FORBIDDEN`, `CLINIC_CONTEXT_REQUIRED`, `CLINIC_ACCESS_DENIED`, `CLINIC_SUSPENDED`, `CLINIC_NOT_ACTIVE`, `MEMBERSHIP_INACTIVE`, `SIGN_IN_REQUIRED`, `EMAIL_MISMATCH`, `EMAIL_NOT_VERIFIED`, `DOCTOR_PROFILE_REQUIRED` | Authenticated but not allowed; explain without leaking other tenants |
| 404 | `NOT_FOUND`, `UPLOAD_NOT_FOUND`, `SHARE_UNAVAILABLE` | Missing or not visible in the caller's scope; uniform share unavailability |
| 409 | `VERSION_CONFLICT`, `ALREADY_EXISTS`, `ACCOUNT_EXISTS`, `INVALID_STATUS_TRANSITION`, `SLOT_TAKEN`, `INVITATION_EXISTS`, `APPOINTMENT_CONFLICT`, `SLOT_UNAVAILABLE`, `APPOINTMENT_ALREADY_CANCELLED`, `APPOINTMENT_ALREADY_CHECKED_IN`, `PATIENT_ALREADY_IN_QUEUE`, `REENTRY_ALREADY_CREATED`, `IDEMPOTENCY_KEY_REUSED`, `IDEMPOTENCY_IN_PROGRESS`, `QUEUE_ENTRY_NOT_ASSIGNED`, `CONSULTATION_ALREADY_EXISTS`, `CONSULTATION_IN_PROGRESS`, `LAB_TEST_DUPLICATE`, `LAB_RESULTS_INCOMPLETE`, `LAB_ITEM_ALREADY_COMPLETED`, `DOCUMENT_QUARANTINED`, `DOCUMENT_NOT_READY`, `DOCUMENT_NOT_PENDING`, `DOCUMENT_STATE_CHANGED` | State conflict; client refreshes and explains |
| 410 | `INVITATION_EXPIRED`, `INVITATION_REVOKED`, `INVITATION_ALREADY_ACCEPTED`, `SHARE_EXPIRED` | Resource no longer valid (uniform share errors may use 404) |
| 413 | `PAYLOAD_TOO_LARGE` | JSON body limit exceeded; files must use upload flow |
| 422 | `UNPROCESSABLE`, `PRIORITY_UNCHANGED`, `UNASSIGNED_ENTRY`, `NOT_ALLOCATABLE`, `REENTRY_DAY_CLOSED`, `REENTRY_LIMIT_REACHED`, `INCOMPLETE_CONSULTATION`, `LAB_TEST_NOT_FOUND`, `LAB_REPORT_NOT_FOUND`, `PATIENT_MISMATCH`, `FILE_CONTENT_MISMATCH`, `CHECKSUM_MISMATCH` | Domain rule violation where distinct from validation (for example doctor not eligible, mismatched patient link, quarantined upload content) |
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
| GET | `/api/patients?query=&cursor=&limit=` | CA, DR, RN, RC | Active-clinic search by name, phone, or patient code; keyset pagination ordered by `createdAt desc, id desc` (limit 1-50, default 20); returns `{ patients, pageInfo: { limit, nextCursor }, generatedAt }`. Doctor results are limited to their panel (patients with an appointment, consultation, or assigned queue entry). List rows never include allergy data. |
| POST | `/api/patients` | CA, RN, RC | Strict body: `fullName`, `phone`, optional `dateOfBirth` (`YYYY-MM-DD`, not future), `gender` (`MALE|FEMALE|OTHER`), `address` (<=240), `allergiesSummary` (<=500; receptionist sending a non-empty value gets 403 `FORBIDDEN`). Generates atomic per-clinic `patientCode` `CLN-000001` via `patient_counters` in the same transaction; audits `patient.created`; returns `{ patient }` (role-shaped, 201); optional `Idempotency-Key` scope `patients.create`. No patient realtime broadcasts. |
| GET | `/api/patients/:id` | CA, DR, RN, RC | Role-shaped `{ patient, summary: { appointmentsCount, queueVisitsCount }, recentVisits: { appointments, queueVisits }, generatedAt }`. Receptionist `patient` omits `allergiesSummary`; doctors get only panel patients. |
| PATCH | `/api/patients/:id` | CA, DR, RN, RC | Partial strict body with optional `expectedVersion`; at least one field required. CA/RN/RC update demographics; RC cannot touch allergy fields; DR can update only `allergiesSummary` for panel patients (403 otherwise). Stale version returns 409 `VERSION_CONFLICT`; audits `patient.updated`; returns role-shaped `{ patient }`. Does not emit realtime events. |
| GET | `/api/patients/:id/timeline?limit=` | CA, DR, RN | Newest-first visits: `{ patient: { id, patientCode, fullName, version }, timeline: { appointments, queueVisits, documents, labOrders, consultations? }, generatedAt }`. Results are limited per section (1-50, default 25). Consultations and clinical lab result fields are included only for DR/RN; doctor queries are panel-scoped and clinical rows are own-doctor-scoped. RC gets 403. |

### 4.7 Appointments and calendar

| Method | Path | Access | Notes |
|---|---|---|---|
| GET | `/api/appointments/doctors` | CA, DR, RN, RC | Active doctors in the clinic with safe display fields for pickers (`{ doctors }`). |
| GET | `/api/appointments/slots?doctorId=&date=&serviceId=` | CA, DR, RN, RC | `date` is clinic-local `YYYY-MM-DD`; service is optional and must be active in the clinic. Returns `{ doctorId, doctorName, date, dayOfWeek, timezone, durationMinutes, service, availability, slots, generatedAt }`. Duration is the service's `defaultDurationMinutes` or the doctor's consultation minutes; slots are generated from active availability blocks on that weekday, clipped to the clinic-local day, subtract overlapping active appointments, and each slot carries `{ start, end, startTime, endTime, available, reason }` where `reason` is `BOOKED`, `PAST`, or `null`. Doctors can only request their own `doctorId`. |
| GET | `/api/appointments?from=&to=&doctorId=&status=&limit=` | CA, DR, RN, RC | Clinic-local date-key range (defaults to today; max 62 days; `limit` 1-200 default 100). Returns `{ appointments, range: { from, to, timezone }, generatedAt }` ordered by `scheduledStart asc, id asc`. Doctor queries are forced to their own `doctorId` (requesting another doctor 403). |
| POST | `/api/appointments` | CA, RN, RC | Strict body: `patientId`, `doctorId`, optional `serviceId`, `departmentId`, `reason` (<=300), and `scheduledStart` (ISO 8601 with offset). `scheduledStart` must exactly match an available on-grid slot for the doctor/service; stale or off-grid slots return 409 `SLOT_UNAVAILABLE`, overlapping active bookings return 409 `APPOINTMENT_CONFLICT` (also mapped from the DB exclusion constraint). Creates `SCHEDULED`, audits `appointment.created`, writes `appointment.created` realtime rows in-transaction (`clinic:{id}:appointments` and `clinic:{id}:doctor:{doctorId}`, IDs/status/times only) and publishes after commit. Optional `Idempotency-Key` scope `appointments.create`. |
| GET | `/api/appointments/:id` | CA, DR, RN, RC | Role-shaped `{ appointment, generatedAt }` scoped to the active clinic. |
| PATCH | `/api/appointments/:id` | CA, DR, RN, RC (DR limited) | Partial strict body (`scheduledStart`, `doctorId`, `status`, `cancelReason`, `reason`, `expectedVersion`); cannot combine reschedule fields (`scheduledStart`, `doctorId`) with `status`, and staff may update `reason` separately. Reschedule is allowed only for `SCHEDULED`/`CONFIRMED` appointments and revalidates the target slot (409 `SLOT_UNAVAILABLE`/`APPOINTMENT_CONFLICT`). Status transitions via PATCH: `SCHEDULED -> CONFIRMED|NO_SHOW`, `CONFIRMED -> NO_SHOW`, and `CHECKED_IN|IN_CONSULTATION -> COMPLETED`; `CHECKED_IN` returns 400 (use the check-in route) and `CANCELLED` is rejected (use the cancel route, which requires `cancelReason`). Invalid transitions return 409 `INVALID_STATUS_TRANSITION`; doctors can only change status (not reschedule, reason, or cancel) on their own appointments. Audits `appointment.rescheduled`, `appointment.updated`, or `appointment.status_changed`; writes/publishes `appointment.updated` events with IDs/status/times/version only. |
| POST | `/api/appointments/:id/cancel` | CA, RN, RC | Strict body `{ cancelReason (1-500), expectedVersion? }`; only `SCHEDULED`/`CONFIRMED` appointments can be cancelled. Already cancelled returns 409 `APPOINTMENT_ALREADY_CANCELLED`; other statuses return 409 `INVALID_STATUS_TRANSITION`; stale version returns 409 `VERSION_CONFLICT`. Stores `cancelReason` and `cancelledAt`, frees the slot, audits `appointment.cancelled`, and publishes `appointment.cancelled` after commit. |
| POST | `/api/appointments/:id/check-in` | CA, RN, RC | Optional strict body `{ expectedVersion? }`. Only `SCHEDULED`/`CONFIRMED` appointments can check in (409 `APPOINTMENT_ALREADY_CHECKED_IN` if already `CHECKED_IN` or an active queue entry exists for the appointment; 409 `INVALID_STATUS_TRANSITION` otherwise; 409 `PATIENT_ALREADY_IN_QUEUE` if the patient already has an active queue entry in the clinic, rolling back the entire check-in; 409 `VERSION_CONFLICT` on stale version). In one transaction: updates the appointment to `CHECKED_IN`, increments the clinic-local-day `queue_counters` row atomically, creates a `WAITING`/`NORMAL` queue entry with token assigned to the appointment doctor, and writes `appointment.checked_in` + `queue.entry.created` realtime rows; publishes after commit. Response `{ appointment, queueEntry: { id, tokenNumber, counterDate, status, priority, assignedDoctorId, waitingSince, version } }`; optional `Idempotency-Key` scope `appointments.check_in` (request hash includes the appointment ID). |

### 4.8 Queue and allocation (Phase 6 implemented)

Capabilities: `queue.read` (CA, DR, RN, RC), `queue.manage` (CA, RN, RC), `queue.call` (CA, DR, RN, RC), `queue.start`/`queue.complete` (CA, DR, RN), `queue.priority` (CA, DR, RN, RC), `queue.allocate` (CA, DR, RC). Doctors are limited to entries assigned to them (or unassigned entries they self-claim while calling/starting/allocating, and any allocation they make must be to themselves); queue list, counters and detail are clinic-scoped under `withTenant()`.

| Method | Path | Access | Notes |
|---|---|---|---|
| GET | `/api/queue?date=&doctorId=&status=` | `queue.read` | `date` defaults to the clinic-local today; `status` defaults to active entries (`WAITING`, `CALLED`, `IN_CONSULTATION`) and can select any queue status. Rows are ordered by score descending, then `originalWaitingStartedAt` ascending, then id. Response `{ date, timezone, entries, counts: { total, active, waiting, inConsultation, byStatus, byPriority }, generatedAt }`. Entry fields: `id`, `clinicId`, `counterDate`, `tokenNumber`, `status`, `priority`, `version`, `waitingSince`, `carriedWaitSeconds`, `waitSeconds`, `effectiveWaitMinutes`, `agingMinutes`, `priorityBase`, `score`, `originalWaitingStartedAt`, `patient { id, patientCode, fullName, phone }`, `patientId`, `appointmentId`, `reentryOfId`, `departmentId`, `departmentName`, `serviceId`, `serviceName`, `assignedDoctorId`, `doctor { id, name } \| null`, `allocation { id, doctorId, method, loadScore, overrideReason, allocatedById, allocatedAt, explanation } \| null` (the unreleased allocation), `calledAt`, `startedAt`, `endedAt`, `skippedAt`, `completedAt`, `cancelledAt`, `cancelReason`, `createdAt`, `updatedAt`. Score = priority base (240/120/0) + min(effective wait minutes, 120), computed at read time from the database row and server clock; clients never send scores. Doctors cannot request another doctor's filter (`403 FORBIDDEN`). |
| GET | `/api/queue/counters?date=` | `queue.read` | Aggregate-only day summary from real rows: `{ date, timezone, lastIssuedTokenNumber, nextTokenNumber, issuedCount, countsByStatus, countsByPriority, generatedAt }`. Reads via service aggregate queries so doctor RLS does not undercount the clinic day. |
| POST | `/api/queue/walk-ins` | `queue.manage` | Strict body with either `patientId` or `patient { fullName, phone, dateOfBirth?, gender?, address? }` (not both), optional `priority` (`EMERGENCY|HIGH|NORMAL`, default `NORMAL`), `departmentId`, `serviceId`, `doctorId`, `overrideReason`. Known patient or new patient creation (atomic `patient_counters` `CLN-%06d`, audit `patient.created`) plus queue entry in one transaction. A `doctorId` is a manual allocation and requires a non-blank `overrideReason` (<=500; a reason without `doctorId` is rejected); otherwise the server auto-allocates by eligibility/load or leaves the entry unassigned with `decision: 'NO_ELIGIBLE_DOCTOR'` and records an `allocation_skipped` event. Atomically increments `queue_counters`, writes `queue_events`, audit (`queue.entry_created`; manual also `queue.manually_allocated` with `overrideReason`), and `realtime_events` (`queue.entry.created`, plus `queue.allocation.updated` when allocated); publishes after commit. Returns 201 `{ entry, patient, createdPatient, allocationDecision }`; optional `Idempotency-Key` scope `queue.walk_ins`. |
| POST | `/api/queue/entries` | `queue.manage` | Strict body `{ patientId, appointmentId?, priority?, departmentId?, serviceId?, doctorId?, overrideReason? }`. Existing patient, optional appointment (must belong to the patient; moves `SCHEDULED\|CONFIRMED` to `CHECKED_IN` version-guarded; 409 `APPOINTMENT_ALREADY_CHECKED_IN` or `INVALID_STATUS_TRANSITION`), same counter/event/audit/allocation rules. An appointment's doctor is assigned as `AUTO` with note "appointment doctor at check-in"; a supplied `doctorId` is `MANUAL` and requires `overrideReason`; a patient with an active queue entry returns 409 `PATIENT_ALREADY_IN_QUEUE`; an appointment with an active entry returns 409 `APPOINTMENT_ALREADY_CHECKED_IN`. Returns 201 `{ entry, allocationDecision }`; optional `Idempotency-Key` scope `queue.entries.create`. |
| GET | `/api/queue/entries/:id` | `queue.read` | `{ entry, events, allocations, generatedAt }` scoped to the active clinic; `events` are ascending `queue_events` (`id`, `type`, `fromStatus`, `toStatus`, `actorUserId`, `metadata`, `createdAt`); `allocations` include full history newest first with `releasedAt`. |
| POST | `/api/queue/entries/:id/call` | `queue.call` | Optional `{ expectedVersion? }`. `WAITING -> CALLED`, locks the row, checks version (`409 VERSION_CONFLICT`) and state (`409 INVALID_STATUS_TRANSITION`); a doctor calling an unassigned entry claims it and records an `AUTO` allocation (`source: DOCTOR_SELF_CLAIM`) plus `queue.allocation.updated`; calling another doctor's entry returns 403. Writes `called` event, audit `queue.entry_called`, `queue.entry.called` realtime row; returns `{ entry }`. |
| POST | `/api/queue/entries/:id/start` | `queue.start` | Optional `{ expectedVersion? }`. `CALLED -> IN_CONSULTATION`; doctors must own the entry or self-claim an unassigned one. Writes `started` event, audit `queue.consultation_started`, `queue.entry.updated` realtime row. For role `DOCTOR`, also creates the linked `IN_PROGRESS` consultation (version 1) if absent and moves a linked `CHECKED_IN` appointment to `IN_CONSULTATION` in the same transaction (audit `consultation.started`, `consultation.started` event IDs/status only). Non-doctors (CA/RN) start the queue entry but create no consultation. Returns `{ entry, consultation }`; `consultation` is `null` for non-doctors. |
| POST | `/api/queue/entries/:id/complete` | `queue.complete` | Optional `{ expectedVersion? }`. `IN_CONSULTATION -> COMPLETED`, sets `completedAt`/`endedAt`, releases the active allocation; doctors limited to their own entries. Writes `completed` event, audit `queue.entry_completed`, `queue.entry.completed` realtime row. For `DOCTOR` and `NURSE`, auto-completes any linked `IN_PROGRESS` consultation (`COMPLETED`, `completedAt`, `consultation.completed` audit/event; queue-complete path does not enforce the diagnosis requirement) and moves a linked checked-in/in-consultation appointment to `COMPLETED`; `CLINIC_ADMIN` receives 409 `CONSULTATION_IN_PROGRESS` while a linked consultation is `IN_PROGRESS` and never completes clinical records. Returns `{ entry, consultation }`. |
| POST | `/api/queue/entries/:id/skip` | `queue.manage` | Optional `{ reasonCode?, expectedVersion? }`; `reasonCode` is `PATIENT_NOT_PRESENT` (default), `PATIENT_REQUESTED`, `EMERGENCY`, or `OTHER`. `WAITING\|CALLED -> SKIPPED`, sets `skippedAt`, releases the active allocation. Writes `skipped` event with reason code, audit `queue.entry_skipped`, `queue.entry.skipped` realtime row; returns `{ entry }`. |
| POST | `/api/queue/entries/:id/cancel` | `queue.manage` | Body `{ cancelReason (1-500 required), expectedVersion? }`. `WAITING\|CALLED -> CANCELLED`, stores `cancelReason`/`cancelledAt`, releases the active allocation. Writes `cancelled` event, audit `queue.entry_cancelled`, `queue.entry.updated` realtime row; returns `{ entry }`. |
| PATCH | `/api/queue/entries/:id/priority` | `queue.priority` | Body `{ priority, reason (1-200 required), expectedVersion? }`. Allowed only for `WAITING\|CALLED` (409 `INVALID_STATUS_TRANSITION`); same priority returns 422 `PRIORITY_UNCHANGED`; doctors cannot change priority on an unassigned entry (422 `UNASSIGNED_ENTRY`). Writes `priority_changed` event with reason, audit `queue.priority_changed`, `queue.entry.updated` realtime row; returns `{ entry }`. Ordering changes only after persistence. |
| POST | `/api/queue/entries/:id/allocate` | `queue.allocate` | Body `{ doctorId, overrideReason (1-500 required), expectedVersion? }`. Allowed only for `WAITING\|CALLED` (422 `NOT_ALLOCATABLE`); the doctor must be an active doctor in the clinic, and for role `DOCTOR` must be the caller's own doctor profile on an unassigned or own entry. Releases the previous active allocation, increments version, creates a new `doctor_allocations` row with `method: MANUAL`, computed load score and JSON explanation (`previousDoctorId`, counts, weights, note), writes `allocated` event, audit `queue.manually_allocated` with `overrideReason`, `queue.entry.updated` and `queue.allocation.updated` realtime rows (clinic queue channel + both old/new doctor channels); returns `{ entry }`. |
| POST | `/api/queue/entries/:id/reenter` | `queue.manage` | Optional `{ expectedVersion? }`. Only a `SKIPPED` entry can be re-entered (`409 INVALID_STATUS_TRANSITION`), and only on the same clinic day as its `counterDate` (422 `REENTRY_DAY_CLOSED`); a second re-entry of the same skipped entry returns 409 `REENTRY_ALREADY_CREATED`; the same-day chain limit of 3 returns 422 `REENTRY_LIMIT_REACHED`. Creates a new `WAITING` entry linked via `reentryOfId` with a new token, same patient/priority/scope/appointment and full effective wait credit from the skipped entry (`carriedWaitSeconds`). Preserves the previous doctor when still active, otherwise re-runs auto-allocation; writes `reentered` event on the new entry, `reentry_linked` on the predecessor, audit `queue.entry_reentered`, and realtime rows; returns 201 `{ entry, reentryOfId, carriedWaitSeconds, allocationDecision }`. |
| GET | `/api/queue/estimate?entryId=` | `queue.read` | `{ entryId, timezone, estimate, generatedAt }`. Non-waiting entries return `available: false, reason: 'NOT_WAITING'`; entries in consultation return `available: false, reason: 'IN_CONSULTATION'`; waiting/called entries use the median of the last 30 completed consultation timings (`service` if >=5 for the service, else `doctor` if >=5 for the assigned doctor, else `clinic`), ordering rank among waiting entries and active queue-accepting doctors to return `{ available: true, basis, sampleSize, completedConsidered, windowSize, medianConsultationMinutes, activeDoctors, waitingAhead, queuePosition, lowMinutes, highMinutes, message, generatedAt }`. With no usable completions returns `available: false, reason: 'INSUFFICIENT_HISTORY'` and no invented range. |

Queue mutation rules: all transitions lock the entry row `FOR UPDATE` inside `withTenant()`, verify state and optional `expectedVersion`, release/preserve allocations as designed, write `queue_events` and `realtime_events` in the same transaction, and publish after commit; publish failure never fails the HTTP response. Allocation and estimate inputs use service-client reads outside the write transaction because runtime uses a single pooled connection (`connection_limit=1`). Realtime payloads carry IDs, tokens, statuses, priorities, timestamps and versions only - never patient names, phones, reasons, cancel reasons, or explanations.

### 4.9 Clinical workspace (Phase 7 implemented)

Capabilities: `clinical.read` (DOCTOR, NURSE), `clinical.write` (routes enforce doctor-only via doctor profile), `lab.orders.create` (DOCTOR). Every handler also requires a doctor profile (`DOCTOR_PROFILE_REQUIRED` otherwise). Clinical tables use tenant RLS: doctors see/update only their own rows, nurses read clinic-wide, and CA/RC/LT are denied by both capability checks and RLS. Patient/clinical content is never emitted in realtime events; clinical events carry IDs and status only.

| Method | Path | Access | Notes |
|---|---|---|---|
| GET | `/api/consultations?date=&doctorId=&status=&patientId=&limit=` | DR (own), RN (clinic-wide) | `date` is clinic-local `YYYY-MM-DD` filtering `startedAt`; `status` is `IN_PROGRESS\|COMPLETED\|AMENDED`; `limit` 1–50 default 20. Doctors are forced to their own `doctorId` and get 403 `FORBIDDEN` if requesting another doctor; nurses may optionally filter by `doctorId`. Ordering is `startedAt desc, createdAt desc`. Returns `{ consultations }` with patient summary (id, patientCode, fullName, phone, dateOfBirth, gender, allergiesSummary, address), doctor `{ id, name }`, linked appointment/queue summaries, clinical fields, timestamps, and version. CA/RC/LT get 403. |
| POST | `/api/consultations` | DR | Strict body with exactly one of `queueEntryId`, `appointmentId`, or `patientId` plus optional `chiefComplaint` (<=2000) and `vitals` (object of max 40 keys matching `^[a-zA-Z][a-zA-Z0-9_.-]{0,39}$` with finite number/boolean/string <=120/null values; null clears). Queue source: entry must be assigned to the caller (`QUEUE_ENTRY_NOT_ASSIGNED` 409, another doctor 403), status `CALLED\|IN_CONSULTATION` (else 409 `INVALID_STATUS_TRANSITION`), no existing consultation (409 `CONSULTATION_ALREADY_EXISTS`); `CALLED` moves to `IN_CONSULTATION` and a linked `CHECKED_IN` appointment moves to `IN_CONSULTATION`. Appointment source: caller's own appointment in `CHECKED_IN\|IN_CONSULTATION` with no active consultation. Patient source: active-clinic patient. Creates `IN_PROGRESS` version 1; audits `consultation.started`; writes `consultation.started` events on `clinic:{id}:clinical` and `clinic:{id}:doctor:{doctorId}` (IDs/status only); returns 201 `{ consultation }`. |
| GET | `/api/consultations/:id` | DR (own via RLS), RN (read) | Full clinical record with the same shape as list rows. Cross-clinic or another doctor's record is 404. |
| PATCH | `/api/consultations/:id` | DR (own) | Strict partial body (`expectedVersion`, `chiefComplaint`, `vitals`, `notes` <=5000, `diagnosis` <=4000, `followUpAt` ISO 8601 with offset or null, `followUpNote` <=1000); at least one field required. Only `IN_PROGRESS` records can be edited (completed → 409 `INVALID_STATUS_TRANSITION`); stale `expectedVersion` or concurrent update → 409 `VERSION_CONFLICT`. Increments version, audits `consultation.updated` with changed field names/status only, writes `consultation.updated` realtime events; returns `{ consultation }`. |
| POST | `/api/consultations/:id/complete` | DR (own) | Strict body `{ expectedVersion?, diagnosis? }` (`diagnosis` <=4000). Only `IN_PROGRESS` records can complete (409 `INVALID_STATUS_TRANSITION`); stale version → 409 `VERSION_CONFLICT`; diagnosis (body or stored) must be non-blank else 422 `INCOMPLETE_CONSULTATION`. Sets `COMPLETED`, `completedAt`, trimmed diagnosis, increments version; in the same transaction completes a linked queue entry (releases active allocation, writes queue event/audit and `queue.entry.completed`) and moves a linked `CHECKED_IN\|IN_CONSULTATION` appointment to `COMPLETED`; audits `consultation.completed`, writes `consultation.completed` realtime events; returns `{ consultation }`. |
| GET | `/api/consultations/:id/prescription` | DR (own) | Returns `{ prescription }`; `null` when none exists. Shape: `id`, `clinicId`, `consultationId`, `notes`, `createdById`, `version`, timestamps, and `items` ordered by `sortOrder` with `id`, `medicationName`, `dose`, `route`, `frequency`, `duration`, `instructions`, `sortOrder`. Content is never broadcast over Realtime. |
| PUT | `/api/consultations/:id/prescription` | DR (own) | Strict body `{ expectedVersion?, notes? (<=2000), items (1–50) }`; each item requires non-blank `medicationName` (<=160), `dose` (<=120), `route` (<=80), `frequency` (<=120), `duration` (<=120) and optional `instructions` (<=500). Creates version 1 (`expectedVersion` omitted or 0; otherwise 409 `VERSION_CONFLICT`, audit `prescription.created`) or replaces items and increments version on update (`expectedVersion` checked; concurrent change → 409 `VERSION_CONFLICT`, audit `prescription.amended`). Versions lock the consultation row; audit metadata is counts/IDs only. Returns `{ prescription }`. Not blocked by consultation completion; emits no realtime event. |
| POST | `/api/consultations/:id/lab-orders` | DR (own) | Strict body `{ priority? (NORMAL\|HIGH\|EMERGENCY, default NORMAL), notes? (<=1000), items (1–30) }`; each item needs `labTestId` or non-blank `testName` (<=160). `labTestId` must be an active test in the clinic else 422 `LAB_TEST_NOT_FOUND`. Creates `ORDERED` order version 1 with `PENDING` items; audits `lab.order_created`; writes `lab.order.created` events on `clinic:{id}:lab` and `clinic:{id}:doctor:{doctorId}` with `{ priority, status }` only; returns 201 `{ labOrder }` with items (`id`, `labTestId`, `testName`, `status`, result fields). |
| PATCH | `/api/consultations/:id/lab-orders/:labOrderId/cancel` | DR (own) | Strict body `{ expectedVersion? }`. Only `ORDERED` orders can be cancelled (else 409 `INVALID_STATUS_TRANSITION`); stale version/concurrent change → 409 `VERSION_CONFLICT`. Sets order and items `CANCELLED`, increments version, audits `lab.order_cancelled`, writes `lab.order.updated` events with `{ priority, status }`; returns `{ labOrder }`. Not blocked by consultation completion. |

### 4.10 Lab (Phase 8 implemented)

Capabilities: `lab.tests.manage` (CA, LT), `lab.orders.create` (DR), `lab.orders.read` (CA, DR, RN, LT), `lab.orders.status` (DR, RN, LT; also guards result save). Doctors are scoped to orders they created (`orderedById = tenant.userId`) and must have a doctor profile (`DOCTOR_PROFILE_REQUIRED`); CA/RN/LT see clinic-wide orders. `CLINIC_ADMIN` responses hide clinical detail: `notes` is returned as `null` and item result fields are omitted. Lab order serializer: `id, clinicId, patientId, consultationId, orderedById, priority, status, notes (null for CA), orderedAt, completedAt, version, createdAt, updatedAt, items [{ id, labTestId, testName, status, resultSummary?, resultValue?, resultUnit? }]` (result fields omitted for CA) plus `patient: { id, patientCode, fullName }`. Realtime events go to `clinic:{clinicId}:lab` and `clinic:{clinicId}:doctor:{doctorId}` with `{ priority, status }` only; result saves emit audit without a broadcast.

| Method | Path | Access | Notes |
|---|---|---|---|
| GET | `/api/lab/tests?includeInactive=true` | CA, DR, RN, LT (`lab.orders.read`) | Active catalog by default, sorted `name asc, code asc`, max 500. `includeInactive=true` is restricted to CA/LT (403 otherwise). Returns `{ tests }`. |
| POST | `/api/lab/tests` | CA, LT (`lab.tests.manage`) | Body `{ name (<=160), code (^[A-Za-z0-9_-]+$, max 32; uppercased), isActive? }`; duplicate code in clinic → 409 `LAB_TEST_DUPLICATE`; audit `lab.test_created`; returns 201 `{ test }`. |
| PATCH | `/api/lab/tests/:id` | CA, LT | Partial `{ name?, code?, isActive? }`; duplicates → 409 `LAB_TEST_DUPLICATE`; audit `lab.test_updated`; returns `{ test }`. |
| GET | `/api/lab/orders?status=&date=&patientId=&limit=` | CA, DR (own), RN, LT | `status` one of `ORDERED\|SAMPLE_COLLECTED\|PROCESSING\|RESULT_READY\|CANCELLED`; `date` clinic-local `YYYY-MM-DD` filtering `orderedAt` in clinic timezone; `limit` 1–100 default 50; ordered `orderedAt desc, createdAt desc`. Returns `{ labOrders }`. |
| GET | `/api/lab/orders/:id` | CA, DR (own), RN, LT | Returns `{ labOrder }`; cross-clinic or another doctor's order → 404. |
| POST | `/api/lab/orders` | DR (`lab.orders.create`) | Body `{ patientId, consultationId?, priority? (NORMAL\|HIGH\|EMERGENCY, default NORMAL), notes? (<=1000), items 1–30 each { labTestId? | testName? } }` (each item needs at least one identifier). Patient must be on the doctor's panel; `consultationId` must be the doctor's and same patient (422 `PATIENT_MISMATCH`); `labTestId` must be an active clinic test (422 `LAB_TEST_NOT_FOUND`) and is snapshotted as `testName`. Creates `ORDERED` version 1 with `PENDING` items; audits `lab.order_created`; emits `lab.order.created`; returns 201 `{ labOrder }`. |
| PATCH | `/api/lab/orders/:id/status` | DR (own), RN, LT (`lab.orders.status`) | Body `{ status, expectedVersion? }`. Forward path `ORDERED → SAMPLE_COLLECTED → PROCESSING → RESULT_READY`; `CANCELLED` only from `ORDERED` (sets all items `CANCELLED`); same status or wrong transition → 409 `INVALID_STATUS_TRANSITION`; `RESULT_READY` requires every item `COMPLETED` else 409 `LAB_RESULTS_INCOMPLETE`; stale version/concurrent change → 409 `VERSION_CONFLICT`. Sets `completedAt` on `RESULT_READY`, increments version, audits `lab.order_status_changed`, emits `lab.order.updated`; returns `{ labOrder }`. |
| POST | `/api/lab/orders/:id/items/:itemId/result` | DR (own), RN, LT (`lab.orders.status`) | Body `{ resultSummary? (<=4000), resultValue? (<=200), resultUnit? (<=40), reportDocumentId? }`, at least one result field; only while order `PROCESSING` (else 409 `INVALID_STATUS_TRANSITION`); item must be `PENDING` (else 409 `LAB_ITEM_ALREADY_COMPLETED`). Optional `reportDocumentId` must be a `READY` `LAB_REPORT` document for the same patient in the clinic (else 422 `LAB_REPORT_NOT_FOUND`); attaching sets the document's `labOrderId`. Marks item `COMPLETED`, audits `lab.result_saved`, emits no realtime event; returns `{ labOrder }`. |

### 4.11 Documents and shares (Phase 8 implemented)

Capabilities: `documents.view` and `documents.upload` for all five clinic roles; `documents.share` for CA/DR. Upload kinds: CA/DR/RN all kinds; RC only `CONSENT`/`IDENTITY`; LT only `LAB_REPORT` or a `labOrderId`-linked document. Access shaping: RC lists/reads only `CONSENT`/`IDENTITY`; LT only `LAB_REPORT` or `labOrderId`-linked; DR only panel patients. Document serializer: `id, clinicId, patientId, consultationId, labOrderId, uploadedById, kind, status, title, mimeType, sizeBytes, checksumSha256, createdAt, updatedAt` plus `patient: { id, patientCode, fullName }` on list/detail. Storage keys and signed URLs are never returned in metadata or realtime payloads. Kinds: `LAB_REPORT | REFERRAL | PRESCRIPTION_SCAN | CONSENT | IDENTITY | OTHER`.

| Method | Path | Access | Notes |
|---|---|---|---|
| POST | `/api/documents/uploads` | All clinic roles (`documents.upload`), role-shaped kinds | Body `{ patientId, consultationId?, labOrderId?, kind, title? (<=200), mimeType, sizeBytes, checksumSha256? }`. Validates MIME (PDF/JPEG/PNG/WebP) and size <= `UPLOAD_MAX_BYTES` (400 on failure), patient/consultation/lab-order links in clinic (`PATIENT_MISMATCH` 422 on mismatched links), doctor panel access, and role upload kinds (403). Rate limit 30/hour/user/clinic. Creates `PENDING` document, audits `document.upload_initiated`, returns 201 `{ documentId, uploadUrl, method: 'PUT', headers, expiresAt, maxBytes }`. |
| POST | `/api/documents/:id/upload-url` | Uploader or CA | Re-sign a `PENDING` upload; other status → 409 `DOCUMENT_NOT_PENDING`; non-uploader → 403. Rate limit 60/hour. Returns `{ documentId, uploadUrl, method, headers, expiresAt, maxBytes }`. |
| POST | `/api/documents/:id/complete` | Uploader/clinic roles | Optional body `{ checksumSha256? }`. `READY` is idempotent (returns existing document); `QUARANTINED` → 409 `DOCUMENT_QUARANTINED`; missing object → 404 `UPLOAD_NOT_FOUND`; concurrent state change → 409 `DOCUMENT_STATE_CHANGED`. Verifies HEAD size/content type and magic bytes; mismatch quarantines (`QUARANTINED`, audit `document.quarantined`, emits `document.updated`) and returns 422 `FILE_CONTENT_MISMATCH`; checksum mismatch quarantines and returns 422 `CHECKSUM_MISMATCH`. On success marks `READY`, stores computed SHA-256/size, audits `document.completed`, emits `document.updated`, returns `{ document }`. Rate limit 120/hour. |
| GET | `/api/documents?patientId=&consultationId=&labOrderId=&kind=&status=&limit=` | All clinic roles (`documents.view`) | Metadata + patient summary only; excludes `DELETED` unless a `status` filter is supplied; `limit` 1–100 default 50; ordered `createdAt desc, id desc`; role-shaped as above. Returns `{ documents }`. |
| GET | `/api/documents/:id` | Same | Returns `{ document }`; cross-clinic/invisible/deleted → 404. |
| GET | `/api/documents/:id/download-url` | Same | Document must be `READY` else 409 `DOCUMENT_NOT_READY`. Rate limit 60/minute. Returns `{ url, expiresAt }` (60-second signed URL; local adapter URL is API-origin relative). |
| DELETE | `/api/documents/:id` | CA, DR, or uploader | Soft delete (`status = DELETED`), keeps audit/share history; audit `document.deleted`, emits `document.updated`; returns 204. |
| POST | `/api/documents/:id/shares` | CA, DR (`documents.share`) | Body `{ expiresInHours 1–168 default 24, maxAccesses 1–50 or null default null }`. Document must be `READY` else 409 `DOCUMENT_NOT_READY`. Rate limit 60/hour. Generates 32-byte token, stores only SHA-256 hash, audits `document.share_created`; returns 201 `{ share, token, shareUrl }` with `shareUrl = ${APP_ORIGIN}/share#${token}`. `token` returned once. `share` serializer: `id, documentId, createdById, expiresAt, maxAccesses, accessCount, revokedAt, createdAt, updatedAt`. |
| GET | `/api/documents/:id/shares` | CA, DR (`documents.share`) | Lists share metadata (no tokens/hashes), ordered `createdAt desc, id desc`, max 100. Returns `{ shares }`. |
| DELETE | `/api/documents/:id/shares/:shareId` | CA, DR | Revokes (`revokedAt` set; idempotent if already revoked), audits `document.share_revoked`; returns `{ share }`. |
| POST | `/api/share/resolve` | Public (token in JSON body) | Body `{ token }`. Rate limit 60/minute per IP and 30/minute per token. Atomically increments `access_count` only when not revoked/expired/below `maxAccesses` and document `READY`, appends `document_share_accesses` (hashed IP, truncated user agent), audits `document.share_accessed`, returns `{ clinic: { displayName }, document: { title, kind, mimeType, sizeBytes }, share: { expiresAt, maxAccesses, accessCount }, url, expiresAt }` with 60-second signed URL. Every failure → 404 `SHARE_UNAVAILABLE` with uniform message. |

Storage foundation (Phase 4) implements the adapter interface (`server/lib/storage/`) and the provider-neutral upload/complete/download flow used by clinic logos and Phase 8 documents. In non-production with `STORAGE_DRIVER=local`, signed URLs resolve to local-only routes `PUT /api/storage/local/upload?token=...` (raw body, JSON Content-Type handled for JSON-bodied dev use) and `GET /api/storage/local/file?token=...` (`Content-Disposition: attachment`, `Cache-Control: no-store`). Both return 404 in production, reject path traversal/symlinks, and use encrypted short-lived tokens rather than raw storage keys. The in-app viewer fetches the signed URL bytes and previews through a blob object URL (`<iframe>` for PDF, `<img>` for images) with no PDF.js dependency.

### 4.12 Analytics and forecasting (Phase 9 implemented)

All clinic analytics read real records through the Phase 9 `SECURITY DEFINER` aggregate functions inside `withTenant()` (`clinic.analytics.read` = CA, DR; CSV export is `clinic.analytics.export` = CA only). Responses contain aggregate JSON only; no patient names, patient IDs, phone numbers, notes, diagnoses, or document metadata are returned. Platform aggregate metrics and realtime event status/drain continue to use the existing `SUPER_ADMIN` `/api/platform/*` routes documented in §4.3.

**Date range semantics (overview, queue, doctors, services, export).** `from` and `to` are optional inclusive clinic-local `YYYY-MM-DD` date keys. Defaults are the last 7 clinic-local days (`to` = today, `from` = today - 6). Maximum span is 366 days. The range resolves to `[startUtc, endUtc)` using `clinicLocalDateTimeToUtc(from, '00:00', timezone)` and `clinicLocalDateTimeToUtc(to + 1 day, '00:00', timezone)`, so DST and clinic timezone boundaries are respected. Invalid keys return 400 with `details[].message: "Use YYYY-MM-DD clinic dates."`; `from > to` returns 400 `"The start date must be on or before the end date."`; a span over 366 days returns 400 `"Choose a range of 366 days or less."`. Unknown query fields are rejected by strict Zod validation.

Every analytics response includes `range: { from, to, timezone }` and `generatedAt` (ISO timestamp). Metric bases: appointments by `scheduled_start`; queue entries by `waiting_since`; consultations by `started_at`; allocations by `allocated_at`. Wait seconds are `GREATEST(0, called_at - waiting_since) + carried_wait_seconds` for entries with `called_at`; percentiles use `percentile_cont` and are `null` when the wait sample size is 0. Daily buckets use the clinic timezone.

| Method | Path | Access | Contract |
|---|---|---|---|
| GET | `/api/analytics/overview?from=&to=` | CA, DR (`clinic.analytics.read`) | `{ range, generatedAt, sampleSize, appointments: { total, byStatus, completionRate, noShowRate }, queue: { total, byStatus, waitSeconds: { sampleSize, median, p90, p95 } }, consultations: { total, completed, inProgress, amended, patientsSeen }, daily: [{ date, appointments, queueEntries, consultations }] }`. `sampleSize` = appointments + queue entries + consultations; rates are `null` when there are no appointments; `daily` always covers each date in the resolved range. |
| GET | `/api/analytics/queue?from=&to=` | CA, DR (`clinic.analytics.read`) | `{ range, generatedAt, sampleSize, entries: { total, skipped, cancelled, reentries, byPriority, byStatus }, waitSeconds, byDay: [{ date, entries, called, completed, skipped, waitMedianSeconds }], byHour: [{ hour, entries }] }`. `sampleSize` = queue entries; `byHour` contains all 0–23 clinic-local hours; `byDay` covers activity days in the range. |
| GET | `/api/analytics/doctors?from=&to=` | CA, DR (`clinic.analytics.read`) | `{ range, generatedAt, sampleSize, doctors: [{ doctorId, name, appointments, appointmentsCompleted, appointmentsNoShow, appointmentsCancelled, queueEntries, queueCompleted, queueActive, consultations, allocations, allocationsAuto, allocationsManual, unreleasedAllocations }] }`. Includes all clinic doctor profiles (including zero activity); `sampleSize` = appointments + queue entries + consultations + allocations. |
| GET | `/api/analytics/services?from=&to=` | CA, DR (`clinic.analytics.read`) | `{ range, generatedAt, currency, sampleSize, services: [{ serviceId, name, code, departmentName, defaultDurationMinutes, price, isActive, appointments, appointmentsCompleted, queueEntries, queueCompleted, completedVisits, revenueMetadata: { basis: 'current_list_price', currency, pricedVisits, estimatedListValue } }] }`. Includes all clinic services; `sampleSize` = appointments + queue entries; `completedVisits` = completed appointments + completed queue entries; `estimatedListValue` is `null` when no price exists. |
| GET | `/api/analytics/forecast?metric=wait_time\|volume&days=N` | CA, DR (`clinic.analytics.read`) | `metric` required (`wait_time` or `volume`); `days` optional integer 1–30 default 7; unknown fields rejected. History is the last 28 clinic-local days ending today; only days with real activity count as observations (volume: queue entries > 0; wait_time: wait sample > 0 with a median). Response always includes `range`, `generatedAt`, `metric`, `days`, `unit` (`seconds` or `visits`), `sampleSize`, `available`, `method`, `window: { from, to, observations }`, `observed: [{ date, value, kind: 'observed' }]`, and `projection`. When available: `method` is `ses` or `holt`, `parameters` carries `{ alpha, trendThresholdRatio }` (plus `beta` for Holt), and `projection` entries are `{ date, value, kind: 'projection' }` anchored the day after `to`; values are clamped non-negative and rounded to 1 decimal. Below 14 observations: `available: false`, `method: null`, `reason: 'insufficient_observations'`, `requiredObservations: 14`, `projection: []`. |
| GET | `/api/analytics/export?from=&to=` | CA (`clinic.analytics.export`) | CSV of aggregates for the resolved range (`Content-Type: text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="opdflow-analytics-{from}-to-{to}.csv"`). Rows are CRLF-delimited starting with `section,key,value`; sections in order: `range` (`from`, `to`, `timezone`, `generated_at`), `totals` (`sample_size`), `appointments` (`total` plus each status count), `queue` (`total`, `skipped`, `cancelled`, `reentries`), `queue_wait` (`sample_size`, `median_seconds`, `p90_seconds`, `p95_seconds`), `consultations` (`total`, `completed`, `patients_seen`), `daily` (`{date}:appointments`, `{date}:queue_entries`, `{date}:consultations`). No patient-level rows. |

Forecast method selection is deterministic: `MIN_OBSERVATIONS = 14`, `SES_ALPHA = 0.3`, `HOLT_ALPHA = 0.3`, `HOLT_BETA = 0.1`, `TREND_THRESHOLD_RATIO = 0.1`. Holt is selected only when `mean > 0` and `|OLS slope| * (n - 1) >= 0.1 * mean`; otherwise SES. Empty ranges return zero/empty structures and UI renders honest empty states.

### 4.13 Public display

| Method | Path | Access | Notes |
|---|---|---|---|
| GET | `/api/public/display/:slug` | Public, rate limited (120/min/IP) | Sanitized waiting-room snapshot. `slug` is trimmed, 1–80 chars, `^[a-z0-9]+(?:-[a-z0-9]+)*$`; unknown/non-`ACTIVE` clinics return 404 `This waiting-room display is not available.` Exact response: `{ clinic: { slug, displayName, timezone }, day, serverTime, current, upcoming }`. |
| GET | `/api/public/clinic/:slug` | Public, rate limited | Minimal clinic public info for the display/landing context if needed (name/logo URL) |

Display snapshot semantics (Phase 10):

- `day` is the clinic-local date key (`YYYY-MM-DD`) derived from `clinic.timezone` and server `now`; only that day's queue entries are included.
- `current` is up to **3** `CALLED`/`IN_CONSULTATION` entries ordered `startedAt DESC NULLS FIRST, calledAt DESC NULLS FIRST, tokenNumber ASC`, each `{ tokenNumber, status, priority, roomLabel, doctorLabel, calledAt, startedAt }` (`roomLabel` falls back from department name to service name, else `null`; `doctorLabel` is the assigned doctor's membership `displayName`, else `null`).
- `upcoming` is up to **5** `WAITING` entries. The database helper returns up to 200 waiting rows ordered `waitingSince ASC, tokenNumber ASC`; the server sorts them with the queue engine's `compareQueueEntries()` at `serverTime` and slices 5, each `{ tokenNumber, status, priority }` (numbers only, no IDs).
- Never returned: patient names, patient IDs/codes, phone numbers, clinical text, doctor/user IDs, queue entry IDs in `upcoming`, or internal room IDs.

Live contract: signed-in clinic members whose active clinic is `ACTIVE`, whose membership is `ACTIVE`, and whose active clinic slug equals `:slug` subscribe through the shared registry to private topic `clinic:{clinicId}:display` listening for `display.state.changed`. The event `data` is exactly `{ currentToken, currentRoom, upcomingTokens, updatedAt }` (`currentToken`/`currentRoom` from the leading current entry or null; `upcomingTokens` numbers only). On `SUBSCRIBED` or accepted event the client invalidates `['public-display', slug]` and refetches the REST snapshot, so the API response stays authoritative. Unauthenticated, non-matching, or inactive-clinic displays never subscribe and poll `GET /api/public/display/:slug` every 5 seconds while the tab is visible. The footer indicator is one of `Live`, `Polling`, `Reconnecting`, `Offline`; a failed refresh keeps the last confirmed tokens and appends `Showing the last confirmed tokens. Updated <time>.`; live shows `Live updates.`; polling/reconnecting/offline state the 5-second polling cadence. The channel allowlist and SQL authorization live in `docs/REALTIME.md` and the Phase 10 migration.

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
