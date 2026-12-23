import { AppError, forbidden } from '../lib/errors.js';
import { isAllowedOrigin } from '../lib/origins.js';

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const JSON_BODY_METHODS = new Set(['POST', 'PUT', 'PATCH']);

function resolveRequestOrigin(req) {
  if (req.headers.origin) return req.headers.origin;
  const referer = req.headers.referer;
  if (!referer) return null;
  try {
    return new URL(referer).origin;
  } catch {
    return null;
  }
}

/**
 * Reject cross-origin API requests and enforce JSON bodies for unsafe methods.
 * Applied to every `/api` route before Better Auth and the JSON parser;
 * Better Auth routes get origin enforcement here plus their own CSRF checks.
 */
export function originGuard(env) {
  return (req, res, next) => {
    const requestOrigin = req.headers.origin;
    if (requestOrigin && !isAllowedOrigin(requestOrigin, env)) {
      return next(forbidden('ORIGIN_NOT_ALLOWED', 'This origin is not allowed.'));
    }
    if (!UNSAFE_METHODS.has(req.method)) return next();

    const origin = resolveRequestOrigin(req);
    if (!origin || !isAllowedOrigin(origin, env)) {
      return next(
        forbidden('ORIGIN_NOT_ALLOWED', 'This request must come from the OPDFlow app.'),
      );
    }
    if (JSON_BODY_METHODS.has(req.method)) {
      // Better Auth parses its own request bodies; only the origin is enforced here.
      const fullPath = `${req.baseUrl || ''}${req.path}`;
      if (fullPath.startsWith('/api/auth/')) return next();
      // Local storage is a stand-in for R2 presigned PUTs, which send the file's
      // own MIME type. Origin/referer validation above still applies.
      if (
        fullPath === '/api/storage/local/upload' &&
        env.STORAGE_DRIVER === 'local' &&
        env.NODE_ENV !== 'production'
      ) {
        return next();
      }
      const contentType = String(req.headers['content-type'] || '').toLowerCase();
      if (!contentType.startsWith('application/json')) {
        return next(
          new AppError(
            415,
            'UNSUPPORTED_MEDIA_TYPE',
            'Send JSON with Content-Type: application/json.',
          ),
        );
      }
    }
    next();
  };
}
