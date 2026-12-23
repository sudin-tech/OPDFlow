import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { writeAuditLog } from '../../lib/audit.js';
import { conflict, gone, notFound, validationError } from '../../lib/errors.js';
import { sendClinicInvitationEmail } from '../../lib/invitation-email.js';
import { logger } from '../../lib/logger.js';
import { prisma } from '../../lib/prisma.js';
import { enforceRateLimit } from '../../lib/rate-limit.js';
import {
  enqueueRealtimeEvent,
  publishRealtimeEvents,
  userTopic,
} from '../../lib/realtime-publish.js';
import { generateOpaqueToken, hashOpaqueToken } from '../../lib/tokens.js';
import { parseWithSchema } from '../../lib/validation.js';
import { withTenant } from '../../lib/with-tenant.js';
import { requireAuth } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/authorize.js';

export const staffRouter = Router();

const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_PAGE_SIZE = 100;

const INVITABLE_ROLES = Object.freeze([
  'CLINIC_ADMIN',
  'DOCTOR',
  'NURSE',
  'RECEPTIONIST',
  'LAB_TECHNICIAN',
]);

const roleSchema = z.enum(INVITABLE_ROLES, {
  errorMap: () => ({ message: 'Choose a valid clinic role.' }),
});
const uuidSchema = z.string().uuid('Enter a valid identifier.');
const nullableText = (max) =>
  z
    .union([z.string().trim().max(max), z.null()])
    .transform((value) => (value ? value : null));

const createInvitationBodySchema = z
  .object({
    email: z.string().trim().toLowerCase().email('Enter a valid email address.').max(160),
    role: roleSchema,
    title: z.string().trim().max(80).optional(),
    displayName: z.string().trim().min(2, 'Enter a name.').max(120).optional(),
  })
  .strict();

const updateMemberBodySchema = z
  .object({
    role: roleSchema.optional(),
    title: nullableText(80).optional(),
    status: z.enum(['ACTIVE', 'SUSPENDED'], {
      errorMap: () => ({ message: 'Choose active or suspended.' }),
    }).optional(),
  })
  .strict();

const invitationListQuerySchema = z
  .object({
    status: z
      .enum(['ALL', 'PENDING', 'ACCEPTED', 'REVOKED', 'EXPIRED'])
      .optional()
      .default('ALL'),
    limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).optional().default(50),
  })
  .strict();

const invitationParamsSchema = z.object({ id: uuidSchema }).strict();
const memberParamsSchema = z.object({ membershipId: uuidSchema }).strict();

const invitationSelect = {
  id: true,
  clinicId: true,
  email: true,
  role: true,
  title: true,
  expiresAt: true,
  acceptedAt: true,
  revokedAt: true,
  createdAt: true,
  invitedById: true,
};

function serializeInvitationStatus(invitation, now = new Date()) {
  if (invitation.acceptedAt) return 'ACCEPTED';
  if (invitation.revokedAt) return 'REVOKED';
  if (invitation.expiresAt.getTime() <= now.getTime()) return 'EXPIRED';
  return 'PENDING';
}

function serializeInvitation(invitation, now = new Date()) {
  return {
    id: invitation.id,
    clinicId: invitation.clinicId,
    email: invitation.email,
    role: invitation.role,
    title: invitation.title ?? null,
    status: serializeInvitationStatus(invitation, now),
    expiresAt: invitation.expiresAt.toISOString(),
    acceptedAt: invitation.acceptedAt ? invitation.acceptedAt.toISOString() : null,
    revokedAt: invitation.revokedAt ? invitation.revokedAt.toISOString() : null,
    createdAt: invitation.createdAt.toISOString(),
    invitedBy: invitation.invitedById ? { id: invitation.invitedById } : null,
  };
}

