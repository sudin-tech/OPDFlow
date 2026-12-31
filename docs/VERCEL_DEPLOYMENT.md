# Vercel Deployment

## 1. Topology

- **Static SPA:** Vite builds `dist/`; Vercel serves it with SPA fallback to `index.html` for non-API routes.
- **One API function:** `api/[...path].js` exports the Express app assembled in `server/app.js`. Vercel's filesystem routing sends `/api/*` to that function; no second function or long-running server is deployed.
- **No cron/worker:** OPDFlow does not use Vercel Cron or background workers. Realtime publish happens after commit in the API function; recovery uses the admin drain endpoint.

Current `vercel.json` (hosted function execution still pending G4 verification; `headers` shown abbreviated — it mirrors `config/shell-security-headers.js` for every source in `SHELL_ROUTE_SOURCES`):

```json
{
  "buildCommand": "npm run build:vercel",
  "outputDirectory": "dist",
  "framework": "vite",
  "functions": {
    "api/[...path].js": {
      "runtime": "nodejs24.x",
      "memory": 1024,
      "maxDuration": 30,
      "includeFiles": "certs/**"
    }
  },
  "rewrites": [
    { "source": "/(.*)", "destination": "/index.html" }
  ],
  "headers": [
    {
      "source": "/",
      "headers": [
        { "key": "Content-Security-Policy", "value": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob: https:; frame-src 'self' blob:; connect-src 'self' https://*.supabase.co wss://*.supabase.co http://127.0.0.1:54321 ws://127.0.0.1:54321 https://*.r2.cloudflarestorage.com; worker-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'" },
        { "key": "X-Content-Type-Options", "value": "nosniff" },
        { "key": "X-Frame-Options", "value": "DENY" },
        { "key": "Referrer-Policy", "value": "no-referrer" },
        { "key": "Permissions-Policy", "value": "camera=(), microphone=(), geolocation=()" },
        { "key": "Cross-Origin-Opener-Policy", "value": "same-origin" },
        { "key": "Cross-Origin-Resource-Policy", "value": "same-origin" },
        { "key": "Strict-Transport-Security", "value": "max-age=31536000; includeSubDomains" }
      ]
    }
  ]
}
```

Vercel serves existing static files and functions in `/api` before applying rewrites, so `/api/*` reaches the function and other paths fall back to `index.html`. Shell `headers` are attached only to the explicit SPA route sources (`/`, `/index.html`, `/login`, `/accept-invitation`, `/forgot-password`, `/reset-password`, `/share`, `/app`, `/app/(.*)`, `/platform`, `/platform/(.*)`, `/display/(.*)`) so `/api/*` keeps the API CSP (`default-src 'none'`) and `Cache-Control: no-store`; `tests/unit/shell-security-headers.test.js` and `tests/integration/vercel-entry.test.js` assert parity. `maxDuration`, memory, and the Node runtime should be re-checked against the verified Vercel plan/runtime when G4 is run; do not raise limits blindly because the publisher budget is bounded.

## 2. Project setup

1. Import the GitHub repository into Vercel.
2. Framework preset: Vite (or Other with explicit build command/output).
3. Node.js version: match local development (Node 24.x preferred; verify Vercel currently supports it, otherwise pin the highest supported LTS and record the difference).
4. Install command: `npm ci` (or `npm install` if no lockfile yet during early setup).
5. Build command: runs Prisma Client generation and then Vite build (planned `npm run build:vercel`, for example `prisma generate && vite build`). Ensure Prisma Client generation does not require `DIRECT_URL` at build time beyond config validation; runtime env is injected by Vercel.
6. Output directory: `dist`.

### Prisma on Vercel

- Runtime Prisma connects through `DATABASE_URL` (Supabase transaction pooler).
- Ensure the Prisma Client is generated during build and bundled correctly with the function (G4 verifies this). If the runtime cannot locate the query engine, add the correct `binaryTargets` for Vercel's Linux runtime or use the supported driver adapter configuration for the pinned Prisma version. Record the resolution in `docs/DECISIONS.md`.
- Do not run migrations during the Vercel build. Apply migrations explicitly with `DIRECT_URL` in a controlled step before/after deploying compatible code (expand-and-contract migration pattern so old and new function versions can coexist).

## 3. Environment variables

Set variables in Vercel Project Settings → Environment Variables for Production and Preview as appropriate. Local values stay in `.env`.

| Variable | Client-exposed? | Notes |
|---|---|---|
| `VITE_SUPABASE_URL` | Yes | Project URL |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Yes | Publishable key only |
| `DATABASE_URL` | No | Pooler URL; runtime |
| `DIRECT_URL` | No | Migrations only; usually not needed by the deployed function, keep out of client |
| `SUPABASE_SECRET_KEY` | No | Server-only Broadcast REST key |
| `SUPABASE_JWT_SECRET` | No | HMAC signing secret for Realtime tokens |
| `BETTER_AUTH_SECRET` | No | Session signing/encryption secret; >= 32 random bytes |
| `BETTER_AUTH_URL` | No | Public app origin, e.g. `https://opdflow.example` |
| `APP_ORIGIN` | No | Public app origin used in CORS/Origin checks |
| `STORAGE_DRIVER` | No | `r2` in deployed environments |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `R2_ENDPOINT` | No | Cloudflare R2 credentials |
| `EMAIL_DRIVER` | No | `outbox` in development; production email not implemented in MVP |

