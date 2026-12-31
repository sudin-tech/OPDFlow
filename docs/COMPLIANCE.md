# Privacy and Compliance Notes — Nepal Context

> **Not legal advice.** This document records the obligations OPDFlow's design is trying to respect and the questions that require a qualified Nepali lawyer or data-protection advisor before commercial launch. It must not be copied into marketing as a compliance claim. Laws, regulations, and sector standards change; verify current instruments with counsel.

## 1. Why this matters

OPDFlow processes health information, which is among the most sensitive categories of personal data. The platform handles patient names, contact details, dates of birth, appointment history, clinical notes, diagnoses, prescriptions, lab information, and uploaded documents. Staff accounts add employee personal data. Even an academic project should build the right habits: minimize collection, restrict access, secure storage, log accountability, and define retention and subject-rights handling.

The MVP is designed for Nepal (NPR, `Asia/Kathmandu`, +977 phone conventions, Nepali names in demo data) while using service providers with data centres outside Nepal (Supabase region chosen from Mumbai/Singapore; Cloudflare R2 location as configured). Cross-border processing and provider terms should be reviewed before any real patient data is entered.

## 2. Legal and policy landscape to review with counsel

The following are starting points, not a complete list. Confirm their current text, applicability to private clinics and to a SaaS operator, and any rules issued under them.

- **Constitution of Nepal, 2075 (2015)** — fundamental rights including the right to privacy (Article 28) and the right relating to health (Article 35). These frame the expectation of confidentiality and dignity for patients.
- **Privacy Act, 2075 (2018)** — Nepal's general privacy legislation, covering processing of personal information, consent, purpose limitation, security, and rights of data subjects, with provisions relevant to sensitive information. Confirm how it applies to a clinic's service provider and what consent/notice records are needed.
- **Electronic Transactions Act, 2063 (2008)** and related regulations — electronic records, signatures, and unauthorised access to computer systems; relevant to the security and authenticity of digital records.
- **Public-health sector laws, regulations, and Ministry of Health and Population (MoHP) standards** — health institution operation standards, medical record requirements, reportable disease obligations, and any digital health or electronic medical record guidance. Verify which apply to outpatient clinics and what retention format is required.
- **Data protection developments** — Nepal has been discussing comprehensive data protection legislation. Monitor new Acts, regulations, or directives and update this document when they take effect. Do not claim that a draft bill is law.
- **Provider terms** — Supabase and Cloudflare data processing/security terms, data residency options, and breach notification obligations. Vercel terms (especially Hobby plan non-commercial restrictions) matter before commercial launch.

## 3. Principles adopted in the design

| Principle | How OPDFlow implements it |
|---|---|
| Lawful purpose and notice | Clinic staff collect patient data for care delivery and clinic operations. The product should surface a plain-language privacy notice for clinics to adopt and present to patients (template text must be reviewed by counsel before use; not included as legal text yet) |
| Data minimisation | The MVP collects what the OPD workflow needs: identity/contact, visit details, clinical notes, prescriptions, lab orders, documents, and audit metadata. Optional fields are not forced. No national ID collection is required for routine care; if a clinic chooses to store identity documents, they are handled as documents |
| Purpose limitation | Realtime payloads exclude names, contact details, clinical content, document titles, and keys. Platform operators see aggregates only. No sale or secondary marketing use exists |
| Role-based least privilege | Clinic staff roles limit access; receptionists/lab technicians do not receive clinical notes; clinic admins manage operations without default access to clinical notes; platform super admin cannot read patient records |
| Tenant separation | Each clinic's data is isolated by server-side active clinic, tenant-scoped queries, composite foreign keys, and RLS; cross-clinic access is tested |
| Security safeguards | Argon2id password hashing, HttpOnly session cookies, origin checks, rate limits, signed short-lived document URLs, opaque storage keys, hashed share tokens, append-only audit logs, no PHI in realtime payloads or logs |
| Accountability | Audit log for staff/clinic changes, queue actions, clinical record edits (author/timestamp), document shares and access; clinic and platform audit views |
| Transparency to patients | Authentication is invitation-only; patients can request access/correction/explanation via the clinic process below. A patient portal may expose their linked profiles, but full self-service rights tooling is not in MVP |
| Retention discipline | Data should be kept as long as needed for care, clinic operations, and legal obligations, then deleted or anonymised (section 5) |
| Breach readiness | Documented response steps (section 6) |

## 4. Consent and sharing

- **Treatment relationship:** Clinics use OPDFlow to deliver care. Patient consent/notice practices are primarily the clinic's responsibility; OPDFlow should provide clear notice text templates and display them at intake or in the patient portal once reviewed.
- **Document shares:** Staff deliberately create expiring share links per document instead of exposing records publicly. Share creation and access are logged. Share links should be used only with patient consent/authorised recipients and revoked when no longer needed.
- **Staff access:** Staff may access patient data only for their role's purpose. Clinic policy should prohibit casual snooping; access logs and role restrictions support enforcement. If a clinic requires stricter "break-glass" access, that is a future configuration.
- **Third parties:** No advertising, analytics resale, or sale of data. Subprocessors are the hosting/providers listed in section 7. Any future integration (SMS gateway, email vendor, lab vendor) requires updating this document and the provider list.
- **Minors:** Parent/guardian consent and proxy access rules should be defined by clinic policy and counsel before paediatric use; avoid collecting unnecessary identity data from children.

## 5. Retention and disposal

Recommended starting policy (confirm with counsel and clinic policy):

