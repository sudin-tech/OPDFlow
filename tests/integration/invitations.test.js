import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../server/app.js';
import { prisma } from '../../server/lib/prisma.js';
import { verifyPassword } from '../../server/lib/password.js';
import { resetRateLimitsForTests } from '../../server/lib/rate-limit.js';
import { generateOpaqueToken, hashOpaqueToken } from '../../server/lib/tokens.js';
import { APP_ORIGIN, signInAgent } from '../helpers/auth.js';
import {
  addMembership,
  createClinic,
  createInvitation,
  createUser,
  resetDatabase,
  setActiveClinic,
} from '../helpers/db.js';

const app = createApp();
const PASSWORD = 'TestPassword!2026';

let fixtures;

async function buildFixtures() {
  const clinicActive = await createClinic({
    slug: 'invite-clinic-a',
    name: 'Invitation Clinic A',
    displayName: 'Invitation Clinic A Display',
  });
  const clinicSecond = await createClinic({
    slug: 'invite-clinic-b',
    name: 'Invitation Clinic B',
    displayName: 'Invitation Clinic B Display',
  });
  const clinicOnboarding = await createClinic({
    slug: 'invite-onboarding',
    name: 'Invitation Onboarding Clinic',
    status: 'ONBOARDING',
  });
  const clinicSuspended = await createClinic({
    slug: 'invite-suspended',
    name: 'Invitation Suspended Clinic',
    status: 'SUSPENDED',
  });

  const inviter = await createUser({
    email: 'inviter@test.opdflow.local',
    name: 'Inviting Admin',
  });
  await addMembership({
    userId: inviter.id,
    clinicId: clinicActive.id,
    role: 'CLINIC_ADMIN',
    isPrimary: true,
  });
  await setActiveClinic(inviter.id, clinicActive.id);

  const existingUser = await createUser({
    email: 'existing-invite@test.opdflow.local',
    name: 'Existing Invitee',
  });
  await addMembership({
    userId: existingUser.id,
    clinicId: clinicActive.id,
    role: 'RECEPTIONIST',
    isPrimary: true,
  });
  await setActiveClinic(existingUser.id, clinicActive.id);

  const mismatchUser = await createUser({
    email: 'mismatch-invite@test.opdflow.local',
    name: 'Mismatch User',
  });
  await addMembership({ userId: mismatchUser.id, clinicId: clinicActive.id, role: 'NURSE' });
  await setActiveClinic(mismatchUser.id, clinicActive.id);

  const rejoinUser = await createUser({
    email: 'rejoin-invite@test.opdflow.local',
    name: 'Rejoin User',
  });
  await addMembership({
    userId: rejoinUser.id,
    clinicId: clinicActive.id,
    role: 'NURSE',
    isPrimary: true,
  });
  await addMembership({
    userId: rejoinUser.id,
    clinicId: clinicSecond.id,
    role: 'NURSE',
    status: 'REVOKED',
    revokedAt: new Date(),
  });
  await setActiveClinic(rejoinUser.id, clinicActive.id);

  return {
    clinicActive,
    clinicSecond,
    clinicOnboarding,
    clinicSuspended,
    inviter,
    existingUser,
    mismatchUser,
    rejoinUser,
  };
}

async function invite({
  clinicId = fixtures.clinicActive.id,
  email,
  role = 'NURSE',
  title = null,
  token = generateOpaqueToken(),
  expiresAt,
  acceptedAt = null,
  acceptedById = null,
  revokedAt = null,
}) {
  if (acceptedAt === null && revokedAt === null) {
    // The partial unique index allows only one pending invitation per
    // clinic + email; older pending fixtures from earlier tests are withdrawn.
    await prisma.clinicInvitation.updateMany({
      where: {
        clinicId,
        email: { equals: email, mode: 'insensitive' },
        acceptedAt: null,
        revokedAt: null,
      },
      data: { revokedAt: new Date() },
    });
  }
  const invitation = await createInvitation({
    clinicId,
    invitedById: fixtures.inviter.id,
    email,
    role,
    title,
    token,
    ...(expiresAt ? { expiresAt } : {}),
    acceptedAt,
    acceptedById,
    revokedAt,
  });
  return { invitation, token };
}

