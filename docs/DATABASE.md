# Database Design — OPDFlow

The database is Supabase PostgreSQL managed with Prisma. Prisma owns schema evolution; raw SQL migrations add what Prisma cannot express (RLS policies, grants, exclusion constraints, helper functions, Realtime publication membership). Time is stored in UTC `timestamptz(6)`; day boundaries are computed in the clinic's timezone (`Asia/Kathmandu` by default).

Conventions: UUID primary keys (`gen_random_uuid()`), `created_at`/`updated_at timestamptz` on mutable tables, `snake_case` plural table names, Prisma model names `PascalCase` with `@@map`, money `NUMERIC(12,2)` (never floating point), enums as PostgreSQL enums or constrained text (Prisma enums). All tenant tables carry `clinic_id` with a foreign key and an index; queries always include it.

## 1. Entity overview

```
auth_users ──┬──< clinic_memberships >── clinics ──< clinic_opening_hours
             │                              │   ├──< departments ──< services
             │                              │   ├──< clinic_invitations
             │                              │   ├──< doctor_profiles ──< doctor_availability
             │                              │   ├──< patient_profiles ──< appointments
             │                              │   │                       ──< queue_entries ──< queue_events
             │                              │   │                       │        └──< doctor_allocations
             │                              │   │                       └──< consultations ──< prescriptions ──< prescription_items
             │                              │   │                                          └──< lab_orders ──< lab_order_items
             │                              │   │                                          └──< documents ──< document_shares ──< document_share_accesses
             │                              │   ├──< queue_counters
             │                              │   ├──< lab_tests
             │                              │   ├──< audit_logs
             │                              │   └──< notifications
             │                              ├──< user_preferences (active clinic)
             └──< auth_sessions / auth_accounts
separate: realtime_events, audit_logs (clinic_id nullable for platform events)
```

## 2. Auth and platform identity

Better Auth owns identity. Its tables live in `public` with an `auth_` prefix and are revoked from `anon`/`authenticated`; only auth endpoints and the session-resolution middleware access them through the service path.

| Table | Key columns | Notes |
|---|---|---|
| `auth_users` | `id uuid pk`, `name`, `email unique`, `email_verified`, `image`, `platform_role` nullable (`SUPER_ADMIN`), timestamps | ID is a UUID. `platform_role` is an additional non-input field; only service code/seed may set it. Name here is the account holder's name; staff `display_name` may come from membership title/profile |
| `auth_sessions` | `id`, `user_id`, `token` (unique, hashed or opaque), `expires_at`, `ip_address`, `user_agent`, timestamps | Server-side sessions; cookie holds the session token |
| `auth_accounts` | `id`, `user_id`, `provider_id` (`credential`), `account_id`, `password` (Argon2id hash), timestamps | No OAuth providers in MVP |
| `auth_verifications` | `id`, `identifier`, `value`, `expires_at` | Password reset and verification tokens |
| `user_preferences` | `user_id pk`, `active_clinic_id` nullable FK, `updated_at` | Persists active clinic per user; validated against an active membership on every use |

## 3. Tenancy, clinics, and staff

### `clinics`

| Column | Type | Notes |
|---|---|---|
| `id` | uuid pk | |
| `slug` | citext/text unique | Display route key, e.g. `demo-clinic`; lowercase, immutable after first display use unless admin changes with audit |
| `name` | text | Legal/registered name |
| `display_name` | text | Public-facing clinic name |
| `logo_key` | text nullable | Storage key for logo (served through controlled endpoint, never a raw PHI path) or validated URL in local adapter |
| `phone`, `email`, `address` | text nullable | Clinic contact, not patient data |
| `timezone` | text default `Asia/Kathmandu` | IANA zone |
| `currency` | text default `NPR` | Formatting only |
| `status` | enum `ClinicStatus` | `ONBOARDING`, `ACTIVE`, `SUSPENDED` |
| `onboarding_step` | text/int | Current/complete step shown in platform console |
| `suspended_at` | timestamptz nullable | Set on suspension, cleared on reactivation |
| `created_at`, `updated_at` | timestamptz | |

Indexes: unique `slug`, index `status`.

### `clinic_opening_hours`

`id`, `clinic_id`, `day_of_week` 0–6, `opens_at` time, `closes_at` time, `is_closed` boolean. Unique `(clinic_id, day_of_week)`. Check `opens_at < closes_at` when open.

