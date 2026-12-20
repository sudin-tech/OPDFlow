# Project Specification — OPDFlow

## 1. Problem statement

Outpatient departments in Nepali clinics often coordinate patient flow with paper tokens, registers, phone calls, and memory. The consequences are familiar: patients wait without knowing their place, urgent cases are not consistently prioritised, doctors' workloads are unbalanced, records are scattered, and clinic owners have little reliable data about wait times or throughput.

Existing digital tools tend to be either single-clinic EMRs that ignore queue operations or generic appointment apps that do not model the OPD day. OPDFlow treats the outpatient journey — arrival, queueing, doctor allocation, consultation, lab, documents, follow-up, and analytics — as one workflow, while also providing the multi-clinic controls needed by a real operator or chain.

## 2. Product objectives

1. **Run the OPD day.** Check-in, walk-ins, appointments, priority queue, doctor allocation, consultation notes, prescriptions, lab orders, and documents in one coherent flow.
2. **Be fair and explainable.** Queue order and doctor allocation are deterministic, documented, and stored with an explanation. Staff can override, but only with a recorded reason.
3. **Keep a usable longitudinal record.** Each clinic owns its patient profiles and clinical records. Documents are private, shareable with expiring scoped links, and never exposed through realtime traffic.
4. **Support multiple clinics from day one.** A user may belong to several clinics and switch between them. The active clinic is resolved server-side. Platform operators manage clinics without reading patient records.
5. **Show the truth.** Dashboards, analytics, and forecasts are computed from real transactional data. Insufficient data produces an honest empty or "not enough data" state, never filler numbers.
6. **Be appropriate for Nepal.** NPR currency formatting, `Asia/Kathmandu` time zone, +977 phone conventions, and synthetic Nepali-context demo data. Data-protection obligations are documented in `docs/COMPLIANCE.md` without claiming certification.

## 3. Users and roles

| Role | Who | Primary jobs |
|---|---|---|
| Public visitor | Prospective clinic/student/evaluator | Understand the product and reach sign-in |
| `SUPER_ADMIN` (platform role) | OPDFlow operator | Create and onboard clinics, suspend/reactivate clinics, view aggregate platform metrics and platform audit log. Never reads patient records or clinical content |
| `CLINIC_ADMIN` (clinic role) | Clinic owner or manager | Manage clinic profile, hours, departments, services, staff invitations and roles, view clinic analytics and audit activity |
| `DOCTOR` | Consulting doctor | See schedule, assigned queue and consultations, manage availability, author clinical records, prescriptions, lab orders |
| `NURSE` | Nurse / triage | Register and check in patients, record vitals and triage notes, support queue flow per permissions |
| `RECEPTIONIST` | Front desk | Register patients, book/cancel appointments, check in, create walk-ins, manage queue (call, skip, re-enter), collect service details |
| `LAB_TECHNICIAN` | Lab staff | See lab orders for the clinic, update sample/result status, attach reports as documents |
| Patient | Person receiving care | May have a portal account linked to one or more clinic-scoped patient profiles (scope grows with the clinic features; not a separate identity system) |

Platform roles and clinic roles are separate. Being `SUPER_ADMIN` does not grant membership in any clinic. Being a clinic member does not grant platform access.

## 4. MVP scope

The MVP is the **full multi-clinic console** agreed in Phase 0. It includes:

### 4.1 Public and authentication

- Public landing page with real product description and sign-in entry.
- Better Auth email + password sign-in, sign-out, password reset flow, invitation acceptance. No self-service public registration.
- Optionally a patient portal sign-in path on the same Better Auth system; clinic staff accounts are invitation-only.

### 4.2 Platform console (`/platform`)

- Create clinic with onboarding wizard (identity, locale/contact, hours, first clinic admin invitation).
- Suspend and reactivate clinics with confirmation, immediate effect on API and realtime token issuance.
- Aggregate platform metrics only: counts of clinics by status, active memberships, appointments and queue entries in a period. No patient-level data.
- Platform audit log of clinic lifecycle and platform-role actions.