function acceptRequest(body, { origin = APP_ORIGIN, agent = null, contentType = 'application/json' } = {}) {
  const requestBuilder = agent ? agent.post('/api/invitations/accept') : request(app).post('/api/invitations/accept');
  if (origin) requestBuilder.set('Origin', origin);
  requestBuilder.set('Content-Type', contentType);
  return requestBuilder.send(body);
}

describe('invitation preview and acceptance', () => {
  beforeAll(async () => {
    await resetDatabase();
    fixtures = await buildFixtures();
  });

  beforeEach(() => {
    resetRateLimitsForTests();
  });

  it('returns a sanitized preview to the holder of a valid token', async () => {
    const expiresAt = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
    const { token } = await invite({
      email: 'preview@test.opdflow.local',
      role: 'NURSE',
      title: 'Triage nurse',
      expiresAt,
    });

    const response = await request(app).get(`/api/invitations/${token}`);
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toEqual({
      invitation: {
        clinicDisplayName: 'Invitation Clinic A Display',
        clinicSlug: 'invite-clinic-a',
        clinicTimezone: 'Asia/Kathmandu',
        clinicStatus: 'ACTIVE',
        role: 'NURSE',
        title: 'Triage nurse',
        email: 'preview@test.opdflow.local',
        expiresAt: expiresAt.toISOString(),
      },
    });
    const serialized = JSON.stringify(response.body);
    expect(serialized).not.toContain(token);
    expect(serialized).not.toMatch(/tokenHash|clinicId|invitedBy/i);
  });

  it('reports malformed, unknown, expired, revoked, accepted, and unavailable invitations with stable errors', async () => {
    const malformed = await request(app).get('/api/invitations/short');
    expect(malformed.status).toBe(400);
    expect(malformed.body.error.code).toBe('VALIDATION_ERROR');

    const unknown = await request(app).get(`/api/invitations/${generateOpaqueToken()}`);
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe('INVITATION_INVALID');

    const { token: expiredToken } = await invite({
      email: 'expired@test.opdflow.local',
      expiresAt: new Date(Date.now() - 60_000),
    });
    const expired = await request(app).get(`/api/invitations/${expiredToken}`);
    expect(expired.status).toBe(410);
    expect(expired.body.error.code).toBe('INVITATION_EXPIRED');

    const { token: revokedToken } = await invite({
      email: 'revoked@test.opdflow.local',
      revokedAt: new Date(),
    });
    const revoked = await request(app).get(`/api/invitations/${revokedToken}`);
    expect(revoked.status).toBe(410);
    expect(revoked.body.error.code).toBe('INVITATION_REVOKED');

    const { token: acceptedToken } = await invite({
      email: 'used@test.opdflow.local',
      acceptedAt: new Date(),
      acceptedById: fixtures.existingUser.id,
    });
    const accepted = await request(app).get(`/api/invitations/${acceptedToken}`);
    expect(accepted.status).toBe(410);
    expect(accepted.body.error.code).toBe('INVITATION_ALREADY_ACCEPTED');

    const { token: suspendedToken } = await invite({
      clinicId: fixtures.clinicSuspended.id,
      email: 'suspended-clinic@test.opdflow.local',
    });
    const suspended = await request(app).get(`/api/invitations/${suspendedToken}`);
    expect(suspended.status).toBe(403);
    expect(suspended.body.error.code).toBe('CLINIC_SUSPENDED');

    const { token: onboardingToken } = await invite({
      clinicId: fixtures.clinicOnboarding.id,
      email: 'onboarding-preview@test.opdflow.local',
    });
    const onboarding = await request(app).get(`/api/invitations/${onboardingToken}`);
    expect(onboarding.status).toBe(200);
    expect(onboarding.body.invitation.clinicStatus).toBe('ONBOARDING');
  });

  it('accepts an invitation for a new account and persists user, membership, preference, and audit atomically', async () => {
    const email = 'new-nurse@test.opdflow.local';
    const newPassword = 'NewNursePassword!2026';
    const { invitation, token } = await invite({
      email,
      role: 'NURSE',
      title: 'Triage nurse',
    });

    const response = await acceptRequest({ token, name: 'New Nurse', password: newPassword });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      accepted: true,
      signedIn: false,
      email,
      role: 'NURSE',
      clinic: { displayName: 'Invitation Clinic A Display', slug: 'invite-clinic-a' },
    });

    const user = await prisma.user.findUnique({
      where: { email },
      include: { accounts: true, memberships: true, preferences: true },
    });
    expect(user).not.toBeNull();
    expect(user.name).toBe('New Nurse');
    expect(user.emailVerified).toBe(true);
    expect(user.accounts).toHaveLength(1);
    expect(user.accounts[0].providerId).toBe('credential');
    expect(user.accounts[0].password).not.toBe(newPassword);
    expect(
      await verifyPassword({ hash: user.accounts[0].password, password: newPassword }),
    ).toBe(true);

    expect(user.memberships).toHaveLength(1);
    expect(user.memberships[0]).toMatchObject({
      clinicId: fixtures.clinicActive.id,
      role: 'NURSE',
      title: 'Triage nurse',
      displayName: 'New Nurse',
      isPrimary: true,
      status: 'ACTIVE',
    });
    expect(user.preferences?.activeClinicId).toBe(fixtures.clinicActive.id);

    const storedInvitation = await prisma.clinicInvitation.findUnique({ where: { id: invitation.id } });
    expect(storedInvitation.acceptedAt).toBeInstanceOf(Date);
    expect(storedInvitation.acceptedById).toBe(user.id);
    expect(storedInvitation.tokenHash).toBe(hashOpaqueToken(token));
    expect(storedInvitation.tokenHash).not.toBe(token);
    expect(JSON.stringify(storedInvitation)).not.toContain(token);

    const audits = await prisma.auditLog.findMany({
      where: { action: 'invitation.accepted', entityId: invitation.id },
    });
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      clinicId: fixtures.clinicActive.id,
      actorUserId: user.id,
      entityType: 'ClinicInvitation',
      metadata: { role: 'NURSE', newAccount: true },
    });
    expect(JSON.stringify(audits[0])).not.toMatch(/password|token/i);

    const agent = await signInAgent(app, email, newPassword);
    const me = await agent.get('/api/me');
    expect(me.status).toBe(200);
    expect(me.body.activeClinic).toMatchObject({
      id: fixtures.clinicActive.id,
      role: 'NURSE',
      status: 'ACTIVE',
    });

    const replay = await acceptRequest({ token, name: 'Another Name', password: 'AnotherPassword!2026' });
    expect(replay.status).toBe(410);
    expect(replay.body.error.code).toBe('INVITATION_ALREADY_ACCEPTED');
    expect(await prisma.user.count({ where: { email: 'another-name@test.opdflow.local' } })).toBe(0);
    expect(
      await prisma.auditLog.count({ where: { action: 'invitation.accepted', entityId: invitation.id } }),
    ).toBe(1);
  });

  it('requires a full name and a valid password for a new account without consuming the invitation', async () => {
    const email = 'missing-fields@test.opdflow.local';
    const { invitation, token } = await invite({ email });

    const missing = await acceptRequest({ token });
    expect(missing.status).toBe(400);
    expect(missing.body.error.code).toBe('VALIDATION_ERROR');
    expect(missing.body.error.details.map((detail) => detail.field).sort()).toEqual(['name', 'password']);

    const weak = await acceptRequest({ token, name: 'A', password: 'short' });
    expect(weak.status).toBe(400);
    expect(weak.body.error.code).toBe('VALIDATION_ERROR');
    expect(weak.body.error.details.map((detail) => detail.field).sort()).toEqual(['name', 'password']);

    const extraField = await acceptRequest({
      token,
      name: 'Valid Name',
      password: 'ValidPassword!2026',
      role: 'CLINIC_ADMIN',
    });
    expect(extraField.status).toBe(400);
    expect(extraField.body.error.code).toBe('VALIDATION_ERROR');

    const stored = await prisma.clinicInvitation.findUnique({ where: { id: invitation.id } });
    expect(stored.acceptedAt).toBeNull();
    expect(await prisma.user.findUnique({ where: { email } })).toBeNull();
  });

  it('refuses invitation acceptance for an existing email without a session', async () => {
    const { invitation, token } = await invite({
      clinicId: fixtures.clinicSecond.id,
      email: 'existing-invite@test.opdflow.local',
      role: 'NURSE',
    });

    const response = await acceptRequest({ token, name: 'Taken Over', password: 'TakenOverPass!2026' });
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('SIGN_IN_REQUIRED');

    const stored = await prisma.clinicInvitation.findUnique({ where: { id: invitation.id } });
    expect(stored.acceptedAt).toBeNull();
    expect(
      await prisma.clinicMembership.findMany({ where: { userId: fixtures.existingUser.id } }),
    ).toHaveLength(1);
  });

  it('lets a signed-in member with the invited email accept an additional clinic without a password', async () => {
    const { invitation, token } = await invite({
      clinicId: fixtures.clinicSecond.id,
      email: 'existing-invite@test.opdflow.local',
      role: 'NURSE',
      title: 'Evening nurse',
    });
    const agent = await signInAgent(app, 'existing-invite@test.opdflow.local', PASSWORD);

    const response = await acceptRequest({ token }, { agent });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      accepted: true,
      signedIn: true,
      email: 'existing-invite@test.opdflow.local',
      role: 'NURSE',
      clinic: { displayName: 'Invitation Clinic B Display', slug: 'invite-clinic-b' },
    });

    const memberships = await prisma.clinicMembership.findMany({
      where: { userId: fixtures.existingUser.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(memberships).toHaveLength(2);
    const newMembership = memberships.find((membership) => membership.clinicId === fixtures.clinicSecond.id);
    expect(newMembership).toMatchObject({
      role: 'NURSE',
      title: 'Evening nurse',
      displayName: 'Existing Invitee',
      isPrimary: false,
      status: 'ACTIVE',
    });

    const me = await agent.get('/api/me');
    expect(me.body.activeClinic).toMatchObject({
      id: fixtures.clinicSecond.id,
      role: 'NURSE',
      status: 'ACTIVE',
    });
    expect(me.body.memberships).toHaveLength(2);

    const stored = await prisma.clinicInvitation.findUnique({ where: { id: invitation.id } });
    expect(stored.acceptedById).toBe(fixtures.existingUser.id);
    const audit = await prisma.auditLog.findFirst({
      where: { action: 'invitation.accepted', entityId: invitation.id },
    });
    expect(audit.metadata).toEqual({ role: 'NURSE', newAccount: false });
  });

  it('denies acceptance when the signed-in user has a different email', async () => {
    const { invitation, token } = await invite({
      clinicId: fixtures.clinicSecond.id,
      email: 'existing-invite@test.opdflow.local',
      role: 'NURSE',
    });
    const otherAgent = await signInAgent(app, 'mismatch-invite@test.opdflow.local', PASSWORD);
    const membershipsBefore = await prisma.clinicMembership.count({
      where: { userId: fixtures.existingUser.id },
    });

    const response = await acceptRequest({ token }, { agent: otherAgent });
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('EMAIL_MISMATCH');

    const stored = await prisma.clinicInvitation.findUnique({ where: { id: invitation.id } });
    expect(stored.acceptedAt).toBeNull();
    expect(
      await prisma.clinicMembership.count({ where: { userId: fixtures.existingUser.id } }),
    ).toBe(membershipsBefore);
  });

  it('reactivates an existing revoked membership for the same user and clinic', async () => {
    const { invitation, token } = await invite({
      clinicId: fixtures.clinicSecond.id,
      email: 'rejoin-invite@test.opdflow.local',
      role: 'CLINIC_ADMIN',
      title: 'Acting admin',
    });
    const agent = await signInAgent(app, 'rejoin-invite@test.opdflow.local', PASSWORD);

    const response = await acceptRequest({ token }, { agent });
    expect(response.status).toBe(200);

    const memberships = await prisma.clinicMembership.findMany({
      where: { userId: fixtures.rejoinUser.id },
    });
    expect(memberships).toHaveLength(2);
    const rejoined = memberships.find((membership) => membership.clinicId === fixtures.clinicSecond.id);
    expect(rejoined).toMatchObject({
      role: 'CLINIC_ADMIN',
      title: 'Acting admin',
      status: 'ACTIVE',
      revokedAt: null,
      suspendedAt: null,
      isPrimary: false,
    });
    expect((await agent.get('/api/me')).body.activeClinic.id).toBe(fixtures.clinicSecond.id);
    expect(await prisma.clinicInvitation.findUnique({ where: { id: invitation.id } })).toMatchObject({
      acceptedById: fixtures.rejoinUser.id,
    });
  });

  it('allows onboarding-clinic invitations but clinic routes stay blocked until the clinic is active', async () => {
    const email = 'onboarding-admin@test.opdflow.local';
    const newPassword = 'OnboardingPass!2026';
    const { token } = await invite({
      clinicId: fixtures.clinicOnboarding.id,
      email,
      role: 'CLINIC_ADMIN',
    });

    const response = await acceptRequest({ token, name: 'Onboarding Admin', password: newPassword });
    expect(response.status).toBe(200);

    const agent = await signInAgent(app, email, newPassword);
    const me = await agent.get('/api/me');
    expect(me.body.activeClinic).toMatchObject({
      id: fixtures.clinicOnboarding.id,
      status: 'ONBOARDING',
      role: 'CLINIC_ADMIN',
    });
    const tokenResponse = await agent.get('/api/realtime/token');
    expect(tokenResponse.status).toBe(403);
    expect(tokenResponse.body.error.code).toBe('CLINIC_NOT_ACTIVE');
  });

  it('refuses acceptance for a suspended clinic', async () => {
    const email = 'suspended-clinic-invitee@test.opdflow.local';
    const { invitation, token } = await invite({
      clinicId: fixtures.clinicSuspended.id,
      email,
    });

    const response = await acceptRequest({ token, name: 'Suspended Invitee', password: 'SuspendedPass!2026' });
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('CLINIC_SUSPENDED');
    expect((await prisma.clinicInvitation.findUnique({ where: { id: invitation.id } })).acceptedAt).toBeNull();
    expect(await prisma.user.findUnique({ where: { email } })).toBeNull();
  });

  it('rejects untrusted or missing origins and non-JSON bodies', async () => {
    const { token } = await invite({ email: 'origin@test.opdflow.local' });

    const noOrigin = await acceptRequest({ token }, { origin: null });
    expect(noOrigin.status).toBe(403);
    expect(noOrigin.body.error.code).toBe('ORIGIN_NOT_ALLOWED');

    const evilOrigin = await acceptRequest({ token }, { origin: 'https://evil.example' });
    expect(evilOrigin.status).toBe(403);
    expect(evilOrigin.body.error.code).toBe('ORIGIN_NOT_ALLOWED');

    const wrongType = await acceptRequest(JSON.stringify({ token }), {
      contentType: 'text/plain',
    });
    expect(wrongType.status).toBe(415);
    expect(wrongType.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');

    expect((await prisma.clinicInvitation.findFirst({ where: { tokenHash: hashOpaqueToken(token) } })).acceptedAt).toBeNull();
  });

  it('rate limits invitation acceptance per IP with 429 and Retry-After', async () => {
    for (let attempt = 1; attempt <= 15; attempt += 1) {
      const response = await acceptRequest({ token: generateOpaqueToken() });
      expect(response.status, `attempt ${attempt}`).toBe(404);
      expect(response.body.error.code).toBe('INVITATION_INVALID');
    }
    const blocked = await acceptRequest({ token: generateOpaqueToken() });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    expect(blocked.body.error.requestId).toBe(blocked.headers['x-request-id']);
    const retryAfter = Number(blocked.headers['retry-after']);
    expect(Number.isInteger(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(15 * 60);
  });

  it('rate limits invitation preview lookups per IP with 429 and Retry-After', async () => {
    for (let attempt = 1; attempt <= 60; attempt += 1) {
      const response = await request(app).get(`/api/invitations/${generateOpaqueToken()}`);
      expect(response.status, `attempt ${attempt}`).toBe(404);
    }
    const blocked = await request(app).get(`/api/invitations/${generateOpaqueToken()}`);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    const retryAfter = Number(blocked.headers['retry-after']);
    expect(Number.isInteger(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(60);
  });
});