Only `VITE_`-prefixed values are embedded into the client bundle. **Never** prefix server secrets with `VITE_`. After changing any `VITE_` variable, redeploy because Vite inlines them at build time. Rotate secrets immediately if accidentally exposed; revoking and reissuing Supabase keys is done in the Supabase dashboard.

## 4. Headers and security

- **API responses** (`server/middleware/security-headers.js`): `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`, CSP `default-src 'none'; frame-ancestors 'none'`, `Cache-Control: no-store` on `/api`, and HSTS only when `NODE_ENV === 'production'`.
- **Browser shell** (`config/shell-security-headers.js`): production CSP `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob: https:; frame-src 'self' blob:; connect-src 'self' https://*.supabase.co wss://*.supabase.co http://127.0.0.1:54321 ws://127.0.0.1:54321 https://*.r2.cloudflarestorage.com; worker-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`, plus `nosniff`, frame denial, `Referrer-Policy: no-referrer`, minimal `Permissions-Policy`, COOP/CORP. `style-src 'unsafe-inline'` is required for Radix/toast/motion inline styles; `img-src`/`frame-src` allow `blob:` for the document viewer. Dev adds `'unsafe-inline'` to `script-src` and `ws://127.0.0.1:5173` to `connect-src` for Vite; preview stays strict. `vercel.json` mirrors these headers plus `Strict-Transport-Security: max-age=31536000; includeSubDomains` on explicit SPA route sources only (no `/api/*` overlap).
- `.env` is never committed; Vercel preview deployments must use a non-production Supabase project or clearly separate preview configuration if one exists. Never point preview deployments at production patient data without access controls.
- CORS allowlist includes the production origin and localhost development origin only; no wildcard with credentials.
- Client bundle secrecy: run `npm run check:client-bundle` against the built `dist`; only `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` are public. Never prefix any server secret with `VITE_`. See `docs/SECURITY.md` §9/§11/§12.

## 5. Domain and HTTPS

- Vercel provides HTTPS by default for `*.vercel.app`; custom domains get managed certificates.
- `BETTER_AUTH_URL` and `APP_ORIGIN` must match the deployed origin exactly. Secure cookies require HTTPS (Vercel enforces it; localhost is exempted for development only).
- Waiting-room display URLs use the clinic slug on the deployed origin; displays should run over HTTPS.

## 6. Deploy checklist

- [ ] `npm ci`, lint, unit/integration tests, build, `npm run check:client-bundle`, and `npm run test:e2e` pass locally/CI.
- [ ] Database migrations applied to the target Supabase project with `DIRECT_URL` before deploying code that requires them.
- [ ] Required environment variables set for the target environment; no secret in `VITE_*`; confirm `npm audit` reports 0 vulnerabilities (current overrides: `mysql2@3.27.0`, `effect@3.22.6`; see `docs/SECURITY.md` §12).
- [ ] Deploy preview/production; confirm `/api/health` responds and a Prisma-backed read works (G4).
- [ ] Check response headers on a shell route (`/`, `/login`, `/app`) and an API route: shell CSP/headers + HSTS from `vercel.json`, API CSP `default-src 'none'` + `Cache-Control: no-store`, and no CSP violations in the browser console.
- [ ] Run a real smoke flow: sign in, switch clinic, check in, realtime update in a second browser, document upload, logout.
- [ ] Check function logs for errors; confirm no secrets or PHI in logs.
- [ ] Verify realtime gates G1/G2 were passed for the target Supabase project and recorded in `docs/IMPLEMENTATION_STATUS.md`.

## 7. Plan limits and commercial note

Verify current Vercel Hobby/Pro limits before relying on them. Known practical constraints for this design (confirm current values):

- Hobby plans have a per-deployment function count cap and non-commercial use terms; commercial launch requires an appropriate plan.
- Serverless request/response body limit is around 4.5 MB on Hobby — direct-to-R2 uploads avoid sending documents through the function.
- Functions have a maximum duration; the publisher timeout and retry budget must fit within it and handlers must keep other work fast.

Do not place exact numeric limits in marketing copy without verification. If a limit blocks a core flow, stop and report rather than silently changing architecture.

## 8. Rollback

- Vercel keeps previous deployments; promote a previous build if needed.
- Database migrations follow expand-and-contract: add new nullable columns/tables first, deploy code that tolerates both, backfill, then remove old structures in a later release. Avoid destructive migrations that break rollback.
- Realtime event rows and contracts are additive; changing envelope version or event types requires coordinated client/server deployment and snapshot test updates.
