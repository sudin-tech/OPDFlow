import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../server/app.js';
import { getEnv } from '../../server/config/env.js';
import { resetRateLimitsForTests } from '../../server/lib/rate-limit.js';
import { isUuid, verifyRealtimeToken } from '../../server/lib/realtime-token.js';
import { signInAgent } from '../helpers/auth.js';
import {
  addMembership,
  createClinic,
  createDoctorProfile,
  createUser,
  resetDatabase,
  setActiveClinic,
} from '../helpers/db.js';

const app = createApp();
const PASSWORD = 'TestPassword!2026';
const env = getEnv();

let fixtures;

async function buildFixtures() {
  const clinicA = await createClinic({ slug: 'rt-clinic-a', name: 'RT Clinic A' });
  const clinicSuspended = await createClinic({
    slug: 'rt-clinic-suspended',
    name: 'RT Clinic Suspended',
    status: 'SUSPENDED',
  });

  const admin = await createUser({ email: 'rt-admin@test.opdflow.local' });
  await addMembership({ userId: admin.id, clinicId: clinicA.id, role: 'CLINIC_ADMIN', isPrimary: true });
  await setActiveClinic(admin.id, clinicA.id);

  const doctor = await createUser({ email: 'rt-doctor@test.opdflow.local' });
  const doctorMembership = await addMembership({
    userId: doctor.id,
    clinicId: clinicA.id,
    role: 'DOCTOR',
    isPrimary: true,
  });
  const doctorProfile = await createDoctorProfile({
    clinicId: clinicA.id,
    membershipId: doctorMembership.id,
  });
  await setActiveClinic(doctor.id, clinicA.id);

  const receptionist = await createUser({ email: 'rt-reception@test.opdflow.local' });
  await addMembership({ userId: receptionist.id, clinicId: clinicA.id, role: 'RECEPTIONIST' });
  await setActiveClinic(receptionist.id, clinicA.id);

  const suspendedMember = await createUser({ email: 'rt-suspended-member@test.opdflow.local' });
  await addMembership({
    userId: suspendedMember.id,
    clinicId: clinicA.id,
    role: 'NURSE',
    status: 'SUSPENDED',
    suspendedAt: new Date(),
  });
  await setActiveClinic(suspendedMember.id, clinicA.id);

  const suspendedClinicUser = await createUser({ email: 'rt-suspended-clinic@test.opdflow.local' });
  await addMembership({ userId: suspendedClinicUser.id, clinicId: clinicSuspended.id, role: 'CLINIC_ADMIN' });
  await setActiveClinic(suspendedClinicUser.id, clinicSuspended.id);

  const superAdmin = await createUser({
    email: 'rt-superadmin@test.opdflow.local',
    platformRole: 'SUPER_ADMIN',
  });

  const superAdminWithClinic = await createUser({
    email: 'rt-superadmin-clinic@test.opdflow.local',
    platformRole: 'SUPER_ADMIN',
  });
  await addMembership({ userId: superAdminWithClinic.id, clinicId: clinicA.id, role: 'CLINIC_ADMIN' });
  await setActiveClinic(superAdminWithClinic.id, clinicA.id);

  const noMembership = await createUser({ email: 'rt-nomembership@test.opdflow.local' });

  return {
    clinicA,
    clinicSuspended,
    admin,
    doctor,
    doctorProfile,
    receptionist,
    suspendedMember,
    suspendedClinicUser,
    superAdmin,
    superAdminWithClinic,
    noMembership,
  };
}

async function decodeToken(body) {
  const verified = await verifyRealtimeToken(body.token, { secret: env.SUPABASE_JWT_SECRET });
  expect(verified.valid).toBe(true);
  return verified.claims;
}

