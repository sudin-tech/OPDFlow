import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { writeAuditLog } from '../../lib/audit.js';
import { loadClinicTimezone } from '../../lib/clinic-context.js';
import { clinicDayRangeUtc, isValidDateKey } from '../../lib/clinic-time.js';
import { conflict, forbidden, notFound, unprocessable } from '../../lib/errors.js';
import { Prisma } from '../../lib/prisma.js';
import {
  clinicTopic,
  doctorTopic,
  enqueueRealtimeEvent,
  publishRealtimeEvents,
} from '../../lib/realtime-publish.js';
import { parseWithSchema } from '../../lib/validation.js';
import { withTenant } from '../../lib/with-tenant.js';
import { requireAuth } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/authorize.js';
import {
  consultationInclude,
  enqueueConsultationEvent,
  iso,
  normalizeId,
  requireDoctorId,
  serializeConsultationRow,
  serializeConsultationRows,
  transitionAppointmentStatus,
} from './consultation-shared.js';

export const consultationsRouter = Router();

const uuidSchema = z.string().uuid('Enter a valid identifier.');
const dateKeySchema = z
  .string()
  .trim()
  .refine((value) => isValidDateKey(value), 'Use a valid date in YYYY-MM-DD form.');
const expectedVersionSchema = z
  .number({ invalid_type_error: 'Provide the version as a number.' })
  .int('The version must be a whole number.')
  .min(1, 'The version must be at least 1.');
const nullableText = (max) =>
  z
    .union([z.string().trim().max(max, `Use at most ${max} characters.`), z.null()])
    .transform((value) => (value ? value : null));
const optionalId = z.union([uuidSchema, z.null()]).optional();
const dateTimeSchema = z
  .string()
  .trim()
  .datetime({ offset: true, message: 'Use an ISO 8601 date-time with a timezone offset.' });
const nullableDateTime = z
  .union([dateTimeSchema, z.null()])
  .transform((value) => (value ? new Date(value) : null));

const CONSULTATION_STATUSES = ['IN_PROGRESS', 'COMPLETED', 'AMENDED'];
const VITALS_KEY_RE = /^[a-zA-Z][a-zA-Z0-9_.-]{0,39}$/;
const VITALS_FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_VITALS_KEYS = 40;

const vitalsValueSchema = z.union([
  z.number().finite('Vitals values must be finite numbers.'),
  z.boolean(),
  z.string().trim().max(120, 'Use at most 120 characters per vital value.'),
  z.null(),
]);

const vitalsSchema = z
  .record(z.string().regex(VITALS_KEY_RE, 'Vital keys must start with a letter and use letters, digits, _, . or -.'), vitalsValueSchema)
  .superRefine((value, ctx) => {
    const keys = Object.keys(value);
    if (keys.length > MAX_VITALS_KEYS) {
      ctx.addIssue({
        code: 'custom',
        message: `Record at most ${MAX_VITALS_KEYS} vitals per consultation.`,
      });
    }
    for (const key of keys) {
      if (VITALS_FORBIDDEN_KEYS.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: 'This vital key is not allowed.',
        });
      }
    }
  });

const nullableVitalsSchema = z.union([vitalsSchema, z.null()]);

const paramsSchema = z.object({ id: uuidSchema }).strict();
const labOrderParamsSchema = z
  .object({ id: uuidSchema, labOrderId: uuidSchema })
  .strict();

const listQuerySchema = z
  .object({
    date: dateKeySchema.optional(),
    doctorId: uuidSchema.optional(),
    status: z.enum(CONSULTATION_STATUSES).optional(),
    patientId: uuidSchema.optional(),
    limit: z.coerce
      .number({ invalid_type_error: 'Provide a limit as a number.' })
      .int('The limit must be a whole number.')
      .min(1, 'Use at least 1 item per page.')
      .max(50, 'Use at most 50 items per page.')
      .optional()
      .default(20),
  })
  .strict();

const startBodySchema = z
  .object({
    queueEntryId: optionalId,
    appointmentId: optionalId,
    patientId: optionalId,
    chiefComplaint: nullableText(2000).optional(),
    vitals: nullableVitalsSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const sources = [value.queueEntryId, value.appointmentId, value.patientId].filter(
      (item) => typeof item === 'string' && item.length > 0,
    );
    if (sources.length !== 1) {
      ctx.addIssue({
        code: 'custom',
        message: 'Provide exactly one of queueEntryId, appointmentId, or patientId.',
      });
    }
  });

const patchBodySchema = z
  .object({
    expectedVersion: expectedVersionSchema.optional(),
    chiefComplaint: nullableText(2000).optional(),
    vitals: nullableVitalsSchema.optional(),
    notes: nullableText(5000).optional(),
    diagnosis: nullableText(4000).optional(),
    followUpAt: nullableDateTime.optional(),
    followUpNote: nullableText(1000).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const fields = ['chiefComplaint', 'vitals', 'notes', 'diagnosis', 'followUpAt', 'followUpNote'];
    if (!fields.some((field) => value[field] !== undefined)) {
      ctx.addIssue({
        code: 'custom',
        message: 'Provide at least one consultation field to update.',
      });
    }
  });

const completeBodySchema = z
  .object({
    expectedVersion: expectedVersionSchema.optional(),
    diagnosis: nullableText(4000).optional(),
  })
  .strict();

