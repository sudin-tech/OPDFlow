# Realtime Design of Record — OPDFlow

Status: design complete (Phase 0). Implementation and gate results are tracked in `docs/IMPLEMENTATION_STATUS.md`.

This document is authoritative for every realtime concern: identity, channels, database authorization, payloads, publishing, client behaviour, failure handling, and verification gates. Read it before changing anything under `server/lib/realtime*`, `supabase/migrations`/`prisma/migrations` realtime SQL, or `src/lib/realtime*`.

## 1. Principles

1. **Supabase Realtime only.** Transport is Supabase Realtime (Broadcast, Presence, and a limited Postgres Changes publication). No Socket.IO, Redis, Pusher, Ably, custom WebSocket server, or second provider.
2. **Database is the source of truth.** Realtime messages are invalidation hints and safe operational notices. Anything a user can act on is fetched from the REST API after a hint arrives.
3. **Never broadcast PHI or PII.** Envelopes carry IDs, statuses, timestamps, version numbers, and non-identifying operational numbers. They never carry names, phone numbers, dates of birth, diagnoses, prescriptions, document titles, storage keys, share tokens, or free-text clinical notes.
4. **All channels are private.** Access is authorized by RLS on `realtime.messages` using claims in a short-lived, server-minted JWT.
5. **Publish after commit only.** The business change and a `realtime_events` row are committed in one transaction. The server publishes after that commit succeeds. A publish failure never fails the business request.
6. **Fail closed.** Missing or malformed claims, unknown topics, role mismatch, clinic mismatch, suspended clinics, or RLS errors deny access. There is no permissive catch-all policy.
7. **Privacy by payload.** Even a fully compromised subscriber of a clinic channel learns only IDs, statuses, versions, and non-identifying counts. No patient name ever travels over Realtime, including the waiting-room display.

## 2. Identity: server-minted HS256 JWT

### 2.1 Token endpoint

`GET /api/realtime/token` (authenticated by Better Auth session cookie):

1. Resolve the Better Auth session and user server-side. Never accept `userId`, `clinicId`, or role from the request body or query for authorization. An optional context (`platform`) is accepted only for a verified `SUPER_ADMIN`.
2. In clinic context, resolve the user's active clinic membership server-side. Membership must be `ACTIVE`; the clinic must have status `ACTIVE`. Suspended clinics and suspended/revoked memberships are refused (403).
3. For a doctor, resolve the doctor profile ID for that membership; include `doctor_id` only when applicable.
4. Sign a compact JWT with HS256 and `SUPABASE_JWT_SECRET` (the legacy JWT secret, or a shared-secret HS256 signing key from Supabase JWT signing keys). When `SUPABASE_JWT_KID` is set (required for imported shared-secret signing keys), include it as the `kid` protected header so Supabase selects the matching key. Set a 5-minute expiry. Return `{ token, expiresAt, clinicId, role }` with `Cache-Control: no-store`.
5. Rate limit minting per session/user. Log issuance without the token.

### 2.2 Claims

| Claim | Type | Meaning |
|---|---|---|
| `sub` | UUID string | Better Auth user ID; must be a UUID |
| `role` | string | Always `authenticated` so Supabase Realtime treats the token as an authenticated JWT |
| `aud` | string | `authenticated` |
| `clinic_id` | UUID string or `null` | Active clinic for clinic-context tokens; `null` for a platform-only token |
| `app_role` | string | Clinic role (`CLINIC_ADMIN`, `DOCTOR`, `NURSE`, `RECEPTIONIST`, `LAB_TECHNICIAN`) in clinic context, or `SUPER_ADMIN` for a platform token |
| `doctor_id` | UUID string, optional | Present only when the active membership has a doctor profile |
| `iat`, `exp` | Unix seconds | Issued-at and expiry (5 minutes) |
| `jti` | UUID string | Unique token ID for logging/replay correlation, never used for authorization alone |

No clinical or personal data goes in claims. `app_role` is the active context role, not a union of all memberships. A `SUPER_ADMIN` who is also a clinic member gets clinic claims in clinic context and platform claims only in platform context; tokens are separate.

### 2.3 Signing and verification

