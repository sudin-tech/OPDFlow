/**
 * Browser-shell security headers shared by the Vite dev/preview servers and
 * mirrored into vercel.json for HTML routes. API routes keep their own strict
 * `default-src 'none'` CSP from server/middleware/security-headers.js.
 *
 * Vercel rewrites every non-API path to index.html; headers only attach to the
 * explicit SPA route sources listed in SHELL_ROUTES so `/api/*` keeps its own
 * CSP and `Cache-Control: no-store` contract.
 */

const SUPABASE_CONNECT = [
  'https://*.supabase.co',
  'wss://*.supabase.co',
  'http://127.0.0.1:54321',
  'ws://127.0.0.1:54321',
];

// Cloudflare R2 S3 endpoint for presigned document/logo uploads and downloads.
const STORAGE_CONNECT = ['https://*.r2.cloudflarestorage.com'];

/**
 * Content-Security-Policy for the React shell.
 * - style-src needs 'unsafe-inline' because Radix primitives, toasts and
 *   motion set inline style attributes; stylesheets are still self-only.
 * - img-src/frame-src allow blob: for the document viewer's revoked object
 *   URLs (PDF in an iframe, images in img) and https: for R2 signed logos.
 * - frame-ancestors 'none' blocks framing the app itself.
 * - Dev only: Vite's React refresh preamble is an inline module script and
 *   HMR uses a websocket to the dev server.
 */
export function shellContentSecurityPolicy({ dev = false } = {}) {
  const scriptSrc = dev ? "script-src 'self' 'unsafe-inline'" : "script-src 'self'";
  const connectSrc = ["'self'", ...SUPABASE_CONNECT, ...STORAGE_CONNECT, ...(dev ? ['ws://127.0.0.1:5173'] : [])];
  return [
    "default-src 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data: blob: https:",
    "frame-src 'self' blob:",
    `connect-src ${connectSrc.join(' ')}`,
    "worker-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

/** Headers applied to every HTML response in all environments. */
export function shellSecurityHeaders({ dev = false } = {}) {
  return Object.freeze({
    'Content-Security-Policy': shellContentSecurityPolicy({ dev }),
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
  });
}

/** HTTPS-only HSTS, mirrored in vercel.json; omitted on local HTTP servers. */
export const SHELL_HSTS = 'max-age=31536000; includeSubDomains';

/** SPA HTML routes and Vercel source patterns that receive shell headers. */
export const SHELL_ROUTE_SOURCES = Object.freeze([
  '/',
  '/index.html',
  '/login',
  '/accept-invitation',
  '/forgot-password',
  '/reset-password',
  '/share',
  '/app',
  '/app/(.*)',
  '/platform',
  '/platform/(.*)',
  '/display/(.*)',
]);