### `departments` and `services`

- `departments`: `id`, `clinic_id`, `name`, `code`, `description`, `is_active`, timestamps. Unique `(clinic_id, code)`.
- `services`: `id`, `clinic_id`, `department_id` nullable, `name`, `code`, `default_duration_minutes` (int, check 5–480), `price` numeric(12,2) nullable, `is_active`, timestamps. Unique `(clinic_id, code)`.

### `clinic_memberships`

| Column | Type | Notes |
|---|---|---|
| `id` | uuid pk | |
| `user_id` | uuid FK `auth_users` | |
| `clinic_id` | uuid FK `clinics` | |
| `role` | enum `MembershipRole` | `CLINIC_ADMIN`, `DOCTOR`, `NURSE`, `RECEPTIONIST`, `LAB_TECHNICIAN` |
| `title` | text nullable | Display role/title for staff |
| `display_name` | text | Name shown in staff UI/presence; defaults to account name |
| `is_primary` | boolean default false | User's primary clinic convenience flag; active clinic is still server-validated |
| `status` | enum `MembershipStatus` | `ACTIVE`, `SUSPENDED`, `REVOKED` |
| `suspended_at`, `revoked_at` | timestamptz nullable | |
| timestamps | | |

Constraints/indexes: unique `(user_id, clinic_id)`, index `(clinic_id, status)`, index `(user_id, status)`. Partial unique index: at most one `ACTIVE` `CLINIC_ADMIN` per clinic is not required (multiple admins allowed), but the last active admin cannot be removed by service policy.

### `clinic_invitations`

`id`, `clinic_id`, `email`, `role` (membership role allowed to be invited; `CLINIC_ADMIN` allowed only by clinic admin/platform), `title`, `token_hash` unique, `invited_by` FK `auth_users`, `expires_at`, `accepted_at`, `accepted_by` nullable, `revoked_at`, timestamps. Partial unique index on `(clinic_id, lower(email))` where `accepted_at IS NULL AND revoked_at IS NULL` to prevent duplicate pending invites. Raw token is returned once and emailed via dev outbox; never stored.

### `doctor_profiles`

`id`, `clinic_id`, `membership_id` unique FK (`role` must be `DOCTOR`; enforce in service), `specialty`, `registration_number` nullable (not in realtime payloads), `consultation_minutes` int default 15 (check > 0), `is_accepting_queue` boolean default true, `department_id` uuid nullable FK `departments` (`ON DELETE SET NULL`, added in Phase 6 migration; `NULL` means eligible for any department/service, otherwise allocation requires the visit department to match), timestamps. Index `(clinic_id, department_id)`.

### `doctor_availability`

| Column | Type | Notes |
|---|---|---|
| `id` | uuid pk | |
| `clinic_id` | uuid FK | |
| `doctor_id` | uuid FK `doctor_profiles` | |
| `day_of_week` | smallint 0–6 | Weekly template; date overrides can be added later |
| `start_time`, `end_time` | time | check `start_time < end_time` |
| `slot_minutes` | int | check > 0 and <= 240 |
| `is_active` | boolean default true | |
| `version` | int default 1 | For realtime version hints |
| timestamps | | |

Indexes: `(clinic_id, doctor_id, day_of_week)`. This table is in the realtime publication and has a SELECT policy for authenticated clinic staff matching the JWT clinic claim.

## 4. Patients and appointments

### `patient_profiles` (clinic-scoped identity)

| Column | Type | Notes |
|---|---|---|
| `id` | uuid pk | |
| `clinic_id` | uuid FK | |
| `patient_code` | text | Human-readable clinic code, e.g. `CLN-000123`; generated transactionally per clinic (counter or sequence per clinic) |
| `full_name` | text | Never in realtime payloads |
| `phone` | text | Normalized E.164 or Nepal local format; never in realtime |
| `date_of_birth` | date nullable | Never in realtime |
| `gender` | text nullable | Optional |
| `address` | text nullable | Never in realtime |
| `allergies_summary` | text nullable | Clinical warning shown prominently |
| `linked_user_id` | uuid nullable FK `auth_users` | Portal account link; one account may link multiple profiles across clinics |
| `created_by` | uuid FK `auth_users` | |
| `version` | int default 1 | |
| timestamps | | |