const prescriptionItemSchema = z
  .object({
    medicationName: z
      .string()
      .trim()
      .min(1, 'Enter the medication name.')
      .max(160, 'Use at most 160 characters.'),
    dose: z.string().trim().min(1, 'Enter a dose.').max(120, 'Use at most 120 characters.'),
    route: z.string().trim().min(1, 'Enter a route.').max(80, 'Use at most 80 characters.'),
    frequency: z
      .string()
      .trim()
      .min(1, 'Enter a frequency.')
      .max(120, 'Use at most 120 characters.'),
    duration: z
      .string()
      .trim()
      .min(1, 'Enter a duration.')
      .max(120, 'Use at most 120 characters.'),
    instructions: nullableText(500).optional(),
  })
  .strict();

const prescriptionBodySchema = z
  .object({
    expectedVersion: z
      .number({ invalid_type_error: 'Provide the version as a number.' })
      .int('The version must be a whole number.')
      .min(0, 'The version must be at least 0.')
      .optional(),
    notes: nullableText(2000).optional(),
    items: z
      .array(prescriptionItemSchema)
      .min(1, 'Add at least one medication.')
      .max(50, 'Add at most 50 medications.'),
  })
  .strict();

const labOrderItemSchema = z
  .object({
    labTestId: z.union([uuidSchema, z.null()]).optional(),
    testName: z
      .string()
      .trim()
      .min(1, 'Enter a test name.')
      .max(160, 'Use at most 160 characters.')
      .optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (!value.labTestId && !value.testName) {
      ctx.addIssue({
        code: 'custom',
        message: 'Provide labTestId or testName for each lab item.',
      });
    }
  });

const labOrderBodySchema = z
  .object({
    priority: z.enum(['EMERGENCY', 'HIGH', 'NORMAL']).optional().default('NORMAL'),
    notes: nullableText(1000).optional(),
    items: z
      .array(labOrderItemSchema)
      .min(1, 'Add at least one lab test.')
      .max(30, 'Add at most 30 lab tests.'),
  })
  .strict();

const labCancelBodySchema = z
  .object({ expectedVersion: expectedVersionSchema.optional() })
  .strict();

function requireDoctorOnly(tenant) {
  if (tenant.role !== 'DOCTOR') {
    throw forbidden('FORBIDDEN', 'Only doctors can perform this clinical action.');
  }
  return requireDoctorId(tenant);
}

function lockQueueEntry(tx, clinicId, id) {
  return tx
    .$queryRaw`
      SELECT
        id, patient_id, appointment_id, assigned_doctor_id,
        status::text AS status, token_number, priority::text AS priority, version
      FROM queue_entries
      WHERE id = ${id}::uuid AND clinic_id = ${clinicId}::uuid
      FOR UPDATE
    `
    .then((rows) => {
      const row = rows[0];
      if (!row) return null;
      return {
        id: row.id,
        patientId: row.patient_id,
        appointmentId: row.appointment_id ?? null,
        assignedDoctorId: row.assigned_doctor_id ?? null,
        status: row.status,
        tokenNumber: Number(row.token_number),
        priority: row.priority,
        version: Number(row.version),
      };
    });
}

async function enqueueQueueEvent(tx, { clinicId, type, entry, data, occurredAt, doctorIds = [] }) {
  const rows = [
    await enqueueRealtimeEvent(tx, {
      topic: clinicTopic(clinicId, 'queue'),
      type,
      clinicId,
      entityId: entry.id,
      entityVersion: entry.version,
      data,
      occurredAt,
    }),
  ];
  for (const doctorId of [...new Set(doctorIds.filter(Boolean))]) {
    rows.push(
      await enqueueRealtimeEvent(tx, {
        topic: doctorTopic(clinicId, doctorId),
        type,
        clinicId,
        entityId: entry.id,
        entityVersion: entry.version,
        data,
        occurredAt,
      }),
    );
  }
  return rows;
}

async function enqueueLabEvent(tx, { clinicId, type, labOrder, occurredAt, doctorId, data }) {
  const rows = [
    await enqueueRealtimeEvent(tx, {
      topic: clinicTopic(clinicId, 'lab'),
      type,
      clinicId,
      entityId: labOrder.id,
      entityVersion: labOrder.version,
      data,
      occurredAt,
    }),
  ];
  if (doctorId) {
    rows.push(
      await enqueueRealtimeEvent(tx, {
        topic: doctorTopic(clinicId, doctorId),
        type,
        clinicId,
        entityId: labOrder.id,
        entityVersion: labOrder.version,
        data,
        occurredAt,
      }),
    );
  }
  return rows;
}

const labOrderInclude = {
  items: {
    orderBy: { createdAt: 'asc' },
  },
};

function serializeLabOrder(row) {
  return {
    id: row.id,
    clinicId: row.clinicId,
    patientId: row.patientId,
    consultationId: row.consultationId ?? null,
    orderedById: row.orderedById,
    priority: row.priority,
    status: row.status,
    notes: row.notes ?? null,
    orderedAt: iso(row.orderedAt),
    completedAt: iso(row.completedAt),
    version: Number(row.version),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    items: (row.items || []).map((item) => ({
      id: item.id,
      labTestId: item.labTestId ?? null,
      testName: item.testName,
      status: item.status,
      resultSummary: item.resultSummary ?? null,
      resultValue: item.resultValue ?? null,
      resultUnit: item.resultUnit ?? null,
    })),
  };
}

