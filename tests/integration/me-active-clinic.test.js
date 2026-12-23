import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../server/app.js';
import { prisma } from '../../server/lib/prisma.js';
import { resetRateLimitsForTests } from '../../server/lib/rate-limit.js';
import { APP_ORIGIN, signInAgent } from '../helpers/auth.js';
import {
  addMembership,
  createClinic,
  createUser,
  resetDatabase,
  setActiveClinic,
} from '../helpers/db.js';

const app = createApp();
const PASSWORD = 'TestPassword!2026';

let fixtures;

async function buildFixtures() {
  const clinicA = await createClinic({ slug: 'switch-clinic-a', name: 'Switch Clinic A' });
  const clinicB = await createClinic({
    slug: 'switch-clinic-b',
    name: 'Switch Clinic B',
    displayName: 'Switch Clinic B Display',
  });
  const clinicOnboarding = await createClinic({
    slug: 'switch-onboarding',
    name: 'Switch Onboarding Clinic',
    status: 'ONBOARDING',
  });
  const clinicSuspended = await createClinic({
    slug: 'switch-suspended',
    name: 'Switch Suspended Clinic',
    status: 'SUSPENDED',
  });
  const clinicC = await createClinic({ slug: 'switch-clinic-c', name: 'Switch Clinic C' });
  const clinicOther = await createClinic({ slug: 'switch-other', name: 'Switch Other Clinic' });

  const member = await createUser({ email: 'switch-member@test.opdflow.local', name: 'Switch Member' });
  await addMembership({
    userId: member.id,
    clinicId: clinicA.id,
    role: 'CLINIC_ADMIN',
    isPrimary: true,
  });
  await addMembership({
    userId: member.id,
    clinicId: clinicB.id,
    role: 'RECEPTIONIST',
    title: 'Front desk',
  });
  await addMembership({ userId: member.id, clinicId: clinicOnboarding.id, role: 'NURSE' });
  await addMembership({ userId: member.id, clinicId: clinicSuspended.id, role: 'NURSE' });
  await addMembership({
    userId: member.id,
    clinicId: clinicC.id,
    role: 'NURSE',
    status: 'SUSPENDED',
    suspendedAt: new Date(),
  });
  await setActiveClinic(member.id, clinicA.id);

  const prefSuspended = await createUser({
    email: 'switch-pref-suspended@test.opdflow.local',
    name: 'Pref Suspended',
  });
  await addMembership({ userId: prefSuspended.id, clinicId: clinicA.id, role: 'NURSE' });
  await addMembership({
    userId: prefSuspended.id,
    clinicId: clinicC.id,
    role: 'NURSE',
    status: 'SUSPENDED',
    suspendedAt: new Date(),
  });
  await setActiveClinic(prefSuspended.id, clinicC.id);

  return {
    clinicA,
    clinicB,
    clinicC,
    clinicOnboarding,
    clinicSuspended,
    clinicOther,
    member,
    prefSuspended,
  };
}

async function preferenceFor(userId) {
  return prisma.userPreference.findUnique({ where: { userId } });
}