describe('GET /api/realtime/token', () => {
  beforeAll(async () => {
    await resetDatabase();
    fixtures = await buildFixtures();
  });

  beforeEach(() => {
    resetRateLimitsForTests();
  });

  it('requires an authenticated session', async () => {
    const response = await request(app).get('/api/realtime/token');
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
    expect(response.body.error.requestId).toBe(response.headers['x-request-id']);
  });

  it('mints a clinic-context token for a receptionist with no doctor_id', async () => {
    const agent = await signInAgent(app, 'rt-reception@test.opdflow.local', PASSWORD);
    const response = await agent.get('/api/realtime/token');

    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(Object.keys(response.body).sort()).toEqual(['clinicId', 'expiresAt', 'role', 'token']);
    expect(response.body.clinicId).toBe(fixtures.clinicA.id);
    expect(response.body.role).toBe('RECEPTIONIST');

    const [encodedHeader] = response.body.token.split('.');
    expect(JSON.parse(Buffer.from(encodedHeader, 'base64url').toString('utf8'))).toEqual({
      alg: 'HS256',
      typ: 'JWT',
      kid: 'test-only-jwt-kid',
    });

    const claims = await decodeToken(response.body);
    expect(Object.keys(claims).sort()).toEqual(
      ['app_role', 'aud', 'clinic_id', 'exp', 'iat', 'jti', 'role', 'sub'].sort(),
    );
    expect(claims).toMatchObject({
      sub: fixtures.receptionist.id,
      role: 'authenticated',
      aud: 'authenticated',
      clinic_id: fixtures.clinicA.id,
      app_role: 'RECEPTIONIST',
    });
    expect(isUuid(claims.jti)).toBe(true);
    expect(claims.exp - claims.iat).toBe(300);
    expect(response.body.expiresAt).toBe(new Date(claims.exp * 1000).toISOString());
    expect(response.body.token).not.toMatch(/patientName|password/i);
  });

  it('mints a doctor token carrying doctor_id from the doctor profile', async () => {
    const agent = await signInAgent(app, 'rt-doctor@test.opdflow.local', PASSWORD);
    const response = await agent.get('/api/realtime/token');
    expect(response.status).toBe(200);
    expect(response.body.role).toBe('DOCTOR');
    const claims = await decodeToken(response.body);
    expect(claims.doctor_id).toBe(fixtures.doctorProfile.id);
    expect(Object.keys(claims).sort()).toEqual(
      ['app_role', 'aud', 'clinic_id', 'doctor_id', 'exp', 'iat', 'jti', 'role', 'sub'].sort(),
    );
    expect(claims.clinic_id).toBe(fixtures.clinicA.id);
  });

  it('omits doctor_id for clinic administrators and nurses', async () => {
    const adminAgent = await signInAgent(app, 'rt-admin@test.opdflow.local', PASSWORD);
    const adminToken = await decodeToken((await adminAgent.get('/api/realtime/token')).body);
    expect(adminToken.app_role).toBe('CLINIC_ADMIN');
    expect(adminToken).not.toHaveProperty('doctor_id');
  });

  it('mints platform-only tokens with clinic_id null for a Super Admin', async () => {
    const agent = await signInAgent(app, 'rt-superadmin@test.opdflow.local', PASSWORD);
    const response = await agent.get('/api/realtime/token?context=platform');
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body.clinicId).toBeNull();
    expect(response.body.role).toBe('SUPER_ADMIN');

    const claims = await decodeToken(response.body);
    expect(Object.keys(claims).sort()).toEqual(
      ['app_role', 'aud', 'clinic_id', 'exp', 'iat', 'jti', 'role', 'sub'].sort(),
    );
    expect(claims.clinic_id).toBeNull();
    expect(claims.app_role).toBe('SUPER_ADMIN');
    expect(claims.sub).toBe(fixtures.superAdmin.id);
  });

  it('separates clinic and platform contexts for a Super Admin who is also clinic staff', async () => {
    const agent = await signInAgent(app, 'rt-superadmin-clinic@test.opdflow.local', PASSWORD);

    const clinicToken = await agent.get('/api/realtime/token');
    expect(clinicToken.status).toBe(200);
    expect(clinicToken.body.role).toBe('CLINIC_ADMIN');
    expect(clinicToken.body.clinicId).toBe(fixtures.clinicA.id);
    const clinicClaims = await decodeToken(clinicToken.body);
    expect(clinicClaims.app_role).toBe('CLINIC_ADMIN');
    expect(clinicClaims.clinic_id).toBe(fixtures.clinicA.id);

    const platformToken = await agent.get('/api/realtime/token?context=platform');
    expect(platformToken.status).toBe(200);
    expect(platformToken.body.role).toBe('SUPER_ADMIN');
    expect(platformToken.body.clinicId).toBeNull();
    const platformClaims = await decodeToken(platformToken.body);
    expect(platformClaims.app_role).toBe('SUPER_ADMIN');
    expect(platformClaims.clinic_id).toBeNull();
  });

  it('refuses platform context to non-Super-Admins', async () => {
    const agent = await signInAgent(app, 'rt-admin@test.opdflow.local', PASSWORD);
    const response = await agent.get('/api/realtime/token?context=platform');
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('FORBIDDEN');
  });

  it('requires a clinic context when the Super Admin has no active membership', async () => {
    const agent = await signInAgent(app, 'rt-superadmin@test.opdflow.local', PASSWORD);
    const response = await agent.get('/api/realtime/token');
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('CLINIC_CONTEXT_REQUIRED');
  });

  it('refuses clinic context for users without an active membership', async () => {
    const agent = await signInAgent(app, 'rt-nomembership@test.opdflow.local', PASSWORD);
    const response = await agent.get('/api/realtime/token');
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('CLINIC_CONTEXT_REQUIRED');
  });

  it('refuses token minting for suspended memberships and suspended clinics', async () => {
    const memberAgent = await signInAgent(app, 'rt-suspended-member@test.opdflow.local', PASSWORD);
    const memberResponse = await memberAgent.get('/api/realtime/token');
    expect(memberResponse.status).toBe(403);
    expect(memberResponse.body.error.code).toBe('MEMBERSHIP_INACTIVE');

    const clinicAgent = await signInAgent(app, 'rt-suspended-clinic@test.opdflow.local', PASSWORD);
    const clinicResponse = await clinicAgent.get('/api/realtime/token');
    expect(clinicResponse.status).toBe(403);
    expect(clinicResponse.body.error.code).toBe('CLINIC_SUSPENDED');
  });

  it('rejects unknown or client-supplied clinic query parameters', async () => {
    const agent = await signInAgent(app, 'rt-reception@test.opdflow.local', PASSWORD);
    const badContext = await agent.get('/api/realtime/token?context=clinic');
    expect(badContext.status).toBe(400);
    expect(badContext.body.error.code).toBe('VALIDATION_ERROR');
    expect(badContext.body.error.details).toEqual([
      { field: 'context', message: expect.any(String) },
    ]);

    const forgedClinic = await agent.get(`/api/realtime/token?clinicId=${fixtures.clinicA.id}`);
    expect(forgedClinic.status).toBe(400);
    expect(forgedClinic.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rate limits token minting per user with 429 and Retry-After', async () => {
    const agent = await signInAgent(app, 'rt-reception@test.opdflow.local', PASSWORD);
    for (let attempt = 1; attempt <= 30; attempt += 1) {
      const allowed = await agent.get('/api/realtime/token');
      expect(allowed.status, `attempt ${attempt}`).toBe(200);
    }
    const blocked = await agent.get('/api/realtime/token');
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    expect(blocked.body.error.requestId).toBe(blocked.headers['x-request-id']);
    const retryAfter = Number(blocked.headers['retry-after']);
    expect(Number.isInteger(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(60);
  });

  it('does not rate limit a different user because one user is blocked', async () => {
    const agent = await signInAgent(app, 'rt-reception@test.opdflow.local', PASSWORD);
    for (let attempt = 0; attempt < 30; attempt += 1) {
      await agent.get('/api/realtime/token');
    }
    expect((await agent.get('/api/realtime/token')).status).toBe(429);

    const doctorAgent = await signInAgent(app, 'rt-doctor@test.opdflow.local', PASSWORD);
    expect((await doctorAgent.get('/api/realtime/token')).status).toBe(200);
  });
});
