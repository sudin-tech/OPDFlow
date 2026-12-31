# Document Storage and Sharing — Cloudflare R2

Documents (lab reports, referral letters, scanned prescriptions, consent scans, identity attachments) belong in a **private Cloudflare R2 bucket**. Files never pass through Vercel for upload or download; the API authorizes and signs short-lived requests, and the browser talks directly to R2. Local development uses a filesystem adapter behind the same interface.

## 1. Principles

1. Private by default: no public bucket, no public object URLs, no guessed keys.
2. Opaque keys: object keys contain no patient names, phone numbers, or document titles.
3. Direct upload/download: presigned PUT for upload, presigned GET for 60 seconds for download, so function body size limits do not apply to documents.
4. Short-lived access: upload URLs expire in a small window (for example 5 minutes); download URLs expire in 60 seconds.
5. Untrusted uploads: validate MIME and size before signing and again on completion, inspect magic bytes where possible, and serve downloads with `Content-Disposition: attachment` from the storage origin.
6. Share links are capability tokens: high entropy, stored hashed, expiring, limited, revocable, never logged, and never placed in server-visible URL paths or realtime payloads.

## 2. Cloudflare R2 setup

1. Create an R2 bucket named e.g. `opdflow-documents` in an appropriate location hint. Keep public access **disabled**. Do not attach a public custom domain.
2. Create an R2 API token scoped to that bucket with Object Read & Write (add Delete only if lifecycle cleanup needs it). Store the Access Key ID and Secret Access Key as server-side environment variables.
3. Set CORS on the bucket so the browser can PUT the presigned upload and fetch a presigned GET/HEAD if required. Restrict allowed origins to the app origins (production and preview/local as needed), methods `PUT`, `GET`, `HEAD`, allowed headers `Content-Type`, and expose required headers. Do not use `*` in production.

Example CORS policy (replace origins):

```json
[
  {
    "AllowedOrigins": ["https://app.example.com"],
    "AllowedMethods": ["PUT", "GET", "HEAD"],
    "AllowedHeaders": ["Content-Type"],
    "ExposeHeaders": ["ETag", "Content-Length"],
    "MaxAgeSeconds": 3600
  }
]
```

4. Optional lifecycle rules (documented, not relied on for correctness): abort incomplete multipart uploads after 1–7 days. Do not auto-delete documents without a documented retention decision.

### Environment variables

| Variable | Purpose |
|---|---|
| `STORAGE_DRIVER` | `local` (development) or `r2` (deployed) |
| `R2_ACCOUNT_ID` | Cloudflare account ID |
| `R2_ACCESS_KEY_ID` | R2 API token access key (server only) |
| `R2_SECRET_ACCESS_KEY` | R2 API token secret (server only) |
| `R2_BUCKET` | Bucket name |
| `R2_ENDPOINT` | S3-compatible endpoint, typically `https://<account-id>.r2.cloudflarestorage.com` |
| `R2_PUBLIC_ENDPOINT` | Optional browser-facing signing endpoint if different from internal endpoint |
| `UPLOAD_MAX_BYTES` | Maximum upload size (default 10 MB; documented in UI) |
| `UPLOAD_ALLOWED_MIME` | Allowlist, e.g. `application/pdf,image/jpeg,image/png,image/webp` |

No R2 variable is prefixed with `VITE_`; presigned URLs are produced by the API.

## 3. Storage adapter interface

`server/lib/storage/` exports two implementations of one interface:

```js
// createUploadUrl({ key, mimeType, sizeBytes, expiresInSeconds }) -> { url, method, headers, expiresAt }
// createDownloadUrl({ key, expiresInSeconds, downloadName, mimeType }) -> { url, expiresAt }
// headObject({ key }) -> { size, contentType, etag } | null
// getObjectBytes({ key, maxBytes }) -> Buffer (for server-side magic-byte check or local adapter)
// deleteObject({ key }) -> void (maintenance only; not exposed as a user route in MVP)
```

