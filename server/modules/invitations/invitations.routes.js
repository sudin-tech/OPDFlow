import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import {
  conflict,
  forbidden,
  gone,
  AppError,
  validationError,
} from '../../lib/errors.js';
import { writeAuditLog } from '../../lib/audit.js';
import { hashPassword } from '../../lib/password.js';
import { prisma } from '../../lib/prisma.js';
import {
  enqueueRealtimeEvent,
  publishRealtimeEvents,
  userTopic,
} from '../../lib/realtime-publish.js';
import { enforceRateLimit } from '../../lib/rate-limit.js';
import { hashOpaqueToken } from '../../lib/tokens.js';
import { parseWithSchema } from '../../lib/validation.js';
import { resolveRequestAuth } from '../../middleware/authenticate.js';

export const invitationsRouter = Router();

const PREVIEW_RATE_LIMIT = { limit: 60, windowMs: 60_000 };
const ACCEPT_RATE_LIMIT = { limit: 15, windowMs: 15 * 60_000 };

const invitationTokenSchema = z
  .string()
  .trim()
  .min(16, 'This invitation link is not valid.')
  .max(256, 'This invitation link is not valid.')
  .regex(/^[A-Za-z0-9_-]+$/, 'This invitation link is not valid.');

const acceptBodySchema = z
  .object({
    token: invitationTokenSchema,
    name: z
      .string()
      .trim()
      .min(2, 'Enter your full name.')
      .max(120, 'Your name is too long.')
      .optional(),
    password: z
      .string()
      .min(12, 'Use at least 12 characters for your password.')
      .max(128, 'Your password is too long.')
      .optional(),
  })
  .strict();

