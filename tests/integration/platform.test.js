import fs from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../server/app.js';
import { getEnv } from '../../server/config/env.js';
import { prisma } from '../../server/lib/prisma.js';
import { resetRateLimitsForTests } from '../../server/lib/rate-limit.js';
import {
  configureRealtimePublisherForTests,
  publishRealtimeEvents,
} from '../../server/lib/realtime-publish.js';
import { hashOpaqueToken } from '../../server/lib/tokens.js';
import { APP_ORIGIN, signInAgent } from '../helpers/auth.js';
import {
  addMembership,
  createAppointment,
  createClinic,
  createDoctorProfile,
  createPatient,
  createQueueEntry,
  createUser,
  resetDatabase,
  setActiveClinic,
} from '../helpers/db.js';

const app = createApp();
const PASSWORD = 'TestPassword!2026';

let fixtures;

async function readInvitationEmails(to) {
  const dir = path.resolve(process.cwd(), getEnv().OUTBOX_DIR);
  let names;
  try {
    names = (await fs.readdir(dir)).filter((name) => name.endsWith('.json')).sort();
  } catch {
    return [];
  }
  const messages = [];
  for (const name of names) {
    const message = JSON.parse(await fs.readFile(path.join(dir, name), 'utf8'));
    if (message.kind === 'clinic_invitation' && message.to === to) messages.push(message);
  }
  return messages;
}

async function buildFixtures() {
  const superAdmin = await createUser({
    email: 'platform-super@test.opdflow.local',
    name: 'Platform Operator',
    platformRole: 'SUPER_ADMIN',
  });

  const clinicActive = await createClinic({
    slug: 'platform-active-clinic',
    name: 'Platform Active Clinic',
    displayName: 'Platform Active Clinic',
  });
  const admin = await createUser({
    email: 'platform-admin@test.opdflow.local',
    name: 'Clinic Admin',
  });
  await addMembership({
    userId: admin.id,
    clinicId: clinicActive.id,
    role: 'CLINIC_ADMIN',
    displayName: 'Clinic Admin',
    isPrimary: true,
  });
  await setActiveClinic(admin.id, clinicActive.id);

  const nurse = await createUser({
    email: 'platform-nurse@test.opdflow.local',
    name: 'Clinic Nurse',
  });
  await addMembership({
    userId: nurse.id,
    clinicId: clinicActive.id,
    role: 'NURSE',
    displayName: 'Clinic Nurse',
  });
  await setActiveClinic(nurse.id, clinicActive.id);

  return { superAdmin, clinicActive, admin, nurse };
}