describe('POST /api/me/active-clinic', () => {
  beforeAll(async () => {
    await resetDatabase();
    fixtures = await buildFixtures();
  });

  beforeEach(() => {
    resetRateLimitsForTests();
  });

  it('requires an authenticated session', async () => {
    const response = await request(app)
      .post('/api/me/active-clinic')
      .set('Origin', APP_ORIGIN)
      .send({ clinicId: fixtures.clinicA.id });
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('persists the active clinic and returns the resolved /api/me context', async () => {
    const agent = await signInAgent(app, 'switch-member@test.opdflow.local', PASSWORD);
    const before = await agent.get('/api/me');
    expect(before.body.activeClinic.id).toBe(fixtures.clinicA.id);

    const switched = await agent
      .post('/api/me/active-clinic')
      .set('Origin', APP_ORIGIN)
      .send({ clinicId: fixtures.clinicB.id });
    expect(switched.status).toBe(200);
    expect(switched.headers['cache-control']).toBe('no-store');
    expect(Object.keys(switched.body).sort()).toEqual(['activeClinic', 'memberships', 'realtime', 'user']);
    expect(switched.body.activeClinic).toMatchObject({
      id: fixtures.clinicB.id,
      displayName: 'Switch Clinic B Display',
      role: 'RECEPTIONIST',
      status: 'ACTIVE',
      membershipStatus: 'ACTIVE',
    });
    expect(switched.body.memberships).toHaveLength(5);

    const pref = await preferenceFor(fixtures.member.id);
    expect(pref.activeClinicId).toBe(fixtures.clinicB.id);

    const after = await agent.get('/api/me');
    expect(after.body.activeClinic.id).toBe(fixtures.clinicB.id);
    expect(after.body.activeClinic.role).toBe('RECEPTIONIST');

    const token = await agent.get('/api/realtime/token');
    expect(token.status).toBe(200);
    expect(token.body.clinicId).toBe(fixtures.clinicB.id);
    expect(token.body.role).toBe('RECEPTIONIST');
  });

  it('accepts mixed-case clinic IDs and normalizes them', async () => {
    const agent = await signInAgent(app, 'switch-member@test.opdflow.local', PASSWORD);
    const response = await agent
      .post('/api/me/active-clinic')
      .set('Origin', APP_ORIGIN)
      .send({ clinicId: fixtures.clinicA.id.toUpperCase() });
    expect(response.status).toBe(200);
    expect(response.body.activeClinic.id).toBe(fixtures.clinicA.id);
    expect((await preferenceFor(fixtures.member.id)).activeClinicId).toBe(fixtures.clinicA.id);
  });

  it('rejects clinics the user is not a member of without changing the preference', async () => {
    const agent = await signInAgent(app, 'switch-member@test.opdflow.local', PASSWORD);
    await agent
      .post('/api/me/active-clinic')
      .set('Origin', APP_ORIGIN)
      .send({ clinicId: fixtures.clinicA.id });

    const response = await agent
      .post('/api/me/active-clinic')
      .set('Origin', APP_ORIGIN)
      .send({ clinicId: fixtures.clinicOther.id });
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('CLINIC_ACCESS_DENIED');
    expect((await preferenceFor(fixtures.member.id)).activeClinicId).toBe(fixtures.clinicA.id);
  });

  it('rejects suspended memberships, suspended clinics, and onboarding clinics', async () => {
    const agent = await signInAgent(app, 'switch-member@test.opdflow.local', PASSWORD);
    await agent
      .post('/api/me/active-clinic')
      .set('Origin', APP_ORIGIN)
      .send({ clinicId: fixtures.clinicA.id });

    const suspendedMembership = await agent
      .post('/api/me/active-clinic')
      .set('Origin', APP_ORIGIN)
      .send({ clinicId: fixtures.clinicC.id });
    expect(suspendedMembership.status).toBe(403);
    expect(suspendedMembership.body.error.code).toBe('MEMBERSHIP_INACTIVE');

    const suspendedClinic = await agent
      .post('/api/me/active-clinic')
      .set('Origin', APP_ORIGIN)
      .send({ clinicId: fixtures.clinicSuspended.id });
    expect(suspendedClinic.status).toBe(403);
    expect(suspendedClinic.body.error.code).toBe('CLINIC_SUSPENDED');

    const onboarding = await agent
      .post('/api/me/active-clinic')
      .set('Origin', APP_ORIGIN)
      .send({ clinicId: fixtures.clinicOnboarding.id });
    expect(onboarding.status).toBe(403);
    expect(onboarding.body.error.code).toBe('CLINIC_NOT_ACTIVE');

    expect((await preferenceFor(fixtures.member.id)).activeClinicId).toBe(fixtures.clinicA.id);
  });

  it('validates the body and rejects unknown fields', async () => {
    const agent = await signInAgent(app, 'switch-member@test.opdflow.local', PASSWORD);

    const missing = await agent.post('/api/me/active-clinic').set('Origin', APP_ORIGIN).send({});
    expect(missing.status).toBe(400);
    expect(missing.body.error.code).toBe('VALIDATION_ERROR');
    expect(missing.body.error.details).toEqual([{ field: 'clinicId', message: expect.any(String) }]);

    const malformed = await agent
      .post('/api/me/active-clinic')
      .set('Origin', APP_ORIGIN)
      .send({ clinicId: 'not-a-uuid' });
    expect(malformed.status).toBe(400);
    expect(malformed.body.error.code).toBe('VALIDATION_ERROR');

    const extra = await agent
      .post('/api/me/active-clinic')
      .set('Origin', APP_ORIGIN)
      .send({ clinicId: fixtures.clinicB.id, role: 'CLINIC_ADMIN' });
    expect(extra.status).toBe(400);
    expect(extra.body.error.code).toBe('VALIDATION_ERROR');

    const noOrigin = await agent.post('/api/me/active-clinic').send({ clinicId: fixtures.clinicB.id });
    expect(noOrigin.status).toBe(403);
    expect(noOrigin.body.error.code).toBe('ORIGIN_NOT_ALLOWED');
  });

  it('allows a user whose saved preference points to a suspended membership to switch to an active clinic', async () => {
    const agent = await signInAgent(app, 'switch-pref-suspended@test.opdflow.local', PASSWORD);
    const before = await agent.get('/api/me');
    expect(before.body.activeClinic.id).toBe(fixtures.clinicC.id);
    expect(before.body.activeClinic.membershipStatus).toBe('SUSPENDED');

    const switched = await agent
      .post('/api/me/active-clinic')
      .set('Origin', APP_ORIGIN)
      .send({ clinicId: fixtures.clinicA.id });
    expect(switched.status).toBe(200);
    expect(switched.body.activeClinic).toMatchObject({
      id: fixtures.clinicA.id,
      status: 'ACTIVE',
      membershipStatus: 'ACTIVE',
      role: 'NURSE',
    });
    expect((await preferenceFor(fixtures.prefSuspended.id)).activeClinicId).toBe(fixtures.clinicA.id);
  });
});