### 4.3 Clinic settings

- Clinic profile: display name, legal/registered name, logo, contact, address, timezone (default `Asia/Kathmandu`), currency (NPR), onboarding status.
- Opening hours per weekday.
- Departments and services (name, code, default duration, price where applicable, department association).
- Staff: invitations, membership role and title, primary clinic indicator, suspend/revoke membership. Invitation tokens are stored hashed and expire.

### 4.4 Patients and appointments

- Clinic-scoped patient profiles with clinic patient code, full name, phone, optional DOB, gender, address, and allergies summary. A patient may have separate profiles at different clinics, linked to one portal account where applicable.
- Appointment booking, rescheduling, cancellation, status lifecycle, and conversion to a queue entry on check-in.
- Walk-in registration and queue entry without an appointment.
- Database-level protection against overlapping active appointments for the same doctor.

### 4.5 Queue and doctor allocation

- Priority queue with `Emergency`, `High`, and `Normal` priorities and time-based aging.
- Deterministic ordering with an explanation available to staff.
- Daily token numbers generated atomically per clinic.
- Skip and re-enter: a skipped entry stops being active; re-entry creates a linked entry that preserves wait credit.
- Call, start consultation, complete, cancel actions with concurrency-safe state transitions.
- Automatic doctor allocation with an explanation persisted in `doctor_allocations`; manual override allowed only with a reason.
- Waiting-time estimate range derived from observed median consultation durations, or an honest "not enough data" state.

### 4.6 Clinical workspace

- Consultation record linked to the appointment/queue entry and patient: chief complaint, vitals, notes, diagnosis, follow-up plan.
- Prescription with item list (medication, dose, frequency, duration, instructions) saved with the consultation.
- Audit trail of edits with author and timestamp; records are not silently deleted.
- Documents: upload, list, view metadata, download through signed URL, and create scoped shares with expiry and access limit.

### 4.7 Lab workflow

- Lab orders created from a consultation or by authorised staff, with tests, priority, status lifecycle (ordered, sample collected, processing, result ready, cancelled), and report attachment as a document.
- Status changes recorded and broadcast as ID/status-only events.

### 4.8 Calendar and availability

- Doctor availability per weekday and/or date ranges, with slot duration.
- Schedule view for appointments and consultations.
- Availability is stored in `doctor_availability`; realtime uses Postgres Changes for that table as a refresh hint.

### 4.9 Analytics and forecasting

- Date-range analytics from real data: patients seen, queue volume, wait-time distribution, consultation completion, no-show rate, doctor load, service mix.
- Honest sample sizes and insufficient-data states.
- Wait-time forecasts using Holt's linear trend or simple exponential smoothing only when at least 14 daily observations exist, labelled as projections with method and window.

### 4.10 Realtime and display

- Private Supabase Realtime channels per clinic for queue, appointments, clinical, lab, doctor, presence, and display screens, plus per-user notifications and a platform channel for super admins.
- Waiting-room display route showing current/upcoming tokens with no patient names.
- Reconnect, resync, dedupe, and polling fallback as specified in `docs/REALTIME.md`.

## 5. Explicit non-goals for the MVP

- No pharmacy inventory or billing/claims engine beyond service price metadata.
- No inpatient, surgery, emergency department, or intensive-care workflow.
- No insurance/TPA integration, SMS gateway, or production email vendor.
- No native mobile apps; the web app is responsive.
- No offline-first clinical documentation; the app requires connectivity for writes.
- No voice announcement on the waiting-room display.
- No full dark theme, per-clinic theming, or custom typefaces.
- No patient-facing AI diagnosis or automated clinical decision support.
- No abuse of browser OCR to silently convert documents; client-side Tesseract.js/PDF.js are document helpers only and never a prerequisite for core flows.
- No claim of legal compliance or certification.

## 6. Domain rules and algorithms

All times stored in UTC (`timestamptz`), evaluated in the clinic timezone for day boundaries.