- **R2 adapter** uses an S3-compatible client (`@aws-sdk/client-s3` and presigner) with `forcePathStyle` as required by R2. Presigned PUT binds `Content-Type` and `Content-Length` where supported by the SDK (`PutObjectCommand` with `ContentType`, `ContentLength` and matching signed headers). GET signs `ResponseContentDisposition` and `ResponseContentType` so the browser downloads safely. Signing uses the internal endpoint unless a browser-facing endpoint is configured.
- **Local adapter** stores files under `LOCAL_STORAGE_DIR` (gitignored) and issues app-local signed URLs for use in development only. Tokens are AES-256-GCM sealed with a key derived from `BETTER_AUTH_SECRET`, carry kind/key/MIME/expiry (never the raw key in the URL), and expire with the same 5-minute upload / 60-second download TTLs. The dev routes resolve keys safely within the storage root, reject path traversal and symlinks (`lstat` per segment plus `realpath` containment), derive download content type from the validated extension, send `Content-Disposition: attachment` and `Cache-Control: no-store`, and are not mounted in production. `STORAGE_DRIVER=local` fails startup when `NODE_ENV=production`. The upload dev route accepts raw bytes before the JSON body parser and is origin-checked; the local upload special-case accepts a JSON Content-Type only for the dev route. Both implementations landed in Phase 4 (`server/lib/storage/`) for the clinic logo flow and are reused by the Phase 8 document upload/complete/download/share endpoints.

## 4. Key design

```
clinics/{clinicId}/documents/{documentId}/{randomUUID}.{ext}
```

- `clinicId` and `documentId` are UUIDs; the trailing random UUID is generated server-side. The key is stored in `documents.storage_key` and is never sent to clients, logs, realtime payloads, or analytics.
- Extension is derived from the validated MIME type (`pdf`, `jpg`, `png`, `webp`), not from the uploaded filename.
- Clinic logos use a separate key prefix `clinics/{clinicId}/branding/logo/{randomUUID}.{ext}` with stricter size limits (≤ 512 KB) and image-only MIME types (PNG/JPEG/WebP). The logo flow is implemented in Phase 4: `POST /api/clinic/logo` returns `{ uploadId, uploadUrl, method, headers, expiresAt, maxBytes }`; the client PUTs the bytes directly; `POST /api/clinic/logo/complete` verifies HEAD metadata and magic bytes, replaces `clinic.logoKey`, deletes the previous object, and audits `clinic.logo_updated`. `GET /api/clinic` returns a freshly signed `logoUrl` + `logoExpiresAt`; storage keys are never sent to clients, logs, or realtime payloads.

## 5. Upload flow (Phase 8 implemented)

1. Client selects a file and sends metadata to `POST /api/documents/uploads`: `patientId`, optional `consultationId`/`labOrderId`, `kind` (`LAB_REPORT | REFERRAL | PRESCRIPTION_SCAN | CONSENT | IDENTITY | OTHER`), `title` (optional, <=200; stored for display only, never used in keys), declared `mimeType`, `sizeBytes`, and optional `checksumSha256`. The route is rate limited to 30/hour per user per clinic.
2. Server authenticates, checks the `documents.upload` capability, role-specific upload kinds (CA/DR/RN all kinds; receptionist only `CONSENT`/`IDENTITY`; lab technician only `LAB_REPORT` or a `labOrderId`-linked document), doctor panel patient access, patient/consultation/lab-order ownership in the active clinic (`PATIENT_MISMATCH` 422 on mismatched links), MIME allowlist, `UPLOAD_MAX_BYTES`, and rate limit. It creates a `PENDING` `documents` row with an opaque storage key, audits `document.upload_initiated`, and returns `201` `{ documentId, uploadUrl, method: 'PUT', headers, expiresAt, maxBytes }`.
3. Browser uploads the file directly to storage with the exact method and headers. On expiry or failure it can call `POST /api/documents/:id/upload-url` (60/hour; PENDING status and uploader or clinic admin only; else 403/409 `DOCUMENT_NOT_PENDING`) to receive a fresh signed URL.
4. Browser calls `POST /api/documents/:id/complete` (optional body `{ checksumSha256 }`, 120/hour). Server:
   - verifies clinic/role/patient access and document status; `READY` is idempotent and returns the existing document, `QUARANTINED` returns 409 `DOCUMENT_QUARANTINED`, and a missing object returns 404 `UPLOAD_NOT_FOUND`,
   - performs `HEAD` on the object and checks size (against the declared size and max limit) and content type,
   - reads the stored bytes (bounded by `UPLOAD_MAX_BYTES`) and verifies magic numbers for PDF (`%PDF-`), JPEG (`FF D8 FF`), PNG (8-byte signature), and WebP (`RIFF....WEBP`); a mismatch quarantines the document and returns 422 `FILE_CONTENT_MISMATCH`,
   - computes SHA-256 of the bytes and compares it with the declared or completion checksum; a mismatch quarantines and returns 422 `CHECKSUM_MISMATCH`,
   - on success marks `READY`, stores the computed checksum/size, audits `document.completed`, emits `document.updated` (data `{ kind, status }`, no title/keys), and returns `{ document }`; concurrent state change returns 409 `DOCUMENT_STATE_CHANGED`,
   - quarantine marks `QUARANTINED`, audits `document.quarantined`, emits `document.updated`, and refuses download.
