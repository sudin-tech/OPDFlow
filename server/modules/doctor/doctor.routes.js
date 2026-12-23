import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { writeAuditLog } from '../../lib/audit.js';
import {
  conflict,
  forbidden,
  notFound,
  validationError,
} from '../../lib/errors.js';
import {
  doctorTopic,
  enqueueRealtimeEvent,
  publishRealtimeEvents,
} from '../../lib/realtime-publish.js';
import { parseWithSchema } from '../../lib/validation.js';
import { withTenant } from '../../lib/with-tenant.js';
import { requireAuth } from '../../middleware/authenticate.js';
import { requirePermission, requireClinicContext } from '../../middleware/authorize.js';

export const doctorRouter = Router();

const uuidSchema = z.string().uuid('Enter a valid identifier.');
const timeStringSchema = z
  .string()
  .trim()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:mm in 24-hour time.');

const nullableText = (max) =>
  z
    .union([z.string().trim().max(max), z.null()])
    .transform((value) => (value ? value : null));

const profileQuerySchema = z.object({ doctorId: uuidSchema.optional() }).strict();
const availabilityQuerySchema = z.object({ doctorId: uuidSchema.optional() }).strict();
const profileParamsSchema = z.object({ id: uuidSchema }).strict();

const updateProfileBodySchema = z
  .object({
    specialty: nullableText(100).optional(),
    registrationNumber: nullableText(60).optional(),
    consultationMinutes: z
      .number({ invalid_type_error: 'Provide consultation minutes as a number.' })
      .int('Consultation minutes must be a whole number.')
      .min(5, 'Use at least 5 minutes.')
      .max(240, 'Use at most 240 minutes.')
      .optional(),
    isAcceptingQueue: z.boolean().optional(),
  })
  .strict();

const createAvailabilityBodySchema = z
  .object({
    doctorId: uuidSchema.optional(),
    dayOfWeek: z
      .number({ invalid_type_error: 'Choose a day of the week.' })
      .int('Choose a day of the week.')
      .min(0, 'Day must be between 0 and 6.')
      .max(6, 'Day must be between 0 and 6.'),
    startTime: timeStringSchema,
    endTime: timeStringSchema,
    slotMinutes: z
      .number({ invalid_type_error: 'Provide slot minutes as a number.' })
      .int('Slot minutes must be a whole number.')
      .min(5, 'Use at least 5-minute slots.')
      .max(240, 'Use at most 240-minute slots.')
      .optional()
      .default(15),
    isActive: z.boolean().optional().default(true),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (timeToMinutes(value.startTime) >= timeToMinutes(value.endTime)) {
      ctx.addIssue({
        code: 'custom',
        path: ['endTime'],
        message: 'End time must be after start time.',
      });
    }
  });

const updateAvailabilityBodySchema = z
  .object({
    dayOfWeek: z
      .number({ invalid_type_error: 'Choose a day of the week.' })
      .int('Choose a day of the week.')
      .min(0, 'Day must be between 0 and 6.')
      .max(6, 'Day must be between 0 and 6.')
      .optional(),
    startTime: timeStringSchema.optional(),
    endTime: timeStringSchema.optional(),
    slotMinutes: z
      .number({ invalid_type_error: 'Provide slot minutes as a number.' })
      .int('Slot minutes must be a whole number.')
      .min(5, 'Use at least 5-minute slots.')
      .max(240, 'Use at most 240-minute slots.')
      .optional(),
    isActive: z.boolean().optional(),
    expectedVersion: z.number().int().min(1).optional(),
  })
  .strict();