### 6.1 Queue priority score

For each active waiting entry:

```
effectiveWaitSeconds = wait seconds since original waiting start, including carried credit on re-entry
aging = min(effectiveWaitSeconds / 60, 120) minutes
score = base + aging
base: Emergency = 240, High = 120, Normal = 0
```

Ordering: higher `score` first; ties broken by earlier original `enqueuedAt` (the preserved waiting start), then by entry `id` ascending for determinism. Wait time shown to staff is derived from timestamps, never stored as a mutable countdown.

A re-entry after skip is a new `queue_entries` row linked through `reentry_of_id`; its wait credit equals the waiting time accumulated on the previous entry, so skipping does not reward or indefinitely punish a patient. Repeated skip/re-enter rules and same-day limits are enforced in the service layer and audited.

### 6.2 Token generation

`queue_counters` holds `(clinic_id, counter_date, next_value)`. A single `INSERT ... ON CONFLICT ... DO UPDATE SET next_value = next_value + 1 RETURNING` inside the same transaction as the queue entry produces the token, scoped by clinic and clinic-local date. Tokens reset per clinic day. No read-max-then-insert.

### 6.3 Doctor allocation

When an entry needs a doctor, candidates are doctors with an active membership in the clinic who are eligible for the visit (available in the window, matching department/service when specified, not suspended, within capacity). Process waiting entries in queue order (greedy).

```
load(doctor) = waiting_count
             + 1.5 * in_consultation_count
             + 0.5 * upcoming_appointments_next_hour
```

Choose the eligible doctor with the lowest load; ties break by earliest availability start, then doctor `id` ascending. The allocation row stores the input counts, weights, chosen doctor, and considered candidates in an `explanation` JSONB document. Manual assignment stores `method = MANUAL` and a mandatory `override_reason`. If no doctor is eligible, the entry stays waiting with an explanatory reason and no allocation row is fabricated.

### 6.4 Waiting-time range

From completed consultations, compute the median consultation duration over a recent window (for example the last 30 completed consultations in the clinic; use service/doctor-specific median when enough samples exist, otherwise clinic median). Show the estimated wait range as median duration × position relative to active doctors, clearly labelled as an estimate. If no completed consultations exist, show "Not enough consultation history to estimate" rather than inventing a range.

### 6.5 Forecasting

Daily series are built from completed/cancelled historical records in the selected range. Use simple exponential smoothing or Holt's linear trend only when at least 14 daily observations exist. Store/display the method, smoothing parameters, training window, and projected dates. Display as "Projection" with uncertainty acknowledged; no forecast is shown on default seed data as if it were real clinic history.

## 7. Non-functional requirements

- **Security and privacy:** requirements in `docs/SECURITY.md`; threat model covers cross-tenant access, role escalation, token forgery, share-link leakage, upload abuse, and publish-path failures.
- **Performance:** queue board interactive under 2 seconds on a typical clinic network; API p95 under 500 ms for core read endpoints in the MVP dataset; client at most three realtime channels; initial landing bundle keeps document/OCR helpers out.
- **Reliability:** database is source of truth; polling fallback keeps operational screens usable if realtime is down; publish failures never lose data.
- **Accessibility:** WCAG 2.2 AA target per `DESIGN.md`; keyboard-complete core queue and consultation flows.
- **Localisation readiness:** English UI first with Nepal-specific formatting; Nepali UI is a future phase.
- **Observability:** structured server logs with request IDs; audit logs; a realtime publish status visible to admins.

## 8. Academic and commercial framing

The BCA 6th-semester project requires a defined problem, architecture, database design, working implementation, and documented testing. OPDFlow satisfies this while avoiding a throwaway prototype: the schema, tenancy, security controls, tests, and deployment shape are intended to carry into a commercial offering.

Any public claim about users, clinics, performance, or compliance must be backed by evidence. During the academic phase, describe OPDFlow as a working system with synthetic demo data, not as a deployed commercial service with customers unless that becomes true and is verifiable.
