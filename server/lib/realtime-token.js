import crypto from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';

export const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const CLINIC_ROLES = ['CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST', 'LAB_TECHNICIAN'];

export function isUuid(value) {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

/**
 * Mint a short-lived Supabase Realtime HS256 JWT for a verified context.
 *
 * @param {object} context
 * @param {string} context.userId UUID
 * @param {string} context.appRole Clinic role or SUPER_ADMIN
 * @param {string|null} context.clinicId UUID in clinic context, null for platform context
 * @param {string|null} [context.doctorId] Doctor profile UUID, only for DOCTOR membership
 * @param {string} secret SUPABASE_JWT_SECRET
 * @param {string|null} [kid] Key ID of the active Supabase signing key (JWT protected header)
 * @param {number} [ttlSeconds] 5-minute TTL by default (max 300)
 * @param {number} [nowSeconds] Test hook for deterministic time
 */
export async function signRealtimeToken(
  { userId, appRole, clinicId = null, doctorId = null },
  { secret, kid = null, ttlSeconds = 300, nowSeconds = Math.floor(Date.now() / 1000), jti = crypto.randomUUID() },
) {
  if (!isUuid(userId)) {
    throw new Error('Realtime token subject must be a UUID');
  }
  if (appRole === 'SUPER_ADMIN') {
    if (clinicId) {
      throw new Error('Platform tokens must not carry a clinic_id');
    }
  } else {
    if (!clinicId) {
      throw new Error('Clinic context is required for clinic roles');
    }
    if (!CLINIC_ROLES.includes(appRole)) {
      throw new Error('Invalid clinic app_role for realtime token');
    }
    if (!isUuid(clinicId)) {
      throw new Error('clinic_id must be a UUID');
    }
  }
  if (doctorId !== null && doctorId !== undefined && !isUuid(doctorId)) {
    throw new Error('doctor_id must be a UUID');
  }
  if (appRole !== 'DOCTOR' && doctorId) {
    throw new Error('doctor_id is only valid for DOCTOR tokens');
  }
  if (!secret || secret.length < 32) {
    throw new Error('Realtime JWT secret is not configured');
  }
  if (kid !== null && kid !== undefined) {
    if (typeof kid !== 'string' || kid.length === 0 || kid.length > 128 || /\s/.test(kid)) {
      throw new Error('Realtime JWT kid is invalid');
    }
  }
  if (!Number.isInteger(ttlSeconds) || ttlSeconds < 1 || ttlSeconds > 300) {
    throw new Error('Realtime token TTL must be between 1 and 300 seconds');
  }

  const claims = {
    role: 'authenticated',
    aud: 'authenticated',
    clinic_id: clinicId ?? null,
    app_role: appRole,
  };
  if (doctorId) claims.doctor_id = doctorId;

  const issuedAt = nowSeconds;
  const expiresAt = issuedAt + ttlSeconds;
  const protectedHeader = { alg: 'HS256', typ: 'JWT' };
  if (kid) protectedHeader.kid = kid;
  const token = await new SignJWT(claims)
    .setProtectedHeader(protectedHeader)
    .setSubject(userId)
    .setIssuedAt(issuedAt)
    .setExpirationTime(expiresAt)
    .setJti(jti)
    .sign(new TextEncoder().encode(secret));

  return {
    token,
    expiresAt: new Date(expiresAt * 1000).toISOString(),
    clinicId: clinicId ?? null,
    role: appRole,
  };
}

/**
 * Verify a Realtime JWT strictly as HS256 with the shared secret.
 * Rejects `none`, algorithm confusion, wrong audience, and malformed claims.
 */
export async function verifyRealtimeToken(token, { secret, nowSeconds } = {}) {
  if (typeof token !== 'string' || token.length === 0 || !secret) {
    return { valid: false, reason: 'invalid_input' };
  }
  try {
    const { payload, protectedHeader } = await jwtVerify(token, new TextEncoder().encode(secret), {
      algorithms: ['HS256'],
      audience: 'authenticated',
      typ: 'JWT',
      ...(nowSeconds !== undefined ? { currentDate: new Date(nowSeconds * 1000) } : {}),
    });
    if (protectedHeader.alg !== 'HS256') return { valid: false, reason: 'bad_algorithm' };
    const currentSeconds = nowSeconds ?? Math.floor(Date.now() / 1000);
    if (
      !Number.isInteger(payload.iat) ||
      !Number.isInteger(payload.exp) ||
      payload.iat > currentSeconds + 5
    ) {
      return { valid: false, reason: 'invalid_token' };
    }
    if (payload.role !== 'authenticated') return { valid: false, reason: 'bad_role_claim' };
    if (!isUuid(payload.sub)) return { valid: false, reason: 'bad_subject' };
    if (!isUuid(payload.jti)) return { valid: false, reason: 'bad_jti' };
    if (payload.clinic_id !== null && !isUuid(payload.clinic_id)) {
      return { valid: false, reason: 'bad_clinic_id' };
    }
    const expectedRole = payload.clinic_id ? CLINIC_ROLES : ['SUPER_ADMIN'];
    if (!expectedRole.includes(payload.app_role)) return { valid: false, reason: 'bad_app_role' };
    if (payload.doctor_id !== undefined) {
      if (!isUuid(payload.doctor_id) || payload.app_role !== 'DOCTOR') {
        return { valid: false, reason: 'bad_doctor_id' };
      }
    }
    return { valid: true, claims: payload };
  } catch (error) {
    const code = error?.code || 'verify_failed';
    if (code === 'ERR_JWT_EXPIRED') return { valid: false, reason: 'expired' };
    return { valid: false, reason: 'invalid_token' };
  }
}