function serializeMember(membership, user) {
  return {
    id: membership.id,
    userId: membership.userId,
    user: user
      ? { id: user.id, name: user.name, email: user.email }
      : { id: membership.userId, name: membership.displayName, email: null },
    role: membership.role,
    title: membership.title ?? null,
    displayName: membership.displayName,
    status: membership.status,
    isPrimary: membership.isPrimary,
    suspendedAt: membership.suspendedAt ? membership.suspendedAt.toISOString() : null,
    revokedAt: membership.revokedAt ? membership.revokedAt.toISOString() : null,
    createdAt: membership.createdAt.toISOString(),
    updatedAt: membership.updatedAt.toISOString(),
    doctorProfile: membership.doctorProfile
      ? {
          id: membership.doctorProfile.id,
          specialty: membership.doctorProfile.specialty ?? null,
          registrationNumber: membership.doctorProfile.registrationNumber ?? null,
          consultationMinutes: membership.doctorProfile.consultationMinutes,
          isAcceptingQueue: membership.doctorProfile.isAcceptingQueue,
        }
      : null,
  };
}

async function loadUsersByIds(ids) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return new Map();
  const users = await prisma.user.findMany({
    where: { id: { in: unique } },
    select: { id: true, name: true, email: true },
  });
  return new Map(users.map((user) => [user.id, user]));
}

async function findExistingUserByEmail(email) {
  return prisma.user.findFirst({
    where: { email: { equals: email, mode: 'insensitive' } },
    select: { id: true, name: true, email: true },
  });
}

async function queueInvitationEmail({ to, displayName, clinic, invitation, token, invitedByName }) {
  try {
    await sendClinicInvitationEmail({
      to,
      recipientName: displayName || null,
      clinicDisplayName: clinic.displayName || clinic.name,
      role: invitation.role,
      title: invitation.title,
      token,
      invitedByName,
      expiresAt: invitation.expiresAt,
    });
    return true;
  } catch (error) {
    logger.warn(
      {
        event: 'invitation.email_failed',
        invitationId: invitation.id,
        errorName: error?.name || 'Error',
      },
      'Invitation email could not be written to the outbox',
    );
    return false;
  }
}

/* -------------------------------------------------------------------------- */
/* Staff roster                                                                */
/* -------------------------------------------------------------------------- */

staffRouter.get(
  '/staff',
  requireAuth,
  requirePermission('staff.read'),
  async (req, res, next) => {
    try {
      const memberships = await withTenant(req.tenant, (tx) =>
        tx.clinicMembership.findMany({
          where: { clinicId: req.tenant.clinicId },
          orderBy: [{ status: 'asc' }, { createdAt: 'asc' }],
          include: {
            doctorProfile: {
              select: {
                id: true,
                specialty: true,
                registrationNumber: true,
                consultationMinutes: true,
                isAcceptingQueue: true,
              },
            },
          },
        }),
      );
      const users = await loadUsersByIds(memberships.map((membership) => membership.userId));
      const staff = memberships.map((membership) =>
        serializeMember(membership, users.get(membership.userId)),
      );
      const counts = {
        total: staff.length,
        active: staff.filter((member) => member.status === 'ACTIVE').length,
        suspended: staff.filter((member) => member.status === 'SUSPENDED').length,
        revoked: staff.filter((member) => member.status === 'REVOKED').length,
        admins: staff.filter(
          (member) => member.status === 'ACTIVE' && member.role === 'CLINIC_ADMIN',
        ).length,
      };
      res.json({ staff, counts });
    } catch (error) {
      next(error);
    }
  },
);

/* -------------------------------------------------------------------------- */
/* Invitations                                                                 */
/* -------------------------------------------------------------------------- */