Constraints/indexes: unique `(clinic_id, patient_code)`, search index `(clinic_id, phone)`, index `(clinic_id, full_name)` (trigram optional), index `(linked_user_id)`. A patient's data at clinic A is not visible at clinic B; separate profiles are distinct records even if linked to the same account.

### `patient_counters`

Per-clinic patient code sequence `(clinic_id pk, next_value)` incremented atomically inside the same transaction as patient creation via one `INSERT ... ON CONFLICT (clinic_id) DO UPDATE SET next_value = patient_counters.next_value + 1 RETURNING next_value` statement, issuing `CLN-%06d`. Mirrors `queue_counters`; concurrent creates never receive the same code.

### `idempotency_keys` (Phase 5)

Clinic-scoped replay ledger for `Idempotency-Key` on patient create, appointment create, and appointment check-in.

| Column | Type | Notes |
|---|---|---|
| `id` | uuid pk | |
| `clinic_id` | uuid FK `clinics` | Cascade delete |
| `scope` | text | `patients.create`, `appointments.create`, `appointments.check_in`, `queue.walk_ins`, `queue.entries.create`; non-blank check |
| `key` | text | 8-128 characters validated at the API boundary |
| `request_hash` | text | SHA-256 of the canonical request (scope + body/appointment ID); mismatch returns 409 `IDEMPOTENCY_KEY_REUSED` |
| `status` | text | `IN_PROGRESS` or `COMPLETED` |
| `response_json` | jsonb nullable | Original response stored before commit for replay; contains the scoped patient/appointment response, never queried outside `withTenant()` |
| `created_at`, `updated_at` | timestamptz | |

Unique `(clinic_id, scope, key)`; index `(clinic_id, created_at)` and maintenance index `(created_at)` (migration `20261231093000_maintenance_cleanup_indexes`). RLS restricts rows to the claim's clinic and `CLINIC_ADMIN`/`NURSE`/`RECEPTIONIST`, plus the restrictive `app.is_api_transaction()` guard; only API tenant transactions can read/write. Rows are inserted and completed in the same transaction as the business mutation, so rollback removes the claim. **Retention:** expired rows (default 24 hours, including stale `IN_PROGRESS`) are deleted by manual maintenance (`npm run maintenance:cleanup`, `server/lib/maintenance-cleanup.js`) in bounded `FOR UPDATE SKIP LOCKED` batches; no cron or background worker runs in MVP. When rows are deleted the run writes one system audit `maintenance.idempotency_cleaned` (`clinicId: null`, `actorUserId: null`, metadata `{ deleted, retentionHours, cutoff }`); `--dry-run` counts only.

### `appointments`

| Column | Type | Notes |
|---|---|---|
| `id` | uuid pk | |
| `clinic_id` | uuid FK | |
| `patient_id` | uuid FK `patient_profiles` | Composite FK with clinic_id preferred |
| `doctor_id` | uuid FK `doctor_profiles` | |
| `department_id`, `service_id` | uuid nullable FKs | |
| `scheduled_start`, `scheduled_end` | timestamptz | check end > start |
| `status` | enum `AppointmentStatus` | `REQUESTED`, `SCHEDULED`, `CONFIRMED`, `CHECKED_IN`, `IN_CONSULTATION`, `COMPLETED`, `CANCELLED`, `NO_SHOW` |
| `reason` | text nullable | Short non-clinical reason; never broadcast |
| `created_by` | uuid FK `auth_users` | |
| `checked_in_at`, `cancelled_at`, `completed_at` | timestamptz nullable | |
| `cancel_reason` | text nullable | Added in Phase 5 migration, check `char_length <= 500`; required by cancel route |
| `version` | int default 1 | Incremented on each mutation; used for realtime hints/events |
| timestamps | | |

Constraints/indexes:
- Composite/tenant foreign keys are preferred so a patient from another clinic cannot be attached by ID.
- Index `(clinic_id, scheduled_start)`, `(clinic_id, doctor_id, scheduled_start)`, `(clinic_id, status)`.
- **Exclusion constraint** (raw SQL migration): `EXCLUDE USING gist (doctor_id WITH =, tstzrange(scheduled_start, scheduled_end, '[)') WITH &&) WHERE (status IN ('SCHEDULED','CONFIRMED','CHECKED_IN','IN_CONSULTATION'))` (requires `btree_gist`). Cancelled/no-show/completed slots do not block rebooking.
- Appointment changes are in the realtime publication; change events carry only IDs/status/doctor/time fields if broadcast.

