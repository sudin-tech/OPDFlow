import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getEnv } from '../../config/env.js';
import { writeAuditLog } from '../../lib/audit.js';
import { conflict, gone, notFound, validationError } from '../../lib/errors.js';
import { sendClinicInvitationEmail } from '../../lib/invitation-email.js';
import { logger } from '../../lib/logger.js';
import { prisma } from '../../lib/prisma.js';
import { enforceRateLimit } from '../../lib/rate-limit.js';
import {
  PLATFORM_TOPIC,
  enqueueRealtimeEvent,
  nextEntityVersion,
  publishRealtimeEvents,
  userTopic,
} from '../../lib/realtime-publish.js';
import { generateOpaqueToken, hashOpaqueToken } from '../../lib/tokens.js';
import { parseWithSchema } from '../../lib/validation.js';
import { requireAuth } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/authorize.js';

export const platformRouter = Router();

export const ONBOARDING_STEPS = Object.freeze([
  'PROFILE',
  'HOURS',
  'DEPARTMENTS',
  'SERVICES',
  'TEAM',
  'COMPLETE',
]);

export const PLATFORM_AUDIT_ACTIONS = Object.freeze([
  'clinic.created',
  'clinic.updated',
  'clinic.activated',
  'clinic.suspended',
  'clinic.reactivated',
  'invitation.created',
  'invitation.resent',
  'invitation.revoked',
  'invitation.accepted',
  'platform.realtime.drained',
]);

const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const REALTIME_RETENTION_DAYS = 7;
const DRAIN_GRACE_MS = 30_000;
const MAX_PAGE_SIZE = 100;

const uuidSchema = z.string().uuid('Enter a valid identifier.');

const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(2, 'Use at least 2 characters for the slug.')
  .max(60, 'Use at most 60 characters for the slug.')
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, numbers, and single hyphens only.');

const emailSchema = z.string().trim().toLowerCase().email('Enter a valid email address.').max(160);
const nullablePhone = z.union([z.string().trim().max(30), z.null()]).transform((value) => (value ? value : null));
const nullableAddress = z
  .union([z.string().trim().max(250), z.null()])
  .transform((value) => (value ? value : null));
const nullableEmail = z
  .union([z.string().trim().toLowerCase().email('Enter a valid email address.').max(160), z.null()])
  .transform((value) => (value ? value : null));

function timezoneSchema() {
  return z
    .string()
    .trim()
    .min(1)
    .max(64)
    .refine((value) => {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: value }).format(new Date());
        return true;
      } catch {
        return false;
      }
    }, 'Enter a valid IANA timezone, for example Asia/Kathmandu.');
}

const createClinicBodySchema = z
  .object({
    name: z.string().trim().min(2, 'Enter the clinic name.').max(120),
    displayName: z.string().trim().min(2, 'Enter the clinic display name.').max(120),
    slug: slugSchema,
    phone: nullablePhone.optional(),
    email: nullableEmail.optional(),
    address: nullableAddress.optional(),
    timezone: timezoneSchema().optional().default('Asia/Kathmandu'),
    currency: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/, 'Use a 3-letter currency code such as NPR.')
      .optional()
      .default('NPR'),
  })
  .strict();

const updateClinicBodySchema = z
  .object({
    name: z.string().trim().min(2, 'Enter the clinic name.').max(120).optional(),
    displayName: z.string().trim().min(2, 'Enter the clinic display name.').max(120).optional(),
    phone: nullablePhone.optional(),
    email: nullableEmail.optional(),
    address: nullableAddress.optional(),
    timezone: timezoneSchema().optional(),
    currency: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/, 'Use a 3-letter currency code such as NPR.')
      .optional(),
    onboardingStep: z.enum(ONBOARDING_STEPS).optional(),
  })
  .strict();

const inviteAdminBodySchema = z
  .object({
    email: emailSchema,
    name: z.string().trim().min(2, 'Enter a name.').max(120).optional(),
    title: z.string().trim().max(80).optional(),
  })
  .strict();

const suspendBodySchema = z
  .object({
    confirm: z.literal(true, {
      errorMap: () => ({ message: 'Confirm that you want to suspend this clinic.' }),
    }),
    reason: z.string().trim().max(300).optional(),
  })
  .strict();

const emptyBodySchema = z.object({}).strict();

const listClinicsQuerySchema = z
  .object({
    status: z.enum(['ONBOARDING', 'ACTIVE', 'SUSPENDED']).optional(),
    q: z.string().trim().max(120).optional(),
  })
  .strict();

