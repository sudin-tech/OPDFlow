import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../server/app.js';
import { prisma } from '../../server/lib/prisma.js';
import { resetRateLimitsForTests } from '../../server/lib/rate-limit.js';
import { APP_ORIGIN, signInAgent } from '../helpers/auth.js';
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

let fixtures;

async function buildFixtures() {
  const clinicA = await createClinic({ slug: 'test-clinic-a', name: 'Test Clinic A' });
  const clinicB = await createClinic({ slug: 'test-clinic-b', name: 'Test Clinic B' });
  const clinicSuspended = await createClinic({
    slug: 'test-clinic-suspended',
    name: 'Test Clinic Suspended',
    status: 'SUSPENDED',
  });

  const admin = await createUser({ email: 'admin@test.opdflow.local', name: 'Test Admin' });
  await addMembership({ userId: admin.id, clinicId: clinicA.id, role: 'CLINIC_ADMIN', isPrimary: true });
  await addMembership({ userId: admin.id, clinicId: clinicB.id, role: 'CLINIC_ADMIN' });
  await setActiveClinic(admin.id, clinicA.id);

  const doctor = await createUser({ email: 'doctor@test.opdflow.local', name: 'Test Doctor' });
  const doctorMembershipA = await addMembership({
    userId: doctor.id,
    clinicId: clinicA.id,
    role: 'DOCTOR',
    isPrimary: true,
  });
  const doctorProfile = await createDoctorProfile({
    clinicId: clinicA.id,
    membershipId: doctorMembershipA.id,
  });
  await setActiveClinic(doctor.id, clinicA.id);

  const receptionist = await createUser({ email: 'reception@test.opdflow.local', name: 'Test Receptionist' });
  await addMembership({ userId: receptionist.id, clinicId: clinicA.id, role: 'RECEPTIONIST' });
  await setActiveClinic(receptionist.id, clinicA.id);

  const suspendedMember = await createUser({ email: 'suspended-member@test.opdflow.local' });
  await addMembership({
    userId: suspendedMember.id,
    clinicId: clinicA.id,
    role: 'RECEPTIONIST',
    status: 'SUSPENDED',
    suspendedAt: new Date(),
  });
  await setActiveClinic(suspendedMember.id, clinicA.id);

  const suspendedClinicUser = await createUser({ email: 'suspended-clinic@test.opdflow.local' });
  await addMembership({ userId: suspendedClinicUser.id, clinicId: clinicSuspended.id, role: 'CLINIC_ADMIN' });
  await setActiveClinic(suspendedClinicUser.id, clinicSuspended.id);

  const superAdmin = await createUser({
    email: 'superadmin@test.opdflow.local',
    name: 'Test Super Admin',
    platformRole: 'SUPER_ADMIN',
  });

  const superAdminWithClinic = await createUser({
    email: 'superadmin-clinic@test.opdflow.local',
    platformRole: 'SUPER_ADMIN',
  });
  await addMembership({ userId: superAdminWithClinic.id, clinicId: clinicA.id, role: 'CLINIC_ADMIN' });
  await setActiveClinic(superAdminWithClinic.id, clinicA.id);

  const noMembership = await createUser({ email: 'nomembership@test.opdflow.local' });

  return {
    clinicA,
    clinicB,
    clinicSuspended,
    admin,
    doctor,
    doctorMembershipA,
    doctorProfile,
    receptionist,
    suspendedMember,
    suspendedClinicUser,
    superAdmin,
    superAdminWithClinic,
    noMembership,
  };
}

function sessionCookieFrom(response) {
  const cookies = response.headers['set-cookie'] || [];
  return cookies.find((cookie) => cookie.startsWith('opdflow.session_token='));
}