5. Stale `PENDING` uploads are cleaned by the manual maintenance script (`npm run maintenance:cleanup`; library `server/lib/maintenance-cleanup.js`), not a cron/HTTP route. Defaults: 24-hour window, `batchSize` 100 (max 500), `maxBatches` 20 (max 1000); `--dry-run` counts candidates without mutating data, storage, audit, or realtime. Each batch transaction selects stale `PENDING` rows with `FOR UPDATE SKIP LOCKED` ordered by `created_at ASC`, deletes the stored object through the storage adapter (local ENOENT is treated as already gone; R2 delete is idempotent), marks the row `DELETED`, writes audit `document.pending_cleaned` (`actorUserId: null`, metadata `{ kind }` only), and enqueues/publishes an allowlisted `document.updated` event (`data: { kind, status }`, no title/key/patient data). A storage failure aborts the whole batch transaction, leaving rows `PENDING` for a later run. Summary reports `{ cutoff, candidates, deleted, batches, limitReached }` per table; `limitReached` is true when `maxBatches` was reached after a full batch. No storage keys or signed URLs are persisted or returned in list responses.

A user can list documents (`GET /api/documents?patientId=&consultationId=&labOrderId=&kind=&status=&limit=`; limit 1–100 default 50; `DELETED` excluded unless requested by status) with metadata and patient summary only, view `GET /api/documents/:id`, download via `GET /api/documents/:id/download-url`, soft-delete via `DELETE /api/documents/:id` (CA, doctor, or uploader; 204; audits `document.deleted` and emits `document.updated`), or manage shares. Role shaping: receptionists see only `CONSENT`/`IDENTITY`; lab technicians only `LAB_REPORT` or `labOrderId`-linked documents; doctors only panel patients.

## 6. Download flow and safe rendering

- `GET /api/documents/:id/download-url` (60/minute per user per clinic): requires authentication, clinic/role/patient authorization, and document status `READY` (PENDING/QUARANTINED/DELETED return 409 `DOCUMENT_NOT_READY` or 404). Returns `{ url, expiresAt }` for 60 seconds; the URL serves the object with `Content-Disposition: attachment` and the validated MIME type. No caching of signed URLs; no logging of full URLs (query signatures are secrets).
- In-app viewer (`DocumentViewerDialog`): fetches the signed download URL, fetches the bytes (`fetch(url)`), builds a `Blob` with the document's validated MIME type, and previews through a local `URL.createObjectURL` blob URL — PDFs in an `<iframe>`, JPEG/PNG/WebP in an `<img>`. No PDF.js dependency is added and the app origin never renders remote HTML/SVG/JS content. The blob URL is revoked when replaced or on unmount. Client-side `triggerBlobDownload` handles explicit downloads (including share-page downloads) from the fetched blob.
- If an object fails validation after being marked ready (for example later detected mismatch), mark `QUARANTINED` and refuse further download URLs; record audit.
- HTML/SVG/JS files are not in the upload allowlist. Office documents are not accepted in the MVP.

## 7. Sharing (Phase 8 implemented)

- `POST /api/documents/:id/shares` requires the `documents.share` capability (CLINIC_ADMIN or DOCTOR), a `READY` document (`DOCUMENT_NOT_READY` 409 otherwise), and is rate limited to 60/hour per user per clinic. Body: `expiresInHours` 1–168 (default 24), `maxAccesses` 1–50 or `null` (default `null`). Server generates a random 32-byte token (base64url), stores only `sha256(token)` in `document_shares.token_hash`, sets `expires_at`, audits `document.share_created`, and returns `201` `{ share, token, shareUrl }`. The token is returned **once**; serializer shape is `id, documentId, createdById, expiresAt, maxAccesses, accessCount, revokedAt, createdAt, updatedAt` with no token hashes.
- Share URL format: `${APP_ORIGIN}/share#{token}`. The token is in the URL fragment so it is not sent to servers in the request line, not stored in HTTP access logs, and not leaked via `Referer`. The share page reads the fragment in the browser and sends it to the API in a POST body. The page resolves once per visit (`staleTime: Infinity`, no refetch on mount/focus/reconnect, no retry) so StrictMode double-effects and focus changes do not consume extra accesses.
- Resolution: `POST /api/share/resolve` with `{ token }` is rate limited 60/minute per IP and 30/minute per token. Server hashes the token and runs an atomic conditional update that verifies not revoked, not expired, `access_count < max_accesses` (or unlimited), and the document still `READY`; it increments `access_count`, inserts an appended `document_share_accesses` row with timestamp, truncated user agent (<=200), and hashed IP (`BETTER_AUTH_SECRET` HMAC/SHA-256), audits `document.share_accessed`, and returns `{ clinic: { displayName }, document: { title, kind, mimeType, sizeBytes }, share: { expiresAt, maxAccesses, accessCount }, url, expiresAt }` where `url` is a 60-second signed download URL. Every failure returns the same 404 `SHARE_UNAVAILABLE` `"This share link is not available."` to avoid enumeration.
- `GET /api/documents/:id/shares` lists share metadata (`{ shares }`) for CA/DR with document access; `DELETE /api/documents/:id/shares/:shareId` revokes (sets `revoked_at`, idempotent if already revoked, audits `document.share_revoked`, returns `{ share }`).
- Share tokens, signed URLs, and document titles are **never** included in realtime payloads, logs, analytics, or error messages.
- Revocation: existing signed download URLs remain valid only until their 60-second expiry. Access via a share is audited in `document_share_accesses` and `audit_logs` (action `document.share_accessed`).