- Use a small, audited JWT implementation (for example `jose`) with explicit `HS256`; reject `none` and algorithm confusion. Secret comes only from `SUPABASE_JWT_SECRET`, never from client config. The protected header is `{ alg: 'HS256', typ: 'JWT' }`, plus `kid: SUPABASE_JWT_KID` when configured; leave `SUPABASE_JWT_KID` unset only for a legacy JWT secret.
- `sub` must be a UUID. Better Auth is configured so user IDs are UUIDs.
- The client uses the Supabase client with an `accessToken` callback that calls `/api/realtime/token`; supabase-js applies the token to Realtime and refreshes before expiry.
- **Gate G1** verifies that the target Supabase project accepts these tokens for private channel Realtime authorization. Newer projects may default to an asymmetric signing key; the owner must supply a valid legacy JWT secret or a shared-secret HS256 signing key in `SUPABASE_JWT_SECRET` for this design. Supabase-generated shared secrets are not retrievable after creation, so an imported shared-secret key with a locally generated secret (and matching `kid` in `SUPABASE_JWT_KID`) is the supported path for those projects. If no valid HS256 key can be configured, G1 fails; stop and follow section 11 rather than switching algorithms silently.

## 3. Channels and authorization

All topics are private (`private: true`). The complete topic set:

| Topic pattern | Purpose | Postgres Changes? |
|---|---|---|
| `clinic:{clinicId}:queue` | Queue entry and allocation hints/events | Hints via `queue_entries` changes; broadcasts for domain events |
| `clinic:{clinicId}:appointments` | Appointment lifecycle hints/events | `appointments` |
| `clinic:{clinicId}:clinical` | Consultation started/saved/completed hints | No |
| `clinic:{clinicId}:lab` | Lab order status events | No |
| `clinic:{clinicId}:documents` | Document lifecycle hints (status only, no titles/keys) | No |
| `clinic:{clinicId}:doctor:{doctorId}` | Doctor-specific queue/allocation hints | No |
| `clinic:{clinicId}:presence` | Staff presence metadata (who is online) | Presence extension only |
| `clinic:{clinicId}:display` | Sanitized waiting-room display state | Never subscribes to tables |
| `user:{userId}` | Personal notifications (invitation accepted, role changed, session revoked) | No |
| `platform:clinics` | Platform-level clinic lifecycle hints | No |

Postgres Changes is enabled for exactly three tables: `appointments`, `queue_entries`, `doctor_availability`. Publication membership is managed in a SQL migration; never add tables opportunistically. Change hints from these tables are used only to invalidate affected queries. Waiting-room displays never subscribe to Postgres Changes.

### 3.1 Access matrix

`app.can_access_topic(topic text)` reads claims via `auth.jwt()` and returns boolean. Rules:

| Topic | Allowed `app_role` | Additional condition |
|---|---|---|
| `clinic:{id}:queue` | `CLINIC_ADMIN`, `DOCTOR`, `NURSE`, `RECEPTIONIST` | `clinic_id = id` |
| `clinic:{id}:appointments` | `CLINIC_ADMIN`, `DOCTOR`, `NURSE`, `RECEPTIONIST` | `clinic_id = id` |
| `clinic:{id}:clinical` | `CLINIC_ADMIN`, `DOCTOR`, `NURSE` | `clinic_id = id`; `SUPER_ADMIN` never |
| `clinic:{id}:lab` | `CLINIC_ADMIN`, `DOCTOR`, `NURSE`, `LAB_TECHNICIAN` | `clinic_id = id` |
| `clinic:{id}:documents` | All five clinic roles | `clinic_id = id` |
| `clinic:{id}:doctor:{doctorId}` | `DOCTOR`, `CLINIC_ADMIN` | `clinic_id = id`; if `DOCTOR`, `doctor_id = doctorId` |
| `clinic:{id}:presence` | All five clinic roles | `clinic_id = id` |
| `clinic:{id}:display` | All five clinic roles | `clinic_id = id`; unauthenticated displays use polling only |
| `user:{userId}` | Any authenticated user | `sub = userId` |
| `platform:clinics` | `SUPER_ADMIN` | `clinic_id IS NULL` |

Anything else is denied. There is no wildcard topic, no public topic, and no client-originated broadcast.

### 3.2 RLS on `realtime.messages`

- `ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY`.
- `SELECT` policy: `app.can_access_topic(realtime.topic())`.
- `INSERT` policy: only when `realtime.messages.extension = 'presence'` **and** `app.can_access_topic(realtime.topic())` **and** `realtime.messages.event` is a presence event. Existence of any non-presence client insert must be blocked. Presence metadata is never accepted from non-members.
- No `UPDATE`/`DELETE` policies for `anon`/`authenticated`.
- Server publishes with the server-only secret key through the REST Broadcast endpoint, which does not rely on a client JWT and bypasses `realtime.messages` RLS. The secret key is never sent to the browser.

### 3.3 Grants and base-table RLS

The migration performs, in order:

1. `REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;`
2. `ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;` (and apply the same discipline to functions/sequences as needed).
3. `GRANT SELECT` on `appointments`, `queue_entries`, `doctor_availability` to `authenticated`, plus the tenant-table DML grants the API needs (`GRANT SELECT, INSERT, UPDATE, DELETE` per table) because `withTenant()` transactions also execute as `authenticated`.
4. Enable RLS on all tenant tables (`ENABLE ROW LEVEL SECURITY`) and on the three publication tables.
5. Policies for the three publication tables: `USING (clinic_id = (auth.jwt() ->> 'clinic_id')::uuid AND (auth.jwt() ->> 'app_role') IN (...allowed for that table...))`. For `doctor_availability`, all clinic staff may read; for `appointments`, `CLINIC_ADMIN`, `DOCTOR`, `NURSE`, `RECEPTIONIST`; for `queue_entries`, `CLINIC_ADMIN`, `DOCTOR`, `NURSE`, `RECEPTIONIST` (lab technicians have no queue rows). `SELECT` stays readable for PostgREST/Realtime RLS evaluation with the caller's JWT.
6. Tenant business tables used by the API are also protected by RLS policies that mirror the service-level permissions. API tenant transactions execute under role `authenticated` with local JWT claims (section 12); the REST service must never rely on a table owner/superuser connection for tenant-scoped data.
7. Migration `20261220090200_api_transaction_guard` narrows those broad grants with restrictive policies. It adds `app.is_api_transaction()` (reads the transaction-local `app.api_transaction` setting) and `*_api_transaction_guard` restrictive `ALL` policies requiring the flag on API-only tenant tables, and restrictive `INSERT`/`UPDATE`/`DELETE` policies requiring the flag on the three publication tables. Only `withTenant()` sets `app.api_transaction = 'true'` locally, so a browser holding a Realtime JWT cannot read or write tenant tables through PostgREST; publication `SELECT` remains available for Realtime change hints.

Because Postgres Changes evaluates RLS on the subscriber's JWT, a doctor in clinic A cannot receive changes for clinic B and a receptionist cannot receive tables/roles outside its policy.

### 3.4 Security-definer helper functions

`app.can_access_topic(topic text)` is a `SECURITY DEFINER` function with `SET search_path = ''`, schema-qualified references, and `EXECUTE` granted only to `authenticated`/`service_role` as needed (not `PUBLIC` or `anon`). It parses the topic strictly with anchored patterns, casts UUIDs safely, and returns false on any malformed input. It must never raise an unhandled exception for attacker-controlled topic strings.

## 4. Payload envelope and event catalogue

### 4.1 Envelope

Every broadcast payload uses this exact shape:

```json
{
  "v": 1,
  "id": "3f0c8a8e-5d7e-4c3a-9d2e-1b2a3c4d5e6f",
  "type": "queue.entry.updated",
  "clinicId": "0f2c1d3e-4b5a-4c6d-8e7f-9a0b1c2d3e4f",
  "occurredAt": "2026-12-20T05:42:11.123Z",
  "entity": { "type": "queue_entry", "id": "uuid", "version": 4 },
  "data": { "status": "CALLED", "tokenNumber": 17, "priority": "NORMAL", "doctorId": "uuid-or-null" }
}
```

- `v` is the envelope version (currently `1`).
- `id` is the event UUID from `realtime_events.id`; clients dedupe by it.
- `clinicId` is UUID; for platform tokens it is `null` only on `platform:clinics`; for `user:`/`platform:` events it may be `null` if not clinic-specific.
- `entity.type` is a snake_case entity name; `entity.id` is a UUID; `entity.version` is a monotonically increasing integer per entity (used to discard out-of-order hints).
- `data` is a flat or shallow object of whitelisted fields for the event type. It must never be built by spreading a database row.

### 4.2 Allowed event types (initial catalogue)

| Channel | Event `type` | `entity.type` | Allowed `data` fields |
|---|---|---|---|
| queue | `queue.entry.created` | `queue_entry` | `tokenNumber`, `priority`, `status`, `doctorId` |
| queue | `queue.entry.updated` | `queue_entry` | `status`, `priority`, `doctorId`, `tokenNumber` |
| queue | `queue.entry.called` | `queue_entry` | `tokenNumber`, `status`, `doctorId` |
| queue | `queue.entry.skipped` / `queue.entry.reentered` | `queue_entry` | `status`, `tokenNumber`, `reentryOfId` |
| queue | `queue.entry.completed` | `queue_entry` | `status`, `tokenNumber` |
| queue | `queue.allocation.updated` | `queue_allocation` | `queueEntryId`, `doctorId`, `method` |
| appointments | `appointment.created` / `.updated` / `.cancelled` | `appointment` | `doctorId`, `scheduledStart`, `scheduledEnd`, `status` |
| appointments | `appointment.checked_in` | `appointment` | `doctorId`, `status`, `queueEntryId` |
| clinical | `consultation.started` / `.updated` / `.completed` | `consultation` | `doctorId`, `appointmentId`, `queueEntryId`, `status` |
| lab | `lab.order.created` | `lab_order` | `priority`, `status` |
| lab | `lab.order.updated` | `lab_order` | `priority`, `status` |
| documents | `document.updated` | `document` | `kind`, `status` |
| doctor | `doctor.queue.changed` | `doctor_queue` | `waitingCount`, `inConsultationCount` |
| doctor | `doctor.availability.updated` | `doctor_availability` | `doctorId`, `dayOfWeek`, `slotMinutes`, `isActive` |
| display | `display.state.changed` | `display_state` | `currentToken`, `currentRoom`, `upcomingTokens` (numbers only), `updatedAt` |
| user | `notification.created` | `notification` | `kind`, `entityId`, `entityType` (no message text if it could contain PHI; use a fixed template key) |
| user | `membership.changed` | `membership` | `clinicId`, `status` (user fetches details via API) |
| platform | `clinic.created` / `.status_changed` / `.onboarding_updated` | `clinic` | `status`, `onboardingStep` (no clinic name/contact) |

