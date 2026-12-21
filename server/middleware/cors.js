import { isAllowedOrigin } from '../lib/origins.js';

const ALLOWED_METHODS = 'GET,POST,PUT,PATCH,DELETE,OPTIONS';
const ALLOWED_HEADERS = 'Content-Type, Authorization, Idempotency-Key, X-Request-Id';

/**
 * CORS allowlist with credentials. Never `*`. Preflight requests from other
 * origins are refused before any route runs.
 */
export function corsMiddleware(env) {
  return (req, res, next) => {
    const origin = req.headers.origin;
    if (origin) {
      res.vary('Origin');
      if (isAllowedOrigin(origin, env)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        if (req.method === 'OPTIONS') {
          res.setHeader('Access-Control-Allow-Methods', ALLOWED_METHODS);
          res.setHeader('Access-Control-Allow-Headers', ALLOWED_HEADERS);
          res.setHeader('Access-Control-Max-Age', '600');
          return res.status(204).end();
        }
      } else if (req.method === 'OPTIONS') {
        return res.status(403).json({
          error: {
            code: 'ORIGIN_NOT_ALLOWED',
            message: 'This origin is not allowed.',
            requestId: req.requestId,
          },
        });
      }
    }
    next();
  };
}