const prescriptionInclude = {
  items: { orderBy: { sortOrder: 'asc' } },
};

function serializePrescription(row) {
  if (!row) return null;
  return {
    id: row.id,
    clinicId: row.clinicId,
    consultationId: row.consultationId,
    notes: row.notes ?? null,
    createdById: row.createdById,
    version: Number(row.version),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    items: (row.items || []).map((item) => ({
      id: item.id,
      medicationName: item.medicationName,
      dose: item.dose,
      route: item.route,
      frequency: item.frequency,
      duration: item.duration,
      instructions: item.instructions ?? null,
      sortOrder: item.sortOrder,
    })),
  };
}

consultationsRouter.get(
  '/consultations',
  requireAuth,
  requirePermission('clinical.read'),
  async (req, res, next) => {
    try {
      const query = parseWithSchema(listQuerySchema, req.query, 'Check the consultation filters.');
      const tenant = req.tenant;
      let doctorId = null;

      if (tenant.role === 'DOCTOR') {
        doctorId = requireDoctorId(tenant);
        if (query.doctorId && normalizeId(query.doctorId) !== doctorId) {
          throw forbidden('FORBIDDEN', 'Doctors can only view their own consultations.');
        }
      } else if (tenant.role === 'NURSE') {
        doctorId = query.doctorId ? normalizeId(query.doctorId) : null;
      } else {
        throw forbidden('FORBIDDEN', 'Your role does not allow clinical access.');
      }

      let dateRange = null;
      if (query.date) {
        const timeZone = await loadClinicTimezone(tenant.clinicId);
        dateRange = clinicDayRangeUtc(query.date, timeZone);
      }

      const rows = await withTenant(tenant, (tx) => {
        const where = { clinicId: tenant.clinicId };
        if (doctorId) where.doctorId = doctorId;
        if (query.status) where.status = query.status;
        if (query.patientId) where.patientId = query.patientId;
        if (dateRange) {
          where.startedAt = { gte: dateRange.start, lt: dateRange.end };
        }
        return tx.consultation.findMany({
          where,
          include: consultationInclude,
          orderBy: [{ startedAt: 'desc' }, { createdAt: 'desc' }],
          take: query.limit,
        });
      });

      res.json({
        consultations: await serializeConsultationRows(tenant.clinicId, rows),
      });
    } catch (error) {
      next(error);
    }
  },
);