describe('Better Auth integration', () => {
  beforeAll(async () => {
    await resetDatabase();
    fixtures = await buildFixtures();
  });

  beforeEach(() => {
    resetRateLimitsForTests();
  });

  it('returns 401 with the standard envelope on /api/me without a session', async () => {
    const response = await request(app).get('/api/me');
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
    expect(response.body.error.requestId).toBe(response.headers['x-request-id']);
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('disables public sign-up', async () => {
    const before = await prisma.user.count();
    const response = await request(app)
      .post('/api/auth/sign-up/email')
      .set('Origin', APP_ORIGIN)
      .send({ email: 'new-account@test.opdflow.local', password: 'NewPassword!2026', name: 'New Account' });
    expect(response.status).toBe(400);
    expect(response.body.code).toBe('EMAIL_PASSWORD_SIGN_UP_DISABLED');
    expect(sessionCookieFrom(response)).toBeUndefined();
    expect(await prisma.user.count()).toBe(before);
    expect(await prisma.user.findUnique({ where: { email: 'new-account@test.opdflow.local' } })).toBeNull();
  });

  it('blocks Better Auth requests from untrusted or missing origins', async () => {
    for (const headers of [{ Origin: 'https://evil.example' }, {}]) {
      const response = await request(app)
        .post('/api/auth/sign-in/email')
        .set(headers)
        .send({ email: 'admin@test.opdflow.local', password: PASSWORD });
      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe('ORIGIN_NOT_ALLOWED');
      expect(sessionCookieFrom(response)).toBeUndefined();
    }
  });

  it('returns a uniform error for wrong passwords and unknown emails without a session cookie', async () => {
    const wrongPassword = await request(app)
      .post('/api/auth/sign-in/email')
      .set('Origin', APP_ORIGIN)
      .send({ email: 'admin@test.opdflow.local', password: 'WrongPassword!2026' });
    const unknownEmail = await request(app)
      .post('/api/auth/sign-in/email')
      .set('Origin', APP_ORIGIN)
      .send({ email: 'unknown@test.opdflow.local', password: 'WrongPassword!2026' });

    for (const response of [wrongPassword, unknownEmail]) {
      expect(response.status).toBe(401);
      expect(response.body).toEqual({
        message: 'Invalid email or password',
        code: 'INVALID_EMAIL_OR_PASSWORD',
      });
      expect(sessionCookieFrom(response)).toBeUndefined();
    }
  });

  it('signs in with an HttpOnly SameSite=Lax session cookie and resolves /api/me', async () => {
    const agent = request.agent(app);
    const signIn = await agent
      .post('/api/auth/sign-in/email')
      .set('Origin', APP_ORIGIN)
      .send({ email: 'admin@test.opdflow.local', password: PASSWORD });

    expect(signIn.status).toBe(200);
    const cookie = sessionCookieFrom(signIn);
    expect(cookie).toBeDefined();
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Path=\//);
    expect(cookie).not.toMatch(/Secure/i);

    const sessionRows = await prisma.session.findMany({ where: { userId: fixtures.admin.id } });
    expect(sessionRows).toHaveLength(1);
    const ttlSeconds = (sessionRows[0].expiresAt.getTime() - Date.now()) / 1000;
    expect(ttlSeconds).toBeGreaterThan(7 * 60 * 60);
    expect(ttlSeconds).toBeLessThanOrEqual(8 * 60 * 60 + 5);

    const me = await agent.get('/api/me');
    expect(me.status).toBe(200);
    expect(me.headers['cache-control']).toBe('no-store');
    expect(Object.keys(me.body).sort()).toEqual(['activeClinic', 'memberships', 'realtime', 'user']);
    expect(me.body.user).toEqual({
      id: fixtures.admin.id,
      name: 'Test Admin',
      email: 'admin@test.opdflow.local',
      platformRole: null,
    });
    expect(me.body.memberships).toHaveLength(2);
    expect(me.body.memberships[0]).toEqual({
      id: expect.any(String),
      clinicId: fixtures.clinicA.id,
      clinicName: 'Test Clinic A',
      clinicDisplayName: 'Test Clinic A',
      clinicSlug: 'test-clinic-a',
      clinicStatus: 'ACTIVE',
      role: 'CLINIC_ADMIN',
      title: null,
      displayName: 'Test Member',
      isPrimary: true,
      status: 'ACTIVE',
    });
    expect(me.body.activeClinic).toEqual({
      id: fixtures.clinicA.id,
      name: 'Test Clinic A',
      displayName: 'Test Clinic A',
      slug: 'test-clinic-a',
      status: 'ACTIVE',
      timezone: 'Asia/Kathmandu',
      currency: 'NPR',
      role: 'CLINIC_ADMIN',
      membershipStatus: 'ACTIVE',
      doctorId: null,
    });
    expect(me.body.realtime).toEqual({ enabled: true, status: 'configured' });

    const serialized = JSON.stringify(me.body);
    expect(serialized).not.toMatch(/password|session_token|secret/i);
  });

  it('resolves the doctor profile id for doctor memberships only', async () => {
    const doctorAgent = await signInAgent(app, 'doctor@test.opdflow.local', PASSWORD);
    const doctorMe = await doctorAgent.get('/api/me');
    expect(doctorMe.status).toBe(200);
    expect(doctorMe.body.activeClinic.role).toBe('DOCTOR');
    expect(doctorMe.body.activeClinic.doctorId).toBe(fixtures.doctorProfile.id);

    const receptionAgent = await signInAgent(app, 'reception@test.opdflow.local', PASSWORD);
    const receptionMe = await receptionAgent.get('/api/me');
    expect(receptionMe.status).toBe(200);
    expect(receptionMe.body.activeClinic.role).toBe('RECEPTIONIST');
    expect(receptionMe.body.activeClinic.doctorId).toBeNull();
  });

  it('keeps the active suspended membership selectable and visible to /api/me', async () => {
    const agent = await signInAgent(app, 'suspended-member@test.opdflow.local', PASSWORD);
    const me = await agent.get('/api/me');
    expect(me.status).toBe(200);
    expect(me.body.activeClinic.id).toBe(fixtures.clinicA.id);
    expect(me.body.activeClinic.membershipStatus).toBe('SUSPENDED');
  });

  it('clears the session on sign-out and invalidates the cookie', async () => {
    const agent = await signInAgent(app, 'reception@test.opdflow.local', PASSWORD);
    expect((await agent.get('/api/me')).status).toBe(200);
    const userId = fixtures.receptionist.id;
    const sessionsBefore = await prisma.session.count({ where: { userId } });
    expect(sessionsBefore).toBeGreaterThan(0);

    const signOut = await agent.post('/api/auth/sign-out').set('Origin', APP_ORIGIN).send({});
    expect(signOut.status).toBe(200);
    const cleared = sessionCookieFrom(signOut);
    expect(cleared).toBeDefined();
    expect(cleared).toMatch(/Max-Age=0/i);

    const after = await agent.get('/api/me');
    expect(after.status).toBe(401);
    expect(await prisma.session.count({ where: { userId } })).toBe(sessionsBefore - 1);
  });

  it('returns platformRole and no memberships for a platform-only Super Admin', async () => {
    const agent = await signInAgent(app, 'superadmin@test.opdflow.local', PASSWORD);
    const me = await agent.get('/api/me');
    expect(me.status).toBe(200);
    expect(me.body.user.platformRole).toBe('SUPER_ADMIN');
    expect(me.body.memberships).toEqual([]);
    expect(me.body.activeClinic).toBeNull();
  });

  it('resolves no active clinic for a user without memberships', async () => {
    const agent = await signInAgent(app, 'nomembership@test.opdflow.local', PASSWORD);
    const me = await agent.get('/api/me');
    expect(me.status).toBe(200);
    expect(me.body.memberships).toEqual([]);
    expect(me.body.activeClinic).toBeNull();
    expect(me.body.user.id).toBe(fixtures.noMembership.id);
  });
});