const metricsQuerySchema = z
  .object({
    from: z.string().trim().optional(),
    to: z.string().trim().optional(),
  })
  .strict();

const auditQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).optional().default(50),
    action: z.string().trim().max(80).optional(),
    clinicId: uuidSchema.optional(),
  })
  .strict();

function rateLimitFor(req, key, limit, windowMs) {
  enforceRateLimit(`platform:${key}:${req.platform.userId}`, { limit, windowMs });
}

function serializeInvitationStatus(invitation, now = new Date()) {
  if (invitation.acceptedAt) return 'ACCEPTED';
  if (invitation.revokedAt) return 'REVOKED';
  if (invitation.expiresAt.getTime() <= now.getTime()) return 'EXPIRED';
  return 'PENDING';
}

function serializePlatformInvitation(invitation, now = new Date()) {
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
  };
}

function countsFrom(clinic) {
  const counts = clinic._count || {};
  return {
    activeMemberships: counts.memberships ?? 0,
    doctors: counts.doctorProfiles ?? 0,
    patients: counts.patientProfiles ?? 0,
    appointments: counts.appointments ?? 0,
    queueEntries: counts.queueEntries ?? 0,
    pendingInvitations: counts.invitations ?? 0,
  };
}

function serializePlatformClinic(clinic) {
  return {
    id: clinic.id,
    slug: clinic.slug,
    name: clinic.name,
    displayName: clinic.displayName,
    phone: clinic.phone ?? null,
    email: clinic.email ?? null,
    address: clinic.address ?? null,
    timezone: clinic.timezone,
    currency: clinic.currency,
    status: clinic.status,
    onboardingStep: clinic.onboardingStep ?? null,
    suspendedAt: clinic.suspendedAt ? clinic.suspendedAt.toISOString() : null,
    hasLogo: Boolean(clinic.logoKey),
    createdAt: clinic.createdAt.toISOString(),
    updatedAt: clinic.updatedAt.toISOString(),
    counts: countsFrom(clinic),
  };
}

function clinicInclude(now = new Date()) {
  return {
    _count: {
      select: {
        memberships: { where: { status: 'ACTIVE' } },
        doctorProfiles: true,
        patientProfiles: true,
        appointments: true,
        queueEntries: true,
        invitations: { where: { acceptedAt: null, revokedAt: null, expiresAt: { gt: now } } },
      },
    },
  };
}

function defaultOpeningHours() {
  return Array.from({ length: 7 }, (_, dayOfWeek) => ({
    dayOfWeek,
    opensAt: new Date(Date.UTC(1970, 0, 1, 9, 0, 0)),
    closesAt: new Date(Date.UTC(1970, 0, 1, 17, 0, 0)),
    isClosed: dayOfWeek === 6,
  }));
}

function parseDateBoundary(value, endOfDay) {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const parsed = new Date(`${value}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z`);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

async function loadClinicDetail(id) {
  const now = new Date();
  const clinic = await prisma.clinic.findUnique({
    where: { id },
    include: {
      ...clinicInclude(now),
      invitations: {
        orderBy: { createdAt: 'desc' },
        take: 20,
        select: {
          id: true,
          clinicId: true,
          email: true,
          role: true,
          title: true,
          expiresAt: true,
          acceptedAt: true,
          revokedAt: true,
          createdAt: true,
        },
      },
    },
  });
  if (!clinic) throw notFound('Clinic not found.');
  return {
    ...serializePlatformClinic(clinic),
    invitations: clinic.invitations.map((invitation) =>
      serializePlatformInvitation(invitation, now),
    ),
  };
}

async function notifyClinicMembers(tx, clinic, kind) {
  const now = new Date();
  const memberships = await tx.clinicMembership.findMany({
    where: { clinicId: clinic.id, status: 'ACTIVE' },
    select: { id: true, userId: true, status: true },
  });
  const events = [];
  for (const membership of memberships) {
    await tx.notification.create({
      data: {
        id: crypto.randomUUID(),
        userId: membership.userId,
        clinicId: clinic.id,
        kind,
        entityType: 'clinic',
        entityId: clinic.id,
      },
    });
    events.push(
      await enqueueRealtimeEvent(tx, {
        topic: userTopic(membership.userId),
        type: 'membership.changed',
        clinicId: clinic.id,
        entityId: membership.id,
        entityVersion: 1,
        data: { clinicId: clinic.id, status: membership.status },
        occurredAt: now,
      }),
    );
  }
  return events;
}

/* -------------------------------------------------------------------------- */
/* Clinics                                                                     */
/* -------------------------------------------------------------------------- */

platformRouter.get(
  '/platform/clinics',
  requireAuth,
  requirePermission('platform.clinics.manage'),
  async (req, res, next) => {
    try {
      const query = parseWithSchema(listClinicsQuerySchema, req.query, 'Invalid clinic filters.');
      const where = {
        ...(query.status ? { status: query.status } : {}),
        ...(query.q
          ? {
              OR: [
                { name: { contains: query.q, mode: 'insensitive' } },
                { displayName: { contains: query.q, mode: 'insensitive' } },
                { slug: { contains: query.q, mode: 'insensitive' } },
              ],
            }
          : {}),
      };
      const now = new Date();
      const clinics = await prisma.clinic.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        include: clinicInclude(now),
      });
      res.json({ clinics: clinics.map(serializePlatformClinic) });
    } catch (error) {
      next(error);
    }
  },
);