## 8. Limits and abuse controls

- Allowed MIME types: PDF, JPEG, PNG, WebP (add others only with explicit review). Filename extension is ignored for validation.
- Max size default 10 MiB (`UPLOAD_MAX_BYTES`; client-side mirror `DOCUMENT_MAX_BYTES` = 10 MiB); clinic logo max 512 KB. Requests over limit rejected before signing.
- Rate limits (per user per clinic unless noted): upload init 30/hour, upload re-sign 60/hour, complete 120/hour, download URL 60/minute, share create 60/hour, share resolve 60/minute per IP plus 30/minute per token. Failed magic-byte/checksum checks quarantine the document and count toward abuse monitoring.
- Presigned URL TTLs: upload 5 minutes (`UPLOAD_URL_TTL_SECONDS`), download 60 seconds (`DOWNLOAD_URL_TTL_SECONDS`). URLs are not persisted in the database or returned in list endpoints.
- No user-supplied storage keys in any request. No arbitrary URL fetching.
- Virus scanning is not included in the MVP; this limitation is documented in `docs/COMPLIANCE.md` and `docs/IMPLEMENTATION_STATUS.md`. Untrusted files are downloaded, never rendered as active content from the app origin.

## 9. Local development adapter

- `STORAGE_DRIVER=local`, `LOCAL_STORAGE_DIR=.dev-storage` (gitignored). The API simulates presigned PUT/GET with signed, expiring local URLs handled by dev-only routes (`PUT /api/storage/local/upload?token=...`, `GET /api/storage/local/file?token=...`); the browser still follows the same upload → complete → download/share flow. Tokens are sealed with AES-256-GCM using `BETTER_AUTH_SECRET`, so the raw key never appears in the URL; local routes are not mounted in production and reject traversal/symlinks. Local download URLs are relative to the API origin, so behind the Vite dev/preview proxy the browser fetches them same-origin.
- Seed data may include tiny synthetic sample documents generated locally; they are clearly labelled demo and contain no real patient information.
- Tests use the local adapter with a temporary directory; `tests/setup.js` configures `.tmp/storage-test` and `STORAGE_DRIVER=local`. `tests/integration/clinic-settings.test.js` covers the logo upload/complete/download/replace flow and magic-byte validation; `tests/integration/documents.test.js` covers document upload/complete/quarantine/download/delete, role-shaped lists, share create/resolve/revoke, and download rate limits. E2E runs use `.tmp/e2e-storage`, cleared by `tests/e2e/start-api.js`.

## 10. Testing checklist

- [x] Upload signing requires auth, role, clinic, patient scope; rejects disallowed MIME/size/orphan patient (integration `documents.test.js`).
- [x] Complete verifies object existence, size, content type, magic bytes, and checksum; quarantines mismatches; is idempotent for READY and conflict-safe.
- [x] Download URL requires READY status plus authorization; rate limited.
- [x] Share token is stored only as a hash; raw token never appears in database/logs; expired/revoked/exhausted/unknown tokens fail uniformly; resolution is atomic against `max_accesses`; access log is appended-only.
- [x] Keys contain no names or raw filenames; no storage key or title appears in realtime payload snapshots.
- [x] Local adapter blocks path traversal and is refused in production mode.
- [x] Maintenance cleanup (`tests/integration/maintenance-cleanup.test.js`, 5 tests): dry-run no mutations; stale `PENDING` document + object deletion with privacy-safe audit/realtime; storage-failure rollback and retry; `SKIP LOCKED` concurrency skip; bounded `batchSize`/`maxBatches` with `limitReached`. CLI/schema parsing in `tests/unit/maintenance-cleanup.test.js` (4 tests).
- [ ] R2 bucket/CORS/credentials verification remains pending (owner/external); local adapter used for all local gates.
