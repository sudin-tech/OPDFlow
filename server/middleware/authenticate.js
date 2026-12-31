import { fromNodeHeaders } from 'better-auth/node';
import { auth } from '../lib/auth.js';
import { loadUserAuthState } from '../lib/auth-context.js';
import { unauthenticated } from '../lib/errors.js';
import { logger } from '../lib/logger.js';

/** Resolve the Better Auth session and full application auth state. */
export async function resolveRequestAuth(req) {
  const sessionData = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
  if (!sessionData?.session || !sessionData?.user) return null;
  const state = await loadUserAuthState(sessionData.user.id, sessionData.session);
  if (!state) return null;
  return state;
}

export async function requireAuth(req, _res, next) {
  try {
    const state = await resolveRequestAuth(req);
    if (!state) throw unauthenticated();
    req.auth = state;
    next();
  } catch (error) {
    next(error);
  }
}
requireAuth.rbac = { kind: 'auth' };

/** Log unexpected auth failures without leaking cookies or tokens. */
export function logAuthFailure(requestId, error) {
  logger.warn(
    { requestId, event: 'auth.resolve_failed', errorName: error?.name || 'Error' },
    'Failed to resolve session',
  );
}