consultationsRouter.post(
  '/consultations',
  requireAuth,
  requirePermission('clinical.write'),
  async (req, res, next) => {
    try {
      const body = parseWithSchema(startBodySchema, req.body ?? {}, 'Check the consultation request.');
      const tenant = req.tenant;
      const doctorId = requireDoctorOnly(tenant);
      const now = new Date();
      let events = [];
      let createdRow = null;

      await withTenant(tenant, async (tx) => {
        if (body.queueEntryId) {
          const queueEntryId = normalizeId(body.queueEntryId);
          const queueRow = await lockQueueEntry(tx, tenant.clinicId, queueEntryId);
          if (!queueRow) throw notFound('Queue entry not found.');
          if (!queueRow.assignedDoctorId) {
            throw conflict(
              'QUEUE_ENTRY_NOT_ASSIGNED',
              'Assign this queue entry to a doctor before starting the consultation.',
            );
          }
          if (normalizeId(queueRow.assignedDoctorId) !== doctorId) {
            throw forbidden('FORBIDDEN', 'This queue entry is assigned to another doctor.');
          }
          if (!['CALLED', 'IN_CONSULTATION'].includes(queueRow.status)) {
            throw conflict(
              'INVALID_STATUS_TRANSITION',
              'Only a called or in-consultation queue entry can start a consultation.',
            );
          }
          const existing = await tx.consultation.findUnique({ where: { queueEntryId } });
          if (existing) {
            throw conflict(
              'CONSULTATION_ALREADY_EXISTS',
              'A consultation already exists for this queue entry.',
            );
          }

          if (queueRow.status === 'CALLED') {
            const changed = await tx.queueEntry.updateMany({
              where: { id: queueRow.id, clinicId: tenant.clinicId, version: queueRow.version },
              data: {
                status: 'IN_CONSULTATION',
                startedAt: now,
                version: { increment: 1 },
              },
            });
            if (changed.count !== 1) {
              throw conflict(
                'VERSION_CONFLICT',
                'This queue entry was updated by someone else. Refresh and try again.',
              );
            }
            const updated = {
              ...queueRow,
              status: 'IN_CONSULTATION',
              version: queueRow.version + 1,
            };
            await tx.queueEvent.create({
              data: {
                id: crypto.randomUUID(),
                clinicId: tenant.clinicId,
                queueEntryId: queueRow.id,
                type: 'started',
                fromStatus: 'CALLED',
                toStatus: 'IN_CONSULTATION',
                actorUserId: tenant.userId,
                metadata: {
                  tokenNumber: queueRow.tokenNumber,
                  doctorId,
                  source: 'consultation_start',
                },
              },
            });
            await writeAuditLog(
              {
                clinicId: tenant.clinicId,
                actorUserId: tenant.userId,
                action: 'queue.consultation_started',
                entityType: 'QueueEntry',
                entityId: queueRow.id,
                metadata: { tokenNumber: queueRow.tokenNumber, doctorId },
              },
              tx,
            );
            events.push(
              ...(await enqueueQueueEvent(tx, {
                clinicId: tenant.clinicId,
                type: 'queue.entry.updated',
                entry: updated,
                data: {
                  tokenNumber: queueRow.tokenNumber,
                  priority: queueRow.priority,
                  status: 'IN_CONSULTATION',
                  doctorId,
                },
                occurredAt: now,
                doctorIds: [doctorId],
              })),
            );
          }

          if (queueRow.appointmentId) {
            const appointment = await tx.appointment.findFirst({
              where: { id: queueRow.appointmentId, clinicId: tenant.clinicId },
              select: {
                id: true,
                doctorId: true,
                scheduledStart: true,
                scheduledEnd: true,
                status: true,
                version: true,
              },
            });
            if (appointment?.status === 'CHECKED_IN') {
              await transitionAppointmentStatus(tx, {
                tenant,
                appointment,
                nextStatus: 'IN_CONSULTATION',
                now,
                events,
              });
            }
          }

          const created = await tx.consultation.create({
            data: {
              id: crypto.randomUUID(),
              clinicId: tenant.clinicId,
              patientId: queueRow.patientId,
              doctorId,
              appointmentId: queueRow.appointmentId ?? null,
              queueEntryId: queueRow.id,
              status: 'IN_PROGRESS',
              chiefComplaint: body.chiefComplaint ?? null,
              vitals: body.vitals ?? undefined,
              createdById: tenant.userId,
              updatedById: tenant.userId,
              version: 1,
            },
          });
          createdRow = await tx.consultation.findUnique({
            where: { id: created.id },
            include: consultationInclude,
          });
        } else if (body.appointmentId) {
          const appointmentId = normalizeId(body.appointmentId);
          const appointment = await tx.appointment.findFirst({
            where: { id: appointmentId, clinicId: tenant.clinicId },
            select: {
              id: true,
              patientId: true,
              doctorId: true,
              scheduledStart: true,
              scheduledEnd: true,
              status: true,
              version: true,
            },
          });
          if (!appointment) throw notFound('Appointment not found.');
          if (normalizeId(appointment.doctorId) !== doctorId) {
            throw forbidden('FORBIDDEN', 'This appointment belongs to another doctor.');
          }
          if (!['CHECKED_IN', 'IN_CONSULTATION'].includes(appointment.status)) {
            throw conflict(
              'INVALID_STATUS_TRANSITION',
              'Only a checked-in or in-consultation appointment can start a consultation.',
            );
          }
          const existing = await tx.consultation.findFirst({
            where: { appointmentId, clinicId: tenant.clinicId, status: 'IN_PROGRESS' },
          });
          if (existing) {
            throw conflict(
              'CONSULTATION_ALREADY_EXISTS',
              'An in-progress consultation already exists for this appointment.',
            );
          }
          if (appointment.status === 'CHECKED_IN') {
            await transitionAppointmentStatus(tx, {
              tenant,
              appointment,
              nextStatus: 'IN_CONSULTATION',
              now,
              events,
            });
          }
          const created = await tx.consultation.create({
            data: {
              id: crypto.randomUUID(),
              clinicId: tenant.clinicId,
              patientId: appointment.patientId,
              doctorId,
              appointmentId: appointment.id,
              queueEntryId: null,
              status: 'IN_PROGRESS',
              chiefComplaint: body.chiefComplaint ?? null,
              vitals: body.vitals ?? undefined,
              createdById: tenant.userId,
              updatedById: tenant.userId,
              version: 1,
            },
          });
          createdRow = await tx.consultation.findUnique({
            where: { id: created.id },
            include: consultationInclude,
          });
        } else {
          const patientId = normalizeId(body.patientId);
          const patient = await tx.patientProfile.findFirst({
            where: { id: patientId, clinicId: tenant.clinicId },
            select: { id: true },
          });
          if (!patient) throw notFound('Patient not found.');
          const created = await tx.consultation.create({
            data: {
              id: crypto.randomUUID(),
              clinicId: tenant.clinicId,
              patientId: patient.id,
              doctorId,
              appointmentId: null,
              queueEntryId: null,
              status: 'IN_PROGRESS',
              chiefComplaint: body.chiefComplaint ?? null,
              vitals: body.vitals ?? undefined,
              createdById: tenant.userId,
              updatedById: tenant.userId,
              version: 1,
            },
          });
          createdRow = await tx.consultation.findUnique({
            where: { id: created.id },
            include: consultationInclude,
          });
        }

        if (!createdRow) throw new Error('Consultation creation did not return a row');
        await writeAuditLog(
          {
            clinicId: tenant.clinicId,
            actorUserId: tenant.userId,
            action: 'consultation.started',
            entityType: 'Consultation',
            entityId: createdRow.id,
            metadata: {
              doctorId: createdRow.doctorId,
              appointmentId: createdRow.appointmentId ?? null,
              queueEntryId: createdRow.queueEntryId ?? null,
              status: createdRow.status,
            },
          },
          tx,
        );
        events.push(
          ...(await enqueueConsultationEvent(tx, {
            clinicId: tenant.clinicId,
            type: 'consultation.started',
            consultation: createdRow,
            occurredAt: now,
          })),
        );
      });

      await publishRealtimeEvents(events);
      res.status(201).json({
        consultation: await serializeConsultationRow(tenant.clinicId, createdRow),
      });
    } catch (error) {
      next(error);
    }
  },
);