staffRouter.get(
  '/staff/invitations',
  requireAuth,
  requirePermission('staff.read'),
  async (req, res, next) => {
    try {
      const query = parseWithSchema(
        invitationListQuerySchema,
        req.query,
        'Invalid invitation filters.',
      );
      const now = new Date();
      const result = await withTenant(req.tenant, async (tx) => {
        const baseWhere = { clinicId: req.tenant.clinicId };
        const pendingWhere = { acceptedAt: null, revokedAt: null, expiresAt: { gt: now } };
        const expiredWhere = { acceptedAt: null, revokedAt: null, expiresAt: { lte: now } };
        const where =
          query.status === 'PENDING'
            ? { ...baseWhere, ...pendingWhere }
            : query.status === 'EXPIRED'
              ? { ...baseWhere, ...expiredWhere }
              : query.status === 'ACCEPTED'
                ? { ...baseWhere, acceptedAt: { not: null } }
                : query.status === 'REVOKED'
                  ? { ...baseWhere, revokedAt: { not: null } }
                  : baseWhere;
        const [invitations, pending, accepted, revoked, expired] = await Promise.all([
          tx.clinicInvitation.findMany({
            where,
            orderBy: { createdAt: 'desc' },
            take: query.limit,
            select: invitationSelect,
          }),
          tx.clinicInvitation.count({ where: { ...baseWhere, ...pendingWhere } }),
          tx.clinicInvitation.count({ where: { ...baseWhere, acceptedAt: { not: null } } }),
          tx.clinicInvitation.count({ where: { ...baseWhere, revokedAt: { not: null } } }),
          tx.clinicInvitation.count({ where: { ...baseWhere, ...expiredWhere } }),
        ]);
        return { invitations, counts: { pending, accepted, revoked, expired } };
      });
      res.json({
        invitations: result.invitations.map((invitation) => serializeInvitation(invitation, now)),
        counts: result.counts,
      });
    } catch (error) {
      next(error);
    }
  },
);

staffRouter.post(
  '/staff/invitations',
  requireAuth,
  requirePermission('staff.manage'),
  async (req, res, next) => {
    try {
      enforceRateLimit(`staff-invite:${req.tenant.clinicId}:${req.tenant.userId}`, {
        limit: 40,
        windowMs: 60 * 60_000,
      });
      const body = parseWithSchema(
        createInvitationBodySchema,
        req.body,
        'Check the invitation details.',
      );
      const now = new Date();
      const token = generateOpaqueToken();
      const expiresAt = new Date(now.getTime() + INVITATION_TTL_MS);
      const existingUser = await findExistingUserByEmail(body.email);
      const requester = await prisma.user.findUnique({
        where: { id: req.tenant.userId },
        select: { name: true },
      });

      let invitation;
      let clinicRow;
      let events = [];
      try {
        const result = await withTenant(req.tenant, async (tx) => {
          const clinic = await tx.clinic.findUnique({
            where: { id: req.tenant.clinicId },
            select: { id: true, name: true, displayName: true },
          });
          if (!clinic) throw notFound('Clinic not found.');

          if (existingUser) {
            const membership = await tx.clinicMembership.findUnique({
              where: {
                userId_clinicId: { userId: existingUser.id, clinicId: req.tenant.clinicId },
              },
              select: { id: true, status: true },
            });
            if (membership && membership.status === 'ACTIVE') {
              throw conflict(
                'ALREADY_A_MEMBER',
                'This person is already an active member of this clinic.',
              );
            }
          }

          const duplicate = await tx.clinicInvitation.findFirst({
            where: {
              clinicId: req.tenant.clinicId,
              email: { equals: body.email, mode: 'insensitive' },
              acceptedAt: null,
              revokedAt: null,
            },
            select: { id: true },
          });
          if (duplicate) {
            throw conflict(
              'INVITATION_PENDING',
              'An open invitation for this email already exists. Resend or revoke it instead.',
            );
          }

          const created = await tx.clinicInvitation.create({
            data: {
              id: crypto.randomUUID(),
              clinicId: req.tenant.clinicId,
              email: body.email,
              role: body.role,
              title: body.title || null,
              tokenHash: hashOpaqueToken(token),
              invitedById: req.tenant.userId,
              expiresAt,
            },
            select: invitationSelect,
          });

          await writeAuditLog(
            {
              clinicId: req.tenant.clinicId,
              actorUserId: req.tenant.userId,
              action: 'invitation.created',
              entityType: 'ClinicInvitation',
              entityId: created.id,
              metadata: { role: created.role },
            },
            tx,
          );

          const txEvents = [];
          if (existingUser) {
            txEvents.push(
              await enqueueRealtimeEvent(tx, {
                topic: userTopic(existingUser.id),
                type: 'notification.created',
                clinicId: req.tenant.clinicId,
                entityId: created.id,
                entityVersion: 1,
                data: {
                  kind: 'CLINIC_INVITATION',
                  entityId: created.id,
                  entityType: 'invitation',
                },
                occurredAt: now,
              }),
            );
          }
          return { invitation: created, clinic, events: txEvents };
        });
        invitation = result.invitation;
        clinicRow = result.clinic;
        events = result.events;
      } catch (error) {
        if (error?.code === 'P2002') {
          throw conflict(
            'INVITATION_PENDING',
            'An open invitation for this email already exists. Resend or revoke it instead.',
          );
        }
        throw error;
      }

      const emailQueued = await queueInvitationEmail({
        to: invitation.email,
        displayName: body.displayName || null,
        clinic: clinicRow,
        invitation,
        token,
        invitedByName: requester?.name || null,
      });
      await publishRealtimeEvents(events);
      res.status(201).json({
        invitation: serializeInvitation(invitation, now),
        emailQueued,
      });
    } catch (error) {
      next(error);
    }
  },
);

