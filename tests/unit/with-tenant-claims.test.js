import { describe, expect, it } from 'vitest';
import {
  buildTenantClaims,
  withTenant,
} from '../../server/lib/with-tenant.js';
import { hashPassword, verifyPassword } from '../../server/lib/password.js';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const CLINIC_ID = '22222222-2222-4222-8222-222222222222';
const DOCTOR_ID = '33333333-3333-4333-8333-333333333333';

describe('tenant JWT claim builder', () => {
  it('builds exact clinic claims', () => {
    expect(buildTenantClaims({ userId: USER_ID, clinicId: CLINIC_ID, role: 'NURSE' })).toEqual({
      sub: USER_ID,
      role: 'authenticated',
      aud: 'authenticated',
      clinic_id: CLINIC_ID,
      app_role: 'NURSE',
    });
  });

  it('adds doctor_id only for DOCTOR claims', () => {
    expect(
      buildTenantClaims({ userId: USER_ID, clinicId: CLINIC_ID, role: 'DOCTOR', doctorId: DOCTOR_ID }),
    ).toEqual({
      sub: USER_ID,
      role: 'authenticated',
      aud: 'authenticated',
      clinic_id: CLINIC_ID,
      app_role: 'DOCTOR',
      doctor_id: DOCTOR_ID,
    });
    expect(() =>
      buildTenantClaims({ userId: USER_ID, clinicId: CLINIC_ID, role: 'NURSE', doctorId: DOCTOR_ID }),
    ).toThrow(/doctor_id/);
  });

  it('builds platform claims with clinic_id null', () => {
    expect(buildTenantClaims({ userId: USER_ID, role: 'SUPER_ADMIN', platform: true })).toEqual({
      sub: USER_ID,
      role: 'authenticated',
      aud: 'authenticated',
      clinic_id: null,
      app_role: 'SUPER_ADMIN',
    });
  });

  it('rejects malformed authorization contexts', () => {
    expect(() => buildTenantClaims({ userId: 'bad', clinicId: CLINIC_ID, role: 'NURSE' })).toThrow(/UUID/);
    expect(() => buildTenantClaims({ userId: USER_ID, clinicId: 'bad', role: 'NURSE' })).toThrow(/UUID/);
    expect(() => buildTenantClaims({ userId: USER_ID, clinicId: CLINIC_ID, role: 'SUPER_ADMIN' })).toThrow(/Invalid clinic role/);
    expect(() => buildTenantClaims({ userId: USER_ID, role: 'CLINIC_ADMIN', platform: true })).toThrow(/SUPER_ADMIN/);
    expect(() => buildTenantClaims({ userId: USER_ID, clinicId: CLINIC_ID, role: 'DOCTOR', doctorId: 'bad' })).toThrow(/UUID/);
  });

  it('exposes withTenant as a function', () => {
    expect(typeof withTenant).toBe('function');
  });
});

describe('Argon2id password hashing', () => {
  it('produces a PHC-encoded Argon2id hash that verifies', async () => {
    const hash = await hashPassword('CorrectHorseBattery!2026');
    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(hash).not.toContain('CorrectHorseBattery!2026');
    await expect(verifyPassword({ hash, password: 'CorrectHorseBattery!2026' })).resolves.toBe(true);
    await expect(verifyPassword({ hash, password: 'wrong-password' })).resolves.toBe(false);
  });

  it('uses a fresh salt for every hash', async () => {
    const first = await hashPassword('SamePassword!2026');
    const second = await hashPassword('SamePassword!2026');
    expect(first).not.toBe(second);
    await expect(verifyPassword({ hash: first, password: 'SamePassword!2026' })).resolves.toBe(true);
    await expect(verifyPassword({ hash: second, password: 'SamePassword!2026' })).resolves.toBe(true);
  });

  it('rejects empty passwords and malformed hashes without throwing', async () => {
    await expect(hashPassword('')).rejects.toThrow(/non-empty/);
    await expect(verifyPassword({ hash: 'not-a-hash', password: 'x' })).resolves.toBe(false);
    await expect(verifyPassword({ hash: '', password: 'x' })).resolves.toBe(false);
    await expect(verifyPassword({ hash: null, password: 'x' })).resolves.toBe(false);
    await expect(verifyPassword({ hash: '$argon2id$broken', password: 123 })).resolves.toBe(false);
  });
});
