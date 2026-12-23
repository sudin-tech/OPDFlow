import { assertClinicContext, assertPlatformAdmin } from '../lib/auth-context.js';
import { unauthenticated } from '../lib/errors.js';
import { allowedRolesFor, isPlatformCapability } from '../lib/rbac.js';

/**
 * Require an authenticated, active clinic context. Must be composed after
 * requireAuth. Sets `req.tenant` to { userId, clinicId, role, doctorId }.
 */
export function requireClinicContext(allowedRoles = null) {
  return (req, _res, next) => {
    try {
      if (!req.auth) throw unauthenticated();
      req.tenant = assertClinicContext(req.auth, allowedRoles);
      next();
    } catch (error) {
      next(error);
    }
  };
}

/** Require platform SUPER_ADMIN access. Sets `req.platform`. */
export function requirePlatformAdmin(req, _res, next) {
  try {
    if (!req.auth) throw unauthenticated();
    req.platform = assertPlatformAdmin(req.auth);
    next();
  } catch (error) {
    next(error);
  }
}

/**
 * Require a capability from the documented RBAC matrix.
 *
 * Platform capabilities check the platform role and never resolve into clinic
 * data access. Clinic capabilities require an active membership in an ACTIVE
 * clinic with an allowed role and set `req.tenant` for the route handler.
 */
export function requirePermission(capability) {
  const allowedRoles = allowedRolesFor(capability);
  if (!allowedRoles) {
    throw new Error(`Unknown RBAC capability: ${capability}`);
  }
  return (req, _res, next) => {
    try {
      if (!req.auth) throw unauthenticated();
      if (isPlatformCapability(capability)) {
        req.platform = assertPlatformAdmin(req.auth);
      } else {
        req.tenant = assertClinicContext(req.auth, allowedRoles);
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}
