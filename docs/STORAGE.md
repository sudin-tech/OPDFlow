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
- **Local adapter** stores files under `LOCAL_STORAGE_DIR` (gitignored) and issues app-local signed URLs for use in development only. Tokens are AES-256-GCM sealed with a key derived from `BETTER_AUTH_SECRET`, carry kind/key/MIME/expiry (never the raw key in the URL), and expire with the same 5-minute upload / 60-second download TTLs. The dev routes resolve keys safely within the storage root, reject path traversal and symlinks (`lstat` per segment plus `realpath` containment), derive download content type from the validated extension, send `Content-Disposition: attachment` and `Cache-Control: no-store`, and are not mounted in production. `STORAGE_DRIVER=local` fails startup when `NODE_ENV=production`. The upload dev route accepts raw bytes before the JSON body parser and is origin-checked; the local upload special-case accepts a JSON Content-Type only for the dev route. Both implementations land in Phase 4 (`server/lib/storage/`), covering the clinic logo flow; document upload/share endpoints remain Phase 8.

## 4. Key design

```
clinics/{clinicId}/documents/{documentId}/{randomUUID}.{ext}
```

- `clinicId` and `documentId` are UUIDs; the trailing random UUID is generated server-side. The key is stored in `documents.storage_key` and is never sent to clients, logs, realtime payloads, or analytics.
- Extension is derived from the validated MIME type (`pdf`, `jpg`, `png`, `webp`), not from the uploaded filename.
- Clinic logos use a separate key prefix `clinics/{clinicId}/branding/logo/{randomUUID}.{ext}` with stricter size limits (≤ 512 KB) and image-only MIME types (PNG/JPEG/WebP). The logo flow is implemented in Phase 4: `POST /api/clinic/logo` returns `{ uploadId, uploadUrl, method, headers, expiresAt, maxBytes }`; the client PUTs the bytes directly; `POST /api/clinic/logo/complete` verifies HEAD metadata and magic bytes, replaces `clinic.logoKey`, deletes the previous object, and audits `clinic.logo_updated`. `GET /api/clinic` returns a freshly signed `logoUrl` + `logoExpiresAt`; storage keys are never sent to clients, logs, or realtime payloads.

## 5. Upload flow

1. Client selects a file and sends metadata to `POST /api/documents/uploads`: patient ID, optional consultation/lab ID, kind, original filename (stored for display only; never used in keys), declared MIME type, size in bytes, SHA-256 if computed in browser.
2. Server authenticates, checks clinic membership, role permission, patient belongs to active clinic, MIME is in the allowlist, size is within `UPLOAD_MAX_BYTES`, and rate limits. It creates a `PENDING` `documents` row with opaque storage key and returns `{ documentId, uploadUrl, method: 'PUT', headers, expiresAt, maxBytes }`.
3. Browser uploads the file directly to R2 with the exact method and headers, showing progress. On failure it can request a fresh upload URL for the same pending document (bounded attempts).
4. Browser calls `POST /api/documents/:id/complete`. Server:
   - verifies the document belongs to the caller's clinic and is still `PENDING`,
   - performs `HEAD` on the object and checks size and content type against the declared values,
   - reads the first bytes (via range GET) and verifies magic numbers for PDF (`%PDF-`), JPEG, PNG, and WebP; rejects mismatches,
   - marks `READY` (or `QUARANTINED` and refuses download) and records an audit log and document event,
   - never accepts client-declared MIME as the only check.
5. Pending documents older than a short window (for example 24 hours) may be marked failed/cleaned opportunistically in maintenance; no cron in MVP.

A user can list documents (`GET /api/documents?patientId=...`) with metadata only (no storage key), view status, download via `GET /api/documents/:id/download-url` (returns a 60-second signed URL, not the file), or create a share.

## 6. Download flow and safe rendering

- `GET /api/documents/:id/download-url`: requires authentication, clinic/role/patient authorization, and document status `READY`. Returns `{ url, expiresAt }` for 60 seconds; the URL serves the object with `Content-Disposition: attachment` and the validated MIME type. No caching of signed URLs; no logging of full URLs (query signatures are secrets).
- The web app does not embed raw PDFs from the app origin without sandboxing. Use PDF.js to render pages to canvas inside the app when an in-app viewer is needed; images are displayed in an `<img>` from the short-lived signed URL. HTML/SVG/JS files are not in the upload allowlist. Office documents are not accepted in the MVP.
- If an object fails validation after being marked ready (for example later detected mismatch), mark `QUARANTINED` and refuse further download URLs; record audit.