New event types require: a server-side builder using an explicit allowlist, an entry in this table, a snapshot test update, and a forbidden-key test pass. Generic row-spreading into `data` is prohibited.

### 4.3 Forbidden keys and the snapshot test

The forbidden-key list includes at least:

`name`, `fullName`, `firstName`, `lastName`, `patientName`, `doctorName`, `displayName`, `email`, `phone`, `mobile`, `phoneNumber`, `address`, `dob`, `dateOfBirth`, `age`, `gender` (where identifying in context), `nationalId`, `citizenshipNumber`, `registrationNumber`, `diagnosis`, `diagnoses`, `chiefComplaint`, `notes`, `clinicalNotes`, `prescription`, `prescriptions`, `medications`, `labResult`, `resultText`, `documentTitle`, `fileName`, `originalName`, `storageKey`, `objectKey`, `signedUrl`, `url`, `token`, `shareToken`, `accessToken`, `refreshToken`, `secret`.

The test suite must:

1. Serialize each event type through its server-side builder and compare to a committed snapshot in `tests/unit/realtime-payloads.test.js`.
2. Recursively scan all keys (case-insensitive, normalized by stripping non-alphanumerics) against the forbidden-key list and fail on any match.
3. Assert every payload contains only `v`, `id`, `type`, `clinicId`, `occurredAt`, `entity`, `data`, and that `entity` contains only `type`, `id`, `version`.
4. Verify no free-text field is added to `data`. Presence metadata is the single exception: staff presence on `clinic:{id}:presence` carries `{ userId, displayName, appRole, joinedAt }` managed by the Presence extension, is staff-only, and never includes patient data. It is not a broadcast envelope and does not go through the event builder.

## 5. Publish path

### 5.1 Transactional event record

For every domain event, the service performing the business writes inserts a `realtime_events` row **in the same transaction**:

```
id uuid pk default gen_random_uuid()
clinic_id uuid null
channel text not null              -- full topic, e.g. clinic:<uuid>:queue
event_type text not null
entity_type text not null
entity_id uuid not null
entity_version integer not null
payload jsonb not null             -- complete envelope, already sanitized
occurred_at timestamptz not null
published_at timestamptz null
attempts integer not null default 0
last_error text null
created_at timestamptz not null default now()
```

`payload` is the complete envelope so publishing, retries, and the admin drain endpoint send exactly what was authorized and tested. The transaction commits before any network call.

### 5.2 Post-commit publish

After the transaction resolves (never inside it), the service calls the publisher with the event rows created in that transaction:

```
POST {SUPABASE_URL}/realtime/v1/api/broadcast
apikey: {SUPABASE_SECRET_KEY}
Authorization: Bearer {SUPABASE_SECRET_KEY}
Content-Type: application/json

{
  "messages": [
    {
      "topic": "clinic:0f2c...:queue",
      "event": "queue.entry.updated",
      "payload": { "...envelope..." },
      "private": true
    }
  ]
}
```

- `SUPABASE_SECRET_KEY` is server-only (never `VITE_*`). The publishable key is used only in the browser.
- Per-request timeout: 2 seconds (`AbortSignal.timeout(2000)`). Retries: at most 2 additional attempts with short backoff (for example 250 ms, then 750 ms). The HTTP request to the user does not fail if publish fails; the business change is already committed. The handler awaits the bounded publish attempt (or schedules it with `waitUntil` only if the runtime supports reliable completion); worst-case time is budgeted within the function duration.
- On success: set `published_at = now()`, increment `attempts`. On failure: increment `attempts`, store a short sanitized `last_error` (status code/message, no secrets, no PHI). Log with event ID and channel.
- Multiple events in one transaction may be batched into one `messages` array. If a batch partially fails, all rows remain unpublished until the drain endpoint retries; clients dedupe repeated `id`s.
- `realtime_events` is retained for 7 days. Cleanup happens opportunistically in `POST /api/platform/realtime/drain` (or a documented maintenance script), not via a cron/worker.