platformRouter.post(
  '/platform/clinics',
  requireAuth,
  requirePermission('platform.clinics.manage'),
  async (req, res, next) => {
    try {
      rateLimitFor(req, 'clinic-create', 30, 60 * 60_000);
      const body = parseWithSchema(createClinicBodySchema, req.body, 'Check the clinic details.');
      const now = new Date();
      let created;
      let events;
      try {
        const result = await prisma.$transaction(async (tx) => {
          const existing = await tx.clinic.findUnique({ where: { slug: body.slug }, select: { id: true } });
          if (existing) {
            throw conflict('CLINIC_SLUG_TAKEN', 'A clinic with this slug already exists.');
          }
          const clinic = await tx.clinic.create({
            data: {
              id: crypto.randomUUID(),
              slug: body.slug,
              name: body.name,
              displayName: body.displayName,
              phone: body.phone ?? null,
              email: body.email ?? null,
              address: body.address ?? null,
              timezone: body.timezone,
              currency: body.currency,
              status: 'ONBOARDING',
              onboardingStep: 'PROFILE',
              openingHours: { create: defaultOpeningHours() },
            },
            include: clinicInclude(now),
          });
          await writeAuditLog(
            {
              clinicId: clinic.id,
              actorUserId: req.platform.userId,
              action: 'clinic.created',
              entityType: 'Clinic',
              entityId: clinic.id,
              metadata: { slug: clinic.slug, status: clinic.status, onboardingStep: clinic.onboardingStep },
            },
            tx,
          );
          const event = await enqueueRealtimeEvent(tx, {
            topic: PLATFORM_TOPIC,
            type: 'clinic.created',
            clinicId: clinic.id,
            entityId: clinic.id,
            entityVersion: 1,
            data: { status: clinic.status, onboardingStep: clinic.onboardingStep },
            occurredAt: now,
          });
          return { clinic, events: [event] };
        });
        created = result.clinic;
        events = result.events;
      } catch (error) {
        if (error?.code === 'P2002') {
          throw conflict('CLINIC_SLUG_TAKEN', 'A clinic with this slug already exists.');
        }
        throw error;
      }
      await publishRealtimeEvents(events);
      res.status(201).json({ clinic: serializePlatformClinic(created) });
    } catch (error) {
      next(error);
    }
  },
);

platformRouter.get(
  '/platform/clinics/:id',
  requireAuth,
  requirePermission('platform.clinics.manage'),
  async (req, res, next) => {
    try {
      const id = parseWithSchema(uuidSchema, req.params.id, 'Clinic not found.');
      res.json({ clinic: await loadClinicDetail(id) });
    } catch (error) {
      next(error);
    }
  },
);