## 7. Sharing

- `POST /api/documents/:id/shares` creates a share: body includes `expiresInHours` (bounded, e.g. 1–168), optional `maxAccesses` (bounded, e.g. 1–50). Server generates a random 32-byte token (base64url), stores only `sha256(token)` in `document_shares.token_hash`, sets `expires_at`, and returns the token **once** with the share URL.
- Share URL format: `https://{origin}/share#{token}`. The token is in the URL fragment so it is not sent to servers in the request line, not stored in HTTP access logs, and not leaked via `Referer`. The share page reads the fragment in the browser and sends it to the API in a POST body.
- Resolution: `POST /api/share/resolve` with `{ token }`. Server hashes the token, looks up the share, and atomically verifies not revoked, not expired, and `access_count < max_accesses` (or unlimited if null); increments `access_count`; appends `document_share_accesses` with timestamp, truncated user agent, and hashed IP if collected; returns document metadata (clinic display name, document title/kind, size, expiry) and a 60-second signed download URL. Rate limit per IP and per token. Responses are uniform for invalid/expired/revoked tokens to avoid enumeration.
- Share tokens, signed URLs, and document titles are **never** included in realtime payloads, logs, analytics, or error messages.
- Revocation: `DELETE /api/documents/:id/shares/:shareId` sets `revoked_at`; existing signed download URLs remain valid only until their 60-second expiry. Creating/revoking a share is audited. Access via a share is audited in `document_share_accesses` and `audit_logs` (action `document.share_accessed`).

## 8. Limits and abuse controls

- Allowed MIME types: PDF, JPEG, PNG, WebP (add others only with explicit review). Filename extension is ignored for validation.
- Max size default 10 MB per document; clinic logo max 512 KB. Requests over limit rejected before signing.
- Rate limits: upload signing per user/clinic, share creation per user, share resolution per IP/token, download URL issuance per user. Failed magic-byte checks count toward abuse monitoring.
- Presigned URL TTLs: upload 5 minutes, download 60 seconds. URLs are not persisted in the database or returned in list endpoints.
- No user-supplied storage keys in any request. No arbitrary URL fetching.
- Virus scanning is not included in the MVP; this limitation is documented in `docs/COMPLIANCE.md` and `docs/IMPLEMENTATION_STATUS.md`. Untrusted files are downloaded, never rendered as active content from the app origin.

## 9. Local development adapter

- `STORAGE_DRIVER=local`, `LOCAL_STORAGE_DIR=.dev-storage` (gitignored). The API simulates presigned PUT/GET with signed, expiring local URLs handled by dev-only routes (`PUT /api/storage/local/upload?token=...`, `GET /api/storage/local/file?token=...`); the browser still follows the same upload → complete → download/share flow. Tokens are sealed with AES-256-GCM using `BETTER_AUTH_SECRET`, so the raw key never appears in the URL; local routes are not mounted in production and reject traversal/symlinks.
- Seed data may include tiny synthetic sample documents generated locally; they are clearly labelled demo and contain no real patient information.
- Tests use the local adapter with a temporary directory; `tests/setup.js` configures `.tmp/storage-test` and `STORAGE_DRIVER=local`. `tests/integration/clinic-settings.test.js` covers the logo upload/complete/download/replace flow and magic-byte validation.

## 10. Testing checklist

- Upload signing requires auth, role, clinic, patient scope; rejects disallowed MIME/size/orphan patient.
- Complete verifies object existence, size, content type, and magic bytes; quarantines mismatches; is idempotent/conflict-safe.
- Download URL expires in 60 seconds (fake timers) and requires READY status plus authorization.
- Share token is stored only as a hash; raw token never appears in database/logs; expired/revoked/exhausted/unknown tokens fail uniformly; concurrent resolution does not exceed `max_accesses`; access log is appended-only.
- Keys contain no names or raw filenames; no storage key or title appears in realtime payload snapshots.
- Local adapter blocks path traversal and is refused in production mode.