describe('platform clinic lifecycle and console', () => {
  beforeAll(async () => {
    await resetDatabase();
    fixtures = await buildFixtures();
  });

  beforeEach(async () => {
    resetRateLimitsForTests();
    await fs.rm(path.resolve(process.cwd(), getEnv().OUTBOX_DIR), { recursive: true, force: true });
  });

  afterEach(() => {
    configureRealtimePublisherForTests({
      fetchImpl: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
      retryDelaysMs: [],
    });
  });

  it('restricts every platform route to SUPER_ADMIN', async () => {
    const unauth = await request(app).get('/api/platform/clinics');
    expect(unauth.status).toBe(401);
    expect(unauth.body.error.code).toBe('UNAUTHENTICATED');

    const clinicAdmin = await signInAgent(app, 'platform-admin@test.opdflow.local', PASSWORD);
    for (const [method, url] of [
      ['get', '/api/platform/clinics'],
      ['post', '/api/platform/clinics'],
      ['get', '/api/platform/metrics'],
      ['get', '/api/platform/audit'],
      ['get', '/api/platform/realtime/status'],
      ['post', '/api/platform/realtime/drain'],
      ['post', `/api/platform/clinics/${fixtures.clinicActive.id}/suspend`],
    ]) {
      const response = await clinicAdmin[method](url).set('Origin', APP_ORIGIN).send({});
      expect(response.status, `${method} ${url}`).toBe(403);
      expect(response.body.error.code, `${method} ${url}`).toBe('FORBIDDEN');
    }
  });

  it('creates an onboarding clinic with default opening hours, audit, and a platform event', async () => {
    const superAdmin = await signInAgent(app, 'platform-super@test.opdflow.local', PASSWORD);
    const response = await superAdmin.post('/api/platform/clinics').set('Origin', APP_ORIGIN).send({
      name: 'Himalaya Polyclinic',
      displayName: 'Himalaya Polyclinic Lalitpur',
      slug: 'himalaya-polyclinic',
      phone: '+977-1-5550100',
      email: 'frontdesk@himalaya.example',
      address: 'Jawalakhel, Lalitpur',
    });
    expect(response.status).toBe(201);
    expect(response.body.clinic).toMatchObject({
      slug: 'himalaya-polyclinic',
      name: 'Himalaya Polyclinic',
      displayName: 'Himalaya Polyclinic Lalitpur',
      phone: '+977-1-5550100',
      email: 'frontdesk@himalaya.example',
      address: 'Jawalakhel, Lalitpur',
      timezone: 'Asia/Kathmandu',
      currency: 'NPR',
      status: 'ONBOARDING',
      onboardingStep: 'PROFILE',
      suspendedAt: null,
      hasLogo: false,
      counts: {
        activeMemberships: 0,
        doctors: 0,
        patients: 0,
        appointments: 0,
        queueEntries: 0,
        pendingInvitations: 0,
      },
    });

    const created = await prisma.clinic.findUnique({
      where: { id: response.body.clinic.id },
      include: { openingHours: { orderBy: { dayOfWeek: 'asc' } } },
    });
    expect(created.openingHours).toHaveLength(7);
    for (const day of created.openingHours) {
      expect(day).toMatchObject({
        dayOfWeek: day.dayOfWeek,
        isClosed: day.dayOfWeek === 6,
      });
      expect(day.opensAt.toISOString()).toBe('1970-01-01T09:00:00.000Z');
      expect(day.closesAt.toISOString()).toBe('1970-01-01T17:00:00.000Z');
    }

    const audit = await prisma.auditLog.findFirst({
      where: { clinicId: response.body.clinic.id, action: 'clinic.created' },
    });
    expect(audit).toMatchObject({
      actorUserId: fixtures.superAdmin.id,
      entityType: 'Clinic',
      entityId: response.body.clinic.id,
    });
    expect(audit.metadata).toEqual({
      slug: 'himalaya-polyclinic',
      status: 'ONBOARDING',
      onboardingStep: 'PROFILE',
    });

    const events = await prisma.realtimeEvent.findMany({
      where: { clinicId: response.body.clinic.id, eventType: 'clinic.created' },
    });
    expect(events).toHaveLength(1);
    expect(events[0].channel).toBe('platform:clinics');
    expect(events[0].publishedAt).toBeInstanceOf(Date);
    expect(events[0].payload).toMatchObject({
      v: 1,
      type: 'clinic.created',
      clinicId: null,
      entity: { type: 'clinic', id: response.body.clinic.id, version: 1 },
      data: { status: 'ONBOARDING', onboardingStep: 'PROFILE' },
    });

    const duplicate = await superAdmin.post('/api/platform/clinics').set('Origin', APP_ORIGIN).send({
      name: 'Another Clinic',
      displayName: 'Another Clinic',
      slug: 'himalaya-polyclinic',
    });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('CLINIC_SLUG_TAKEN');

    const badSlug = await superAdmin.post('/api/platform/clinics').set('Origin', APP_ORIGIN).send({
      name: 'Bad Slug Clinic',
      displayName: 'Bad Slug Clinic',
      slug: 'Bad Slug!',
    });
    expect(badSlug.status).toBe(400);
    expect(badSlug.body.error.code).toBe('VALIDATION_ERROR');

    const extraField = await superAdmin.post('/api/platform/clinics').set('Origin', APP_ORIGIN).send({
      name: 'Extra Field Clinic',
      displayName: 'Extra Field Clinic',
      slug: 'extra-field-clinic',
      status: 'ACTIVE',
    });
    expect(extraField.status).toBe(400);
    expect(extraField.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('lists, filters, and searches clinics with aggregate counts only', async () => {
    const superAdmin = await signInAgent(app, 'platform-super@test.opdflow.local', PASSWORD);

    const filtered = await superAdmin.get('/api/platform/clinics?status=ONBOARDING&q=himalaya');
    expect(filtered.status).toBe(200);
    expect(filtered.body.clinics).toHaveLength(1);
    expect(filtered.body.clinics[0].slug).toBe('himalaya-polyclinic');
    const serialized = JSON.stringify(filtered.body);
    expect(serialized).not.toMatch(/patientName|fullName|diagnosis|prescription/i);

    const invalid = await superAdmin.get('/api/platform/clinics?status=UNKNOWN');
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('updates onboarding details, activates on COMPLETE, and notifies active members', async () => {
    const superAdmin = await signInAgent(app, 'platform-super@test.opdflow.local', PASSWORD);
    const created = await superAdmin.post('/api/platform/clinics').set('Origin', APP_ORIGIN).send({
      name: 'Onboarding Clinic',
      displayName: 'Onboarding Clinic',
      slug: 'onboarding-clinic',
    });
    const clinicId = created.body.clinic.id;

    const admin = await createUser({ email: 'onboarding-clinic-admin@test.opdflow.local' });
    await addMembership({
      userId: admin.id,
      clinicId,
      role: 'CLINIC_ADMIN',
      displayName: 'Onboarding Admin',
      isPrimary: true,
    });
    const suspendedMember = await createUser({ email: 'onboarding-clinic-suspended@test.opdflow.local' });
    await addMembership({
      userId: suspendedMember.id,
      clinicId,
      role: 'NURSE',
      status: 'SUSPENDED',
      suspendedAt: new Date(),
    });

    const emptyPatch = await superAdmin
      .patch(`/api/platform/clinics/${clinicId}`)
      .set('Origin', APP_ORIGIN)
      .send({});
    expect(emptyPatch.status).toBe(400);
    expect(emptyPatch.body.error.code).toBe('VALIDATION_ERROR');

    const step = await superAdmin
      .patch(`/api/platform/clinics/${clinicId}`)
      .set('Origin', APP_ORIGIN)
      .send({ displayName: 'Onboarding Clinic Updated', onboardingStep: 'SERVICES' });
    expect(step.status).toBe(200);
    expect(step.body.clinic).toMatchObject({
      displayName: 'Onboarding Clinic Updated',
      status: 'ONBOARDING',
      onboardingStep: 'SERVICES',
    });
    const stepAudit = await prisma.auditLog.findFirst({
      where: { clinicId, action: 'clinic.updated' },
      orderBy: { createdAt: 'desc' },
    });
    expect(stepAudit.metadata).toEqual({
      changedFields: ['displayName', 'onboardingStep'],
      activated: false,
    });

    const activated = await superAdmin
      .patch(`/api/platform/clinics/${clinicId}`)
      .set('Origin', APP_ORIGIN)
      .send({ onboardingStep: 'COMPLETE' });
    expect(activated.status).toBe(200);
    expect(activated.body.clinic).toMatchObject({
      status: 'ACTIVE',
      onboardingStep: 'COMPLETE',
    });

    const actions = await prisma.auditLog.findMany({
      where: { clinicId, action: { in: ['clinic.updated', 'clinic.activated'] } },
      orderBy: { createdAt: 'asc' },
    });
    expect(actions.map((row) => row.action)).toEqual([
      'clinic.updated',
      'clinic.updated',
      'clinic.activated',
    ]);
    expect(actions[2].metadata).toEqual({ previousStatus: 'ONBOARDING', status: 'ACTIVE' });

    const notifications = await prisma.notification.findMany({ where: { clinicId } });
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({
      userId: admin.id,
      kind: 'CLINIC_ACTIVATED',
      entityType: 'clinic',
      entityId: clinicId,
    });
    const memberEvents = await prisma.realtimeEvent.findMany({
      where: { clinicId, eventType: 'membership.changed' },
    });
    expect(memberEvents).toHaveLength(1);
    expect(memberEvents[0].channel).toBe(`user:${admin.id}`);
    expect(memberEvents[0].data ?? memberEvents[0].payload.data).toMatchObject({
      clinicId,
      status: 'ACTIVE',
    });

    const statusEvents = await prisma.realtimeEvent.findMany({
      where: { clinicId, eventType: 'clinic.status_changed' },
    });
    expect(statusEvents).toHaveLength(1);
    expect(statusEvents[0].payload.data).toEqual({ status: 'ACTIVE', onboardingStep: 'COMPLETE' });
    expect(JSON.stringify(statusEvents[0].payload)).not.toContain('Onboarding Clinic Updated');
  });

  it('invites, resends, revokes platform clinic admin invitations with hashed tokens and audits', async () => {
    const superAdmin = await signInAgent(app, 'platform-super@test.opdflow.local', PASSWORD);
    const created = await superAdmin.post('/api/platform/clinics').set('Origin', APP_ORIGIN).send({
      name: 'Invitation Clinic',
      displayName: 'Invitation Clinic',
      slug: 'platform-invitation-clinic',
    });
    const clinicId = created.body.clinic.id;
    const email = 'platform-invitee@test.opdflow.local';

    const invited = await superAdmin
      .post(`/api/platform/clinics/${clinicId}/invite-admin`)
      .set('Origin', APP_ORIGIN)
      .send({ email, name: 'Invited Admin', title: 'Clinic administrator' });
    expect(invited.status).toBe(201);
    expect(invited.body.emailQueued).toBe(true);
    expect(invited.body.invitation).toMatchObject({
      clinicId,
      email,
      role: 'CLINIC_ADMIN',
      title: 'Clinic administrator',
      status: 'PENDING',
      acceptedAt: null,
      revokedAt: null,
    });
    expect(Object.keys(invited.body.invitation).sort()).toEqual([
      'acceptedAt',
      'clinicId',
      'createdAt',
      'email',
      'expiresAt',
      'id',
      'revokedAt',
      'role',
      'status',
      'title',
    ]);
    const invitationId = invited.body.invitation.id;

    const stored = await prisma.clinicInvitation.findUnique({ where: { id: invitationId } });
    expect(stored.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(stored.expiresAt.getTime()).toBeGreaterThan(Date.now() + 6 * 24 * 60 * 60 * 1000);

    const emails = await readInvitationEmails(email);
    expect(emails).toHaveLength(1);
    expect(emails[0].link).toContain('/accept-invitation?token=');
    const firstToken = new URL(emails[0].link).searchParams.get('token');
    expect(stored.tokenHash).toBe(hashOpaqueToken(firstToken));
    expect(JSON.stringify(invited.body)).not.toContain(firstToken);

    const preview = await request(app).get(`/api/invitations/${firstToken}`);
    expect(preview.status).toBe(200);
    expect(preview.body.invitation).toMatchObject({
      clinicSlug: 'platform-invitation-clinic',
      role: 'CLINIC_ADMIN',
      email,
    });

    const duplicate = await superAdmin
      .post(`/api/platform/clinics/${clinicId}/invite-admin`)
      .set('Origin', APP_ORIGIN)
      .send({ email });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('INVITATION_PENDING');

    const auditCreated = await prisma.auditLog.findFirst({
      where: { clinicId, action: 'invitation.created', entityId: invitationId },
    });
    expect(auditCreated.metadata).toEqual({ role: 'CLINIC_ADMIN', source: 'platform' });

    const resent = await superAdmin
      .post(`/api/platform/invitations/${invitationId}/resend`)
      .set('Origin', APP_ORIGIN)
      .send({});
    expect(resent.status).toBe(200);
    expect(resent.body.emailQueued).toBe(true);
    expect(resent.body.invitation).toMatchObject({ id: invitationId, status: 'PENDING' });

    const storedAfterResend = await prisma.clinicInvitation.findUnique({ where: { id: invitationId } });
    expect(storedAfterResend.tokenHash).not.toBe(stored.tokenHash);
    const oldPreview = await request(app).get(`/api/invitations/${firstToken}`);
    expect(oldPreview.status).toBe(404);
    expect(oldPreview.body.error.code).toBe('INVITATION_INVALID');

    const emailsAfterResend = await readInvitationEmails(email);
    expect(emailsAfterResend).toHaveLength(2);
    const secondToken = new URL(emailsAfterResend[1].link).searchParams.get('token');
    expect(storedAfterResend.tokenHash).toBe(hashOpaqueToken(secondToken));
    expect((await request(app).get(`/api/invitations/${secondToken}`)).status).toBe(200);

    const auditResent = await prisma.auditLog.findFirst({
      where: { clinicId, action: 'invitation.resent', entityId: invitationId },
    });
    expect(auditResent.metadata).toEqual({ role: 'CLINIC_ADMIN', source: 'platform' });

    const revoked = await superAdmin
      .delete(`/api/platform/invitations/${invitationId}`)
      .set('Origin', APP_ORIGIN);
    expect(revoked.status).toBe(200);
    expect(revoked.body.invitation.status).toBe('REVOKED');
    expect(revoked.body.invitation.revokedAt).toEqual(expect.any(String));

    const auditRevoked = await prisma.auditLog.findFirst({
      where: { clinicId, action: 'invitation.revoked', entityId: invitationId },
    });
    expect(auditRevoked.metadata).toEqual({ role: 'CLINIC_ADMIN', source: 'platform' });

    const resendRevoked = await superAdmin
      .post(`/api/platform/invitations/${invitationId}/resend`)
      .set('Origin', APP_ORIGIN)
      .send({});
    expect(resendRevoked.status).toBe(410);
    expect(resendRevoked.body.error.code).toBe('INVITATION_REVOKED');

    const revokeAgain = await superAdmin
      .delete(`/api/platform/invitations/${invitationId}`)
      .set('Origin', APP_ORIGIN);
    expect(revokeAgain.status).toBe(409);
    expect(revokeAgain.body.error.code).toBe('INVITATION_ALREADY_REVOKED');

    const unknown = await superAdmin
      .delete('/api/platform/invitations/00000000-0000-4000-8000-000000000000')
      .set('Origin', APP_ORIGIN);
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe('NOT_FOUND');
  });

  it('refuses resending or revoking an accepted invitation', async () => {
    const superAdmin = await signInAgent(app, 'platform-super@test.opdflow.local', PASSWORD);
    const created = await superAdmin.post('/api/platform/clinics').set('Origin', APP_ORIGIN).send({
      name: 'Accepted Clinic',
      displayName: 'Accepted Clinic',
      slug: 'accepted-platform-clinic',
    });
    const clinicId = created.body.clinic.id;
    const invited = await superAdmin
      .post(`/api/platform/clinics/${clinicId}/invite-admin`)
      .set('Origin', APP_ORIGIN)
      .send({ email: 'accepted-platform-invitee@test.opdflow.local' });
    const invitationId = invited.body.invitation.id;
    await prisma.clinicInvitation.update({
      where: { id: invitationId },
      data: { acceptedAt: new Date() },
    });

    const resend = await superAdmin
      .post(`/api/platform/invitations/${invitationId}/resend`)
      .set('Origin', APP_ORIGIN)
      .send({});
    expect(resend.status).toBe(410);
    expect(resend.body.error.code).toBe('INVITATION_ALREADY_ACCEPTED');

    const revoke = await superAdmin
      .delete(`/api/platform/invitations/${invitationId}`)
      .set('Origin', APP_ORIGIN);
    expect(revoke.status).toBe(409);
    expect(revoke.body.error.code).toBe('INVITATION_ALREADY_ACCEPTED');
  });

  it('suspends a clinic with explicit confirmation, blocks access, and reactivates it', async () => {
    const superAdmin = await signInAgent(app, 'platform-super@test.opdflow.local', PASSWORD);
    const clinic = await createClinic({
      slug: 'suspend-flow-clinic',
      name: 'Suspend Flow Clinic',
      displayName: 'Suspend Flow Clinic',
    });
    const admin = await createUser({ email: 'suspend-flow-admin@test.opdflow.local' });
    await addMembership({
      userId: admin.id,
      clinicId: clinic.id,
      role: 'CLINIC_ADMIN',
      displayName: 'Suspend Admin',
      isPrimary: true,
    });
    await setActiveClinic(admin.id, clinic.id);
    const doctorUser = await createUser({ email: 'suspend-flow-doctor@test.opdflow.local' });
    const doctorMembership = await addMembership({
      userId: doctorUser.id,
      clinicId: clinic.id,
      role: 'DOCTOR',
      displayName: 'Suspend Doctor',
    });
    const doctorProfile = await createDoctorProfile({
      clinicId: clinic.id,
      membershipId: doctorMembership.id,
    });
    await setActiveClinic(doctorUser.id, clinic.id);

    const adminAgent = await signInAgent(app, 'suspend-flow-admin@test.opdflow.local', PASSWORD);

    const missingConfirm = await superAdmin
      .post(`/api/platform/clinics/${clinic.id}/suspend`)
      .set('Origin', APP_ORIGIN)
      .send({});
    expect(missingConfirm.status).toBe(400);
    expect(missingConfirm.body.error.code).toBe('VALIDATION_ERROR');

    const falseConfirm = await superAdmin
      .post(`/api/platform/clinics/${clinic.id}/suspend`)
      .set('Origin', APP_ORIGIN)
      .send({ confirm: false });
    expect(falseConfirm.status).toBe(400);
    expect(falseConfirm.body.error.code).toBe('VALIDATION_ERROR');

    const extraField = await superAdmin
      .post(`/api/platform/clinics/${clinic.id}/suspend`)
      .set('Origin', APP_ORIGIN)
      .send({ confirm: true, status: 'ACTIVE' });
    expect(extraField.status).toBe(400);
    expect(extraField.body.error.code).toBe('VALIDATION_ERROR');

    const suspended = await superAdmin
      .post(`/api/platform/clinics/${clinic.id}/suspend`)
      .set('Origin', APP_ORIGIN)
      .send({ confirm: true, reason: 'Onboarding documents pending' });
    expect(suspended.status).toBe(200);
    expect(suspended.body.clinic).toMatchObject({
      id: clinic.id,
      status: 'SUSPENDED',
      suspendedAt: expect.any(String),
    });

    const audit = await prisma.auditLog.findFirst({
      where: { clinicId: clinic.id, action: 'clinic.suspended' },
    });
    expect(audit).toMatchObject({
      actorUserId: fixtures.superAdmin.id,
      entityType: 'Clinic',
      entityId: clinic.id,
      metadata: { reason: 'Onboarding documents pending' },
    });

    const notifications = await prisma.notification.findMany({
      where: { clinicId: clinic.id, kind: 'CLINIC_SUSPENDED' },
      orderBy: { createdAt: 'asc' },
    });
    expect(notifications.map((notification) => notification.userId).sort()).toEqual(
      [admin.id, doctorUser.id].sort(),
    );
    const statusEvent = await prisma.realtimeEvent.findFirst({
      where: { clinicId: clinic.id, eventType: 'clinic.status_changed' },
      orderBy: { createdAt: 'desc' },
    });
    expect(statusEvent.channel).toBe('platform:clinics');
    expect(statusEvent.payload.data).toMatchObject({ status: 'SUSPENDED' });

    // Existing clinic sessions are blocked immediately.
    const clinicResponse = await adminAgent.get('/api/clinic');
    expect(clinicResponse.status).toBe(403);
    expect(clinicResponse.body.error.code).toBe('CLINIC_SUSPENDED');
    const staffResponse = await adminAgent.get('/api/staff');
    expect(staffResponse.status).toBe(403);
    expect(staffResponse.body.error.code).toBe('CLINIC_SUSPENDED');
    const tokenResponse = await adminAgent.get('/api/realtime/token');
    expect(tokenResponse.status).toBe(403);
    expect(tokenResponse.body.error.code).toBe('CLINIC_SUSPENDED');
    const switchResponse = await adminAgent
      .post('/api/me/active-clinic')
      .set('Origin', APP_ORIGIN)
      .send({ clinicId: clinic.id });
    expect(switchResponse.status).toBe(403);
    expect(switchResponse.body.error.code).toBe('CLINIC_SUSPENDED');

    // Inviting into a suspended clinic is refused.
    const inviteSuspended = await superAdmin
      .post(`/api/platform/clinics/${clinic.id}/invite-admin`)
      .set('Origin', APP_ORIGIN)
      .send({ email: 'suspended-invite@test.opdflow.local' });
    expect(inviteSuspended.status).toBe(409);
    expect(inviteSuspended.body.error.code).toBe('CLINIC_SUSPENDED');

    const suspendAgain = await superAdmin
      .post(`/api/platform/clinics/${clinic.id}/suspend`)
      .set('Origin', APP_ORIGIN)
      .send({ confirm: true });
    expect(suspendAgain.status).toBe(409);
    expect(suspendAgain.body.error.code).toBe('CLINIC_ALREADY_SUSPENDED');

    const reactivateExtra = await superAdmin
      .post(`/api/platform/clinics/${clinic.id}/reactivate`)
      .set('Origin', APP_ORIGIN)
      .send({ status: 'ACTIVE' });
    expect(reactivateExtra.status).toBe(400);
    expect(reactivateExtra.body.error.code).toBe('VALIDATION_ERROR');

    const reactivated = await superAdmin
      .post(`/api/platform/clinics/${clinic.id}/reactivate`)
      .set('Origin', APP_ORIGIN)
      .send({});
    expect(reactivated.status).toBe(200);
    expect(reactivated.body.clinic).toMatchObject({
      id: clinic.id,
      status: 'ACTIVE',
      onboardingStep: 'COMPLETE',
      suspendedAt: null,
    });

    const reactivatedAudit = await prisma.auditLog.findFirst({
      where: { clinicId: clinic.id, action: 'clinic.reactivated' },
    });
    expect(reactivatedAudit.metadata).toEqual({ status: 'ACTIVE' });
    expect(
      await prisma.notification.count({
        where: { clinicId: clinic.id, kind: 'CLINIC_REACTIVATED' },
      }),
    ).toBe(2);

    expect((await adminAgent.get('/api/clinic')).status).toBe(200);
    expect((await adminAgent.get('/api/realtime/token')).status).toBe(200);
    const doctorToken = await (await signInAgent(app, 'suspend-flow-doctor@test.opdflow.local', PASSWORD)).get(
      '/api/realtime/token',
    );
    expect(doctorToken.status).toBe(200);
    expect(doctorToken.body).toMatchObject({ clinicId: clinic.id, role: 'DOCTOR' });
    expect(await prisma.doctorProfile.findUnique({ where: { id: doctorProfile.id } })).not.toBeNull();

    const reactivateActive = await superAdmin
      .post(`/api/platform/clinics/${clinic.id}/reactivate`)
      .set('Origin', APP_ORIGIN)
      .send({});
    expect(reactivateActive.status).toBe(409);
    expect(reactivateActive.body.error.code).toBe('CLINIC_NOT_SUSPENDED');
  });

  it('computes platform metrics from aggregate rows only and validates the range', async () => {
    const superAdmin = await signInAgent(app, 'platform-super@test.opdflow.local', PASSWORD);
    const clinic = await createClinic({ slug: 'metrics-clinic', name: 'Metrics Clinic' });
    const doctorUser = await createUser({ email: 'metrics-doctor@test.opdflow.local' });
    const doctorMembership = await addMembership({
      userId: doctorUser.id,
      clinicId: clinic.id,
      role: 'DOCTOR',
    });
    const doctorProfile = await createDoctorProfile({
      clinicId: clinic.id,
      membershipId: doctorMembership.id,
    });
    const admin = await createUser({ email: 'metrics-admin@test.opdflow.local' });
    await addMembership({ userId: admin.id, clinicId: clinic.id, role: 'CLINIC_ADMIN' });
    const patient = await createPatient({
      clinicId: clinic.id,
      createdById: admin.id,
      patientCode: 'M-001',
      fullName: 'Sensitive Patient Name',
    });
    const now = new Date();
    const appointment = await createAppointment({
      clinicId: clinic.id,
      patientId: patient.id,
      doctorId: doctorProfile.id,
      createdById: admin.id,
      scheduledStart: new Date(now.getTime() + 60 * 60 * 1000),
      scheduledEnd: new Date(now.getTime() + 90 * 60 * 1000),
    });
    await createQueueEntry({
      clinicId: clinic.id,
      patientId: patient.id,
      createdById: admin.id,
      assignedDoctorId: doctorProfile.id,
      appointmentId: appointment.id,
      counterDate: new Date('2026-12-20T00:00:00.000Z'),
    });

    const from = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const to = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const response = await superAdmin.get(`/api/platform/metrics?from=${from}&to=${to}`);
    expect(response.status).toBe(200);
    expect(response.body.range.from).toBe(`${from}T00:00:00.000Z`);
    expect(response.body.range.to).toBe(`${to}T23:59:59.999Z`);
    const row = response.body.clinics.find((item) => item.clinicId === clinic.id);
    expect(row).toMatchObject({
      slug: 'metrics-clinic',
      status: 'ACTIVE',
      activeMemberships: 2,
      appointments: 1,
      queueEntries: 1,
    });
    expect(response.body.totals.clinics).toBe(response.body.clinics.length);
    expect(
      response.body.totals.appointments,
    ).toBe(response.body.clinics.reduce((sum, item) => sum + item.appointments, 0));
    expect(JSON.stringify(response.body)).not.toContain('Sensitive Patient Name');

    const reversed = await superAdmin.get('/api/platform/metrics?from=2026-12-10&to=2026-12-01');
    expect(reversed.status).toBe(400);
    expect(reversed.body.error.code).toBe('VALIDATION_ERROR');

    const tooWide = await superAdmin.get('/api/platform/metrics?from=2024-01-01&to=2026-12-31');
    expect(tooWide.status).toBe(400);
    expect(tooWide.body.error.code).toBe('VALIDATION_ERROR');

    const invalidDate = await superAdmin.get('/api/platform/metrics?from=not-a-date');
    expect(invalidDate.status).toBe(400);
    expect(invalidDate.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('serves the platform audit log with an action allowlist, clinic filter, and pagination', async () => {
    const superAdmin = await signInAgent(app, 'platform-super@test.opdflow.local', PASSWORD);
    await prisma.auditLog.create({
      data: {
        clinicId: fixtures.clinicActive.id,
        actorUserId: fixtures.admin.id,
        action: 'unrelated.clinic.action',
        entityType: 'Clinic',
        entityId: fixtures.clinicActive.id,
      },
    });

    const all = await superAdmin.get('/api/platform/audit?limit=2&page=1');
    expect(all.status).toBe(200);
    expect(all.body.logs).toHaveLength(2);
    expect(all.body.pagination).toMatchObject({ page: 1, limit: 2, totalPages: expect.any(Number) });
    expect(all.body.pagination.total).toBeGreaterThan(2);
    for (const log of all.body.logs) {
      expect(log.action).not.toBe('unrelated.clinic.action');
      expect(log).not.toHaveProperty('ipHash');
    }

    const suspendedLogs = await superAdmin.get('/api/platform/audit?action=clinic.suspended');
    expect(suspendedLogs.status).toBe(200);
    expect(suspendedLogs.body.logs.length).toBeGreaterThanOrEqual(1);
    expect(suspendedLogs.body.logs.every((log) => log.action === 'clinic.suspended')).toBe(true);

    const byClinic = await superAdmin.get(
      `/api/platform/audit?clinicId=${fixtures.clinicActive.id}&limit=100`,
    );
    expect(byClinic.status).toBe(200);
    expect(
      byClinic.body.logs.some((log) => log.action === 'unrelated.clinic.action'),
    ).toBe(false);

    const unknownAction = await superAdmin.get('/api/platform/audit?action=clinic.nonexistent');
    expect(unknownAction.status).toBe(400);
    expect(unknownAction.body.error.code).toBe('VALIDATION_ERROR');

    const invalidClinic = await superAdmin.get('/api/platform/audit?clinicId=not-a-uuid');
    expect(invalidClinic.status).toBe(400);
    expect(invalidClinic.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('reports realtime event counts and drains stale unpublished events with retries and retention purge', async () => {
    await prisma.realtimeEvent.deleteMany();
    const superAdmin = await signInAgent(app, 'platform-super@test.opdflow.local', PASSWORD);
    const old = new Date(Date.now() - 5 * 60 * 1000);
    const expired = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    const makeEvent = (overrides) =>
      prisma.realtimeEvent.create({
        data: {
          id: overrides.id,
          clinicId: null,
          channel: 'platform:clinics',
          eventType: 'clinic.created',
          entityType: 'clinic',
          entityId: '00000000-0000-4000-8000-000000000001',
          entityVersion: 1,
          payload: { id: overrides.id, type: 'clinic.created', data: { status: 'ONBOARDING' } },
          occurredAt: overrides.createdAt || new Date(),
          ...overrides,
        },
      });
    const staleId = '00000000-0000-4000-8000-000000000011';
    const freshId = '00000000-0000-4000-8000-000000000012';
    const expiredId = '00000000-0000-4000-8000-000000000013';
    await makeEvent({ id: staleId, createdAt: old });
    await makeEvent({ id: freshId, createdAt: new Date() });
    await makeEvent({ id: expiredId, createdAt: expired });

    const status = await superAdmin.get('/api/platform/realtime/status');
    expect(status.status).toBe(200);
    expect(status.body).toMatchObject({
      windowDays: 7,
      publishConfigured: true,
      unpublished: 2,
      failed: 0,
    });
    expect(status.body.total).toBe(2);
    expect(status.body.oldestUnpublishedAt).toBe(old.toISOString());

    // Simulate publish failure: the request still succeeds and rows remain for drain.
    configureRealtimePublisherForTests({
      fetchImpl: async () => new Response('nope', { status: 503 }),
      retryDelaysMs: [],
    });
    const failedDrain = await superAdmin
      .post('/api/platform/realtime/drain')
      .set('Origin', APP_ORIGIN)
      .send({});
    expect(failedDrain.status).toBe(200);
    expect(failedDrain.body).toEqual({ selected: 1, published: 0, failed: 1, deleted: 1 });
    const staleAfterFailure = await prisma.realtimeEvent.findUnique({ where: { id: staleId } });
    expect(staleAfterFailure.publishedAt).toBeNull();
    expect(staleAfterFailure.attempts).toBeGreaterThanOrEqual(1);
    expect(staleAfterFailure.lastError).toMatch(/503/);
    expect(await prisma.realtimeEvent.findUnique({ where: { id: expiredId } })).toBeNull();
    expect(await prisma.realtimeEvent.findUnique({ where: { id: freshId } })).not.toBeNull();

    const audit = await prisma.auditLog.findFirst({
      where: { action: 'platform.realtime.drained' },
      orderBy: { createdAt: 'desc' },
    });
    expect(audit).toMatchObject({
      clinicId: null,
      actorUserId: fixtures.superAdmin.id,
      metadata: { selected: 1, published: 0, failed: 1, deleted: 1 },
    });

    configureRealtimePublisherForTests({
      fetchImpl: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
      retryDelaysMs: [],
    });
    const drained = await superAdmin
      .post('/api/platform/realtime/drain')
      .set('Origin', APP_ORIGIN)
      .send({});
    expect(drained.status).toBe(200);
    expect(drained.body).toEqual({ selected: 1, published: 1, failed: 0, deleted: 0 });
    const published = await prisma.realtimeEvent.findUnique({ where: { id: staleId } });
    expect(published.publishedAt).toBeInstanceOf(Date);
    expect(published.lastError).toBeNull();
    const stillFresh = await prisma.realtimeEvent.findUnique({ where: { id: freshId } });
    expect(stillFresh.publishedAt).toBeNull();
  });

  it('rate limits realtime drain calls per platform operator', async () => {
    const superAdmin = await signInAgent(app, 'platform-super@test.opdflow.local', PASSWORD);
    for (let attempt = 1; attempt <= 6; attempt += 1) {
      const response = await superAdmin
        .post('/api/platform/realtime/drain')
        .set('Origin', APP_ORIGIN)
        .send({});
      expect(response.status, `attempt ${attempt}`).toBe(200);
    }
    const blocked = await superAdmin
      .post('/api/platform/realtime/drain')
      .set('Origin', APP_ORIGIN)
      .send({});
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThanOrEqual(1);
  });
});

it('publishes no-op for an empty event list', async () => {
  const result = await publishRealtimeEvents([]);
  expect(result).toEqual({ ok: true, publishedIds: [], failedIds: [], attempts: 0, error: null });
});