platformRouter.patch(
  '/platform/clinics/:id',
  requireAuth,
  requirePermission('platform.clinics.manage'),
  async (req, res, next) => {
    try {
      const id = parseWithSchema(uuidSchema, req.params.id, 'Clinic not found.');
      const body = parseWithSchema(updateClinicBodySchema, req.body, 'Check the clinic details.');
      const changedFields = Object.keys(body);
      if (changedFields.length === 0) {
        throw validationError([{ field: '(root)', message: 'Provide at least one field to update.' }]);
      }
      const now = new Date();
      let events = [];
      const result = await prisma.$transaction(async (tx) => {
        const clinic = await tx.clinic.findUnique({ where: { id } });
        if (!clinic) throw notFound('Clinic not found.');
        const data = { ...body };
        let activated = false;
        if (body.onboardingStep === 'COMPLETE' && clinic.status === 'ONBOARDING') {
          data.status = 'ACTIVE';
          activated = true;
        }
        const updated = await tx.clinic.update({
          where: { id },
          data,
          include: clinicInclude(now),
        });
        await writeAuditLog(
          {
            clinicId: clinic.id,
            actorUserId: req.platform.userId,
            action: 'clinic.updated',
            entityType: 'Clinic',
            entityId: clinic.id,
            metadata: { changedFields, activated },
          },
          tx,
        );
        if (activated) {
          await writeAuditLog(
            {
              clinicId: clinic.id,
              actorUserId: req.platform.userId,
              action: 'clinic.activated',
              entityType: 'Clinic',
              entityId: clinic.id,
              metadata: { previousStatus: clinic.status, status: updated.status },
            },
            tx,
          );
        }
        const version = await nextEntityVersion(tx, 'clinic', clinic.id);
        const event = await enqueueRealtimeEvent(tx, {
          topic: PLATFORM_TOPIC,
          type: activated ? 'clinic.status_changed' : 'clinic.onboarding_updated',
          clinicId: clinic.id,
          entityId: clinic.id,
          entityVersion: version,
          data: { status: updated.status, onboardingStep: updated.onboardingStep },
          occurredAt: now,
        });
        events.push(event);
        if (activated) {
          // Notify active members that the clinic is now usable.
          const membershipEvents = await notifyClinicMembers(tx, updated, 'CLINIC_ACTIVATED');
          events = events.concat(membershipEvents);
        }
        return updated;
      });
      await publishRealtimeEvents(events);
      res.json({ clinic: serializePlatformClinic(result) });
    } catch (error) {
      next(error);
    }
  },
);

platformRouter.post(
  '/platform/clinics/:id/invite-admin',
  requireAuth,
  requirePermission('platform.clinics.manage'),
  async (req, res, next) => {
    try {
      const id = parseWithSchema(uuidSchema, req.params.id, 'Clinic not found.');
      const body = parseWithSchema(inviteAdminBodySchema, req.body, 'Check the invitation details.');
      rateLimitFor(req, 'invite-admin', 60, 60 * 60_000);
      const now = new Date();
      const token = generateOpaqueToken();
      const expiresAt = new Date(now.getTime() + INVITATION_TTL_MS);
      let events = [];
      let invitation;
      let clinic;

      try {
        const result = await prisma.$transaction(async (tx) => {
          const foundClinic = await tx.clinic.findUnique({ where: { id } });
          if (!foundClinic) throw notFound('Clinic not found.');
          if (foundClinic.status === 'SUSPENDED') {
            throw conflict('CLINIC_SUSPENDED', 'Reactivate the clinic before inviting a clinic admin.');
          }
          const duplicate = await tx.clinicInvitation.findFirst({
            where: {
              clinicId: id,
              email: { equals: body.email, mode: 'insensitive' },
              acceptedAt: null,
              revokedAt: null,
              expiresAt: { gt: now },
            },
            select: { id: true },
          });
          if (duplicate) {
            throw conflict(
              'INVITATION_PENDING',
              'An invitation for this email is already pending. Resend or revoke it from the clinic record.',
            );
          }
          const created = await tx.clinicInvitation.create({
            data: {
              id: crypto.randomUUID(),
              clinicId: id,
              email: body.email,
              role: 'CLINIC_ADMIN',
              title: body.title || 'Clinic administrator',
              tokenHash: hashOpaqueToken(token),
              invitedById: req.platform.userId,
              expiresAt,
            },
            select: {
              id: true,
              clinicId: true,
              email: true,
              role: true,
              title: true,
              expiresAt: true,
              acceptedAt: true,
              revokedAt: true,
              createdAt: true,
            },
          });
          await writeAuditLog(
            {
              clinicId: id,
              actorUserId: req.platform.userId,
              action: 'invitation.created',
              entityType: 'ClinicInvitation',
              entityId: created.id,
              metadata: { role: 'CLINIC_ADMIN', source: 'platform' },
            },
            tx,
          );
          const existingUser = await tx.user.findFirst({
            where: { email: { equals: body.email, mode: 'insensitive' } },
            select: { id: true },
          });
          const txEvents = [];
          if (existingUser) {
            txEvents.push(
              await enqueueRealtimeEvent(tx, {
                topic: userTopic(existingUser.id),
                type: 'notification.created',
                clinicId: id,
                entityId: created.id,
                entityVersion: 1,
                data: { kind: 'CLINIC_ADMIN_INVITATION', entityId: created.id, entityType: 'invitation' },
                occurredAt: now,
              }),
            );
          }
          return { invitation: created, clinic: foundClinic, events: txEvents };
        });
        invitation = result.invitation;
        clinic = result.clinic;
        events = result.events;
      } catch (error) {
        if (error?.code === 'P2002') {
          throw conflict('INVITATION_PENDING', 'An invitation for this email is already pending.');
        }
        throw error;
      }

      let emailQueued = false;
      try {
        await sendClinicInvitationEmail({
          to: invitation.email,
          recipientName: body.name || null,
          clinicDisplayName: clinic.displayName || clinic.name,
          role: invitation.role,
          title: invitation.title,
          token,
          expiresAt: invitation.expiresAt,
        });
        emailQueued = true;
      } catch (error) {
        logger.warn(
          { event: 'invitation.email_failed', invitationId: invitation.id, errorName: error?.name || 'Error' },
          'Invitation email could not be written to the outbox',
        );
      }
      await publishRealtimeEvents(events);
      res.status(201).json({
        invitation: serializePlatformInvitation(invitation, now),
        emailQueued,
      });
    } catch (error) {
      next(error);
    }
  },
);