function timeToMinutes(value) {
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

function dateToMinutes(date) {
  return date.getUTCHours() * 60 + date.getUTCMinutes();
}

function serializeTime(date) {
  const hours = String(date.getUTCHours()).padStart(2, '0');
  const minutes = String(date.getUTCMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

function parseTimeToDate(value) {
  const [hours, minutes] = value.split(':').map(Number);
  return new Date(Date.UTC(1970, 0, 1, hours, minutes, 0));
}

function normalizeId(value) {
  return typeof value === 'string' ? value.toLowerCase() : null;
}

function serializeProfile(profile) {
  return {
    id: profile.id,
    clinicId: profile.clinicId,
    membershipId: profile.membershipId,
    specialty: profile.specialty ?? null,
    registrationNumber: profile.registrationNumber ?? null,
    consultationMinutes: profile.consultationMinutes,
    isAcceptingQueue: profile.isAcceptingQueue,
    createdAt: profile.createdAt.toISOString(),
    updatedAt: profile.updatedAt.toISOString(),
  };
}

function serializeAvailability(row) {
  return {
    id: row.id,
    clinicId: row.clinicId,
    doctorId: row.doctorId,
    dayOfWeek: row.dayOfWeek,
    startTime: serializeTime(row.startTime),
    endTime: serializeTime(row.endTime),
    slotMinutes: row.slotMinutes,
    isActive: row.isActive,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function requireOwnDoctorId(tenant) {
  const doctorId = normalizeId(tenant.doctorId);
  if (!doctorId) {
    throw forbidden(
      'DOCTOR_PROFILE_REQUIRED',
      'Your account does not have a doctor profile in this clinic.',
    );
  }
  return doctorId;
}

function resolveWriteDoctorId(tenant, requestedDoctorId) {
  const requested = normalizeId(requestedDoctorId);
  if (tenant.role === 'DOCTOR') {
    const own = requireOwnDoctorId(tenant);
    if (requested && requested !== own) {
      throw forbidden('FORBIDDEN', 'You can only manage your own availability.');
    }
    return own;
  }
  if (!requested) {
    throw validationError(
      [{ field: 'doctorId', message: 'Choose a doctor.' }],
      'Choose a doctor for this availability block.',
    );
  }
  return requested;
}

async function assertDoctorInClinic(tx, clinicId, doctorId) {
  const profile = await tx.doctorProfile.findFirst({
    where: { id: doctorId, clinicId },
    select: { id: true },
  });
  if (!profile) {
    throw notFound('Doctor profile not found.');
  }
  return profile;
}

function rangesOverlap(startA, endA, startB, endB) {
  return startA < endB && endA > startB;
}

async function assertNoOverlap(tx, clinicId, doctorId, dayOfWeek, startMinutes, endMinutes, excludeId = null) {
  const rows = await tx.doctorAvailability.findMany({
    where: {
      clinicId,
      doctorId,
      dayOfWeek,
      isActive: true,
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
    select: { id: true, startTime: true, endTime: true },
  });
  for (const row of rows) {
    if (
      rangesOverlap(
        startMinutes,
        endMinutes,
        dateToMinutes(row.startTime),
        dateToMinutes(row.endTime),
      )
    ) {
      throw conflict(
        'AVAILABILITY_OVERLAP',
        'This time range overlaps another active availability block for this doctor on that day.',
      );
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Doctor profile                                                              */
/* -------------------------------------------------------------------------- */

doctorRouter.get(
  '/doctor/profile',
  requireAuth,
  requirePermission('doctor.availability.read'),
  async (req, res, next) => {
    try {
      if (req.tenant.role !== 'CLINIC_ADMIN' && req.tenant.role !== 'DOCTOR') {
        throw forbidden('FORBIDDEN', 'Only clinic admins and the doctor can view this profile.');
      }
      const query = parseWithSchema(profileQuerySchema, req.query, 'Invalid doctor filter.');
      let doctorId;
      if (req.tenant.role === 'DOCTOR') {
        doctorId = requireOwnDoctorId(req.tenant);
        if (query.doctorId && normalizeId(query.doctorId) !== doctorId) {
          throw forbidden('FORBIDDEN', 'You can only view your own doctor profile.');
        }
      } else {
        if (!query.doctorId) {
          throw validationError(
            [{ field: 'doctorId', message: 'Choose a doctor.' }],
            'Choose a doctor to view their profile.',
          );
        }
        doctorId = normalizeId(query.doctorId);
      }
      const profile = await withTenant(req.tenant, (tx) =>
        tx.doctorProfile.findFirst({
          where: { id: doctorId, clinicId: req.tenant.clinicId },
        }),
      );
      if (!profile) throw notFound('Doctor profile not found.');
      res.json({ profile: serializeProfile(profile) });
    } catch (error) {
      next(error);
    }
  },
);

doctorRouter.put(
  '/doctor/profile',
  requireAuth,
  requirePermission('doctor.availability.own'),
  async (req, res, next) => {
    try {
      const body = parseWithSchema(updateProfileBodySchema, req.body, 'Check the profile details.');
      const changedFields = Object.keys(body);
      if (changedFields.length === 0) {
        throw validationError([{ field: '(root)', message: 'Provide at least one field to update.' }]);
      }
      const doctorId = requireOwnDoctorId(req.tenant);
      const updated = await withTenant(req.tenant, async (tx) => {
        const existing = await tx.doctorProfile.findFirst({
          where: { id: doctorId, clinicId: req.tenant.clinicId },
          select: { id: true },
        });
        if (!existing) throw notFound('Doctor profile not found.');
        const profile = await tx.doctorProfile.update({
          where: { id: existing.id },
          data: {
            ...(body.specialty !== undefined ? { specialty: body.specialty } : {}),
            ...(body.registrationNumber !== undefined
              ? { registrationNumber: body.registrationNumber }
              : {}),
            ...(body.consultationMinutes !== undefined
              ? { consultationMinutes: body.consultationMinutes }
              : {}),
            ...(body.isAcceptingQueue !== undefined
              ? { isAcceptingQueue: body.isAcceptingQueue }
              : {}),
          },
        });
        await writeAuditLog(
          {
            clinicId: req.tenant.clinicId,
            actorUserId: req.tenant.userId,
            action: 'doctor.profile_updated',
            entityType: 'DoctorProfile',
            entityId: profile.id,
            metadata: { changedFields },
          },
          tx,
        );
        return profile;
      });
      res.json({ profile: serializeProfile(updated) });
    } catch (error) {
      next(error);
    }
  },
);

/* -------------------------------------------------------------------------- */
/* Doctor availability                                                         */
/* -------------------------------------------------------------------------- */

doctorRouter.get(
  '/doctor/availability',
  requireAuth,
  requirePermission('doctor.availability.read'),
  async (req, res, next) => {
    try {
      const query = parseWithSchema(availabilityQuerySchema, req.query, 'Invalid doctor filter.');
      let doctorId = normalizeId(query.doctorId);
      if (req.tenant.role === 'DOCTOR') {
        const own = requireOwnDoctorId(req.tenant);
        if (doctorId && doctorId !== own) {
          throw forbidden('FORBIDDEN', 'You can only view your own availability.');
        }
        doctorId = own;
      }
      const rows = await withTenant(req.tenant, async (tx) => {
        if (doctorId) {
          await assertDoctorInClinic(tx, req.tenant.clinicId, doctorId);
        }
        return tx.doctorAvailability.findMany({
          where: {
            clinicId: req.tenant.clinicId,
            ...(doctorId ? { doctorId } : {}),
          },
          orderBy: [{ doctorId: 'asc' }, { dayOfWeek: 'asc' }, { startTime: 'asc' }],
        });
      });
      res.json({ availability: rows.map(serializeAvailability) });
    } catch (error) {
      next(error);
    }
  },
);

doctorRouter.post(
  '/doctor/availability',
  requireAuth,
  requireClinicContext(['CLINIC_ADMIN', 'DOCTOR']),
  async (req, res, next) => {
    try {
      const body = parseWithSchema(
        createAvailabilityBodySchema,
        req.body,
        'Check the availability details.',
      );
      const doctorId = resolveWriteDoctorId(req.tenant, body.doctorId);
      const startMinutes = timeToMinutes(body.startTime);
      const endMinutes = timeToMinutes(body.endTime);
      const now = new Date();
      let events = [];
      const created = await withTenant(req.tenant, async (tx) => {
        await assertDoctorInClinic(tx, req.tenant.clinicId, doctorId);
        if (body.isActive) {
          await assertNoOverlap(
            tx,
            req.tenant.clinicId,
            doctorId,
            body.dayOfWeek,
            startMinutes,
            endMinutes,
          );
        }
        const row = await tx.doctorAvailability.create({
          data: {
            id: crypto.randomUUID(),
            clinicId: req.tenant.clinicId,
            doctorId,
            dayOfWeek: body.dayOfWeek,
            startTime: parseTimeToDate(body.startTime),
            endTime: parseTimeToDate(body.endTime),
            slotMinutes: body.slotMinutes,
            isActive: body.isActive,
            version: 1,
          },
        });
        await writeAuditLog(
          {
            clinicId: req.tenant.clinicId,
            actorUserId: req.tenant.userId,
            action: 'doctor.availability_created',
            entityType: 'DoctorAvailability',
            entityId: row.id,
            metadata: {
              doctorId,
              dayOfWeek: row.dayOfWeek,
              slotMinutes: row.slotMinutes,
            },
          },
          tx,
        );
        events = [
          await enqueueRealtimeEvent(tx, {
            topic: doctorTopic(req.tenant.clinicId, doctorId),
            type: 'doctor.availability.updated',
            clinicId: req.tenant.clinicId,
            entityId: row.id,
            entityVersion: row.version,
            data: {
              doctorId,
              dayOfWeek: row.dayOfWeek,
              slotMinutes: row.slotMinutes,
              isActive: row.isActive,
            },
            occurredAt: now,
          }),
        ];
        return row;
      });
      await publishRealtimeEvents(events);
      res.status(201).json({ availability: serializeAvailability(created) });
    } catch (error) {
      next(error);
    }
  },
);

doctorRouter.patch(
  '/doctor/availability/:id',
  requireAuth,
  requireClinicContext(['CLINIC_ADMIN', 'DOCTOR']),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(profileParamsSchema, req.params, 'Availability block not found.');
      const body = parseWithSchema(
        updateAvailabilityBodySchema,
        req.body,
        'Check the availability details.',
      );
      const changedFields = Object.keys(body).filter((field) => field !== 'expectedVersion');
      if (changedFields.length === 0) {
        throw validationError([{ field: '(root)', message: 'Provide at least one field to update.' }]);
      }
      const now = new Date();
      let events = [];
      const updated = await withTenant(req.tenant, async (tx) => {
        const existing = await tx.doctorAvailability.findFirst({
          where: { id: params.id, clinicId: req.tenant.clinicId },
        });
        if (!existing) throw notFound('Availability block not found.');
        if (
          req.tenant.role === 'DOCTOR' &&
          normalizeId(existing.doctorId) !== requireOwnDoctorId(req.tenant)
        ) {
          throw forbidden('FORBIDDEN', 'You can only manage your own availability.');
        }
        if (body.expectedVersion !== undefined && body.expectedVersion !== existing.version) {
          throw conflict(
            'VERSION_CONFLICT',
            'This availability block was updated by someone else. Refresh and try again.',
            [{ field: 'expectedVersion', message: `Expected version ${existing.version}.` }],
          );
        }

        const nextDay = body.dayOfWeek ?? existing.dayOfWeek;
        const nextStartText = body.startTime ?? serializeTime(existing.startTime);
        const nextEndText = body.endTime ?? serializeTime(existing.endTime);
        const nextSlot = body.slotMinutes ?? existing.slotMinutes;
        const nextActive = body.isActive ?? existing.isActive;
        const nextStartMinutes = timeToMinutes(nextStartText);
        const nextEndMinutes = timeToMinutes(nextEndText);
        if (nextStartMinutes >= nextEndMinutes) {
          throw validationError(
            [{ field: 'endTime', message: 'End time must be after start time.' }],
            'Check the availability details.',
          );
        }
        if (nextActive) {
          await assertNoOverlap(
            tx,
            req.tenant.clinicId,
            existing.doctorId,
            nextDay,
            nextStartMinutes,
            nextEndMinutes,
            existing.id,
          );
        }

        const updateResult = await tx.doctorAvailability.updateMany({
          where: { id: existing.id, clinicId: req.tenant.clinicId, version: existing.version },
          data: {
            dayOfWeek: nextDay,
            startTime: parseTimeToDate(nextStartText),
            endTime: parseTimeToDate(nextEndText),
            slotMinutes: nextSlot,
            isActive: nextActive,
            version: { increment: 1 },
          },
        });
        if (updateResult.count !== 1) {
          throw conflict(
            'VERSION_CONFLICT',
            'This availability block was updated by someone else. Refresh and try again.',
          );
        }
        const row = await tx.doctorAvailability.findUnique({ where: { id: existing.id } });
        await writeAuditLog(
          {
            clinicId: req.tenant.clinicId,
            actorUserId: req.tenant.userId,
            action: 'doctor.availability_updated',
            entityType: 'DoctorAvailability',
            entityId: row.id,
            metadata: {
              doctorId: row.doctorId,
              dayOfWeek: row.dayOfWeek,
              changedFields,
            },
          },
          tx,
        );
        events = [
          await enqueueRealtimeEvent(tx, {
            topic: doctorTopic(req.tenant.clinicId, row.doctorId),
            type: 'doctor.availability.updated',
            clinicId: req.tenant.clinicId,
            entityId: row.id,
            entityVersion: row.version,
            data: {
              doctorId: row.doctorId,
              dayOfWeek: row.dayOfWeek,
              slotMinutes: row.slotMinutes,
              isActive: row.isActive,
            },
            occurredAt: now,
          }),
        ];
        return row;
      });
      await publishRealtimeEvents(events);
      res.json({ availability: serializeAvailability(updated) });
    } catch (error) {
      next(error);
    }
  },
);

doctorRouter.delete(
  '/doctor/availability/:id',
  requireAuth,
  requireClinicContext(['CLINIC_ADMIN', 'DOCTOR']),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(profileParamsSchema, req.params, 'Availability block not found.');
      const now = new Date();
      let events = [];
      const deleted = await withTenant(req.tenant, async (tx) => {
        const existing = await tx.doctorAvailability.findFirst({
          where: { id: params.id, clinicId: req.tenant.clinicId },
        });
        if (!existing) throw notFound('Availability block not found.');
        if (
          req.tenant.role === 'DOCTOR' &&
          normalizeId(existing.doctorId) !== requireOwnDoctorId(req.tenant)
        ) {
          throw forbidden('FORBIDDEN', 'You can only manage your own availability.');
        }
        await tx.doctorAvailability.delete({ where: { id: existing.id } });
        await writeAuditLog(
          {
            clinicId: req.tenant.clinicId,
            actorUserId: req.tenant.userId,
            action: 'doctor.availability_deleted',
            entityType: 'DoctorAvailability',
            entityId: existing.id,
            metadata: { doctorId: existing.doctorId, dayOfWeek: existing.dayOfWeek },
          },
          tx,
        );
        events = [
          await enqueueRealtimeEvent(tx, {
            topic: doctorTopic(req.tenant.clinicId, existing.doctorId),
            type: 'doctor.availability.updated',
            clinicId: req.tenant.clinicId,
            entityId: existing.id,
            entityVersion: existing.version + 1,
            data: {
              doctorId: existing.doctorId,
              dayOfWeek: existing.dayOfWeek,
              slotMinutes: existing.slotMinutes,
              isActive: false,
            },
            occurredAt: now,
          }),
        ];
        return existing;
      });
      await publishRealtimeEvents(events);
      res.json({ deleted: true, id: deleted.id });
    } catch (error) {
      next(error);
    }
  },
);