**Phase 4 implementation (`server/lib/realtime-publish.js`):** `enqueueRealtimeEvent` inserts the event row in the business transaction (raw `INSERT` without `RETURNING`, because `authenticated` has insert but not select rights on `realtime_events`) and `nextEntityVersion` serializes per-entity versions. `publishRealtimeEvents` runs after commit, POSTs to `{SUPABASE_URL}/realtime/v1/api/broadcast` with the server-only secret key and `private: true`, uses a 2-second timeout with 250 ms/750 ms retries, records `published_at`/`attempts`/`last_error`, and never fails the HTTP request. `configureRealtimePublisherForTests` stubs success in unit/integration setup. The platform drain endpoint uses the same publisher path with a 30-second grace window and 7-day retention purge.

### 5.3 Admin drain endpoint

`POST /api/platform/realtime/drain` — `SUPER_ADMIN` only, rate limited, audit logged:

- Selects unpublished rows older than a small grace window (for example 30 seconds, so an in-flight publish is not duplicated) within the last 7 days, oldest first, in bounded batches (for example 100).
- Republishes through the same publisher function, updates `published_at`/`attempts`/`last_error`.
- Deletes rows older than 7 days in bounded batches.
- Returns counts (selected, published, failed, deleted). No patient data in the response. No scheduled job or worker is added.

## 6. Client design

### 6.1 Supabase client

- One shared browser client created with `createClient(VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY, { accessToken: async () => fetchRealtimeToken() })`. The publishable key is safe for the browser; no secret key is ever bundled.
- `fetchRealtimeToken()` calls `GET /api/realtime/token` with credentials; it caches the token until close to expiry (refresh around 60 seconds before `expiresAt`). On a 401/403 from the token endpoint, refresh once; if it fails again, sign the user out and clear caches.
- Realtime auth state is never read from local storage tokens; the cookie session is authoritative.

### 6.2 Shared channel registry and `useRealtimeChannel()`

- A single client-side registry manages channel subscriptions across the tab. The same topic and options are shared by components rather than creating duplicate subscriptions.
- At most **three** channels are subscribed at once per client. Screens declare which channels they need; a small scheduler/LRU-ish allowlist prevents more than three active subscriptions. Public pages and the unauthenticated display route subscribe to none. Typical usage: queue screen subscribes to `queue` and `presence`; doctor workspace uses `queue`/`doctor` and optionally `presence`; clinic settings may use `user`/`presence`.
- `useRealtimeChannel(topic, { event, onEvent, queryKeys, enabled })`:
  - Ref-counts subscriptions; removes channels when refs reach zero and immediately on unmount, logout, clinic switch, session loss, or `enabled = false`.
  - Listens for `postgres_changes` only where the screen explicitly opts in for the three allowed tables, and only in clinic apps (never on display, public, or platform pages).
  - On `SUBSCRIBED`: marks status `live`, resets dedupe state if needed, invalidates the declared React Query keys, and refetches active queries. This resync covers events missed during disconnect.
  - On `CHANNEL_ERROR`, `TIMED_OUT`, `CLOSED`, browser offline, or auth failure: marks `reconnecting`/`offline`, schedules reconnect with bounded backoff, and enables polling for the relevant queries until `live`.
  - Handles broadcast events named in section 4 and change hints. Event handlers only invalidate/refetch or update safe local UI state; they never write clinical data.
- Polling fallback intervals while not `live`: queue/display/doctor live boards 5–10 seconds; appointments/clinical/lab lists 15–30 seconds; analytics and settings do not poll aggressively (on focus/reconnect only). TanStack Query `refetchInterval` is driven by connection status and paused when the tab is hidden.
- Dedupe: keep a bounded set of recently seen event `id`s per channel (for example last 500 or 5 minutes). Ignore duplicate `id`s. Track the highest seen `entity.version` per `(entity.type, entity.id)` in memory; ignore events with a lower version (but still resync on `SUBSCRIBED`, and on version gaps allow a debounced invalidation). The API response after refetch is authoritative.
- Status surfaced to UI: `live` only after successful `SUBSCRIBED`; `reconnecting` during retries/visibility regain; `offline` when the browser reports offline or token/session is unavailable. Display uses Live polling or authenticated live mode; unauthenticated display always polls.

### 6.3 Cleanup rules

On route change, clinic switch, logout, invitation acceptance that changes membership, 401 sign-out, or unmount: remove channels, clear timeouts/retry timers, clear query caches for the old clinic, and abort in-flight fetches where possible. Never keep channel callbacks referencing a previous clinic.

