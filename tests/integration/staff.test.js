import fs from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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
  createClinic,
  createDoctorProfile,
  createUser,
  resetDatabase,
  setActiveClinic,
} from '../helpers/db.js';

const app = createApp();
const PASSWORD = 'TestPassword!2026';
const OUTBOX_DIR = path.resolve(process.cwd(), getEnv().OUTBOX_DIR);

let fx;

async function readInvitationEmails(to) {
  let names;
  try {
    names = (await fs.readdir(OUTBOX_DIR)).filter((name) => name.endsWith('.json')).sort();
  } catch {
    return [];
  }
  const messages = [];
  for (const name of names) {
    const message = JSON.parse(await fs.readFile(path.join(OUTBOX_DIR, name), 'utf8'));
    if (message.kind === 'clinic_invitation' && message.to === to) messages.push(message);
  }
  return messages;
}

async function buildFixtures() {
  const clinicA = await createClinic({
    slug: 'staff-clinic-a',
    name: 'Staff Clinic A',
    displayName: 'Staff Clinic A',
  });
  const clinicB = await createClinic({
    slug: 'staff-clinic-b',
    name: 'Staff Clinic B',
    displayName: 'Staff Clinic B',
  });

  const adminA = await createUser({
    email: 'staff-admin-a@test.opdflow.local',
    name: 'Admin A',
  });
  await addMembership({
    userId: adminA.id,
    clinicId: clinicA.id,
    role: 'CLINIC_ADMIN',
    displayName: 'Admin A',
    isPrimary: true,
  });
  await setActiveClinic(adminA.id, clinicA.id);

  const doctorUserA = await createUser({
    email: 'staff-doctor-a@test.opdflow.local',
    name: 'Doctor A',
  });
  const doctorMembershipA = await addMembership({
    userId: doctorUserA.id,
    clinicId: clinicA.id,
    role: 'DOCTOR',
    displayName: 'Doctor A',
    title: 'Consultant',
  });
  const doctorProfileA = await createDoctorProfile({
    clinicId: clinicA.id,
    membershipId: doctorMembershipA.id,
    specialty: 'Internal Medicine',
  });
  await setActiveClinic(doctorUserA.id, clinicA.id);

  const nurseUserA = await createUser({
    email: 'staff-nurse-a@test.opdflow.local',
    name: 'Nurse A',
  });
  await addMembership({
    userId: nurseUserA.id,
    clinicId: clinicA.id,
    role: 'NURSE',
    displayName: 'Nurse A',
  });
  await setActiveClinic(nurseUserA.id, clinicA.id);

  // Clinic B has a single active admin to exercise last-admin protection.
  const adminB = await createUser({
    email: 'staff-admin-b@test.opdflow.local',
    name: 'Admin B',
  });
  const adminBMembership = await addMembership({
    userId: adminB.id,
    clinicId: clinicB.id,
    role: 'CLINIC_ADMIN',
    displayName: 'Admin B',
    isPrimary: true,
  });
  await setActiveClinic(adminB.id, clinicB.id);

  return {
    clinicA,
    clinicB,
    adminA,
    doctorUserA,
    doctorMembershipA,
    doctorProfileA,
    nurseUserA,
    adminB,
    adminBMembership,
  };
}