## 5. Queue and doctor allocation

### `queue_counters`

`clinic_id uuid`, `counter_date date`, `next_value integer not null default 1`, primary key `(clinic_id, counter_date)`. Token generation uses one atomic upsert/increment in the queue-entry transaction. Counter date is the clinic-local day.

### `queue_entries`

| Column | Type | Notes |
|---|---|---|
| `id` | uuid pk | |
| `clinic_id` | uuid FK | |
| `counter_date` | date | Clinic-local day; part of token uniqueness |
| `token_number` | integer | Unique `(clinic_id, counter_date, token_number)` |
| `patient_id` | uuid FK `patient_profiles` | never in realtime payloads |
| `appointment_id` | uuid nullable FK `appointments` | present when checked in from an appointment |
| `department_id`, `service_id` | uuid nullable FKs | |
| `priority` | enum `QueuePriority` | `EMERGENCY`, `HIGH`, `NORMAL` |
| `status` | enum `QueueStatus` | `WAITING`, `CALLED`, `IN_CONSULTATION`, `COMPLETED`, `SKIPPED`, `CANCELLED` |
| `waiting_since` | timestamptz | Original wait start; preserved via carried credit on re-entry |
| `carried_wait_seconds` | integer default 0 | Wait credit from a skipped predecessor |
| `reentry_of_id` | uuid nullable self-FK | Links a re-entry to the skipped entry |
| `assigned_doctor_id` | uuid nullable FK `doctor_profiles` | Current allocation |
| `consultation_id` | uuid nullable | Set when consultation exists (FK added later or via relation) |
| `called_at`, `started_at`, `ended_at`, `skipped_at`, `completed_at`, `cancelled_at` | timestamptz nullable | |
| `cancel_reason` | text nullable | Added in Phase 6 migration; check `char_length <= 500`; required by the cancel route |
| `created_by` | uuid FK `auth_users` | |
| `version` | int default 1 | |
| timestamps | | |

Constraints/indexes:
- Partial unique index `queue_entries_one_active_per_patient`: one active (`WAITING`, `CALLED`, `IN_CONSULTATION`) queue entry per `(clinic_id, patient_id)`, mapped to 409 `PATIENT_ALREADY_IN_QUEUE` by the API.
- Partial unique index `queue_entries_one_active_per_appointment`: one active queue entry per appointment where `appointment_id IS NOT NULL`, mapped to 409 `APPOINTMENT_ALREADY_CHECKED_IN`.
- Unique `(clinic_id, counter_date, token_number)` issued atomically from `queue_counters`.
- Index `(clinic_id, counter_date, status)`, `(clinic_id, assigned_doctor_id, status)`, `(clinic_id, priority, waiting_since)`.
- RLS UPDATE policy (Phase 6 migration `20261225090000_phase6_queue_engine`): admins/nurses/receptionists keep full update; a `DOCTOR` may lock/update rows in the clinic that are unassigned or already assigned to `app.jwt_doctor_id()`, and the resulting row must be assigned to that doctor (database `WITH CHECK`), backing self-claim while keeping doctor isolation. Writes still require the restrictive `app.is_api_transaction()` guard.
- Queue entries are in the realtime publication. The score is computed from `priority`, `waiting_since`, `carried_wait_seconds`, and current time at read time rather than stored as a mutable countdown.

### `doctor_allocations`

`id`, `clinic_id`, `queue_entry_id`, `doctor_id`, `method` enum `AUTO|MANUAL`, `load_score` numeric, `explanation` jsonb (weights, candidate eligibility/reasons, counts, chosen doctor, decision, note), `override_reason` text nullable, `allocated_by` uuid nullable (`NULL` for AUTO), `allocated_at`, `released_at` nullable, timestamps. Index `(clinic_id, queue_entry_id)`, `(clinic_id, doctor_id, allocated_at)`. Phase 6 migration adds:
- Partial unique index `doctor_allocations_one_active_per_entry` on `(queue_entry_id) WHERE released_at IS NULL` (at most one unreleased allocation per entry; reallocation releases the previous row before inserting history).
- Check constraint `doctor_allocations_manual_reason`: `method <> 'MANUAL' OR (override_reason IS NOT NULL AND length(btrim(override_reason)) > 0)`.
Immutable history: releasing/creating an allocation inserts a new row or sets `released_at`; never overwrite an existing explanation. Allocation is allowed only for `WAITING`/`CALLED` entries; completing, skipping, or cancelling releases the active allocation.