consultationsRouter.get(
  '/consultations/:id',
  requireAuth,
  requirePermission('clinical.read'),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(paramsSchema, req.params, 'Consultation not found.');
      const tenant = req.tenant;
      if (tenant.role === 'DOCTOR') requireDoctorOnly(tenant);
      const row = await withTenant(tenant, (tx) =>
        tx.consultation.findFirst({
          where: { id: params.id, clinicId: tenant.clinicId },
          include: consultationInclude,
        }),
      );
      if (!row) throw notFound('Consultation not found.');
      res.json({ consultation: await serializeConsultationRow(tenant.clinicId, row) });
    } catch (error) {
      next(error);
    }
  },
);

consultationsRouter.patch(
  '/consultations/:id',
  requireAuth,
  requirePermission('clinical.write'),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(paramsSchema, req.params, 'Consultation not found.');
      const body = parseWithSchema(patchBodySchema, req.body ?? {}, 'Check the consultation update.');
      const tenant = req.tenant;
      const doctorId = requireDoctorOnly(tenant);
      const now = new Date();
      let events = [];
      let updatedRow = null;
      let changedFields = [];

      await withTenant(tenant, async (tx) => {
        const existing = await tx.consultation.findFirst({
          where: { id: params.id, clinicId: tenant.clinicId, doctorId },
        });
        if (!existing) throw notFound('Consultation not found.');
        if (existing.status !== 'IN_PROGRESS') {
          throw conflict(
            'INVALID_STATUS_TRANSITION',
            'Completed consultations cannot be edited.',
          );
        }
        if (body.expectedVersion !== undefined && body.expectedVersion !== existing.version) {
          throw conflict(
            'VERSION_CONFLICT',
            'This consultation was updated by someone else. Refresh and try again.',
            [
              {
                field: 'expectedVersion',
                message: `Expected version ${body.expectedVersion}, current version ${existing.version}.`,
              },
            ],
          );
        }

        const data = {};
        if (body.chiefComplaint !== undefined) {
          data.chiefComplaint = body.chiefComplaint;
          changedFields.push('chiefComplaint');
        }
        if (body.vitals !== undefined) {
          data.vitals = body.vitals === null ? Prisma.DbNull : body.vitals;
          changedFields.push('vitals');
        }
        if (body.notes !== undefined) {
          data.notes = body.notes;
          changedFields.push('notes');
        }
        if (body.diagnosis !== undefined) {
          data.diagnosis = body.diagnosis;
          changedFields.push('diagnosis');
        }
        if (body.followUpAt !== undefined) {
          data.followUpAt = body.followUpAt;
          changedFields.push('followUpAt');
        }
        if (body.followUpNote !== undefined) {
          data.followUpNote = body.followUpNote;
          changedFields.push('followUpNote');
        }

        const changed = await tx.consultation.updateMany({
          where: { id: existing.id, clinicId: tenant.clinicId, version: existing.version },
          data: {
            ...data,
            updatedById: tenant.userId,
            version: { increment: 1 },
          },
        });
        if (changed.count !== 1) {
          throw conflict(
            'VERSION_CONFLICT',
            'This consultation was updated by someone else. Refresh and try again.',
          );
        }
        const version = existing.version + 1;
        await writeAuditLog(
          {
            clinicId: tenant.clinicId,
            actorUserId: tenant.userId,
            action: 'consultation.updated',
            entityType: 'Consultation',
            entityId: existing.id,
            metadata: { changedFields, status: existing.status },
          },
          tx,
        );
        events.push(
          ...(await enqueueConsultationEvent(tx, {
            clinicId: tenant.clinicId,
            type: 'consultation.updated',
            consultation: { ...existing, version, updatedById: tenant.userId },
            occurredAt: now,
          })),
        );
        updatedRow = await tx.consultation.findUnique({
          where: { id: existing.id },
          include: consultationInclude,
        });
      });

      await publishRealtimeEvents(events);
      res.json({ consultation: await serializeConsultationRow(tenant.clinicId, updatedRow) });
    } catch (error) {
      next(error);
    }
  },
);

