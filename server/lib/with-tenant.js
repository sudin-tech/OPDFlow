import { prisma } from './prisma.js';
import { isUuid, CLINIC_ROLES } from './realtime-token.js';

/**
 * Build the local JWT claims set for a tenant transaction.
 * Platform context uses app_role SUPER_ADMIN with clinic_id null.
 */
export function buildTenantClaims({ userId, clinicId = null, role, doctorId = null, platform = false }) {
  if (!isUuid(userId)) throw new Error('withTenant requires a UUID userId');
  if (platform) {
    if (role !== 'SUPER_ADMIN') throw new Error('Platform context requires SUPER_ADMIN role');
    return {
      sub: userId,
      role: 'authenticated',
      aud: 'authenticated',
      clinic_id: null,
      app_role: 'SUPER_ADMIN',
    };
  }
  if (!isUuid(clinicId)) throw new Error('withTenant requires a UUID clinicId');
  if (!CLINIC_ROLES.includes(role)) throw new Error(`Invalid clinic role: ${String(role)}`);
  const claims = {
    sub: userId,
    role: 'authenticated',
    aud: 'authenticated',
    clinic_id: clinicId,
    app_role: role,
  };
  if (doctorId) {
    if (role !== 'DOCTOR') throw new Error('doctor_id claims are only valid for DOCTOR');
    if (!isUuid(doctorId)) throw new Error('doctorId must be a UUID');
    claims.doctor_id = doctorId;
  }
  return claims;
}

/**
 * Run a Prisma interactive transaction under the `authenticated` role with
 * transaction-local JWT claims so RLS policies apply.
 *
 * Must be used for tenant-scoped API data access. Never use session-level SET ROLE.
 */
export async function withTenant(context, fn) {
  const claims = buildTenantClaims(context);
  const claimsJson = JSON.stringify(claims);
  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('SET LOCAL ROLE authenticated');
    await tx.$executeRaw`
      SELECT
        set_config('app.api_transaction', 'true', true),
        set_config('request.jwt.claims', ${claimsJson}, true),
        set_config('request.jwt.claim.sub', ${claims.sub}, true),
        set_config('request.jwt.claim.role', 'authenticated', true)
    `;
    return fn(tx, claims);
  });
}