staffRouter.post(
  '/staff/invitations/:id/resend',
  requireAuth,
  requirePermission('staff.manage'),
  async (req, res, next) => {
    try {
      enforceRateLimit(`staff-invite-resend:${req.tenant.clinicId}:${req.tenant.userId}`, {
        limit: 60,
        windowMs: 60 * 60_000,
      });
      const params = parseWithSchema(invitationParamsSchema, req.params, 'Invitation not found.');
      const now = new Date();
      const token = generateOpaqueToken();
      const expiresAt = new Date(now.getTime() + INVITATION_TTL_MS);
      const requester = await prisma.user.findUnique({
        where: { id: req.tenant.userId },
        select: { name: true },
      });

      const result = await withTenant(req.tenant, async (tx) => {
        const existing = await tx.clinicInvitation.findFirst({
          where: { id: params.id, clinicId: req.tenant.clinicId },
          select: {
            id: true,
            clinicId: true,
            email: true,
            role: true,
            title: true,
            acceptedAt: true,
            revokedAt: true,
            expiresAt: true,
            createdAt: true,
            invitedById: true,
          },
        });
        if (!existing) throw notFound('Invitation not found.');
        if (existing.acceptedAt) {
          throw gone('INVITATION_ALREADY_ACCEPTED', 'This invitation has already been used.');
        }
        if (existing.revokedAt) {
          throw gone('INVITATION_REVOKED', 'This invitation was withdrawn.');
        }
        const clinic = await tx.clinic.findUnique({
          where: { id: req.tenant.clinicId },
          select: { id: true, name: true, displayName: true },
        });
        if (!clinic) throw notFound('Clinic not found.');

        const updated = await tx.clinicInvitation.update({
          where: { id: existing.id },
          data: { tokenHash: hashOpaqueToken(token), expiresAt },
          select: invitationSelect,
        });
        await writeAuditLog(
          {
            clinicId: req.tenant.clinicId,
            actorUserId: req.tenant.userId,
            action: 'invitation.resent',
            entityType: 'ClinicInvitation',
            entityId: existing.id,
            metadata: { role: existing.role },
          },
          tx,
        );
        return { invitation: updated, clinic };
      });

      const emailQueued = await queueInvitationEmail({
        to: result.invitation.email,
        displayName: null,
        clinic: result.clinic,
        invitation: result.invitation,
        token,
        invitedByName: requester?.name || null,
      });
      res.json({
        invitation: serializeInvitation(result.invitation, now),
        emailQueued,
      });
    } catch (error) {
      next(error);
    }
  },
);