consultationsRouter.post(
  '/consultations/:id/complete',
  requireAuth,
  requirePermission('clinical.write'),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(paramsSchema, req.params, 'Consultation not found.');
      const body = parseWithSchema(completeBodySchema, req.body ?? {}, 'Check the complete request.');
      const tenant = req.tenant;
      const doctorId = requireDoctorOnly(tenant);
      const now = new Date();
      let events = [];
      let updatedRow = null;

      await withTenant(tenant, async (tx) => {
        const existing = await tx.consultation.findFirst({
          where: { id: params.id, clinicId: tenant.clinicId, doctorId },
        });
        if (!existing) throw notFound('Consultation not found.');
        if (existing.status !== 'IN_PROGRESS') {
          throw conflict(
            'INVALID_STATUS_TRANSITION',
            'Only an in-progress consultation can be completed.',
          );
        }
        if (body.expectedVersion !== undefined && body.expectedVersion !== existing.version) {
          throw conflict(
            'VERSION_CONFLICT',
            'This consultation was updated by someone else. Refresh and try again.',
            [
              {
                field: 'expectedVersion',
                message: `Expected version ${body.expectedVersion}, current version ${existing.version}.`,
              },
            ],
          );
        }
        const diagnosis = body.diagnosis !== undefined ? body.diagnosis : existing.diagnosis;
        if (!diagnosis || !diagnosis.trim()) {
          throw unprocessable(
            'INCOMPLETE_CONSULTATION',
            'Add a diagnosis before completing the consultation.',
          );
        }

        const changed = await tx.consultation.updateMany({
          where: { id: existing.id, clinicId: tenant.clinicId, version: existing.version },
          data: {
            status: 'COMPLETED',
            completedAt: now,
            diagnosis: diagnosis.trim(),
            updatedById: tenant.userId,
            version: { increment: 1 },
          },
        });
        if (changed.count !== 1) {
          throw conflict(
            'VERSION_CONFLICT',
            'This consultation was updated by someone else. Refresh and try again.',
          );
        }
        const version = existing.version + 1;
        const updated = {
          ...existing,
          status: 'COMPLETED',
          completedAt: now,
          diagnosis: diagnosis.trim(),
          updatedById: tenant.userId,
          version,
        };

        if (existing.queueEntryId) {
          const queueRow = await lockQueueEntry(tx, tenant.clinicId, existing.queueEntryId);
          if (queueRow) {
            const queueChanged = await tx.queueEntry.updateMany({
              where: { id: queueRow.id, clinicId: tenant.clinicId, version: queueRow.version },
              data: {
                status: 'COMPLETED',
                completedAt: now,
                endedAt: now,
                version: { increment: 1 },
              },
            });
            if (queueChanged.count !== 1) {
              throw conflict(
                'VERSION_CONFLICT',
                'The linked queue entry was updated by someone else. Refresh and try again.',
              );
            }
            await tx.doctorAllocation.updateMany({
              where: { clinicId: tenant.clinicId, queueEntryId: queueRow.id, releasedAt: null },
              data: { releasedAt: now },
            });
            await tx.queueEvent.create({
              data: {
                id: crypto.randomUUID(),
                clinicId: tenant.clinicId,
                queueEntryId: queueRow.id,
                type: 'completed',
                fromStatus: queueRow.status,
                toStatus: 'COMPLETED',
                actorUserId: tenant.userId,
                metadata: {
                  tokenNumber: queueRow.tokenNumber,
                  doctorId: queueRow.assignedDoctorId ?? doctorId,
                  source: 'consultation_complete',
                },
              },
            });
            await writeAuditLog(
              {
                clinicId: tenant.clinicId,
                actorUserId: tenant.userId,
                action: 'queue.entry_completed',
                entityType: 'QueueEntry',
                entityId: queueRow.id,
                metadata: {
                  tokenNumber: queueRow.tokenNumber,
                  doctorId: queueRow.assignedDoctorId ?? doctorId,
                },
              },
              tx,
            );
            const queueUpdated = {
              ...queueRow,
              status: 'COMPLETED',
              version: queueRow.version + 1,
            };
            events.push(
              ...(await enqueueQueueEvent(tx, {
                clinicId: tenant.clinicId,
                type: 'queue.entry.completed',
                entry: queueUpdated,
                data: { status: 'COMPLETED', tokenNumber: queueRow.tokenNumber },
                occurredAt: now,
                doctorIds: [queueRow.assignedDoctorId ?? doctorId],
              })),
            );
          }
        }

        if (existing.appointmentId) {
          const appointment = await tx.appointment.findFirst({
            where: { id: existing.appointmentId, clinicId: tenant.clinicId },
            select: {
              id: true,
              doctorId: true,
              scheduledStart: true,
              scheduledEnd: true,
              status: true,
              version: true,
            },
          });
          if (appointment && ['CHECKED_IN', 'IN_CONSULTATION'].includes(appointment.status)) {
            await transitionAppointmentStatus(tx, {
              tenant,
              appointment,
              nextStatus: 'COMPLETED',
              now,
              events,
            });
          }
        }

        await writeAuditLog(
          {
            clinicId: tenant.clinicId,
            actorUserId: tenant.userId,
            action: 'consultation.completed',
            entityType: 'Consultation',
            entityId: existing.id,
            metadata: {
              doctorId: updated.doctorId,
              appointmentId: updated.appointmentId ?? null,
              queueEntryId: updated.queueEntryId ?? null,
              status: 'COMPLETED',
            },
          },
          tx,
        );
        events.push(
          ...(await enqueueConsultationEvent(tx, {
            clinicId: tenant.clinicId,
            type: 'consultation.completed',
            consultation: updated,
            occurredAt: now,
          })),
        );
        updatedRow = await tx.consultation.findUnique({
          where: { id: existing.id },
          include: consultationInclude,
        });
      });

      await publishRealtimeEvents(events);
      res.json({ consultation: await serializeConsultationRow(tenant.clinicId, updatedRow) });
    } catch (error) {
      next(error);
    }
  },
);