### `queue_events` (append-only)

`id`, `clinic_id`, `queue_entry_id`, `type` (`created`, `allocated`, `allocation_skipped`, `called`, `started`, `completed`, `skipped`, `cancelled`, `priority_changed`, `reentered`, `reentry_linked`), `from_status`, `to_status`, `actor_user_id` nullable, `metadata` jsonb (IDs, token numbers, reason codes, priorities, carried seconds, before/after states - no patient names/phones/clinical text), `created_at`. No updates/deletes by application. Index `(clinic_id, created_at)`, `(clinic_id, queue_entry_id, created_at)`.

## 6. Clinical records, prescriptions, and lab

### `consultations`

`id`, `clinic_id`, `patient_id`, `doctor_id`, `appointment_id` nullable, `queue_entry_id` nullable, `status` (`IN_PROGRESS`, `COMPLETED`, `AMENDED`), `chief_complaint` text nullable, `vitals` jsonb nullable (structured: BP, pulse, temperature, SpO2, weight, height), `notes` text nullable, `diagnosis` text nullable, `follow_up_at` timestamptz nullable, `follow_up_note` text nullable, `started_at`, `completed_at` nullable, `created_by`, `updated_by`, `version`, timestamps. Index `(clinic_id, patient_id, started_at desc)`, `(clinic_id, doctor_id, started_at desc)`, `(clinic_id, appointment_id)`.

Clinical content is never sent over Realtime. Broadcasts only signal `consultation.started` / `.updated` / `.completed` with IDs/status/version.

### `prescriptions` and `prescription_items`

- `prescriptions`: `id`, `clinic_id`, `consultation_id` unique FK, `notes` text nullable, `created_by`, timestamps, `version`. One or more prescriptions per consultation could be allowed; MVP one active prescription document per consultation.
- `prescription_items`: `id`, `clinic_id`, `prescription_id`, `medication_name`, `dose`, `route`, `frequency`, `duration`, `instructions` text nullable, `sort_order`. Allergen warnings are shown from patient profile at prescribing time.

### `lab_tests`, `lab_orders`, `lab_order_items`

- `lab_tests` (clinic catalogue): `id`, `clinic_id`, `name`, `code` (stored uppercase, `^[A-Za-z0-9_-]+$`, max 32), `is_active` default true, `created_at`, `updated_at`. Unique `(clinic_id, code)`; index `(clinic_id, is_active)`.
- `lab_orders`: `id`, `clinic_id`, `patient_id`, `consultation_id` nullable, `ordered_by` FK `auth_users`, `priority` enum `QueuePriority` default `NORMAL`, `status` enum `LabOrderStatus` (`ORDERED`, `SAMPLE_COLLECTED`, `PROCESSING`, `RESULT_READY`, `CANCELLED`) default `ORDERED`, `notes` text nullable, `ordered_at` default now, `completed_at` nullable, `version` int default 1, `created_at`, `updated_at`. Index `(clinic_id, status, ordered_at)`, `(clinic_id, patient_id)`.
- `lab_order_items`: `id`, `clinic_id`, `lab_order_id` (cascade), `lab_test_id` nullable (set null), `test_name` (snapshotted from the catalog at order time), `status` enum `LabItemStatus` (`PENDING`, `COMPLETED`, `CANCELLED`) default `PENDING`, `result_summary` text nullable, `result_value` text nullable, `result_unit` text nullable, `created_at`, `updated_at`. Index `(lab_order_id)`. Results may also be attached as documents via `documents.lab_order_id`; result fields are never broadcast. Lab order status changes broadcast `{ priority, status }` only.

### `documents`, `document_shares`, `document_share_accesses`