function clientIp(req) {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function assertInvitationUsable(invitation, now) {
  if (!invitation) {
    throw new AppError(404, 'INVITATION_INVALID', 'This invitation link is not valid.');
  }
  if (invitation.revokedAt) {
    throw gone('INVITATION_REVOKED', 'This invitation was withdrawn. Ask your clinic administrator for a new one.');
  }
  if (invitation.acceptedAt) {
    throw gone('INVITATION_ALREADY_ACCEPTED', 'This invitation has already been used.');
  }
  if (invitation.expiresAt.getTime() <= now.getTime()) {
    throw gone('INVITATION_EXPIRED', 'This invitation has expired. Ask your clinic administrator to resend it.');
  }
  if (invitation.clinic.status === 'SUSPENDED') {
    throw forbidden('CLINIC_SUSPENDED', 'This clinic is suspended. Contact the platform administrator.');
  }
  if (invitation.clinic.status !== 'ACTIVE' && invitation.clinic.status !== 'ONBOARDING') {
    throw forbidden('CLINIC_NOT_ACTIVE', 'This clinic is not active yet.');
  }
}

const invitationSelect = {
  id: true,
  clinicId: true,
  email: true,
  role: true,
  title: true,
  expiresAt: true,
  acceptedAt: true,
  revokedAt: true,
  clinic: {
    select: {
      id: true,
      name: true,
      displayName: true,
      slug: true,
      status: true,
      timezone: true,
    },
  },
};

/**
 * Token-authorized invitation preview. Returns clinic name, role, invited email,
 * and expiry only to the holder of a valid unguessable token; never raw tokens
 * or internal identifiers.
 */
invitationsRouter.get('/invitations/:token', async (req, res) => {
  enforceRateLimit(`invitation-preview:${clientIp(req)}`, PREVIEW_RATE_LIMIT);
  const token = parseWithSchema(invitationTokenSchema, req.params.token, 'This invitation link is not valid.');
  const now = new Date();
  const invitation = await prisma.clinicInvitation.findUnique({
    where: { tokenHash: hashOpaqueToken(token) },
    select: invitationSelect,
  });
  assertInvitationUsable(invitation, now);

  res.json({
    invitation: {
      clinicDisplayName: invitation.clinic.displayName || invitation.clinic.name,
      clinicSlug: invitation.clinic.slug,
      clinicTimezone: invitation.clinic.timezone,
      clinicStatus: invitation.clinic.status,
      role: invitation.role,
      title: invitation.title,
      email: invitation.email,
      expiresAt: invitation.expiresAt.toISOString(),
    },
  });
});

/**
 * Accept an invitation.
 *
 * - New email: creates the invitation-only Better Auth account (Argon2id password),
 *   membership, active-clinic preference, and audit row in one transaction.
 * - Existing email without a session: refuses with SIGN_IN_REQUIRED so an
 *   invitation link can never take over or reset an existing account.
 * - Signed-in user with the invited email: adds/reactivates the clinic membership
 *   for that account (supports multi-clinic staff) without requiring a password.
 */
invitationsRouter.post('/invitations/accept', async (req, res, next) => {
  try {
    enforceRateLimit(`invitation-accept:${clientIp(req)}`, ACCEPT_RATE_LIMIT);
    const body = parseWithSchema(
      acceptBodySchema,
      req.body,
      'Check the invitation details and try again.',
    );
    const tokenHash = hashOpaqueToken(body.token);
    const now = new Date();

    const invitation = await prisma.clinicInvitation.findUnique({
      where: { tokenHash },
      select: invitationSelect,
    });
    assertInvitationUsable(invitation, now);

    const invitedEmail = invitation.email.trim().toLowerCase();
    const sessionAuth = await resolveRequestAuth(req).catch(() => null);
    const existingUser = await prisma.user.findFirst({
      where: { email: { equals: invitation.email.trim(), mode: 'insensitive' } },
      select: { id: true, name: true, email: true },
    });

    let userId;
    let userName;
    let newAccount = false;
    let passwordHash = null;

    if (sessionAuth) {
      if (sessionAuth.user.email.toLowerCase() !== invitedEmail) {
        throw forbidden(
          'EMAIL_MISMATCH',
          'This invitation was sent to a different email address. Sign in with the invited address to accept it.',
        );
      }
      userId = sessionAuth.user.id;
      userName = sessionAuth.user.name;
    } else if (existingUser) {
      throw forbidden(
        'SIGN_IN_REQUIRED',
        'An OPDFlow account already exists for this email. Sign in, then open the invitation link again.',
      );
    } else {
      const details = [];
      if (!body.name) details.push({ field: 'name', message: 'Enter your full name.' });
      if (!body.password) {
        details.push({ field: 'password', message: 'Create a password with at least 12 characters.' });
      }
      if (details.length > 0) {
        throw validationError(details, 'Enter your name and create a password to accept the invitation.');
      }
      newAccount = true;
      userId = crypto.randomUUID();
      userName = body.name;
      passwordHash = await hashPassword(body.password);
    }

    const clinicDisplayName = invitation.clinic.displayName || invitation.clinic.name;
    let events = [];

    try {
      await prisma.$transaction(async (tx) => {
        if (newAccount) {
          await tx.user.create({
            data: {
              id: userId,
              name: userName,
              email: invitedEmail,
              emailVerified: true,
            },
          });
          await tx.account.create({
            data: {
              id: crypto.randomUUID(),
              accountId: userId,
              providerId: 'credential',
              userId,
              password: passwordHash,
            },
          });
        }

        // Atomically claim the single-use invitation. A concurrent acceptance or
        // expiry between the pre-check and here loses this conditional update.
        // The new user row is created first inside this transaction because
        // accepted_by_id references users(id); a failed claim rolls it back.
        const claimed = await tx.clinicInvitation.updateMany({
          where: {
            id: invitation.id,
            acceptedAt: null,
            revokedAt: null,
            expiresAt: { gt: now },
          },
          data: { acceptedAt: now, acceptedById: userId },
        });
        if (claimed.count !== 1) {
          const current = await tx.clinicInvitation.findUnique({
            where: { id: invitation.id },
            select: { acceptedAt: true, revokedAt: true, expiresAt: true },
          });
          if (current?.acceptedAt) {
            throw gone('INVITATION_ALREADY_ACCEPTED', 'This invitation has already been used.');
          }
          if (current?.revokedAt) {
            throw gone('INVITATION_REVOKED', 'This invitation was withdrawn. Ask your clinic administrator for a new one.');
          }
          throw gone('INVITATION_EXPIRED', 'This invitation has expired. Ask your clinic administrator to resend it.');
        }

        const existingMembership = await tx.clinicMembership.findUnique({
          where: { userId_clinicId: { userId, clinicId: invitation.clinicId } },
          select: { id: true },
        });
        let membershipId;
        if (existingMembership) {
          membershipId = existingMembership.id;
          await tx.clinicMembership.update({
            where: { id: existingMembership.id },
            data: {
              role: invitation.role,
              title: invitation.title ?? null,
              displayName: userName,
              status: 'ACTIVE',
              suspendedAt: null,
              revokedAt: null,
            },
          });
        } else {
          membershipId = crypto.randomUUID();
          const membershipCount = await tx.clinicMembership.count({ where: { userId } });
          await tx.clinicMembership.create({
            data: {
              id: membershipId,
              userId,
              clinicId: invitation.clinicId,
              role: invitation.role,
              title: invitation.title ?? null,
              displayName: userName,
              isPrimary: membershipCount === 0,
              status: 'ACTIVE',
            },
          });
        }

        // Doctors need a profile row for availability, assignment, and own-doctor access.
        if (invitation.role === 'DOCTOR') {
          await tx.doctorProfile.upsert({
            where: { membershipId },
            update: {},
            create: {
              id: crypto.randomUUID(),
              clinicId: invitation.clinicId,
              membershipId,
            },
          });
        }

        await tx.userPreference.upsert({
          where: { userId },
          update: { activeClinicId: invitation.clinicId },
          create: { userId, activeClinicId: invitation.clinicId },
        });

        await writeAuditLog(
          {
            clinicId: invitation.clinicId,
            actorUserId: userId,
            action: 'invitation.accepted',
            entityType: 'ClinicInvitation',
            entityId: invitation.id,
            metadata: { role: invitation.role, newAccount },
          },
          tx,
        );

        events = [
          await enqueueRealtimeEvent(tx, {
            topic: userTopic(userId),
            type: 'notification.created',
            clinicId: invitation.clinicId,
            entityId: membershipId,
            entityVersion: 1,
            data: {
              kind: 'INVITATION_ACCEPTED',
              entityId: membershipId,
              entityType: 'membership',
            },
            occurredAt: now,
          }),
        ];
      });
    } catch (error) {
      if (error?.code === 'P2002') {
        throw conflict(
          'ACCOUNT_EXISTS',
          'An OPDFlow account already exists for this email. Sign in, then open the invitation link again.',
        );
      }
      throw error;
    }

    await publishRealtimeEvents(events);

    res.json({
      accepted: true,
      signedIn: Boolean(sessionAuth),
      email: invitedEmail,
      role: invitation.role,
      clinic: {
        displayName: clinicDisplayName,
        slug: invitation.clinic.slug,
      },
    });
  } catch (error) {
    next(error);
  }
});