platformRouter.post(
  '/platform/invitations/:id/resend',
  requireAuth,
  requirePermission('platform.clinics.manage'),
  async (req, res, next) => {
    try {
      const id = parseWithSchema(uuidSchema, req.params.id, 'Invitation not found.');
      rateLimitFor(req, 'invite-resend', 60, 60 * 60_000);
      const now = new Date();
      const token = generateOpaqueToken();
      const expiresAt = new Date(now.getTime() + INVITATION_TTL_MS);
      const result = await prisma.$transaction(async (tx) => {
        const existing = await tx.clinicInvitation.findUnique({
          where: { id },
          select: {
            id: true,
            clinicId: true,
            role: true,
            title: true,
            acceptedAt: true,
            revokedAt: true,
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
          where: { id: existing.clinicId },
          select: { id: true, name: true, displayName: true, status: true },
        });
        if (!clinic) throw notFound('Clinic not found.');
        if (clinic.status === 'SUSPENDED') {
          throw conflict('CLINIC_SUSPENDED', 'Reactivate the clinic before resending an invitation.');
        }
        const updated = await tx.clinicInvitation.update({
          where: { id: existing.id },
          data: { tokenHash: hashOpaqueToken(token), expiresAt },
          select: {
            id: true,
            clinicId: true,
            email: true,
            role: true,
            title: true,
            expiresAt: true,
            acceptedAt: true,
            revokedAt: true,
            createdAt: true,
          },
        });
        await writeAuditLog(
          {
            clinicId: existing.clinicId,
            actorUserId: req.platform.userId,
            action: 'invitation.resent',
            entityType: 'ClinicInvitation',
            entityId: existing.id,
            metadata: { role: existing.role, source: 'platform' },
          },
          tx,
        );
        return { invitation: updated, clinic };
      });

      let emailQueued = false;
      try {
        await sendClinicInvitationEmail({
          to: result.invitation.email,
          recipientName: null,
          clinicDisplayName: result.clinic.displayName || result.clinic.name,
          role: result.invitation.role,
          title: result.invitation.title,
          token,
          expiresAt: result.invitation.expiresAt,
        });
        emailQueued = true;
      } catch (error) {
        logger.warn(
          { event: 'invitation.email_failed', invitationId: result.invitation.id, errorName: error?.name || 'Error' },
          'Invitation email could not be written to the outbox',
        );
      }
      res.json({
        invitation: serializePlatformInvitation(result.invitation, now),
        emailQueued,
      });
    } catch (error) {
      next(error);
    }
  },
);

platformRouter.delete(
  '/platform/invitations/:id',
  requireAuth,
  requirePermission('platform.clinics.manage'),
  async (req, res, next) => {
    try {
      const id = parseWithSchema(uuidSchema, req.params.id, 'Invitation not found.');
      const now = new Date();
      const updated = await prisma.$transaction(async (tx) => {
        const existing = await tx.clinicInvitation.findUnique({
          where: { id },
          select: { id: true, clinicId: true, role: true, acceptedAt: true, revokedAt: true },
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
          select: {
            id: true,
            clinicId: true,
            email: true,
            role: true,
            title: true,
            expiresAt: true,
            acceptedAt: true,
            revokedAt: true,
            createdAt: true,
          },
        });
        await writeAuditLog(
          {
            clinicId: existing.clinicId,
            actorUserId: req.platform.userId,
            action: 'invitation.revoked',
            entityType: 'ClinicInvitation',
            entityId: existing.id,
            metadata: { role: existing.role, source: 'platform' },
          },
          tx,
        );
        return revoked;
      });
      res.json({ invitation: serializePlatformInvitation(updated, now) });
    } catch (error) {
      next(error);
    }
  },
);

platformRouter.post(
  '/platform/clinics/:id/suspend',
  requireAuth,
  requirePermission('platform.clinics.manage'),
  async (req, res, next) => {
    try {
      const id = parseWithSchema(uuidSchema, req.params.id, 'Clinic not found.');
      const body = parseWithSchema(suspendBodySchema, req.body, 'Confirm the suspension to continue.');
      rateLimitFor(req, 'clinic-suspend', 60, 60 * 60_000);
      const now = new Date();
      let events = [];
      const clinic = await prisma.$transaction(async (tx) => {
        const current = await tx.clinic.findUnique({ where: { id } });
        if (!current) throw notFound('Clinic not found.');
        if (current.status === 'SUSPENDED') {
          throw conflict('CLINIC_ALREADY_SUSPENDED', 'This clinic is already suspended.');
        }
        const updated = await tx.clinic.update({
          where: { id },
          data: { status: 'SUSPENDED', suspendedAt: now },
        });
        await writeAuditLog(
          {
            clinicId: id,
            actorUserId: req.platform.userId,
            action: 'clinic.suspended',
            entityType: 'Clinic',
            entityId: id,
            metadata: { reason: body.reason || null },
          },
          tx,
        );
        const version = await nextEntityVersion(tx, 'clinic', id);
        events = [
          await enqueueRealtimeEvent(tx, {
            topic: PLATFORM_TOPIC,
            type: 'clinic.status_changed',
            clinicId: id,
            entityId: id,
            entityVersion: version,
            data: { status: 'SUSPENDED', onboardingStep: updated.onboardingStep },
            occurredAt: now,
          }),
        ];
        const memberEvents = await notifyClinicMembers(tx, updated, 'CLINIC_SUSPENDED');
        events = events.concat(memberEvents);
        return updated;
      });
      await publishRealtimeEvents(events);
      const detail = await loadClinicDetail(clinic.id);
      res.json({ clinic: detail });
    } catch (error) {
      next(error);
    }
  },
);

platformRouter.post(
  '/platform/clinics/:id/reactivate',
  requireAuth,
  requirePermission('platform.clinics.manage'),
  async (req, res, next) => {
    try {
      const id = parseWithSchema(uuidSchema, req.params.id, 'Clinic not found.');
      parseWithSchema(emptyBodySchema, req.body, 'Invalid request body.');
      rateLimitFor(req, 'clinic-reactivate', 60, 60 * 60_000);
      const now = new Date();
      let events = [];
      const clinic = await prisma.$transaction(async (tx) => {
        const current = await tx.clinic.findUnique({ where: { id } });
        if (!current) throw notFound('Clinic not found.');
        if (current.status !== 'SUSPENDED') {
          throw conflict('CLINIC_NOT_SUSPENDED', 'Only a suspended clinic can be reactivated.');
        }
        const updated = await tx.clinic.update({
          where: { id },
          data: { status: 'ACTIVE', suspendedAt: null, onboardingStep: 'COMPLETE' },
        });
        await writeAuditLog(
          {
            clinicId: id,
            actorUserId: req.platform.userId,
            action: 'clinic.reactivated',
            entityType: 'Clinic',
            entityId: id,
            metadata: { status: 'ACTIVE' },
          },
          tx,
        );
        const version = await nextEntityVersion(tx, 'clinic', id);
        events = [
          await enqueueRealtimeEvent(tx, {
            topic: PLATFORM_TOPIC,
            type: 'clinic.status_changed',
            clinicId: id,
            entityId: id,
            entityVersion: version,
            data: { status: 'ACTIVE', onboardingStep: updated.onboardingStep },
            occurredAt: now,
          }),
        ];
        const memberEvents = await notifyClinicMembers(tx, updated, 'CLINIC_REACTIVATED');
        events = events.concat(memberEvents);
        return updated;
      });
      await publishRealtimeEvents(events);
      const detail = await loadClinicDetail(clinic.id);
      res.json({ clinic: detail });
    } catch (error) {
      next(error);
    }
  },
);

/* -------------------------------------------------------------------------- */
/* Metrics, audit, realtime operations                                         */
/* -------------------------------------------------------------------------- */

platformRouter.get(
  '/platform/metrics',
  requireAuth,
  requirePermission('platform.metrics.read'),
  async (req, res, next) => {
    try {
      const query = parseWithSchema(metricsQuerySchema, req.query, 'Invalid metrics range.');
      const now = new Date();
      const to = query.to ? parseDateBoundary(query.to, true) : now;
      const from = query.from ? parseDateBoundary(query.from, false) : new Date(to.getTime() - 30 * 24 * 60 * 60_000);
      if (!from || !to) {
        throw validationError([{ field: 'from', message: 'Use an ISO date or date-time.' }], 'Invalid metrics range.');
      }
      if (from.getTime() > to.getTime()) {
        throw validationError([{ field: 'from', message: 'The start date must be before the end date.' }]);
      }
      if (to.getTime() - from.getTime() > 366 * 24 * 60 * 60_000) {
        throw validationError([{ field: 'from', message: 'Choose a range of 366 days or less.' }]);
      }

      const [clinics, membershipGroups, appointmentGroups, queueGroups] = await Promise.all([
        prisma.clinic.findMany({
          orderBy: { createdAt: 'asc' },
          select: { id: true, slug: true, name: true, displayName: true, status: true },
        }),
        prisma.clinicMembership.groupBy({
          by: ['clinicId'],
          where: { status: 'ACTIVE' },
          _count: { _all: true },
        }),
        prisma.appointment.groupBy({
          by: ['clinicId'],
          where: { createdAt: { gte: from, lte: to } },
          _count: { _all: true },
        }),
        prisma.queueEntry.groupBy({
          by: ['clinicId'],
          where: { createdAt: { gte: from, lte: to } },
          _count: { _all: true },
        }),
      ]);

      const toMap = (groups) =>
        new Map(groups.map((group) => [group.clinicId, group._count?._all ?? group._count ?? 0]));
      const membershipMap = toMap(membershipGroups);
      const appointmentMap = toMap(appointmentGroups);
      const queueMap = toMap(queueGroups);

      const rows = clinics.map((clinic) => ({
        clinicId: clinic.id,
        slug: clinic.slug,
        displayName: clinic.displayName,
        status: clinic.status,
        activeMemberships: membershipMap.get(clinic.id) || 0,
        appointments: appointmentMap.get(clinic.id) || 0,
        queueEntries: queueMap.get(clinic.id) || 0,
      }));
      const totals = rows.reduce(
        (acc, row) => ({
          clinics: acc.clinics + 1,
          activeClinics: acc.activeClinics + (row.status === 'ACTIVE' ? 1 : 0),
          activeMemberships: acc.activeMemberships + row.activeMemberships,
          appointments: acc.appointments + row.appointments,
          queueEntries: acc.queueEntries + row.queueEntries,
        }),
        { clinics: 0, activeClinics: 0, activeMemberships: 0, appointments: 0, queueEntries: 0 },
      );
      res.json({
        generatedAt: now.toISOString(),
        range: { from: from.toISOString(), to: to.toISOString() },
        totals,
        clinics: rows,
      });
    } catch (error) {
      next(error);
    }
  },
);

platformRouter.get(
  '/platform/audit',
  requireAuth,
  requirePermission('platform.audit.read'),
  async (req, res, next) => {
    try {
      const query = parseWithSchema(auditQuerySchema, req.query, 'Invalid audit filters.');
      const actions = query.action
        ? PLATFORM_AUDIT_ACTIONS.filter((action) => action === query.action)
        : [...PLATFORM_AUDIT_ACTIONS];
      if (query.action && actions.length === 0) {
        throw validationError([{ field: 'action', message: 'Unknown platform audit action.' }]);
      }
      const where = {
        action: { in: actions },
        ...(query.clinicId ? { clinicId: query.clinicId } : {}),
      };
      const [total, logs] = await Promise.all([
        prisma.auditLog.count({ where }),
        prisma.auditLog.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip: (query.page - 1) * query.limit,
          take: query.limit,
          select: {
            id: true,
            clinicId: true,
            actorUserId: true,
            action: true,
            entityType: true,
            entityId: true,
            metadata: true,
            createdAt: true,
            clinic: { select: { id: true, slug: true, displayName: true } },
            actor: { select: { id: true, name: true, email: true } },
          },
        }),
      ]);
      res.json({
        logs: logs.map((log) => ({
          id: log.id,
          clinicId: log.clinicId,
          clinic: log.clinic
            ? { id: log.clinic.id, slug: log.clinic.slug, displayName: log.clinic.displayName }
            : null,
          actorUserId: log.actorUserId,
          actor: log.actor ? { id: log.actor.id, name: log.actor.name, email: log.actor.email } : null,
          action: log.action,
          entityType: log.entityType,
          entityId: log.entityId,
          metadata: log.metadata ?? null,
          createdAt: log.createdAt.toISOString(),
        })),
        pagination: {
          page: query.page,
          limit: query.limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / query.limit)),
        },
      });
    } catch (error) {
      next(error);
    }
  },
);

