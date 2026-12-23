import express from 'express';
import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../server/app.js';
import { resetRateLimitsForTests } from '../../server/lib/rate-limit.js';
import { requireAuth } from '../../server/middleware/authenticate.js';
import {
  requireClinicContext,
  requirePermission,
  requirePlatformAdmin,
} from '../../server/middleware/authorize.js';
import { errorHandler } from '../../server/middleware/error-handler.js';
import { signInCookie } from '../helpers/auth.js';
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

function buildProtectedApp() {
  const protectedApp = express();
  protectedApp.use(express.json());
  protectedApp.get(
    '/staff',
    requireAuth,
    requirePermission('staff.manage'),
    (req, res) => res.json({ ok: true, tenant: req.tenant }),
  );
  protectedApp.get(
    '/clinical',
    requireAuth,
    requirePermission('clinical.read'),
    (req, res) => res.json({ ok: true, tenant: req.tenant }),
  );
  protectedApp.get(
    '/queue-allocate',
    requireAuth,
    requirePermission('queue.allocate'),
    (req, res) => res.json({ ok: true, tenant: req.tenant }),
  );
  protectedApp.get(
    '/platform-metrics',
    requireAuth,
    requirePermission('platform.metrics.read'),
    (req, res) => res.json({ ok: true, platform: req.platform }),
  );
  protectedApp.get(
    '/platform-admin',
    requireAuth,
    requirePlatformAdmin,
    (req, res) => res.json({ ok: true, platform: req.platform }),
  );
  protectedApp.get(
    '/any-clinic',
    requireAuth,
    requireClinicContext(),
    (req, res) => res.json({ ok: true, tenant: req.tenant }),
  );
  protectedApp.get(
    '/admin-clinic',
    requireAuth,
    requireClinicContext(['CLINIC_ADMIN']),
    (req, res) => res.json({ ok: true, tenant: req.tenant }),
  );
  protectedApp.use(errorHandler);
  return protectedApp;
}

const protectedApp = buildProtectedApp();
let fixtures;

async function buildFixtures() {
  const clinicActive = await createClinic({ slug: 'rbac-clinic-active', name: 'RBAC Active Clinic' });
  const clinicOnboarding = await createClinic({
    slug: 'rbac-clinic-onboarding',
    name: 'RBAC Onboarding Clinic',
    status: 'ONBOARDING',
  });
  const clinicSuspended = await createClinic({
    slug: 'rbac-clinic-suspended',
    name: 'RBAC Suspended Clinic',
    status: 'SUSPENDED',
  });

  const admin = await createUser({ email: 'rbac-admin@test.opdflow.local' });
  await addMembership({ userId: admin.id, clinicId: clinicActive.id, role: 'CLINIC_ADMIN', isPrimary: true });
  await setActiveClinic(admin.id, clinicActive.id);

  const doctor = await createUser({ email: 'rbac-doctor@test.opdflow.local' });
  const doctorMembership = await addMembership({
    userId: doctor.id,
    clinicId: clinicActive.id,
    role: 'DOCTOR',
    isPrimary: true,
  });
  const doctorProfile = await createDoctorProfile({
    clinicId: clinicActive.id,
    membershipId: doctorMembership.id,
  });
  await setActiveClinic(doctor.id, clinicActive.id);

  const nurse = await createUser({ email: 'rbac-nurse@test.opdflow.local' });
  await addMembership({ userId: nurse.id, clinicId: clinicActive.id, role: 'NURSE' });
  await setActiveClinic(nurse.id, clinicActive.id);

  const receptionist = await createUser({ email: 'rbac-reception@test.opdflow.local' });
  await addMembership({ userId: receptionist.id, clinicId: clinicActive.id, role: 'RECEPTIONIST' });
  await setActiveClinic(receptionist.id, clinicActive.id);

  const labTech = await createUser({ email: 'rbac-lab@test.opdflow.local' });
  await addMembership({ userId: labTech.id, clinicId: clinicActive.id, role: 'LAB_TECHNICIAN' });
  await setActiveClinic(labTech.id, clinicActive.id);

  const suspendedMember = await createUser({ email: 'rbac-suspended-member@test.opdflow.local' });
  await addMembership({
    userId: suspendedMember.id,
    clinicId: clinicActive.id,
    role: 'NURSE',
    status: 'SUSPENDED',
    suspendedAt: new Date(),
  });
  await setActiveClinic(suspendedMember.id, clinicActive.id);

  const onboardingUser = await createUser({ email: 'rbac-onboarding@test.opdflow.local' });
  await addMembership({ userId: onboardingUser.id, clinicId: clinicOnboarding.id, role: 'NURSE' });
  await setActiveClinic(onboardingUser.id, clinicOnboarding.id);

  const suspendedClinicUser = await createUser({ email: 'rbac-suspended-clinic@test.opdflow.local' });
  await addMembership({ userId: suspendedClinicUser.id, clinicId: clinicSuspended.id, role: 'CLINIC_ADMIN' });
  await setActiveClinic(suspendedClinicUser.id, clinicSuspended.id);

  const noMembership = await createUser({ email: 'rbac-nomembership@test.opdflow.local' });
  const superAdmin = await createUser({
    email: 'rbac-superadmin@test.opdflow.local',
    platformRole: 'SUPER_ADMIN',
  });

  return {
    clinicActive,
    admin,
    doctor,
    doctorProfile,
    nurse,
    receptionist,
    labTech,
    suspendedMember,
    onboardingUser,
    suspendedClinicUser,
    noMembership,
    superAdmin,
  };
}