**Phase 4 client identity reset:** `src/lib/supabase.js` exports `resetRealtimeIdentity()` (removes all channels, clears the cached singleton, bumps the identity epoch, and dispatches `opdflow:realtime-identity-reset` with `{ epoch }`), `getRealtimeIdentityEpoch()`, and `resetSupabaseClientForTests()`. `ClinicSwitcher` persists the new active clinic, removes every React Query cache except `['me']`, resets the Realtime identity, and updates `['me']`; `AppLayout` and `PlatformLayout` reset identity before clearing all caches on sign-out. `doctor.availability.updated` was added to the allowlisted payload builders, snapshot, and forbidden-key tests for Phase 4 availability writes.

**Phase 6 client implementation:** `src/lib/supabase.js` adds a shared token cache (`createRealtimeTokenClient`, injectable for tests): caches the JWT until 60 seconds before `expiresAt`, dedupes concurrent requests, retries once on 401/403 and clears the cache if auth still fails; the Supabase `accessToken` callback uses it. `src/lib/realtime-registry.js` implements the shared registry: one channel per topic with ref-counted subscribers and unioned broadcast/Postgres bindings, a max of three active topics (LRU promotion of standby topics), status `live` only after `SUBSCRIBED`, bounded reconnect backoff (`500/1000/2000/5000/10000 ms`) with browser online/offline handling, per-topic bounded dedupe (500 ids / 5 minutes), highest seen `entity.version` tracking (lower versions ignored; gaps trigger debounced resync), Postgres change hints restricted to `appointments`, `queue_entries`, `doctor_availability`, and full teardown on identity reset. `useRealtimeChannel(topic, { event, events, onEvent, queryKeys, enabled, postgresChanges })` wraps the registry, invalidates/refetches declared query keys on `SUBSCRIBED` and on accepted events (120 ms coalescing), and returns the `live|reconnecting|offline` status. `realtimePollingInterval(status, intervalMs)` returns `false` while live and the caller's interval otherwise.

**Queue surface:** `/app/queue` subscribes to `clinic:{clinicId}:queue` with the existing queue event types (`queue.entry.created|called|updated|skipped|reentered|completed`, `queue.allocation.updated`; no new event types were added) and invalidates queue list/counters/detail/estimate/appointments/patient/timeline keys. Queue list polls every 8 seconds, counters every 15 seconds, and the wait tick every 10 seconds, all paused while the channel is `live`. The status strip shows live/reconnecting/offline plus the last successful refresh time; no patient data is broadcast.

**Phase 7 clinical/lab implementation:** consultation mutations enqueue `consultation.started|updated|completed` rows in-transaction on `clinic:{clinicId}:clinical` and `clinic:{clinicId}:doctor:{doctorId}` with only `doctorId`, `appointmentId`, `queueEntryId`, `status`, and entity `version`; lab order create/cancel enqueue `lab.order.created|updated` on `clinic:{clinicId}:lab` and the doctor topic with only `{ priority, status }`. Prescription content is never published or audited beyond counts/IDs. `ConsultationDetailPage` subscribes to the clinical and doctor topics through `useRealtimeChannel()` and invalidates its consultation/prescription/lab-order query keys, with polling fallback while not live.

**Phase 10 display implementation:** `display.state.changed` is built by the shared helper `server/lib/display-state.js` (`enqueueDisplayStateEvent`) and emitted on private topic `clinic:{clinicId}:display` with entity `{ type: 'display_state', id: clinicId, version }` where version comes from `nextEntityVersion(tx, 'display_state', clinicId)`. It is enqueued in-transaction for every queue mutation (walk-in/new entry, call, start, complete, skip, re-enter, cancel, manual allocate/reallocate, and other queue transitions), appointment check-in/update paths, and consultation start/complete when linked to a queue entry; the existing post-commit publisher and the platform drain endpoint publish retries. `data` is exactly `{ currentToken, currentRoom, upcomingTokens, updatedAt }` built from the same sanitized snapshot as `GET /api/public/display/:slug` (`app.load_display_queue_rows`), never patient identifiers or free text. `src/features/display/use-display.js` enables the subscription only through `displayLiveTopic(slug, activeClinic)` (signed-in, active clinic/membership, slug match); otherwise the display polls every 5 seconds. `resolveDisplayConnection()` maps channel status plus query error to `Live | Polling | Reconnecting | Offline`, keeps the last confirmed tokens/timestamp on refresh error, and never fakes live. The registry exposes `getMaxActiveChannels()`, `isStandby(topic)`, `getStandbyTopics()`, and `useRealtimeTopicState()` (`{ status, standby }`); LRU-evicted topics move to standby with a forced status notification (no duplicate initial status callback) while their `useRealtimeChannel()` polling fallback remains active. `RealtimeStatusStrip` and the display footer label standby/reconnecting honestly, and both clinic and platform layouts mount `OfflineBanner` via `useOnlineStatus()`.