consultationsRouter.get(
  '/consultations/:id/prescription',
  requireAuth,
  requirePermission('clinical.write'),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(paramsSchema, req.params, 'Consultation not found.');
      const tenant = req.tenant;
      const doctorId = requireDoctorOnly(tenant);
      const result = await withTenant(tenant, async (tx) => {
        const consultation = await tx.consultation.findFirst({
          where: { id: params.id, clinicId: tenant.clinicId, doctorId },
          select: { id: true },
        });
        if (!consultation) throw notFound('Consultation not found.');
        return tx.prescription.findUnique({
          where: { consultationId: params.id },
          include: prescriptionInclude,
        });
      });
      res.json({ prescription: serializePrescription(result) });
    } catch (error) {
      next(error);
    }
  },
);

consultationsRouter.put(
  '/consultations/:id/prescription',
  requireAuth,
  requirePermission('clinical.write'),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(paramsSchema, req.params, 'Consultation not found.');
      const body = parseWithSchema(prescriptionBodySchema, req.body ?? {}, 'Check the prescription.');
      const tenant = req.tenant;
      const doctorId = requireDoctorOnly(tenant);
      let saved = null;

      await withTenant(tenant, async (tx) => {
        const locked = await tx.$queryRaw`
          SELECT id FROM consultations
          WHERE id = ${params.id}::uuid AND clinic_id = ${tenant.clinicId}::uuid
          FOR UPDATE
        `;
        if (!locked[0]) throw notFound('Consultation not found.');
        const consultation = await tx.consultation.findFirst({
          where: { id: params.id, clinicId: tenant.clinicId, doctorId },
          select: { id: true },
        });
        if (!consultation) throw notFound('Consultation not found.');

        const existing = await tx.prescription.findUnique({
          where: { consultationId: params.id },
          include: prescriptionInclude,
        });

        const itemRows = body.items.map((item, index) => ({
          id: crypto.randomUUID(),
          clinicId: tenant.clinicId,
          medicationName: item.medicationName,
          dose: item.dose,
          route: item.route,
          frequency: item.frequency,
          duration: item.duration,
          instructions: item.instructions ?? null,
          sortOrder: index,
        }));

        if (!existing) {
          if (body.expectedVersion !== undefined && body.expectedVersion !== 0) {
            throw conflict(
              'VERSION_CONFLICT',
              'This prescription was updated by someone else. Refresh and try again.',
            );
          }
          const prescriptionId = crypto.randomUUID();
          await tx.prescription.create({
            data: {
              id: prescriptionId,
              clinicId: tenant.clinicId,
              consultationId: params.id,
              notes: body.notes ?? null,
              createdById: tenant.userId,
              version: 1,
              items: {
                create: itemRows,
              },
            },
          });
          await writeAuditLog(
            {
              clinicId: tenant.clinicId,
              actorUserId: tenant.userId,
              action: 'prescription.created',
              entityType: 'Prescription',
              entityId: prescriptionId,
              metadata: {
                consultationId: params.id,
                version: 1,
                itemCount: body.items.length,
              },
            },
            tx,
          );
        } else {
          if (body.expectedVersion !== undefined && body.expectedVersion !== existing.version) {
            throw conflict(
              'VERSION_CONFLICT',
              'This prescription was updated by someone else. Refresh and try again.',
              [
                {
                  field: 'expectedVersion',
                  message: `Expected version ${body.expectedVersion}, current version ${existing.version}.`,
                },
              ],
            );
          }
          const changed = await tx.prescription.updateMany({
            where: { id: existing.id, clinicId: tenant.clinicId, version: existing.version },
            data: {
              notes: body.notes !== undefined ? body.notes : existing.notes,
              version: { increment: 1 },
            },
          });
          if (changed.count !== 1) {
            throw conflict(
              'VERSION_CONFLICT',
              'This prescription was updated by someone else. Refresh and try again.',
            );
          }
          await tx.prescriptionItem.deleteMany({
            where: { prescriptionId: existing.id, clinicId: tenant.clinicId },
          });
          for (const row of itemRows) {
            await tx.prescriptionItem.create({
              data: {
                ...row,
                prescriptionId: existing.id,
              },
            });
          }
          await writeAuditLog(
            {
              clinicId: tenant.clinicId,
              actorUserId: tenant.userId,
              action: 'prescription.amended',
              entityType: 'Prescription',
              entityId: existing.id,
              metadata: {
                consultationId: params.id,
                version: existing.version + 1,
                itemCount: body.items.length,
              },
            },
            tx,
          );
        }

        saved = await tx.prescription.findUnique({
          where: { consultationId: params.id },
          include: prescriptionInclude,
        });
      });

      res.json({ prescription: serializePrescription(saved) });
    } catch (error) {
      next(error);
    }
  },
);