platformRouter.get(
  '/platform/realtime/status',
  requireAuth,
  requirePermission('platform.realtime.manage'),
  async (_req, res, next) => {
    try {
      const now = new Date();
      const since = new Date(now.getTime() - REALTIME_RETENTION_DAYS * 24 * 60 * 60_000);
      const base = { createdAt: { gte: since } };
      const [total, published, unpublished, failed, oldest] = await Promise.all([
        prisma.realtimeEvent.count({ where: base }),
        prisma.realtimeEvent.count({ where: { ...base, publishedAt: { not: null } } }),
        prisma.realtimeEvent.count({ where: { ...base, publishedAt: null } }),
        prisma.realtimeEvent.count({ where: { ...base, publishedAt: null, attempts: { gt: 0 } } }),
        prisma.realtimeEvent.findFirst({
          where: { ...base, publishedAt: null },
          orderBy: { createdAt: 'asc' },
          select: { createdAt: true },
        }),
      ]);
      const env = getEnv();
      res.json({
        windowDays: REALTIME_RETENTION_DAYS,
        since: since.toISOString(),
        publishConfigured: Boolean(env.SUPABASE_URL && env.SUPABASE_SECRET_KEY),
        total,
        published,
        unpublished,
        failed,
        oldestUnpublishedAt: oldest ? oldest.createdAt.toISOString() : null,
      });
    } catch (error) {
      next(error);
    }
  },
);