**Phase 8 documents/lab implementation:** document completion (`READY`), quarantine, and soft delete enqueue `document.updated` rows in-transaction on `clinic:{clinicId}:documents` with only `{ kind, status }` and entity version obtained through the new `SECURITY DEFINER` SQL helper `app.next_realtime_entity_version(entity_type text, entity_id uuid)` (the tenant transaction cannot `SELECT realtime_events`). Upload init/re-sign, share create/revoke, and download URL issuance emit no realtime event; share resolution logs to `document_share_accesses` and audit only. Lab order creation/status changes enqueue `lab.order.created|updated` on `clinic:{clinicId}:lab` and the doctor topic with `{ priority, status }`; result saves emit audit `lab.result_saved` only, with no broadcast. `GET /api/lab/tests` does not use realtime. The migration `20261226090000_phase8_documents_lab` redefines `app.can_access_topic` to allow the `documents` topic for all five clinic roles. `PatientDetailPage` (documents panel), `LabPage`, and `LabOrderDetailDialog` subscribe through `useRealtimeChannel()` and fall back to polling via `realtimePollingInterval` whenever the local channel is not `live` (the local E2E harness has no hosted Realtime, so polling drives refresh). `RealtimeStatusStrip` surfaces the live/reconnecting/offline status and last refresh time.

## 7. Presence

- Topic `clinic:{clinicId}:presence`. Clients track presence state with `{ userId, displayName, appRole, joinedAt }`; the payload is staff metadata only, not PHI.
- Presence is never a source of truth for availability, assignment, or online status of a specific doctor's schedule. Doctor availability is read from `doctor_availability` through the API; presence only shows convenience indicators ("reception at desk").
- Stale presence from crashed tabs disappears through Supabase Presence leave/timeout; UI shows only entries present in the channel state and labels it as approximate. No business rule reads presence.

## 8. Failure matrix

| Failure | Detection | Behaviour | Recovery |
|---|---|---|---|
| WebSocket drop / network blip | Channel `CLOSED`/`CHANNEL_ERROR`, `online`/`offline` events | Status `reconnecting`/`offline`; polling starts; UI keeps last fetched data with a clear status and timestamp | Reconnect with backoff; on `SUBSCRIBED`, invalidate and resync; status `live` |
| Token expired during session | supabase-js auth error / 401 on refresh | Token callback fetches fresh token; refresh once on 401 | If refresh fails, sign out and clear channels/caches |
| Custom JWT rejected (G1 fail) | Gate G1 test fails | Do not ship Realtime as working; stop and report | Documented polling-only fallback or approved Broadcast-only dev fallback (section 11) |
| Publish network/API failure | Broadcast REST non-2xx/timeout | Business request still succeeds; `realtime_events` row stays `published_at = null` with error/attempts | Drain endpoint republishes within 7 days; clients resync on next reconnect/focus/poll |
| Missed event (disconnect, publish failure, serverless drop) | Version gap, reconnect, or polling refetch reveals newer state | Clients are not dependent on every event arriving; visible polling and resync correct state | On `SUBSCRIBED`, query invalidation; manual refresh; polling fallback |
| Duplicate event (retry/drain/cluster replay) | Same `id` seen twice | Deduped by event ID; invalidation is idempotent | No action needed |
| Out-of-order events | Lower `entity.version` arrives after higher | Lower version ignored for invalidation; queries refetch authoritative state | Resync on focus/reconnect if needed |
| Supabase Realtime outage | Repeated channel errors or 5xx from token endpoint | Polling keeps queue/display usable; status clearly offline/reconnecting; no fake "live" indicator | Automatic reconnect; resync |
| RLS/policy misconfiguration | Client receives no events or gets unauthorized errors; tests fail | Fail closed: no data leaks; admin surfaces incident | Fix migration/policy; rerun realtime tests before release |
| High write churn | Many rapid queue updates | Server coalesces non-critical invalidation hints to at most 1 broadcast per second per clinic/channel (for example queue) where configured; critical user-scoped events are not dropped | Clients still resync on poll/focus; no lost state because DB is authoritative |
| Stale presence | Presence state shows disconnected staff | Presence is advisory only; no allocation/availability depends on it | Presence timeout/leave; refresh channel |
| Clinic suspended mid-session | API returns suspended error; token endpoint 403 | Stop polling/refetching clinic data after error; existing channel loses authorization on token expiry; UI shows suspended state | Reactivation or switch to another clinic; channels resubscribed with fresh token |
| Clinic switch race | In-flight old-clinic fetch/event arrives after switch | Query keys include `clinicId`; old channels torn down and callbacks guarded; old data never rendered under new clinic | Refetch under new clinic; report/guard stale closures |
| Serverless function timeout during publish | Publisher budget exceeded | Request may complete without publish; event row remains for drain | Drain endpoint; no PHI/state lost |
| Observer tab hidden | TanStack Query focus/polling pauses; socket may stay open | On visible/focus, invalidate and resync; display keeps updating while visible | Automatic on focus |