consultationsRouter.post(
  '/consultations/:id/lab-orders',
  requireAuth,
  requirePermission('lab.orders.create'),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(paramsSchema, req.params, 'Consultation not found.');
      const body = parseWithSchema(labOrderBodySchema, req.body ?? {}, 'Check the lab order.');
      const tenant = req.tenant;
      const doctorId = requireDoctorOnly(tenant);
      const now = new Date();
      let events = [];
      let created = null;

      await withTenant(tenant, async (tx) => {
        const consultation = await tx.consultation.findFirst({
          where: { id: params.id, clinicId: tenant.clinicId, doctorId },
          select: { id: true, patientId: true },
        });
        if (!consultation) throw notFound('Consultation not found.');

        const resolvedItems = [];
        for (const item of body.items) {
          if (item.labTestId) {
            const labTest = await tx.labTest.findFirst({
              where: { id: item.labTestId, clinicId: tenant.clinicId },
              select: { id: true, name: true, isActive: true },
            });
            if (!labTest || !labTest.isActive) {
              throw unprocessable(
                'LAB_TEST_NOT_FOUND',
                'One of the selected lab tests is not available.',
              );
            }
            resolvedItems.push({
              id: crypto.randomUUID(),
              labTestId: labTest.id,
              testName: labTest.name,
            });
          } else {
            resolvedItems.push({
              id: crypto.randomUUID(),
              labTestId: null,
              testName: item.testName,
            });
          }
        }

        const labOrderId = crypto.randomUUID();
        await tx.labOrder.create({
          data: {
            id: labOrderId,
            clinicId: tenant.clinicId,
            patientId: consultation.patientId,
            consultationId: consultation.id,
            orderedById: tenant.userId,
            priority: body.priority,
            status: 'ORDERED',
            notes: body.notes ?? null,
            version: 1,
            items: {
              create: resolvedItems.map((item) => ({
                ...item,
                clinicId: tenant.clinicId,
                status: 'PENDING',
              })),
            },
          },
        });
        created = await tx.labOrder.findUnique({
          where: { id: labOrderId },
          include: labOrderInclude,
        });
        await writeAuditLog(
          {
            clinicId: tenant.clinicId,
            actorUserId: tenant.userId,
            action: 'lab.order_created',
            entityType: 'LabOrder',
            entityId: labOrderId,
            metadata: {
              consultationId: consultation.id,
              priority: body.priority,
              itemCount: resolvedItems.length,
            },
          },
          tx,
        );
        events.push(
          ...(await enqueueLabEvent(tx, {
            clinicId: tenant.clinicId,
            type: 'lab.order.created',
            labOrder: created,
            occurredAt: now,
            doctorId,
            data: { priority: created.priority, status: created.status },
          })),
        );
      });

      await publishRealtimeEvents(events);
      res.status(201).json({ labOrder: serializeLabOrder(created) });
    } catch (error) {
      next(error);
    }
  },
);

consultationsRouter.patch(
  '/consultations/:id/lab-orders/:labOrderId/cancel',
  requireAuth,
  requirePermission('lab.orders.create'),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(labOrderParamsSchema, req.params, 'Lab order not found.');
      const body = parseWithSchema(labCancelBodySchema, req.body ?? {}, 'Check the cancel request.');
      const tenant = req.tenant;
      const doctorId = requireDoctorOnly(tenant);
      const now = new Date();
      let events = [];
      let cancelled = null;

      await withTenant(tenant, async (tx) => {
        const consultation = await tx.consultation.findFirst({
          where: { id: params.id, clinicId: tenant.clinicId, doctorId },
          select: { id: true },
        });
        if (!consultation) throw notFound('Consultation not found.');
        const order = await tx.labOrder.findFirst({
          where: { id: params.labOrderId, clinicId: tenant.clinicId, consultationId: params.id },
          include: labOrderInclude,
        });
        if (!order) throw notFound('Lab order not found.');
        if (order.status !== 'ORDERED') {
          throw conflict(
            'INVALID_STATUS_TRANSITION',
            'Only a newly ordered lab request can be cancelled.',
          );
        }
        if (body.expectedVersion !== undefined && body.expectedVersion !== order.version) {
          throw conflict(
            'VERSION_CONFLICT',
            'This lab order was updated by someone else. Refresh and try again.',
            [
              {
                field: 'expectedVersion',
                message: `Expected version ${body.expectedVersion}, current version ${order.version}.`,
              },
            ],
          );
        }
        const changed = await tx.labOrder.updateMany({
          where: { id: order.id, clinicId: tenant.clinicId, version: order.version },
          data: { status: 'CANCELLED', version: { increment: 1 } },
        });
        if (changed.count !== 1) {
          throw conflict(
            'VERSION_CONFLICT',
            'This lab order was updated by someone else. Refresh and try again.',
          );
        }
        await tx.labOrderItem.updateMany({
          where: { labOrderId: order.id, clinicId: tenant.clinicId },
          data: { status: 'CANCELLED' },
        });
        cancelled = await tx.labOrder.findUnique({
          where: { id: order.id },
          include: labOrderInclude,
        });
        await writeAuditLog(
          {
            clinicId: tenant.clinicId,
            actorUserId: tenant.userId,
            action: 'lab.order_cancelled',
            entityType: 'LabOrder',
            entityId: order.id,
            metadata: {
              consultationId: params.id,
              priority: order.priority,
              status: 'CANCELLED',
            },
          },
          tx,
        );
        events.push(
          ...(await enqueueLabEvent(tx, {
            clinicId: tenant.clinicId,
            type: 'lab.order.updated',
            labOrder: cancelled,
            occurredAt: now,
            doctorId,
            data: { priority: cancelled.priority, status: 'CANCELLED' },
          })),
        );
      });

      await publishRealtimeEvents(events);
      res.json({ labOrder: serializeLabOrder(cancelled) });
    } catch (error) {
      next(error);
    }
  },
);