async function cookieFor(email) {
  return signInCookie(app, email, PASSWORD);
}

describe('authorization middleware and RBAC', () => {
  beforeAll(async () => {
    await resetDatabase();
    fixtures = await buildFixtures();
  });

  beforeEach(() => {
    resetRateLimitsForTests();
  });

  it('rejects unknown capabilities at middleware creation time', () => {
    expect(() => requirePermission('not.a.capability')).toThrow(/Unknown RBAC capability/);
  });

  it('returns 401 with the standard envelope without a session', async () => {
    for (const path of ['/staff', '/clinical', '/platform-metrics', '/platform-admin', '/any-clinic']) {
      const response = await request(protectedApp).get(path);
      expect(response.status, path).toBe(401);
      expect(response.body.error.code).toBe('UNAUTHENTICATED');
    }
  });

  it('enforces staff.manage for clinic admins only', async () => {
    const admin = await cookieFor('rbac-admin@test.opdflow.local');
    const allowed = await request(protectedApp).get('/staff').set('Cookie', admin);
    expect(allowed.status).toBe(200);
    expect(allowed.body).toEqual({
      ok: true,
      tenant: {
        userId: fixtures.admin.id,
        clinicId: fixtures.clinicActive.id,
        role: 'CLINIC_ADMIN',
        doctorId: null,
      },
    });

    for (const [email, code] of [
      ['rbac-doctor@test.opdflow.local', 'FORBIDDEN'],
      ['rbac-nurse@test.opdflow.local', 'FORBIDDEN'],
      ['rbac-reception@test.opdflow.local', 'FORBIDDEN'],
      ['rbac-lab@test.opdflow.local', 'FORBIDDEN'],
      ['rbac-superadmin@test.opdflow.local', 'CLINIC_CONTEXT_REQUIRED'],
    ]) {
      const cookie = await cookieFor(email);
      const denied = await request(protectedApp).get('/staff').set('Cookie', cookie);
      expect(denied.status, email).toBe(403);
      expect(denied.body.error.code, email).toBe(code);
    }
  });

  it('enforces clinical.read for doctors and nurses only and resolves doctorId', async () => {
    const doctor = await cookieFor('rbac-doctor@test.opdflow.local');
    const doctorAllowed = await request(protectedApp).get('/clinical').set('Cookie', doctor);
    expect(doctorAllowed.status).toBe(200);
    expect(doctorAllowed.body.tenant).toEqual({
      userId: fixtures.doctor.id,
      clinicId: fixtures.clinicActive.id,
      role: 'DOCTOR',
      doctorId: fixtures.doctorProfile.id,
    });

    const nurse = await cookieFor('rbac-nurse@test.opdflow.local');
    const nurseAllowed = await request(protectedApp).get('/clinical').set('Cookie', nurse);
    expect(nurseAllowed.status).toBe(200);
    expect(nurseAllowed.body.tenant.doctorId).toBeNull();

    for (const email of [
      'rbac-admin@test.opdflow.local',
      'rbac-reception@test.opdflow.local',
      'rbac-lab@test.opdflow.local',
    ]) {
      const cookie = await cookieFor(email);
      const denied = await request(protectedApp).get('/clinical').set('Cookie', cookie);
      expect(denied.status, email).toBe(403);
      expect(denied.body.error.code, email).toBe('FORBIDDEN');
    }
  });

  it('allows queue allocation for admins, doctors, and receptionists only', async () => {
    for (const [email, allowed] of [
      ['rbac-admin@test.opdflow.local', true],
      ['rbac-doctor@test.opdflow.local', true],
      ['rbac-reception@test.opdflow.local', true],
      ['rbac-nurse@test.opdflow.local', false],
      ['rbac-lab@test.opdflow.local', false],
    ]) {
      const cookie = await cookieFor(email);
      const response = await request(protectedApp).get('/queue-allocate').set('Cookie', cookie);
      expect(response.status, email).toBe(allowed ? 200 : 403);
    }
  });

  it('enforces clinic context status checks for suspended memberships, suspended clinics, and onboarding clinics', async () => {
    for (const [email, code] of [
      ['rbac-suspended-member@test.opdflow.local', 'MEMBERSHIP_INACTIVE'],
      ['rbac-suspended-clinic@test.opdflow.local', 'CLINIC_SUSPENDED'],
      ['rbac-onboarding@test.opdflow.local', 'CLINIC_NOT_ACTIVE'],
      ['rbac-nomembership@test.opdflow.local', 'CLINIC_CONTEXT_REQUIRED'],
    ]) {
      const cookie = await cookieFor(email);
      const response = await request(protectedApp).get('/any-clinic').set('Cookie', cookie);
      expect(response.status, email).toBe(403);
      expect(response.body.error.code, email).toBe(code);
    }

    const admin = await cookieFor('rbac-admin@test.opdflow.local');
    expect((await request(protectedApp).get('/any-clinic').set('Cookie', admin)).status).toBe(200);
  });

  it('enforces an explicit clinic role list on requireClinicContext', async () => {
    const admin = await cookieFor('rbac-admin@test.opdflow.local');
    expect((await request(protectedApp).get('/admin-clinic').set('Cookie', admin)).status).toBe(200);

    const doctor = await cookieFor('rbac-doctor@test.opdflow.local');
    const denied = await request(protectedApp).get('/admin-clinic').set('Cookie', doctor);
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('FORBIDDEN');
  });

  it('restricts platform capabilities and admin access to SUPER_ADMIN only', async () => {
    const superAdmin = await cookieFor('rbac-superadmin@test.opdflow.local');
    const metrics = await request(protectedApp).get('/platform-metrics').set('Cookie', superAdmin);
    expect(metrics.status).toBe(200);
    expect(metrics.body).toEqual({
      ok: true,
      platform: { userId: fixtures.superAdmin.id, platform: true, role: 'SUPER_ADMIN' },
    });
    const admin = await request(protectedApp).get('/platform-admin').set('Cookie', superAdmin);
    expect(admin.status).toBe(200);

    for (const email of [
      'rbac-admin@test.opdflow.local',
      'rbac-nomembership@test.opdflow.local',
      'rbac-doctor@test.opdflow.local',
    ]) {
      const cookie = await cookieFor(email);
      const denied = await request(protectedApp).get('/platform-metrics').set('Cookie', cookie);
      expect(denied.status, email).toBe(403);
      expect(denied.body.error.code, email).toBe('FORBIDDEN');
      const deniedAdmin = await request(protectedApp).get('/platform-admin').set('Cookie', cookie);
      expect(deniedAdmin.status, email).toBe(403);
      expect(deniedAdmin.body.error.code, email).toBe('FORBIDDEN');
    }
  });
});