| Data | Recommended retention | Notes |
|---|---|---|
| Patient clinical records (consultations, prescriptions, lab results) | Retained as required by applicable medical record rules and clinic policy; commonly long-term/several years after last visit. Verify the legal minimum for Nepal before setting a number | Soft-deleted documents are not purged immediately; legal holds may apply |
| Audit logs | At least the limitation period for civil/regulatory claims; 6 years is a common baseline suggestion to review | Append-only; metadata only |
| Realtime event rows | 7 days, then purged via maintenance/drain | Payloads are non-PHI but retained briefly |
| Stale `PENDING` document uploads | 24 hours by default, then manual maintenance cleanup (`npm run maintenance:cleanup`) | Row marked `DELETED` after the stored object is deleted; cleanup rolls back on storage failure and can be rerun safely |
| `idempotency_keys` replay ledger | 24 hours by default, then manual maintenance cleanup | Scoped replay responses deleted in bounded batches; audit records count/cutoff only; no automatic cron in MVP |
| Document share access logs | Retention aligned with audit policy (e.g. 3–6 years) | No raw tokens stored |
| Dev outbox emails (dev only) | Short local retention; gitignored; deleted with dev data | No production email |
| Seed/demo data | Disposable; must be labelled and never merged with real clinic data | Synthetic only |

Disposal: delete or irreversibly anonymise data when no longer required, including backups per provider capabilities. Clinical record deletion is not offered as a casual UI action; corrections are audited. Before production, document backup retention windows with Supabase and R2.

## 6. Data subject requests and incident handling

**Requests from patients (access, correction, privacy question):** Clinics should provide an intake channel (phone/email/front desk). OPDFlow does not yet provide a dedicated request portal; until it does, the platform operator/clinic contact will handle requests manually using authorized admin functions and clinical review. Verify ability to export a patient's clinic-scoped record without exposing other patients or audit content. Set a response window based on counsel advice (avoid promising a statutory deadline in product copy until confirmed).

**Security incidents / suspected data breach:**

1. Contain: revoke affected sessions, rotate secrets/keys, disable compromised accounts, suspend sharing if applicable.
2. Assess: affected clinics, data categories, number of patients, cause and severity; preserve logs (which contain no PHI by design).
3. Notify: inform the affected clinic leadership; where required by law or contract, notify regulators/data subjects within required timelines. Do not hide or delay; do not disclose details publicly until coordinated.
4. Remediate: fix the root cause, add tests, update `docs/IMPLEMENTATION_STATUS.md` and a private incident record.
5. Review: post-incident lessons and controls.

Contact placeholder: before any real deployment, add an operational security/privacy contact address and phone number here and to the clinic-facing notice.

## 7. Subprocessors, storage locations, and data flows

| Provider | Purpose | Data | Location / notes |
|---|---|---|---|
| Supabase (PostgreSQL + Realtime) | Primary database, Realtime transport | All application data including PHI; Realtime events carry no PHI | Choose Mumbai (`ap-south-1`) or Singapore (`ap-southeast-1`) region; confirm Supabase subprocessors, backups, encryption, retention, and contractual terms |
| Cloudflare R2 | Document object storage | Uploaded patient documents (PHI), clinic logos | Region/populated location as configured; private bucket; confirm DPA and deletion behavior |
| Vercel | SPA hosting and API serverless function | Requests transit the function (including clinical content for API calls); logs must not contain PHI | Confirm Vercel subprocessors, plan terms, logs retention; commercial use requires an appropriate plan |
| Local development machine | Local database, outbox, local storage | Synthetic demo data only | Never load real patient data into dev/test |

Cross-border transfer: providers may store/process data outside Nepal. Before commercial launch, assess whether consent notices, contracts, or localisation rules require specific disclosures or safeguards. Record the conclusion in this document and in `docs/DECISIONS.md`.

## 8. Product copy and honesty rules

- Never write "HIPAA-compliant", "GDPR-compliant", "Nepal privacy compliant", "certified secure", or similar claims in the app, README, landing page, or assignment materials unless an independent assessment supports it. Use "designed with privacy and data protection principles" and describe controls factually.
- Demo data is synthetic and labelled. It must not resemble real patients (names are clearly fictional common names, phone numbers use reserved/fake patterns, no real registration numbers). Never import real clinic records into the demo. Do not show demo statistics on public pages as if they were customer metrics.
- The landing page may describe OPDFlow as an academic/commercial-in-progress project truthfully. No invented number of clinics, patients, or staff.

## 9. DEI, language, and local context

- Support Nepali names (including Devanagari rendering) and phone formats; UI copy should avoid assumptions that all patients have email or smartphones.
- Staff-facing English UI is acceptable for the MVP; Nepali localisation is a future phase. Any Nepali strings added must be reviewed by a fluent speaker.
- The waiting-room display shows token numbers, not names, reducing exposure in public spaces and supporting patients who value confidentiality.

## 10. Open compliance tasks before real patient use

- [ ] Legal review of Privacy Act 2075, sector health-record rules, retention periods, consent wording, and cross-border transfers.
- [ ] Execution of provider data-processing terms; confirm backups and deletion windows.
- [ ] Publish clinic/patient privacy notice, contact details, and breach process.
- [ ] Configure production rate limiting/shared controls and confirm logging redaction.
- [ ] Decide and document whether a patient portal or manual rights process is used.
- [ ] Add production email delivery with reviewed templates if invitations/resets are needed outside development.
- [ ] Complete a security review/penetration test and accessibility audit.