staffRouter.delete(
  '/staff/invitations/:id',
  requireAuth,
  requirePermission('staff.manage'),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(invitationParamsSchema, req.params, 'Invitation not found.');
      const now = new Date();
      const updated = await withTenant(req.tenant, async (tx) => {
        const existing = await tx.clinicInvitation.findFirst({
          where: { id: params.id, clinicId: req.tenant.clinicId },
          select: { id: true, role: true, acceptedAt: true, revokedAt: true },
        });
        if (!existing) throw notFound('Invitation not found.');
        if (existing.acceptedAt) {
          throw conflict(
            'INVITATION_ALREADY_ACCEPTED',
            'This invitation has already been accepted and cannot be revoked.',
          );
        }
        if (existing.revokedAt) {
          throw conflict('INVITATION_ALREADY_REVOKED', 'This invitation was already revoked.');
        }
        const revoked = await tx.clinicInvitation.update({
          where: { id: existing.id },
          data: { revokedAt: now },
          select: invitationSelect,
        });
        await writeAuditLog(
          {
            clinicId: req.tenant.clinicId,
            actorUserId: req.tenant.userId,
            action: 'invitation.revoked',
            entityType: 'ClinicInvitation',
            entityId: existing.id,
            metadata: { role: existing.role },
          },
          tx,
        );
        return revoked;
      });
      res.json({ invitation: serializeInvitation(updated, now) });
    } catch (error) {
      next(error);
    }
  },
);

/* -------------------------------------------------------------------------- */
/* Clinic memberships                                                          */
/* -------------------------------------------------------------------------- */

async function assertNotLastActiveAdmin(tx, clinicId, target, nextRole, nextStatus) {
  const leavesActiveAdmin =
    target.role === 'CLINIC_ADMIN' &&
    target.status === 'ACTIVE' &&
    (nextRole !== 'CLINIC_ADMIN' || nextStatus !== 'ACTIVE');
  if (!leavesActiveAdmin) return;
  const remaining = await tx.clinicMembership.count({
    where: {
      clinicId,
      role: 'CLINIC_ADMIN',
      status: 'ACTIVE',
      id: { not: target.id },
    },
  });
  if (remaining === 0) {
    throw conflict(
      'LAST_CLINIC_ADMIN',
      'This clinic needs at least one active clinic admin. Make another member an admin first.',
    );
  }
}

staffRouter.patch(
  '/staff/:membershipId',
  requireAuth,
  requirePermission('staff.manage'),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(memberParamsSchema, req.params, 'Team member not found.');
      const body = parseWithSchema(updateMemberBodySchema, req.body, 'Check the member details.');
      const changedFields = Object.keys(body);
      if (changedFields.length === 0) {
        throw validationError([{ field: '(root)', message: 'Provide at least one field to update.' }]);
      }
      const now = new Date();
      let events = [];
      const result = await withTenant(req.tenant, async (tx) => {
        const target = await tx.clinicMembership.findFirst({
          where: { id: params.membershipId, clinicId: req.tenant.clinicId },
          include: {
            doctorProfile: {
              select: {
                id: true,
                specialty: true,
                registrationNumber: true,
                consultationMinutes: true,
                isAcceptingQueue: true,
              },
            },
          },
        });
        if (!target) throw notFound('Team member not found.');
        if (target.status === 'REVOKED') {
          throw conflict(
            'MEMBERSHIP_REVOKED',
            'Revoked memberships cannot be changed. Invite the person again.',
          );
        }

        const nextRole = body.role ?? target.role;
        const nextStatus = body.status ?? target.status;
        const nextTitle = body.title !== undefined ? body.title : target.title;
        await assertNotLastActiveAdmin(tx, req.tenant.clinicId, target, nextRole, nextStatus);

        const data = {
          role: nextRole,
          title: nextTitle,
          status: nextStatus,
        };
        if (nextStatus === 'ACTIVE') {
          data.suspendedAt = null;
          data.revokedAt = null;
        } else if (nextStatus === 'SUSPENDED') {
          data.suspendedAt = target.status === 'SUSPENDED' ? target.suspendedAt : now;
        }

        const updated = await tx.clinicMembership.update({
          where: { id: target.id },
          data,
          include: {
            doctorProfile: {
              select: {
                id: true,
                specialty: true,
                registrationNumber: true,
                consultationMinutes: true,
                isAcceptingQueue: true,
              },
            },
          },
        });

        if (nextRole === 'DOCTOR' && !updated.doctorProfile) {
          await tx.doctorProfile.create({
            data: {
              id: crypto.randomUUID(),
              clinicId: req.tenant.clinicId,
              membershipId: updated.id,
            },
          });
        }

        const roleChanged = nextRole !== target.role;
        const statusChanged = nextStatus !== target.status;
        const action =
          statusChanged && nextStatus === 'SUSPENDED'
            ? 'membership.suspended'
            : statusChanged && nextStatus === 'ACTIVE'
              ? 'membership.reactivated'
              : 'membership.updated';

        await writeAuditLog(
          {
            clinicId: req.tenant.clinicId,
            actorUserId: req.tenant.userId,
            action,
            entityType: 'ClinicMembership',
            entityId: updated.id,
            metadata: {
              changedFields,
              previousRole: target.role,
              role: nextRole,
              previousStatus: target.status,
              status: nextStatus,
            },
          },
          tx,
        );

        if (roleChanged || statusChanged) {
          events = [
            await enqueueRealtimeEvent(tx, {
              topic: userTopic(updated.userId),
              type: 'membership.changed',
              clinicId: req.tenant.clinicId,
              entityId: updated.id,
              entityVersion: 1,
              data: { clinicId: req.tenant.clinicId, status: updated.status },
              occurredAt: now,
            }),
          ];
        }

        const refreshed = await tx.clinicMembership.findUnique({
          where: { id: updated.id },
          include: {
            doctorProfile: {
              select: {
                id: true,
                specialty: true,
                registrationNumber: true,
                consultationMinutes: true,
                isAcceptingQueue: true,
              },
            },
          },
        });
        return refreshed;
      });

      await publishRealtimeEvents(events);
      const users = await loadUsersByIds([result.userId]);
      res.json({ staff: serializeMember(result, users.get(result.userId)) });
    } catch (error) {
      next(error);
    }
  },
);