## 9. Coalescing and ordering guidance

- Queue churn (many calls, edits, drag-overrides) can coalesce server-side invalidation broadcasts per clinic/channel to at most one per second by updating a pending event or skipping non-essential hints while still persisting state; never drop user-targeted notifications. Simple implementation: event publication remains per mutation in the MVP, with client dedupe and React Query deduping; add coalescing only if measured churn requires it. The guarantee required is: clients never depend on receiving every hint, and state converges via refetch.
- `entity.version` increments on each persisted update of an entity that emits events. For Postgres Changes, there is no server version field; treat each change as a hint that triggers debounced invalidation rather than version comparison.

## 10. Testing realtime

- **Unit:** JWT claims/TTL/UUID assertions and algorithm checks; `can_access_topic` logic mirrored or tested through SQL; envelope builders snapshot; forbidden-key recursive test; client dedupe and version-filter helpers.
- **Database/integration:** unauthorized topic denies; missing/wrong clinic denies; role matrix allows/denies exactly as section 3.1; client broadcast INSERT blocked; presence INSERT allowed only for presence events on accessible topics; publication contains exactly the three tables; transaction writes event row atomically with business update; failed business write leaves no event; publish failure leaves request successful and row unpublished; drain republishes.
- **E2E:** two browser contexts in the same clinic see a new queue entry/call reflected live (or via live polling when realtime unavailable); role without channel access receives nothing; a clinic B user never receives clinic A events; waiting-room display never shows patient names; logout/clinic switch stops old events; reconnect after network toggle resyncs missed updates.

Real E2E requires hosted Supabase with G1 verified. Unit/integration tests can run against local Postgres with the `auth` shim for the SQL functions and a mocked Realtime/Broadcast server.

## 11. Verification gates and fallbacks

| Gate | How to verify | Pass condition | If it fails |
|---|---|---|---|
| **G1 — custom HS256 JWT accepted** | Run `npm run verify:realtime` with hosted Supabase env: mint token via `/api/realtime/token`, connect supabase-js with publishable key, subscribe to an allowed private channel, receive a server Broadcast; attempt an unauthorized topic and client broadcast and confirm denial | Token accepted, allowed private event delivered, unauthorized topic and client broadcast denied | Stop realtime implementation. Report the exact failure to the owner. With owner approval, fall back to **polling only** across all live surfaces (status shows offline/reconnecting, no fake live). A temporary **Broadcast-only** development fallback (server broadcasts on public topics with sanitized ID-only payloads, no PHI) may be used only with explicit written owner approval and must be replaced before launch; private-channel guarantees are not claimed in that mode. Do not add another realtime provider |
| **G2 — Supavisor + `withTenant`** | Run a Prisma interactive transaction through the transaction pooler that executes `SET LOCAL ROLE authenticated`, sets local JWT claims, reads a tenant table under RLS, and commits; test rollback restores role locally | Works consistently with no connection contamination across pooled requests | Stop and report. Fallback requires owner approval: enforce tenant isolation with **service-layer guards on all API queries** and keep **RLS on the realtime path only** (Realtime SQL policies/grants unaffected). Flag every affected route in `docs/IMPLEMENTATION_STATUS.md`; do not claim API-layer RLS enforcement |
| **G3 — local testing stack** | Either Supabase CLI local stack in Docker (if Docker daemon available) or plain PostgreSQL 17 with a minimal `auth` shim (`auth.jwt()`, roles, `realtime.messages` stub) and test migrations | Migrations and RLS integration tests run locally without hosted dependencies | Provide an alternative Postgres test harness (Docker Postgres container or local PG17 init script); document what could not be tested locally |
| **G4 — Express + Prisma on Vercel** | Deploy preview with `api/[...path].js`; call `/api/health` and one Prisma-backed endpoint | Function bundles with Prisma engine/accelerate-compatible client and responds correctly | Fix Prisma generation/bundling (`prisma generate`, binary targets, external modules) before Phase 2. If unresolved, stop and report; do not split into many functions without approval |

Gate outcomes must be written to `docs/IMPLEMENTATION_STATUS.md` and `docs/TESTING.md` with the date, environment, and evidence (without secrets).