- `documents`: `id`, `clinic_id`, `patient_id`, `consultation_id` nullable, `lab_order_id` nullable, `uploaded_by`, `kind` enum `DocumentKind` (`LAB_REPORT`, `REFERRAL`, `PRESCRIPTION_SCAN`, `CONSENT`, `IDENTITY`, `OTHER`), `status` enum `DocumentStatus` (`PENDING`, `READY`, `QUARANTINED`, `DELETED`) default `PENDING`, `storage_key` text unique (opaque, never exposed in payloads), `mime_type`, `size_bytes` bigint, `checksum_sha256` nullable, `title` text nullable (never broadcast), `created_at`, `updated_at`. Index `(clinic_id, patient_id, created_at)`, `(clinic_id, status)`, maintenance index `(status, created_at)` (migration `20261231093000_maintenance_cleanup_indexes`).
- `document_shares`: `id`, `clinic_id`, `document_id` (cascade), `created_by`, `token_hash` unique (SHA-256 of a random 256-bit token), `expires_at`, `max_accesses` int nullable, `access_count` int default 0, `revoked_at` nullable, `created_at`, `updated_at`. Index `(clinic_id, document_id)`. The raw token is returned once at creation and never stored/logged.
- `document_share_accesses` (append-only): `id`, `share_id` (cascade), `accessed_at` default now, `ip_hash` nullable (HMAC/SHA-256, not raw IP), `user_agent` truncated nullable (<=200). Index `(share_id, accessed_at)`. No updates/deletes by application.

### Phase 8 RLS and source-of-truth notes

- Migration `20261226090000_phase8_documents_lab` updates `documents_update_by_role` so the uploader (`uploaded_by = app.jwt_sub()`) and lab technicians acting on `LAB_REPORT` documents or `lab_order_id`-linked rows can complete/update documents inside the caller's clinic, in addition to the existing CA/DR/RN clinic-wide update policy.
- It broadens `patient_profiles_select_clinic_staff` to include `LAB_TECHNICIAN` so lab orders and document uploads can render the minimal patient summary (`id`, `patientCode`, `fullName`); the REST API still gates `/patients` behind `patients.read`, and the policy remains tenant-scoped with the `app.is_api_transaction()` guard.
- It adds `app.next_realtime_entity_version(entity_type text, entity_id uuid)` (SECURITY DEFINER, `search_path = ''`) returning the next monotonic event version for entities without a `version` column (documents), because tenant transactions cannot `SELECT realtime_events`.
- It redefines `app.can_access_topic` to allow the `clinic:{clinicId}:documents` topic for all five clinic roles; lab topic access remains CA/DR/RN/LT.

There is no public document bucket; storage paths are never exposed in realtime payloads, and titles are excluded from every broadcast.

## 7. Platform, audit, realtime, notifications

### `audit_logs` (append-only)

`id`, `clinic_id` nullable (null for platform-only events), `actor_user_id` nullable (null for system/seed), `action` text (stable dotted code, e.g. `clinic.created`, `staff.invited`, `queue.manual_allocated`, `document.shared`, `document.share_accessed`, `auth.sign_in_failed`), `entity_type` text nullable, `entity_id` uuid/text nullable, `metadata` jsonb (IDs, changed field names, reason codes; never passwords/tokens/clinical text), `ip_hash` nullable, `created_at`. Index `(clinic_id, created_at desc)`, `(actor_user_id, created_at desc)`, `(action, created_at desc)`. No update/delete policy or application path for `authenticated`.

### `realtime_events`

Defined in `docs/REALTIME.md` section 5.1. Index `(published_at, created_at)` for drain, `(clinic_id, created_at)` for admin history, primary key `id`. Retained for 7 days; purge in drain/maintenance only. Payload is the sanitized envelope. RLS: no access from `authenticated`/`anon`; only service path/admin endpoint (which returns aggregates, not payloads to platform UI).

### `notifications`

`id`, `user_id`, `clinic_id` nullable, `kind` text (template key), `entity_type` nullable, `entity_id` nullable, `read_at` nullable, `created_at`. No free-text clinical content required; UI composes text from kind and fetched data. Index `(user_id, read_at, created_at desc)`.

### `platform_metrics` / analytics

Not a PHI-bearing table. Platform aggregates are computed on demand with SQL `COUNT(*)` grouped by clinic and date from clinics, memberships, appointments, queue entries; no patient identifiers selected. Clinic analytics are computed from appointments, queue entries, doctor allocations, consultations and service/catalog metadata, scoped to clinic and range. If a materialized view or cache is added later, it must contain no direct identifiers and must be documented in a migration and `docs/DECISIONS.md`.

### Phase 9 analytics functions and guard

Migration `20261227090000_phase9_analytics` adds six `SECURITY DEFINER` functions in schema `app`, all with `SET search_path = ''`, `PUBLIC` execute revoked, and `EXECUTE` granted only to `authenticated`:

- `app.analytics_guard()` (STABLE, returns uuid): rejects unless the caller is an authenticated JWT (`app.is_authenticated_jwt()`), inside an API transaction (`app.is_api_transaction()`), and has clinic role `CLINIC_ADMIN` or `DOCTOR` (`app.has_clinic_role`); returns `app.jwt_clinic_id()` or raises `42501` when null.
- `app.analytics_overview(p_from timestamptz, p_to timestamptz, p_timezone text)` → jsonb: aggregate appointment counts/status/rates by `scheduled_start`, queue counts/status and wait percentiles by `waiting_since`, consultation counts/status/distinct patients by `started_at`, clinic-local daily buckets across every day in range, and `sampleSize` (appointments + queue entries + consultations).
- `app.analytics_queue(p_from, p_to, p_timezone)` → jsonb: queue entry totals, skipped/cancelled/reentries, priority/status counts, wait percentiles, per-day call/complete/skip/wait median, and clinic-local 0–23 `byHour` histogram, plus `sampleSize`.
- `app.analytics_doctors(p_from, p_to)` → jsonb: one aggregate row per `doctor_profiles` row in the clinic (all clinic doctors, including zero activity) covering appointments by `scheduled_start`, assigned queue entries by `waiting_since`, consultations by `started_at`, and allocations by `allocated_at`.
- `app.analytics_services(p_from, p_to)` → jsonb: one aggregate row per service in the clinic with department name, duration, current list price, active flag, appointment/queue counts and completed visits; pricing metadata is computed in the route from the clinic currency (`clinic_reports` context) with basis `current_list_price`.
- `app.analytics_daily_series(p_from, p_to, p_timezone)` → jsonb: clinic-local daily queue entry/call/complete/skip counts, median wait seconds, and wait sample size, used by forecasting.

Wait duration is `GREATEST(0, called_at - waiting_since) + carried_wait_seconds` for rows with `called_at`. Percentiles use `percentile_cont` and are `NULL` when no waits exist. Invalid bounds (`NULL`, `p_from >= p_to`, or null timezone where required) raise `22023`. The endpoints call these functions inside `withTenant()` using parameterized `tx.$queryRaw`, so RLS transaction-local claims supply the clinic and role; the functions never select patient identifiers or clinical text.

### Phase 10 display helper

Migration `20261231090000_phase10_display_state` adds `app.load_display_queue_rows(p_clinic_id uuid, p_counter_date date)` returning jsonb `{ current, waiting }`, `STABLE`, `SECURITY DEFINER`, `SET search_path = ''`, `PUBLIC` execute revoked and `authenticated` granted. It exists because display broadcasts are enqueued inside tenant transactions (including doctor consultations) where `queue_entries` RLS only exposes the doctor's own or unassigned rows; the helper returns only the sanitized display fields for the clinic and clinic-local day supplied by the server. `current` selects at most 3 `CALLED`/`IN_CONSULTATION` entries ordered `started_at DESC NULLS FIRST, called_at DESC NULLS FIRST, token_number ASC` with `tokenNumber`, `status`, `priority`, `roomLabel` (`departments.name` else `services.name`), `doctorLabel` (assigned membership `display_name`), `calledAt`, `startedAt`. `waiting` selects at most 200 `WAITING` entries ordered `waiting_since ASC, token_number ASC` with `id`, `tokenNumber`, `status`, `priority`, `waitingSince`, `carriedWaitSeconds`; the server re-sorts with `compareQueueEntries()` and exposes only the leading 5 token numbers. No patient/clinical table is joined or read. Because the function is executable by `authenticated`, when any `request.jwt.claims` is present it requires `app.is_authenticated_jwt()`, `app.is_api_transaction()`, and `app.jwt_clinic_id() = p_clinic_id`, raising `42501 not authorized` otherwise; the server-side public display endpoint calls it without JWT claims. Null arguments return empty arrays. No new table, column, or RLS policy is added.

## 8. RLS and grants summary