staffRouter.delete(
  '/staff/:membershipId',
  requireAuth,
  requirePermission('staff.manage'),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(memberParamsSchema, req.params, 'Team member not found.');
      const now = new Date();
      let events = [];
      const updated = await withTenant(req.tenant, async (tx) => {
        const target = await tx.clinicMembership.findFirst({
          where: { id: params.membershipId, clinicId: req.tenant.clinicId },
          include: {
            doctorProfile: {
              select: {
                id: true,
                specialty: true,
                registrationNumber: true,
                consultationMinutes: true,
                isAcceptingQueue: true,
              },
            },
          },
        });
        if (!target) throw notFound('Team member not found.');
        if (target.status === 'REVOKED') {
          throw conflict('MEMBERSHIP_ALREADY_REVOKED', 'This membership is already revoked.');
        }
        await assertNotLastActiveAdmin(tx, req.tenant.clinicId, target, target.role, 'REVOKED');

        await tx.clinicMembership.update({
          where: { id: target.id },
          data: { status: 'REVOKED', revokedAt: now, suspendedAt: null },
        });

        await writeAuditLog(
          {
            clinicId: req.tenant.clinicId,
            actorUserId: req.tenant.userId,
            action: 'membership.revoked',
            entityType: 'ClinicMembership',
            entityId: target.id,
            metadata: { previousRole: target.role, previousStatus: target.status },
          },
          tx,
        );

        events = [
          await enqueueRealtimeEvent(tx, {
            topic: userTopic(target.userId),
            type: 'membership.changed',
            clinicId: req.tenant.clinicId,
            entityId: target.id,
            entityVersion: 1,
            data: { clinicId: req.tenant.clinicId, status: 'REVOKED' },
            occurredAt: now,
          }),
        ];

        const refreshed = await tx.clinicMembership.findUnique({ where: { id: target.id } });
        return refreshed;
      });

      await publishRealtimeEvents(events);
      const users = await loadUsersByIds([updated.userId]);
      res.json({ staff: serializeMember(updated, users.get(updated.userId)) });
    } catch (error) {
      next(error);
    }
  },
);