describe('staff roster, invitations, and membership management', () => {
  beforeEach(async () => {
    await resetDatabase();
    fx = await buildFixtures();
    resetRateLimitsForTests();
    await fs.rm(OUTBOX_DIR, { recursive: true, force: true });
  });

  afterEach(() => {
    configureRealtimePublisherForTests({
      fetchImpl: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
      retryDelaysMs: [],
    });
  });

  it('lists the clinic roster with counts for clinic admins only and scopes to the active clinic', async () => {
    const admin = await signInAgent(app, 'staff-admin-a@test.opdflow.local', PASSWORD);
    const response = await admin.get('/api/staff');
    expect(response.status).toBe(200);
    expect(response.body.counts).toEqual({
      total: 3,
      active: 3,
      suspended: 0,
      revoked: 0,
      admins: 1,
    });
    const byEmail = new Map(response.body.staff.map((member) => [member.user.email, member]));
    expect(byEmail.get('staff-admin-a@test.opdflow.local')).toMatchObject({
      role: 'CLINIC_ADMIN',
      status: 'ACTIVE',
      isPrimary: true,
      user: { id: fx.adminA.id, name: 'Admin A', email: 'staff-admin-a@test.opdflow.local' },
      doctorProfile: null,
    });
    expect(byEmail.get('staff-doctor-a@test.opdflow.local')).toMatchObject({
      role: 'DOCTOR',
      title: 'Consultant',
      doctorProfile: {
        id: fx.doctorProfileA.id,
        specialty: 'Internal Medicine',
        consultationMinutes: 15,
        isAcceptingQueue: true,
      },
    });
    expect(response.body.staff.every((member) => member.id !== fx.adminBMembership.id)).toBe(true);

    for (const email of ['staff-doctor-a@test.opdflow.local', 'staff-nurse-a@test.opdflow.local']) {
      const agent = await signInAgent(app, email, PASSWORD);
      const denied = await agent.get('/api/staff');
      expect(denied.status, email).toBe(403);
      expect(denied.body.error.code, email).toBe('FORBIDDEN');
      const deniedInvites = await agent.get('/api/staff/invitations');
      expect(deniedInvites.status, email).toBe(403);
      const deniedCreate = await agent
        .post('/api/staff/invitations')
        .set('Origin', APP_ORIGIN)
        .send({ email: 'blocked@test.opdflow.local', role: 'NURSE' });
      expect(deniedCreate.status, email).toBe(403);
    }
  });

  it('creates invitations with hashed tokens, outbox email, audit, and duplicate/member checks', async () => {
    const admin = await signInAgent(app, 'staff-admin-a@test.opdflow.local', PASSWORD);
    const email = 'staff-invitee@test.opdflow.local';

    const created = await admin
      .post('/api/staff/invitations')
      .set('Origin', APP_ORIGIN)
      .send({
        email: '  Staff-Invitee@test.opdflow.local ',
        role: 'DOCTOR',
        title: 'Paediatrician',
        displayName: 'Invited Doctor',
      });
    expect(created.status).toBe(201);
    expect(created.body.emailQueued).toBe(true);
    expect(created.body.invitation).toMatchObject({
      clinicId: fx.clinicA.id,
      email,
      role: 'DOCTOR',
      title: 'Paediatrician',
      status: 'PENDING',
      acceptedAt: null,
      revokedAt: null,
      invitedBy: { id: fx.adminA.id },
    });
    expect(JSON.stringify(created.body)).not.toContain('tokenHash');
    const invitationId = created.body.invitation.id;

    const stored = await prisma.clinicInvitation.findUnique({ where: { id: invitationId } });
    expect(stored.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(stored.acceptedAt).toBeNull();
    expect(stored.revokedAt).toBeNull();

    const emails = await readInvitationEmails(email);
    expect(emails).toHaveLength(1);
    expect(emails[0].subject).toMatch(/Staff Clinic A/);
    const token = new URL(emails[0].link).searchParams.get('token');
    expect(stored.tokenHash).toBe(hashOpaqueToken(token));

    // A doctor profile is not created until the invitation is accepted.
    expect(await prisma.doctorProfile.count({ where: { clinicId: fx.clinicA.id } })).toBe(1);

    const duplicate = await admin
      .post('/api/staff/invitations')
      .set('Origin', APP_ORIGIN)
      .send({ email, role: 'NURSE' });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('INVITATION_PENDING');

    const alreadyMember = await admin
      .post('/api/staff/invitations')
      .set('Origin', APP_ORIGIN)
      .send({ email: 'staff-nurse-a@test.opdflow.local', role: 'NURSE' });
    expect(alreadyMember.status).toBe(409);
    expect(alreadyMember.body.error.code).toBe('ALREADY_A_MEMBER');

    const extraField = await admin
      .post('/api/staff/invitations')
      .set('Origin', APP_ORIGIN)
      .send({ email: 'extra@test.opdflow.local', role: 'NURSE', status: 'ACTIVE' });
    expect(extraField.status).toBe(400);
    expect(extraField.body.error.code).toBe('VALIDATION_ERROR');

    const badRole = await admin
      .post('/api/staff/invitations')
      .set('Origin', APP_ORIGIN)
      .send({ email: 'bad-role@test.opdflow.local', role: 'SUPER_ADMIN' });
    expect(badRole.status).toBe(400);
    expect(badRole.body.error.code).toBe('VALIDATION_ERROR');

    const audit = await prisma.auditLog.findFirst({
      where: { clinicId: fx.clinicA.id, action: 'invitation.created', entityId: invitationId },
    });
    expect(audit).toMatchObject({
      actorUserId: fx.adminA.id,
      entityType: 'ClinicInvitation',
      metadata: { role: 'DOCTOR' },
    });

    // The same email can be invited into another clinic without leaking across tenants.
    const adminB = await signInAgent(app, 'staff-admin-b@test.opdflow.local', PASSWORD);
    const createdB = await adminB
      .post('/api/staff/invitations')
      .set('Origin', APP_ORIGIN)
      .send({ email, role: 'NURSE' });
    expect(createdB.status).toBe(201);
    expect(createdB.body.invitation.clinicId).toBe(fx.clinicB.id);
  });

  it('emits a user notification event when inviting an existing non-member account', async () => {
    const existingUser = await createUser({
      email: 'staff-existing@test.opdflow.local',
      name: 'Existing Person',
    });
    const admin = await signInAgent(app, 'staff-admin-a@test.opdflow.local', PASSWORD);
    const created = await admin
      .post('/api/staff/invitations')
      .set('Origin', APP_ORIGIN)
      .send({ email: 'staff-existing@test.opdflow.local', role: 'RECEPTIONIST' });
    expect(created.status).toBe(201);

    const event = await prisma.realtimeEvent.findFirst({
      where: { eventType: 'notification.created', clinicId: fx.clinicA.id },
      orderBy: { createdAt: 'desc' },
    });
    expect(event.channel).toBe(`user:${existingUser.id}`);
    expect(event.publishedAt).toBeInstanceOf(Date);
    expect(event.payload.data).toEqual({
      kind: 'CLINIC_INVITATION',
      entityId: created.body.invitation.id,
      entityType: 'invitation',
    });
  });

  it('resends and revokes invitations, rotates tokens, filters statuses, and enforces clinic scope', async () => {
    const admin = await signInAgent(app, 'staff-admin-a@test.opdflow.local', PASSWORD);
    const email = 'staff-lifecycle@test.opdflow.local';
    const created = await admin
      .post('/api/staff/invitations')
      .set('Origin', APP_ORIGIN)
      .send({ email, role: 'NURSE' });
    const invitationId = created.body.invitation.id;

    const firstToken = new URL((await readInvitationEmails(email))[0].link).searchParams.get('token');
    const resent = await admin
      .post(`/api/staff/invitations/${invitationId}/resend`)
      .set('Origin', APP_ORIGIN)
      .send({});
    expect(resent.status).toBe(200);
    expect(resent.body.emailQueued).toBe(true);
    expect(resent.body.invitation).toMatchObject({ id: invitationId, status: 'PENDING' });

    const emails = await readInvitationEmails(email);
    expect(emails).toHaveLength(2);
    const secondToken = new URL(emails[1].link).searchParams.get('token');
    expect(secondToken).not.toBe(firstToken);
    expect((await request(app).get(`/api/invitations/${firstToken}`)).status).toBe(404);
    expect((await request(app).get(`/api/invitations/${secondToken}`)).status).toBe(200);

    const auditResent = await prisma.auditLog.findFirst({
      where: { clinicId: fx.clinicA.id, action: 'invitation.resent', entityId: invitationId },
    });
    expect(auditResent.metadata).toEqual({ role: 'NURSE' });

    // Another clinic's admin cannot see or mutate this invitation.
    const adminB = await signInAgent(app, 'staff-admin-b@test.opdflow.local', PASSWORD);
    const crossResend = await adminB
      .post(`/api/staff/invitations/${invitationId}/resend`)
      .set('Origin', APP_ORIGIN)
      .send({});
    expect(crossResend.status).toBe(404);
    const crossRevoke = await adminB
      .delete(`/api/staff/invitations/${invitationId}`)
      .set('Origin', APP_ORIGIN);
    expect(crossRevoke.status).toBe(404);

    const listPending = await admin.get('/api/staff/invitations?status=PENDING');
    expect(listPending.status).toBe(200);
    expect(listPending.body.counts.pending).toBe(1);
    expect(listPending.body.invitations.map((item) => item.id)).toContain(invitationId);

    const revoked = await admin
      .delete(`/api/staff/invitations/${invitationId}`)
      .set('Origin', APP_ORIGIN);
    expect(revoked.status).toBe(200);
    expect(revoked.body.invitation.status).toBe('REVOKED');
    expect(revoked.body.invitation.revokedAt).toEqual(expect.any(String));
    expect((await request(app).get(`/api/invitations/${secondToken}`)).status).toBe(410);

    const listRevoked = await admin.get('/api/staff/invitations?status=REVOKED');
    expect(listRevoked.body.counts).toEqual({
      pending: 0,
      accepted: 0,
      revoked: 1,
      expired: 0,
    });
    expect(listRevoked.body.invitations).toHaveLength(1);

    const revokeAgain = await admin
      .delete(`/api/staff/invitations/${invitationId}`)
      .set('Origin', APP_ORIGIN);
    expect(revokeAgain.status).toBe(409);
    expect(revokeAgain.body.error.code).toBe('INVITATION_ALREADY_REVOKED');

    const resendRevoked = await admin
      .post(`/api/staff/invitations/${invitationId}/resend`)
      .set('Origin', APP_ORIGIN)
      .send({});
    expect(resendRevoked.status).toBe(410);
    expect(resendRevoked.body.error.code).toBe('INVITATION_REVOKED');

    // Expired invitations are reported as EXPIRED rather than PENDING.
    const expired = await admin
      .post('/api/staff/invitations')
      .set('Origin', APP_ORIGIN)
      .send({ email: 'staff-expired@test.opdflow.local', role: 'NURSE' });
    await prisma.clinicInvitation.update({
      where: { id: expired.body.invitation.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    const listExpired = await admin.get('/api/staff/invitations?status=EXPIRED');
    expect(listExpired.status).toBe(200);
    expect(listExpired.body.invitations.map((item) => item.id)).toEqual([
      expired.body.invitation.id,
    ]);
    expect(listExpired.body.invitations[0].status).toBe('EXPIRED');

    const accepted = await admin
      .post('/api/staff/invitations')
      .set('Origin', APP_ORIGIN)
      .send({ email: 'staff-accepted@test.opdflow.local', role: 'NURSE' });
    await prisma.clinicInvitation.update({
      where: { id: accepted.body.invitation.id },
      data: { acceptedAt: new Date() },
    });
    const revokeAccepted = await admin
      .delete(`/api/staff/invitations/${accepted.body.invitation.id}`)
      .set('Origin', APP_ORIGIN);
    expect(revokeAccepted.status).toBe(409);
    expect(revokeAccepted.body.error.code).toBe('INVITATION_ALREADY_ACCEPTED');
    const resendAccepted = await admin
      .post(`/api/staff/invitations/${accepted.body.invitation.id}/resend`)
      .set('Origin', APP_ORIGIN)
      .send({});
    expect(resendAccepted.status).toBe(410);
    expect(resendAccepted.body.error.code).toBe('INVITATION_ALREADY_ACCEPTED');

    const invalidStatus = await admin.get('/api/staff/invitations?status=UNKNOWN');
    expect(invalidStatus.status).toBe(400);
    expect(invalidStatus.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('accepts a doctor invitation, creates the doctor profile, and emits a user notification event', async () => {
    const admin = await signInAgent(app, 'staff-admin-a@test.opdflow.local', PASSWORD);
    const email = 'staff-doctor-invitee@test.opdflow.local';
    const invited = await admin
      .post('/api/staff/invitations')
      .set('Origin', APP_ORIGIN)
      .send({ email, role: 'DOCTOR', title: 'Paediatrician', displayName: 'New Doctor' });
    expect(invited.status).toBe(201);

    const token = new URL((await readInvitationEmails(email))[0].link).searchParams.get('token');
    const preview = await request(app).get(`/api/invitations/${token}`);
    expect(preview.status).toBe(200);
    expect(preview.body.invitation).toMatchObject({
      clinicSlug: 'staff-clinic-a',
      role: 'DOCTOR',
      email,
      title: 'Paediatrician',
    });

    const accepted = await request(app)
      .post('/api/invitations/accept')
      .set('Origin', APP_ORIGIN)
      .send({ token, name: 'New Doctor', password: 'NewDoctorPass!2026' });
    expect(accepted.status).toBe(200);
    expect(accepted.body).toMatchObject({
      accepted: true,
      signedIn: false,
      email,
      role: 'DOCTOR',
      clinic: { displayName: 'Staff Clinic A', slug: 'staff-clinic-a' },
    });

    const user = await prisma.user.findUnique({ where: { email } });
    expect(user).not.toBeNull();
    const membership = await prisma.clinicMembership.findUnique({
      where: { userId_clinicId: { userId: user.id, clinicId: fx.clinicA.id } },
      include: { doctorProfile: true },
    });
    expect(membership).toMatchObject({
      role: 'DOCTOR',
      title: 'Paediatrician',
      status: 'ACTIVE',
      displayName: 'New Doctor',
    });
    expect(membership.doctorProfile).toMatchObject({
      clinicId: fx.clinicA.id,
      membershipId: membership.id,
    });

    const invitation = await prisma.clinicInvitation.findUnique({
      where: { id: invited.body.invitation.id },
    });
    expect(invitation.acceptedAt).toBeInstanceOf(Date);
    expect(invitation.acceptedById).toBe(user.id);

    const audit = await prisma.auditLog.findFirst({
      where: { clinicId: fx.clinicA.id, action: 'invitation.accepted', entityId: invitation.id },
    });
    expect(audit).toMatchObject({
      actorUserId: user.id,
      metadata: { role: 'DOCTOR', newAccount: true },
    });

    const event = await prisma.realtimeEvent.findFirst({
      where: { eventType: 'notification.created', clinicId: fx.clinicA.id },
      orderBy: { createdAt: 'desc' },
    });
    expect(event.channel).toBe(`user:${user.id}`);
    expect(event.payload.data).toEqual({
      kind: 'INVITATION_ACCEPTED',
      entityId: membership.id,
      entityType: 'membership',
    });

    const reuse = await request(app)
      .post('/api/invitations/accept')
      .set('Origin', APP_ORIGIN)
      .send({ token, name: 'New Doctor', password: 'NewDoctorPass!2026' });
    expect(reuse.status).toBe(410);
    expect(reuse.body.error.code).toBe('INVITATION_ALREADY_ACCEPTED');
  });

  it('updates roles and titles, creates doctor profiles on promotion, and audits events', async () => {
    const admin = await signInAgent(app, 'staff-admin-a@test.opdflow.local', PASSWORD);
    const nurseMembership = await prisma.clinicMembership.findFirst({
      where: { clinicId: fx.clinicA.id, userId: fx.nurseUserA.id },
    });

    const promoted = await admin
      .patch(`/api/staff/${nurseMembership.id}`)
      .set('Origin', APP_ORIGIN)
      .send({ role: 'DOCTOR', title: 'Duty Medical Officer' });
    expect(promoted.status).toBe(200);
    expect(promoted.body.staff).toMatchObject({
      id: nurseMembership.id,
      role: 'DOCTOR',
      title: 'Duty Medical Officer',
      status: 'ACTIVE',
      doctorProfile: {
        specialty: null,
        registrationNumber: null,
        consultationMinutes: 15,
        isAcceptingQueue: true,
      },
    });
    const profile = await prisma.doctorProfile.findUnique({
      where: { membershipId: nurseMembership.id },
    });
    expect(profile).not.toBeNull();
    expect(profile.clinicId).toBe(fx.clinicA.id);

    const audit = await prisma.auditLog.findFirst({
      where: { clinicId: fx.clinicA.id, action: 'membership.updated', entityId: nurseMembership.id },
    });
    expect(audit.metadata).toMatchObject({
      changedFields: ['role', 'title'],
      previousRole: 'NURSE',
      role: 'DOCTOR',
      previousStatus: 'ACTIVE',
      status: 'ACTIVE',
    });
    const event = await prisma.realtimeEvent.findFirst({
      where: { eventType: 'membership.changed', clinicId: fx.clinicA.id },
      orderBy: { createdAt: 'desc' },
    });
    expect(event.channel).toBe(`user:${fx.nurseUserA.id}`);
    expect(event.publishedAt).toBeInstanceOf(Date);
    expect(event.payload.data).toEqual({
      clinicId: fx.clinicA.id,
      status: 'ACTIVE',
    });

    const suspended = await admin
      .patch(`/api/staff/${nurseMembership.id}`)
      .set('Origin', APP_ORIGIN)
      .send({ status: 'SUSPENDED' });
    expect(suspended.status).toBe(200);
    expect(suspended.body.staff).toMatchObject({ status: 'SUSPENDED' });
    expect(suspended.body.staff.suspendedAt).toEqual(expect.any(String));
    const suspendAudit = await prisma.auditLog.findFirst({
      where: { clinicId: fx.clinicA.id, action: 'membership.suspended', entityId: nurseMembership.id },
    });
    expect(suspendAudit.metadata).toMatchObject({
      previousStatus: 'ACTIVE',
      status: 'SUSPENDED',
    });

    const reactivated = await admin
      .patch(`/api/staff/${nurseMembership.id}`)
      .set('Origin', APP_ORIGIN)
      .send({ status: 'ACTIVE' });
    expect(reactivated.status).toBe(200);
    expect(reactivated.body.staff).toMatchObject({ status: 'ACTIVE', suspendedAt: null });
    expect(
      await prisma.auditLog.count({
        where: { clinicId: fx.clinicA.id, action: 'membership.reactivated', entityId: nurseMembership.id },
      }),
    ).toBe(1);

    const empty = await admin
      .patch(`/api/staff/${nurseMembership.id}`)
      .set('Origin', APP_ORIGIN)
      .send({});
    expect(empty.status).toBe(400);
    expect(empty.body.error.code).toBe('VALIDATION_ERROR');

    const extra = await admin
      .patch(`/api/staff/${nurseMembership.id}`)
      .set('Origin', APP_ORIGIN)
      .send({ isPrimary: true });
    expect(extra.status).toBe(400);
    expect(extra.body.error.code).toBe('VALIDATION_ERROR');

    const badStatus = await admin
      .patch(`/api/staff/${nurseMembership.id}`)
      .set('Origin', APP_ORIGIN)
      .send({ status: 'REVOKED' });
    expect(badStatus.status).toBe(400);
    expect(badStatus.body.error.code).toBe('VALIDATION_ERROR');

    // Cross-clinic membership updates are not found.
    const adminB = await signInAgent(app, 'staff-admin-b@test.opdflow.local', PASSWORD);
    const crossUpdate = await adminB
      .patch(`/api/staff/${nurseMembership.id}`)
      .set('Origin', APP_ORIGIN)
      .send({ title: 'Cross Clinic' });
    expect(crossUpdate.status).toBe(404);
  });

  it('protects the last active clinic admin from demotion, suspension, or revocation', async () => {
    const adminB = await signInAgent(app, 'staff-admin-b@test.opdflow.local', PASSWORD);

    for (const body of [
      { role: 'NURSE' },
      { status: 'SUSPENDED' },
    ]) {
      const response = await adminB
        .patch(`/api/staff/${fx.adminBMembership.id}`)
        .set('Origin', APP_ORIGIN)
        .send(body);
      expect(response.status, JSON.stringify(body)).toBe(409);
      expect(response.body.error.code, JSON.stringify(body)).toBe('LAST_CLINIC_ADMIN');
    }

    const revoke = await adminB
      .delete(`/api/staff/${fx.adminBMembership.id}`)
      .set('Origin', APP_ORIGIN);
    expect(revoke.status).toBe(409);
    expect(revoke.body.error.code).toBe('LAST_CLINIC_ADMIN');

    const unchanged = await prisma.clinicMembership.findUnique({
      where: { id: fx.adminBMembership.id },
    });
    expect(unchanged).toMatchObject({ role: 'CLINIC_ADMIN', status: 'ACTIVE' });

    // Adding a second active admin lifts the guard.
    const secondAdmin = await createUser({
      email: 'staff-admin-b2@test.opdflow.local',
      name: 'Second Admin B',
    });
    await addMembership({
      userId: secondAdmin.id,
      clinicId: fx.clinicB.id,
      role: 'CLINIC_ADMIN',
      displayName: 'Second Admin B',
    });
    const demoted = await adminB
      .patch(`/api/staff/${fx.adminBMembership.id}`)
      .set('Origin', APP_ORIGIN)
      .send({ role: 'NURSE' });
    expect(demoted.status).toBe(200);
    expect(demoted.body.staff.role).toBe('NURSE');
  });

  it('revokes memberships, blocks revoked changes, and emits membership events', async () => {
    const admin = await signInAgent(app, 'staff-admin-a@test.opdflow.local', PASSWORD);
    const doctorMembership = fx.doctorMembershipA;

    const revoked = await admin
      .delete(`/api/staff/${doctorMembership.id}`)
      .set('Origin', APP_ORIGIN);
    expect(revoked.status).toBe(200);
    expect(revoked.body.staff).toMatchObject({
      id: doctorMembership.id,
      status: 'REVOKED',
      revokedAt: expect.any(String),
    });

    const audit = await prisma.auditLog.findFirst({
      where: { clinicId: fx.clinicA.id, action: 'membership.revoked', entityId: doctorMembership.id },
    });
    expect(audit.metadata).toEqual({
      previousRole: 'DOCTOR',
      previousStatus: 'ACTIVE',
    });
    const event = await prisma.realtimeEvent.findFirst({
      where: { eventType: 'membership.changed', clinicId: fx.clinicA.id },
      orderBy: { createdAt: 'desc' },
    });
    expect(event.channel).toBe(`user:${fx.doctorUserA.id}`);
    expect(event.payload.data).toEqual({ clinicId: fx.clinicA.id, status: 'REVOKED' });

    const updateRevoked = await admin
      .patch(`/api/staff/${doctorMembership.id}`)
      .set('Origin', APP_ORIGIN)
      .send({ title: 'Should Fail' });
    expect(updateRevoked.status).toBe(409);
    expect(updateRevoked.body.error.code).toBe('MEMBERSHIP_REVOKED');

    const revokeAgain = await admin
      .delete(`/api/staff/${doctorMembership.id}`)
      .set('Origin', APP_ORIGIN);
    expect(revokeAgain.status).toBe(409);
    expect(revokeAgain.body.error.code).toBe('MEMBERSHIP_ALREADY_REVOKED');

    // A revoked doctor can be invited back; acceptance reactivates the same membership.
    const reinvited = await admin
      .post('/api/staff/invitations')
      .set('Origin', APP_ORIGIN)
      .send({ email: 'staff-doctor-a@test.opdflow.local', role: 'DOCTOR', title: 'Returning Doctor' });
    expect(reinvited.status).toBe(201);

    const roster = await admin.get('/api/staff');
    expect(roster.body.counts).toMatchObject({ revoked: 1, active: 2 });
    expect(
      roster.body.staff.find((member) => member.id === doctorMembership.id).status,
    ).toBe('REVOKED');

    const events = await prisma.realtimeEvent.findMany({
      where: { clinicId: fx.clinicA.id, eventType: 'membership.changed' },
    });
    expect(events.length).toBeGreaterThanOrEqual(1);
  });
});

it('publishes no-op for an empty event list', async () => {
  const result = await publishRealtimeEvents([]);
  expect(result).toEqual({ ok: true, publishedIds: [], failedIds: [], attempts: 0, error: null });
});