- Enable RLS on every public table. Revoke all default privileges from `anon`, `authenticated`; grant only what the policies below require.
- Tenant tables (clinics and everything with `clinic_id`): policies use `auth.jwt()` claims (`clinic_id`, `app_role`, `sub`) and the same role rules as the API. Clinic-scoped data is only visible when `clinic_id = (auth.jwt() ->> 'clinic_id')::uuid` and the role is permitted. `SUPER_ADMIN` tokens have `clinic_id = null` and cannot read clinic tables; platform queries use the service path and select aggregates only.
- Realtime publication tables: `SELECT` granted to `authenticated` for `appointments`, `queue_entries`, `doctor_availability` with the policies in `docs/REALTIME.md` section 3.3. Writes to these tables through `authenticated` require the transaction-local `app.api_transaction` flag (`app.is_api_transaction()`) set only by `withTenant()`. Queue update policy lets doctors update only unassigned or own entries and requires the result to be assigned to their own doctor profile (Phase 6 migration).
- Tenant tables used by the API receive DML grants for `authenticated` because `withTenant()` runs as that role, but restrictive `*_api_transaction_guard` policies reject reads and writes unless `app.is_api_transaction()` is true. A browser JWT alone cannot read or write them through PostgREST.
- Phase 8 migration updates the documents update policy (uploader + lab-technician lab-report/linked rows), includes `LAB_TECHNICIAN` in the clinic-staff patient summary read policy, adds the `app.next_realtime_entity_version` helper, and adds the `documents` topic to `app.can_access_topic` for all five clinic roles (see the Phase 8 notes in section 6).
- Phase 9 migration adds `app.analytics_guard()` and the five `app.analytics_*` aggregate functions described in section 7. They are `SECURITY DEFINER` because clinic-wide analytics require aggregates across rows that RLS would otherwise restrict by doctor or hide from clinic admins (ADR-018); they return aggregate JSON only, never row access, and are usable only inside an authenticated API transaction for a `CLINIC_ADMIN` or `DOCTOR` in the claiming clinic.
- `realtime.messages`: policies via `app.can_access_topic(realtime.topic())`; presence-only insert; no client broadcast insert.
- Auth tables (`auth_*`), `user_preferences`, `notifications`, `document_share_accesses`, and service-only tables: no privileges for `anon`/`authenticated`. `realtime_events` receives `INSERT` only and `queue_events` receives `SELECT, INSERT`; both remain behind the API transaction guard.
- The API service connection is not a superuser; tenant transactions run `SET LOCAL ROLE authenticated` with claims. Platform/auth operations use a dedicated service path whose queries must be reviewed and audited. (If G2 fails, follow the documented fallback in `docs/REALTIME.md`; never remove RLS from the Realtime path.)

## 9. Indexing, integrity, and retention principles

- Every foreign key that is filtered by tenant includes `clinic_id` in the index. Prefer composite foreign keys `(clinic_id, id)` so cross-tenant references fail at the database.
- Every list endpoint has a matching index for its primary sort/filter (`clinic_id` + date/status/doctor).
- Unique constraints handle duplicate active invitations, duplicate tokens per clinic/day, duplicate patient codes, and pending duplicate invitations.
- Exclusion constraint protects doctor appointment slots; service transactions with row locks protect queue transitions and token counters.
- Append-only tables (`queue_events`, `audit_logs`, `document_share_accesses`) have no update/delete route; retention is a policy decision documented in `docs/COMPLIANCE.md` and `docs/SECURITY.md`.
- `realtime_events` retention is 7 days. No cron runs cleanup in MVP.
- Stale `PENDING` documents and expired `idempotency_keys` are cleaned by manual maintenance (`npm run maintenance:cleanup`, `server/lib/maintenance-cleanup.js`), not a cron or HTTP route. Defaults: 24-hour windows, `batchSize` 100 (max 500), `maxBatches` 20 (max 1000), `--dry-run` counts only. Document cleanup locks candidates with `FOR UPDATE SKIP LOCKED`, deletes the stored object, marks the row `DELETED`, audits `document.pending_cleaned` (`actorUserId: null`, metadata `{ kind }`), and enqueues `document.updated` (`{ kind, status }` only); a storage failure rolls back the batch so rows retry on the next run. Idempotency cleanup deletes rows older than the cutoff (including stale `IN_PROGRESS`) and writes one `maintenance.idempotency_cleaned` audit per run with `{ deleted, retentionHours, cutoff }` when rows were removed. The script uses the direct owner/service database path like the platform realtime purge and does not weaken RLS. Migration `20261231093000_maintenance_cleanup_indexes` adds `documents_status_created_at_idx (status, created_at)` and `idempotency_keys_created_at_idx (created_at)`.