platformRouter.post(
  '/platform/realtime/drain',
  requireAuth,
  requirePermission('platform.realtime.manage'),
  async (req, res, next) => {
    try {
      rateLimitFor(req, 'realtime-drain', 6, 60_000);
      const now = new Date();
      const since = new Date(now.getTime() - REALTIME_RETENTION_DAYS * 24 * 60 * 60_000);
      const graceCutoff = new Date(now.getTime() - DRAIN_GRACE_MS);
      const rows = await prisma.realtimeEvent.findMany({
        where: {
          publishedAt: null,
          createdAt: { gte: since, lte: graceCutoff },
        },
        orderBy: { createdAt: 'asc' },
        take: 100,
      });
      let published = 0;
      let failed = 0;
      if (rows.length > 0) {
        const result = await publishRealtimeEvents(rows);
        if (result.ok) published = result.publishedIds.length;
        else failed = result.failedIds.length || rows.length;
      }

      // Purge events beyond the 7-day retention window in bounded batches.
      let deleted = 0;
      for (let batch = 0; batch < 20; batch += 1) {
        const oldRows = await prisma.realtimeEvent.findMany({
          where: { createdAt: { lt: since } },
          select: { id: true },
          take: 500,
        });
        if (oldRows.length === 0) break;
        const purge = await prisma.realtimeEvent.deleteMany({
          where: { id: { in: oldRows.map((row) => row.id) } },
        });
        deleted += purge.count;
      }

      await writeAuditLog({
        clinicId: null,
        actorUserId: req.platform.userId,
        action: 'platform.realtime.drained',
        entityType: 'RealtimeEvent',
        entityId: null,
        metadata: { selected: rows.length, published, failed, deleted },
      });

      res.json({ selected: rows.length, published, failed, deleted });
    } catch (error) {
      next(error);
    }
  },
);
