import crypto from 'node:crypto';
import { SignJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import {
  CLINIC_ROLES,
  isUuid,
  signRealtimeToken,
  verifyRealtimeToken,
} from '../../server/lib/realtime-token.js';

const SECRET = 'unit-test-realtime-secret-0123456789abcdef0123456789';
const USER_ID = '11111111-1111-4111-8111-111111111111';
const CLINIC_ID = '22222222-2222-4222-8222-222222222222';
const DOCTOR_ID = '33333333-3333-4333-8333-333333333333';
const NOW = 1_800_000_000;

async function signWithAlg(claims, alg, secret = SECRET) {
  return new SignJWT(claims)
    .setProtectedHeader({ alg, typ: 'JWT' })
    .setSubject(claims.sub)
    .setIssuedAt(NOW)
    .setExpirationTime(NOW + 300)
    .setJti(claims.jti || crypto.randomUUID())
    .sign(new TextEncoder().encode(secret));
}

describe('realtime JWT signing', () => {
  it('signs a clinic-context token with the exact claim set and 300s TTL', async () => {
    const result = await signRealtimeToken(
      { userId: USER_ID, appRole: 'RECEPTIONIST', clinicId: CLINIC_ID },
      { secret: SECRET, nowSeconds: NOW },
    );

    expect(result.clinicId).toBe(CLINIC_ID);
    expect(result.role).toBe('RECEPTIONIST');
    expect(result.expiresAt).toBe(new Date((NOW + 300) * 1000).toISOString());

    const verified = await verifyRealtimeToken(result.token, { secret: SECRET, nowSeconds: NOW });
    expect(verified.valid).toBe(true);
    expect(Object.keys(verified.claims).sort()).toEqual(
      ['app_role', 'aud', 'clinic_id', 'exp', 'iat', 'jti', 'role', 'sub'].sort(),
    );
    expect(verified.claims).toMatchObject({
      sub: USER_ID,
      role: 'authenticated',
      aud: 'authenticated',
      clinic_id: CLINIC_ID,
      app_role: 'RECEPTIONIST',
      iat: NOW,
      exp: NOW + 300,
    });
    expect(isUuid(verified.claims.jti)).toBe(true);
    expect(verified.claims.doctor_id).toBeUndefined();
  });

  it('includes the active signing key ID in the protected header when configured', async () => {
    const kid = '7a7c96f0-e0ad-483c-b609-4d1b41bd7826';
    const signed = await signRealtimeToken(
      { userId: USER_ID, appRole: 'RECEPTIONIST', clinicId: CLINIC_ID },
      { secret: SECRET, kid, nowSeconds: NOW },
    );
    const [encodedHeader] = signed.token.split('.');
    expect(JSON.parse(Buffer.from(encodedHeader, 'base64url').toString('utf8'))).toEqual({
      alg: 'HS256',
      typ: 'JWT',
      kid,
    });
    const verified = await verifyRealtimeToken(signed.token, { secret: SECRET, nowSeconds: NOW });
    expect(verified.valid).toBe(true);

    const withoutKid = await signRealtimeToken(
      { userId: USER_ID, appRole: 'RECEPTIONIST', clinicId: CLINIC_ID },
      { secret: SECRET, nowSeconds: NOW },
    );
    const [plainHeader] = withoutKid.token.split('.');
    expect(JSON.parse(Buffer.from(plainHeader, 'base64url').toString('utf8'))).toEqual({
      alg: 'HS256',
      typ: 'JWT',
    });
  });

  it('rejects malformed kid values before signing', async () => {
    for (const kid of ['', 'has space', 'x'.repeat(129), 123]) {
      await expect(
        signRealtimeToken(
          { userId: USER_ID, appRole: 'NURSE', clinicId: CLINIC_ID },
          { secret: SECRET, kid, nowSeconds: NOW },
        ),
      ).rejects.toThrow(/kid/i);
    }
  });

  it('includes doctor_id only for DOCTOR clinic tokens that provide one', async () => {
    const doctor = await signRealtimeToken(
      { userId: USER_ID, appRole: 'DOCTOR', clinicId: CLINIC_ID, doctorId: DOCTOR_ID },
      { secret: SECRET, nowSeconds: NOW },
    );
    const verifiedDoctor = await verifyRealtimeToken(doctor.token, { secret: SECRET, nowSeconds: NOW });
    expect(verifiedDoctor.valid).toBe(true);
    expect(verifiedDoctor.claims.doctor_id).toBe(DOCTOR_ID);
    expect(verifiedDoctor.claims.app_role).toBe('DOCTOR');

    for (const role of CLINIC_ROLES.filter((item) => item !== 'DOCTOR')) {
      const signed = await signRealtimeToken(
        { userId: USER_ID, appRole: role, clinicId: CLINIC_ID },
        { secret: SECRET, nowSeconds: NOW },
      );
      const verified = await verifyRealtimeToken(signed.token, { secret: SECRET, nowSeconds: NOW });
      expect(verified.valid).toBe(true);
      expect(verified.claims).not.toHaveProperty('doctor_id');
    }
  });

  it('signs a platform token with clinic_id null and SUPER_ADMIN', async () => {
    const result = await signRealtimeToken(
      { userId: USER_ID, appRole: 'SUPER_ADMIN', clinicId: null },
      { secret: SECRET, nowSeconds: NOW },
    );
    expect(result.clinicId).toBeNull();
    expect(result.role).toBe('SUPER_ADMIN');

    const verified = await verifyRealtimeToken(result.token, { secret: SECRET, nowSeconds: NOW });
    expect(verified.valid).toBe(true);
    expect(verified.claims.clinic_id).toBeNull();
    expect(verified.claims.app_role).toBe('SUPER_ADMIN');
    expect(verified.claims).not.toHaveProperty('doctor_id');
  });

  it('accepts a custom TTL up to 300 seconds and rejects invalid TTLs', async () => {
    const short = await signRealtimeToken(
      { userId: USER_ID, appRole: 'NURSE', clinicId: CLINIC_ID },
      { secret: SECRET, ttlSeconds: 45, nowSeconds: NOW },
    );
    const verified = await verifyRealtimeToken(short.token, { secret: SECRET, nowSeconds: NOW });
    expect(verified.claims.exp - verified.claims.iat).toBe(45);

    for (const ttlSeconds of [0, -1, 301, 10.5]) {
      await expect(
        signRealtimeToken(
          { userId: USER_ID, appRole: 'NURSE', clinicId: CLINIC_ID },
          { secret: SECRET, ttlSeconds, nowSeconds: NOW },
        ),
      ).rejects.toThrow(/TTL/);
    }
  });

  it('rejects invalid context claims before signing', async () => {
    await expect(
      signRealtimeToken({ userId: 'not-a-uuid', appRole: 'NURSE', clinicId: CLINIC_ID }, { secret: SECRET }),
    ).rejects.toThrow(/UUID/);
    await expect(
      signRealtimeToken({ userId: USER_ID, appRole: 'NURSE', clinicId: null }, { secret: SECRET }),
    ).rejects.toThrow(/Clinic context/);
    await expect(
      signRealtimeToken({ userId: USER_ID, appRole: 'NURSE', clinicId: 'bad' }, { secret: SECRET }),
    ).rejects.toThrow(/UUID/);
    await expect(
      signRealtimeToken({ userId: USER_ID, appRole: 'CLINIC_ADMIN', clinicId: CLINIC_ID, doctorId: DOCTOR_ID }, { secret: SECRET }),
    ).rejects.toThrow(/doctor_id/);
    await expect(
      signRealtimeToken({ userId: USER_ID, appRole: 'DOCTOR', clinicId: CLINIC_ID, doctorId: 'bad' }, { secret: SECRET }),
    ).rejects.toThrow(/UUID/);
    await expect(
      signRealtimeToken({ userId: USER_ID, appRole: 'SUPER_ADMIN', clinicId: CLINIC_ID }, { secret: SECRET }),
    ).rejects.toThrow(/Platform tokens/);
    await expect(
      signRealtimeToken({ userId: USER_ID, appRole: 'SUPER_ADMIN', clinicId: null }, { secret: 'short' }),
    ).rejects.toThrow(/secret/i);
    await expect(
      signRealtimeToken({ userId: USER_ID, appRole: 'SUPER_ADMIN', clinicId: null }, { secret: '' }),
    ).rejects.toThrow(/secret/i);
  });
});

describe('realtime JWT verification', () => {
  async function validClinicToken(overrides = {}) {
    const result = await signRealtimeToken(
      { userId: USER_ID, appRole: 'NURSE', clinicId: CLINIC_ID },
      { secret: SECRET, nowSeconds: NOW },
    );
    return { result, overrides };
  }

  it('rejects tokens signed with a different secret or tampered payload', async () => {
    const { result } = await validClinicToken();
    const wrongSecret = 'another-unit-test-secret-0123456789abcdef0123456789';
    expect(await verifyRealtimeToken(result.token, { secret: wrongSecret, nowSeconds: NOW })).toEqual({
      valid: false,
      reason: 'invalid_token',
    });

    const [header, payload, signature] = result.token.split('.');
    const tamperedPayload = Buffer.from(
      JSON.stringify({ ...JSON.parse(Buffer.from(payload, 'base64url').toString()), app_role: 'CLINIC_ADMIN' }),
    ).toString('base64url');
    expect(
      await verifyRealtimeToken(`${header}.${tamperedPayload}.${signature}`, { secret: SECRET, nowSeconds: NOW }),
    ).toEqual({ valid: false, reason: 'invalid_token' });
  });

  it('rejects expired tokens and tokens not yet valid', async () => {
    const { result } = await validClinicToken();
    expect(await verifyRealtimeToken(result.token, { secret: SECRET, nowSeconds: NOW + 301 })).toEqual({
      valid: false,
      reason: 'expired',
    });
    expect(await verifyRealtimeToken(result.token, { secret: SECRET, nowSeconds: NOW - 10 })).toEqual({
      valid: false,
      reason: 'invalid_token',
    });
  });

  it('rejects algorithm confusion and unsigned tokens', async () => {
    const claims = {
      sub: USER_ID,
      role: 'authenticated',
      aud: 'authenticated',
      clinic_id: CLINIC_ID,
      app_role: 'NURSE',
    };
    const hs384 = await signWithAlg(claims, 'HS384');
    expect(await verifyRealtimeToken(hs384, { secret: SECRET, nowSeconds: NOW })).toEqual({
      valid: false,
      reason: 'invalid_token',
    });

    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(
      JSON.stringify({ ...claims, iat: NOW, exp: NOW + 300, jti: crypto.randomUUID() }),
    ).toString('base64url');
    expect(await verifyRealtimeToken(`${header}.${payload}.`, { secret: SECRET, nowSeconds: NOW })).toEqual({
      valid: false,
      reason: 'invalid_token',
    });
  });

  it('rejects missing inputs and malformed or inconsistent claims', async () => {
    const { result } = await validClinicToken();
    expect(await verifyRealtimeToken('', { secret: SECRET })).toEqual({ valid: false, reason: 'invalid_input' });
    expect(await verifyRealtimeToken(result.token, { secret: '' })).toEqual({ valid: false, reason: 'invalid_input' });
    expect(await verifyRealtimeToken(null, { secret: SECRET })).toEqual({ valid: false, reason: 'invalid_input' });

    const validPayload = JSON.parse(Buffer.from(result.token.split('.')[1], 'base64url').toString());
    const cases = [
      [{ role: 'anon' }, 'bad_role_claim'],
      [{ sub: 'not-a-uuid' }, 'bad_subject'],
      [{ jti: 'not-a-uuid' }, 'bad_jti'],
      [{ clinic_id: 'not-a-uuid' }, 'bad_clinic_id'],
      [{ app_role: 'SUPER_ADMIN' }, 'bad_app_role'],
      [{ app_role: 'OWNER' }, 'bad_app_role'],
      [{ clinic_id: null, app_role: 'NURSE' }, 'bad_app_role'],
      [{ doctor_id: DOCTOR_ID }, 'bad_doctor_id'],
      [{ doctor_id: 'not-a-uuid', app_role: 'DOCTOR' }, 'bad_doctor_id'],
    ];

    for (const [override, reason] of cases) {
      const jwt = await signWithAlg({ ...validPayload, ...override }, 'HS256');
      const verified = await verifyRealtimeToken(jwt, { secret: SECRET, nowSeconds: NOW });
      expect(verified.valid, JSON.stringify(override)).toBe(false);
      expect(verified.reason, JSON.stringify(override)).toBe(reason);
    }
  });

  it('validates UUID strings strictly', () => {
    expect(isUuid(USER_ID)).toBe(true);
    expect(isUuid('11111111-1111-4111-8111-11111111111g')).toBe(false);
    expect(isUuid('11111111-1111-4111-8111-1111111111111')).toBe(false);
    expect(isUuid('')).toBe(false);
    expect(isUuid(null)).toBe(false);
    expect(isUuid(123)).toBe(false);
  });
});
