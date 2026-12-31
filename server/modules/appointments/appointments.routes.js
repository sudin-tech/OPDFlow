import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { writeAuditLog } from '../../lib/audit.js';
import { loadClinicTimezone } from '../../lib/clinic-context.js';
import { enqueueDisplayStateEvent } from '../../lib/display-state.js';
import {
  addDaysToDateKey,
  clinicDateKey,
  clinicDateToUtcDate,
  clinicDayRangeUtc,
  clinicLocalDateTimeToUtc,
  isValidDateKey,
  weekdayForDateKey,
} from '../../lib/clinic-time.js';
import {
  findActiveDoctor,
  listActiveDoctors,
  loadDoctorDisplayNames,
} from '../../lib/directory.js';
import { AppError, conflict, forbidden, notFound, validationError } from '../../lib/errors.js';
import {
  claimIdempotency,
  completeIdempotency,
  idempotencyRequestHash,
  parseIdempotencyKey,
} from '../../lib/idempotency.js';
import { isExclusionViolation, isUniqueViolation } from '../../lib/pg-errors.js';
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

export const appointmentsRouter = Router();

const ALL_STATUSES = [
  'REQUESTED',
  'SCHEDULED',
  'CONFIRMED',
  'CHECKED_IN',
  'IN_CONSULTATION',
  'COMPLETED',
  'CANCELLED',
  'NO_SHOW',
];
/** Statuses covered by the appointments_no_overlap_active exclusion constraint. */
const ACTIVE_STATUSES = ['SCHEDULED', 'CONFIRMED', 'CHECKED_IN', 'IN_CONSULTATION'];
const STAFF_TRANSITIONS = {
  SCHEDULED: ['CONFIRMED', 'NO_SHOW'],
  CONFIRMED: ['NO_SHOW'],
  CHECKED_IN: ['COMPLETED'],
  IN_CONSULTATION: ['COMPLETED'],
};
const DOCTOR_TRANSITIONS = {
  SCHEDULED: ['CONFIRMED', 'NO_SHOW'],
  CONFIRMED: ['NO_SHOW'],
  CHECKED_IN: ['COMPLETED'],
  IN_CONSULTATION: ['COMPLETED'],
};
const MAX_RANGE_DAYS = 62;

const STATUS_LABELS = {
  REQUESTED: 'requested',
  SCHEDULED: 'scheduled',
  CONFIRMED: 'confirmed',
  CHECKED_IN: 'checked in',
  IN_CONSULTATION: 'in consultation',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
  NO_SHOW: 'no-show',
};

const uuidSchema = z.string().uuid('Enter a valid identifier.');
const dateKeySchema = z
  .string()
  .trim()
  .refine((value) => isValidDateKey(value), 'Use a valid date in YYYY-MM-DD form.');
const dateTimeSchema = z
  .string()
  .trim()
  .datetime({ offset: true, message: 'Use an ISO 8601 date-time with a timezone offset.' });
const nullableText = (max) =>
  z
    .union([z.string().trim().max(max, `Use at most ${max} characters.`), z.null()])
    .transform((value) => (value ? value : null));
const expectedVersionSchema = z
  .number({ invalid_type_error: 'Provide the version as a number.' })
  .int('The version must be a whole number.')
  .min(1, 'The version must be at least 1.')
  .optional();

const paramsSchema = z.object({ id: uuidSchema }).strict();
const doctorsQuerySchema = z.object({}).strict();
const listQuerySchema = z
  .object({
    from: dateKeySchema.optional(),
    to: dateKeySchema.optional(),
    doctorId: uuidSchema.optional(),
    status: z.enum(ALL_STATUSES).optional(),
    limit: z.coerce
      .number({ invalid_type_error: 'Provide a limit as a number.' })
      .int('The limit must be a whole number.')
      .min(1, 'Use at least 1 appointment.')
      .max(200, 'Use at most 200 appointments.')
      .optional()
      .default(100),
  })
  .strict();
const slotsQuerySchema = z
  .object({
    doctorId: uuidSchema,
    date: dateKeySchema,
    serviceId: uuidSchema.optional(),
  })
  .strict();
const createBodySchema = z
  .object({
    patientId: uuidSchema,
    doctorId: uuidSchema,
    serviceId: z.union([uuidSchema, z.null()]).optional(),
    departmentId: z.union([uuidSchema, z.null()]).optional(),
    scheduledStart: dateTimeSchema,
    reason: nullableText(300).optional(),
  })
  .strict();
const patchBodySchema = z
  .object({
    expectedVersion: expectedVersionSchema,
    scheduledStart: dateTimeSchema.optional(),
    doctorId: uuidSchema.optional(),
    status: z.enum(ALL_STATUSES).optional(),
    cancelReason: nullableText(500).optional(),
    reason: nullableText(300).optional(),
  })
  .strict();
const cancelBodySchema = z
  .object({
    expectedVersion: expectedVersionSchema,
    cancelReason: z
      .string()
      .trim()
      .min(1, 'Add a reason for cancelling this appointment.')
      .max(500, 'Use at most 500 characters.'),
  })
  .strict();
const checkInBodySchema = z.object({ expectedVersion: expectedVersionSchema }).strict();

const appointmentInclude = {
  patient: { select: { id: true, patientCode: true, fullName: true, phone: true } },
  department: { select: { id: true, name: true } },
  service: { select: { id: true, name: true } },
  queueEntries: {
    select: { id: true, tokenNumber: true, status: true },
    orderBy: { createdAt: 'desc' },
    take: 1,
  },
};

function normalizeId(value) {
  return typeof value === 'string' ? value.toLowerCase() : null;
}

function iso(date) {
  return date ? date.toISOString() : null;
}

function requireDoctorId(tenant) {
  const doctorId = normalizeId(tenant.doctorId);
  if (!doctorId) {
    throw forbidden(
      'DOCTOR_PROFILE_REQUIRED',
      'Your account does not have a doctor profile in this clinic.',
    );
  }
  return doctorId;
}

function timeDateToMinutes(date) {
  return date.getUTCHours() * 60 + date.getUTCMinutes();
}

function minutesToTimeText(totalMinutes) {
  const hours = String(Math.floor(totalMinutes / 60)).padStart(2, '0');
  const minutes = String(totalMinutes % 60).padStart(2, '0');
  return `${hours}:${minutes}`;
}

function serializeAvailabilityBlock(block) {
  return {
    id: block.id,
    doctorId: block.doctorId,
    dayOfWeek: block.dayOfWeek,
    startTime: minutesToTimeText(timeDateToMinutes(block.startTime)),
    endTime: minutesToTimeText(timeDateToMinutes(block.endTime)),
    slotMinutes: block.slotMinutes,
    isActive: block.isActive,
    version: block.version,
  };
}

function normalizeDuration(value, fallback = 15) {
  if (Number.isInteger(value) && value >= 5 && value <= 240) return value;
  return fallback;
}

/**
 * Generate candidate slots for one clinic-local day from active availability
 * blocks, subtracting slots that overlap active appointments or are in the past.
 */
function computeDaySlots({
  blocks,
  dateKey,
  timeZone,
  durationMinutes,
  appointments,
  now,
}) {
  const slots = [];
  for (const block of blocks) {
    const blockStart = timeDateToMinutes(block.startTime);
    const blockEnd = timeDateToMinutes(block.endTime);
    const step = normalizeDuration(block.slotMinutes, 15);
    for (let minutes = blockStart; minutes + durationMinutes <= blockEnd; minutes += step) {
      const start = clinicLocalDateTimeToUtc(
        dateKey,
        minutesToTimeText(minutes),
        timeZone,
      );
      const end = new Date(start.getTime() + durationMinutes * 60_000);
      const booked = appointments.some(
        (appointment) =>
          appointment.scheduledStart.getTime() < end.getTime() &&
          appointment.scheduledEnd.getTime() > start.getTime(),
      );
      const past = start.getTime() <= now.getTime();
      const available = !booked && !past;
      slots.push({
        availabilityId: block.id,
        start,
        end,
        startTime: minutesToTimeText(minutes),
        endTime: minutesToTimeText(minutes + durationMinutes),
        available,
        reason: booked ? 'BOOKED' : past ? 'PAST' : null,
      });
    }
  }
  slots.sort((a, b) => a.start.getTime() - b.start.getTime());
  return slots;
}

function serializeSlot(slot) {
  return {
    start: slot.start.toISOString(),
    end: slot.end.toISOString(),
    startTime: slot.startTime,
    endTime: slot.endTime,
    available: slot.available,
    reason: slot.reason,
  };
}

function serializeAppointment(row, doctorNames) {
  const queueEntry = row.queueEntries?.[0] || null;
  return {
    id: row.id,
    clinicId: row.clinicId,
    patientId: row.patientId,
    patient: row.patient
      ? {
          id: row.patient.id,
          patientCode: row.patient.patientCode,
          fullName: row.patient.fullName,
          phone: row.patient.phone,
        }
      : undefined,
    doctorId: row.doctorId,
    doctorName: doctorNames.get(row.doctorId)?.name || 'Doctor',
    departmentId: row.departmentId ?? null,
    departmentName: row.department?.name ?? null,
    serviceId: row.serviceId ?? null,
    serviceName: row.service?.name ?? null,
    scheduledStart: row.scheduledStart.toISOString(),
    scheduledEnd: row.scheduledEnd.toISOString(),
    status: row.status,
    reason: row.reason ?? null,
    cancelReason: row.cancelReason ?? null,
    checkedInAt: iso(row.checkedInAt),
    cancelledAt: iso(row.cancelledAt),
    completedAt: iso(row.completedAt),
    queueEntry: queueEntry
      ? {
          id: queueEntry.id,
          tokenNumber: queueEntry.tokenNumber,
          status: queueEntry.status,
        }
      : null,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function serializeAppointments(clinicId, rows) {
  const doctorNames = await loadDoctorDisplayNames(
    clinicId,
    rows.map((row) => row.doctorId),
  );
  return rows.map((row) => serializeAppointment(row, doctorNames));
}

async function serializeAppointmentRow(clinicId, row) {
  const list = await serializeAppointments(clinicId, [row]);
  return list[0];
}

function enqueueAppointmentEvent(tx, {
  clinicId,
  type,
  appointmentId,
  entityVersion,
  doctorId,
  scheduledStart,
  scheduledEnd,
  status,
  occurredAt,
}) {
  return enqueueRealtimeEvent(tx, {
    topic: clinicTopic(clinicId, 'appointments'),
    type,
    clinicId,
    entityId: appointmentId,
    entityVersion,
    data: {
      doctorId,
      scheduledStart: scheduledStart.toISOString(),
      scheduledEnd: scheduledEnd.toISOString(),
      status,
    },
    occurredAt,
  });
}

async function fetchSlotContext(tx, {
  clinicId,
  doctorId,
  timeZone,
  start,
  excludeAppointmentId = null,
}) {
  const dateKey = clinicDateKey(timeZone, start);
  const dayOfWeek = weekdayForDateKey(dateKey);
  const range = clinicDayRangeUtc(dateKey, timeZone);
  const [blocks, appointments] = await Promise.all([
    tx.doctorAvailability.findMany({
      where: { clinicId, doctorId, dayOfWeek, isActive: true },
      orderBy: [{ startTime: 'asc' }],
    }),
    tx.appointment.findMany({
      where: {
        clinicId,
        doctorId,
        status: { in: ACTIVE_STATUSES },
        scheduledStart: { lt: range.end },
        scheduledEnd: { gt: range.start },
        ...(excludeAppointmentId ? { id: { not: excludeAppointmentId } } : {}),
      },
      select: { scheduledStart: true, scheduledEnd: true },
    }),
  ]);
  return { dateKey, dayOfWeek, range, blocks, appointments };
}

function assertSlotAvailable(match, dateKey) {
  if (!match) {
    throw conflict(
      'SLOT_UNAVAILABLE',
      `That time is not within the doctor's active availability on ${dateKey}. Choose an available slot.`,
    );
  }
  if (match.reason === 'BOOKED') {
    throw conflict(
      'APPOINTMENT_CONFLICT',
      'This doctor already has an appointment overlapping that time. Choose another slot.',
    );
  }
  if (match.reason === 'PAST') {
    throw conflict('SLOT_UNAVAILABLE', 'That start time has already passed. Choose a later slot.');
  }
  if (!match.available) {
    throw conflict('SLOT_UNAVAILABLE', 'That slot is not available. Choose another slot.');
  }
}

/* -------------------------------------------------------------------------- */
/* Doctor directory                                                           */
/* -------------------------------------------------------------------------- */

appointmentsRouter.get(
  '/appointments/doctors',
      requireAuth,
      requirePermission('doctor.directory.read'),
      async (req, res, next) => {
        try {
          parseWithSchema(doctorsQuerySchema, req.query, 'Invalid query.');
          const doctors = await listActiveDoctors(req.tenant.clinicId);
          res.json({ doctors });
        } catch (error) {
          next(error);
        }
      },
    );

/* -------------------------------------------------------------------------- */
/* Slots                                                                      */
/* -------------------------------------------------------------------------- */

appointmentsRouter.get(
  '/appointments/slots',
  requireAuth,
  requirePermission('appointments.read'),
  async (req, res, next) => {
    try {
      const query = parseWithSchema(slotsQuerySchema, req.query, 'Check the slot filters.');
      const tenant = req.tenant;
      const doctorId = normalizeId(query.doctorId);
      if (tenant.role === 'DOCTOR' && doctorId !== requireDoctorId(tenant)) {
        throw forbidden('FORBIDDEN', 'You can only view your own appointment slots.');
      }
      const doctor = await findActiveDoctor(tenant.clinicId, doctorId);
      if (!doctor) throw notFound('Doctor not found.');
      const timeZone = await loadClinicTimezone(tenant.clinicId);
      const now = new Date();

      const result = await withTenant(tenant, async (tx) => {
        let service = null;
        if (query.serviceId) {
          service = await tx.service.findFirst({
            where: { id: query.serviceId, clinicId: tenant.clinicId, isActive: true },
            select: { id: true, name: true, defaultDurationMinutes: true, departmentId: true },
          });
          if (!service) throw notFound('Service not found.');
        }
        const durationMinutes = normalizeDuration(
          service?.defaultDurationMinutes ?? doctor.consultationMinutes,
        );
        const context = await fetchSlotContext(tx, {
          clinicId: tenant.clinicId,
          doctorId,
          timeZone,
          start: clinicLocalDateTimeToUtc(query.date, '12:00', timeZone),
          durationMinutes,
        });
        const slots = computeDaySlots({
          blocks: context.blocks,
          dateKey: query.date,
          timeZone,
          durationMinutes,
          appointments: context.appointments,
          now,
        });
        return { service, durationMinutes, context, slots };
      });

      res.json({
        doctorId,
        doctorName: doctor.name,
        date: query.date,
        dayOfWeek: result.context.dayOfWeek,
        timezone: timeZone,
        durationMinutes: result.durationMinutes,
        service: result.service
          ? {
              id: result.service.id,
              name: result.service.name,
              defaultDurationMinutes: result.service.defaultDurationMinutes,
              departmentId: result.service.departmentId ?? null,
            }
          : null,
        availability: result.context.blocks.map(serializeAvailabilityBlock),
        slots: result.slots.map(serializeSlot),
        generatedAt: now.toISOString(),
      });
    } catch (error) {
      next(error);
    }
  },
);

/* -------------------------------------------------------------------------- */
/* List                                                                       */
/* -------------------------------------------------------------------------- */

appointmentsRouter.get(
  '/appointments',
  requireAuth,
  requirePermission('appointments.read'),
  async (req, res, next) => {
    try {
      const query = parseWithSchema(listQuerySchema, req.query, 'Check the appointment filters.');
      const tenant = req.tenant;
      const timeZone = await loadClinicTimezone(tenant.clinicId);
      const todayKey = clinicDateKey(timeZone, new Date());
      const from = query.from || todayKey;
      const to = query.to || (query.from ? query.from : todayKey);
      if (from > to) {
        throw validationError(
          [{ field: 'to', message: 'The end date must be on or after the start date.' }],
          'Check the date range.',
        );
      }
      const rangeDays =
        (Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / 86_400_000;
      if (rangeDays > MAX_RANGE_DAYS) {
        throw validationError(
          [{ field: 'to', message: `Choose a range of ${MAX_RANGE_DAYS} days or fewer.` }],
          'Check the date range.',
        );
      }

      let doctorId = normalizeId(query.doctorId);
      if (tenant.role === 'DOCTOR') {
        const own = requireDoctorId(tenant);
        if (doctorId && doctorId !== own) {
          throw forbidden('FORBIDDEN', 'You can only view your own appointments.');
        }
        doctorId = own;
      }

      const start = clinicDayRangeUtc(from, timeZone).start;
      const end = clinicDayRangeUtc(addDaysToDateKey(to, 1), timeZone).start;

      const rows = await withTenant(tenant, (tx) =>
        tx.appointment.findMany({
          where: {
            clinicId: tenant.clinicId,
            scheduledStart: { gte: start, lt: end },
            ...(doctorId ? { doctorId } : {}),
            ...(query.status ? { status: query.status } : {}),
          },
          orderBy: [{ scheduledStart: 'asc' }, { id: 'asc' }],
          take: query.limit,
          include: appointmentInclude,
        }),
      );

      res.json({
        appointments: await serializeAppointments(tenant.clinicId, rows),
        range: { from, to, timezone: timeZone },
        generatedAt: new Date().toISOString(),
      });
    } catch (error) {
      next(error);
    }
  },
);

/* -------------------------------------------------------------------------- */
/* Create                                                                     */
/* -------------------------------------------------------------------------- */

appointmentsRouter.post(
  '/appointments',
  requireAuth,
  requirePermission('appointments.manage'),
  async (req, res, next) => {
    try {
      const body = parseWithSchema(createBodySchema, req.body, 'Check the appointment details.');
      const tenant = req.tenant;
      const idemKey = parseIdempotencyKey(req);
      const scope = 'appointments.create';
      const requestHash = idemKey ? idempotencyRequestHash({ scope, body }) : null;
      const timeZone = await loadClinicTimezone(tenant.clinicId);
      const now = new Date();
      const scheduledStart = new Date(body.scheduledStart);

      const doctor = await findActiveDoctor(tenant.clinicId, normalizeId(body.doctorId));
      if (!doctor) throw notFound('Doctor not found.');

      let replay = null;
      let events = [];
      let result = null;

      try {
        result = await withTenant(tenant, async (tx) => {
          if (idemKey) {
            const claim = await claimIdempotency(tx, {
              clinicId: tenant.clinicId,
              scope,
              key: idemKey,
              requestHash,
            });
            if (claim.replay) {
              replay = claim.response;
              return null;
            }
          }

          const patient = await tx.patientProfile.findFirst({
            where: { id: normalizeId(body.patientId), clinicId: tenant.clinicId },
            select: { id: true },
          });
          if (!patient) throw notFound('Patient not found.');

          let service = null;
          if (body.serviceId) {
            service = await tx.service.findFirst({
              where: { id: normalizeId(body.serviceId), clinicId: tenant.clinicId, isActive: true },
              select: { id: true, defaultDurationMinutes: true, departmentId: true },
            });
            if (!service) throw notFound('Service not found.');
          }

          let departmentId = body.departmentId ? normalizeId(body.departmentId) : null;
          if (departmentId) {
            const department = await tx.department.findFirst({
              where: { id: departmentId, clinicId: tenant.clinicId, isActive: true },
              select: { id: true },
            });
            if (!department) throw notFound('Department not found.');
          } else if (service?.departmentId) {
            departmentId = service.departmentId;
          }

          const durationMinutes = normalizeDuration(
            service?.defaultDurationMinutes ?? doctor.consultationMinutes,
          );
          const scheduledEnd = new Date(
            scheduledStart.getTime() + durationMinutes * 60_000,
          );

          const slotContext = await fetchSlotContext(tx, {
            clinicId: tenant.clinicId,
            doctorId: doctor.id,
            timeZone,
            start: scheduledStart,
            durationMinutes,
          });
          const slots = computeDaySlots({
            blocks: slotContext.blocks,
            dateKey: slotContext.dateKey,
            timeZone,
            durationMinutes,
            appointments: slotContext.appointments,
            now,
          });
          const match = slots.find(
            (slot) => slot.start.getTime() === scheduledStart.getTime(),
          );
          assertSlotAvailable(match, slotContext.dateKey);

          const created = await tx.appointment.create({
            data: {
              id: crypto.randomUUID(),
              clinicId: tenant.clinicId,
              patientId: patient.id,
              doctorId: doctor.id,
              departmentId,
              serviceId: service?.id ?? null,
              scheduledStart,
              scheduledEnd,
              status: 'SCHEDULED',
              reason: body.reason ?? null,
              createdById: tenant.userId,
              version: 1,
            },
          });

          await writeAuditLog(
            {
              clinicId: tenant.clinicId,
              actorUserId: tenant.userId,
              action: 'appointment.created',
              entityType: 'Appointment',
              entityId: created.id,
              metadata: {
                doctorId: doctor.id,
                scheduledStart: scheduledStart.toISOString(),
                status: 'SCHEDULED',
              },
            },
            tx,
          );

          events = [
            await enqueueAppointmentEvent(tx, {
              clinicId: tenant.clinicId,
              type: 'appointment.created',
              appointmentId: created.id,
              entityVersion: created.version,
              doctorId: doctor.id,
              scheduledStart,
              scheduledEnd,
              status: 'SCHEDULED',
              occurredAt: now,
            }),
            await enqueueRealtimeEvent(tx, {
              topic: doctorTopic(tenant.clinicId, doctor.id),
              type: 'appointment.created',
              clinicId: tenant.clinicId,
              entityId: created.id,
              entityVersion: created.version,
              data: {
                doctorId: doctor.id,
                scheduledStart: scheduledStart.toISOString(),
                scheduledEnd: scheduledEnd.toISOString(),
                status: 'SCHEDULED',
              },
              occurredAt: now,
            }),
          ];

          const row = await tx.appointment.findUnique({
            where: { id: created.id },
            include: appointmentInclude,
          });
          const payload = { appointment: await serializeAppointmentRow(tenant.clinicId, row) };
          if (idemKey) {
            await completeIdempotency(tx, {
              clinicId: tenant.clinicId,
              scope,
              key: idemKey,
              response: payload,
            });
          }
          return payload;
        });
      } catch (error) {
        if (error instanceof AppError) throw error;
        if (
          isExclusionViolation(error, 'appointments_no_overlap_active') ||
          isExclusionViolation(error)
        ) {
          throw conflict(
            'APPOINTMENT_CONFLICT',
            'This doctor already has an appointment overlapping that time. Choose another slot.',
          );
        }
        throw error;
      }

      if (replay) {
        res.setHeader('Idempotent-Replayed', 'true');
        res.status(201).json(replay);
        return;
      }
      await publishRealtimeEvents(events);
      res.status(201).json(result);
    } catch (error) {
      next(error);
    }
  },
);

/* -------------------------------------------------------------------------- */
/* Detail                                                                     */
/* -------------------------------------------------------------------------- */

appointmentsRouter.get(
  '/appointments/:id',
  requireAuth,
  requirePermission('appointments.read'),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(paramsSchema, req.params, 'Appointment not found.');
      const tenant = req.tenant;
      if (tenant.role === 'DOCTOR') requireDoctorId(tenant);
      const row = await withTenant(tenant, (tx) =>
        tx.appointment.findFirst({
          where: { id: params.id, clinicId: tenant.clinicId },
          include: appointmentInclude,
        }),
      );
      if (!row) throw notFound('Appointment not found.');
      res.json({
        appointment: await serializeAppointmentRow(tenant.clinicId, row),
        generatedAt: new Date().toISOString(),
      });
    } catch (error) {
      next(error);
    }
  },
);

/* -------------------------------------------------------------------------- */
/* Patch (reschedule, status, reason)                                         */
/* -------------------------------------------------------------------------- */

appointmentsRouter.patch(
  '/appointments/:id',
  requireAuth,
  requirePermission('appointments.read'),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(paramsSchema, req.params, 'Appointment not found.');
      const body = parseWithSchema(patchBodySchema, req.body, 'Check the appointment update.');
      const tenant = req.tenant;
      const role = tenant.role;
      const isDoctor = role === 'DOCTOR';
      if (!['CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST'].includes(role)) {
        throw forbidden('FORBIDDEN', 'Your role cannot update appointments.');
      }
      const updateFields = Object.keys(body).filter((key) => key !== 'expectedVersion');
      if (updateFields.length === 0) {
        throw validationError(
          [{ field: '(root)', message: 'Provide at least one field to update.' }],
          'Check the appointment update.',
        );
      }
      const isReschedule = body.scheduledStart !== undefined || body.doctorId !== undefined;
      if (isReschedule && body.status !== undefined) {
        throw validationError(
          [{ field: 'status', message: 'Update the schedule or the status, not both.' }],
          'Check the appointment update.',
        );
      }
      if (body.status === 'CHECKED_IN') {
        throw validationError(
          [{ field: 'status', message: 'Use the check-in action to check in a patient.' }],
          'Check the appointment update.',
        );
      }
      if (body.cancelReason !== undefined && body.status !== 'CANCELLED') {
        throw validationError(
          [{ field: 'cancelReason', message: 'A cancellation reason is only used when cancelling.' }],
          'Check the appointment update.',
        );
      }
      if (body.status === 'CANCELLED' && !body.cancelReason) {
        throw validationError(
          [{ field: 'cancelReason', message: 'Add a reason for cancelling this appointment.' }],
          'Check the appointment update.',
        );
      }
      if (isDoctor) {
        if (isReschedule || body.cancelReason !== undefined || body.reason !== undefined) {
          throw forbidden(
            'FORBIDDEN',
            'Doctors can only update the status of their own appointments.',
          );
        }
        if (body.status === undefined) {
          throw validationError(
            [{ field: '(root)', message: 'Choose a status to update.' }],
            'Check the appointment update.',
          );
        }
        requireDoctorId(tenant);
      }

      const timeZone = isReschedule ? await loadClinicTimezone(tenant.clinicId) : null;
      const now = new Date();
      let events = [];
      let result = null;

      try {
        result = await withTenant(tenant, async (tx) => {
          const existing = await tx.appointment.findFirst({
            where: { id: params.id, clinicId: tenant.clinicId },
            select: {
              id: true,
              clinicId: true,
              patientId: true,
              doctorId: true,
              serviceId: true,
              scheduledStart: true,
              scheduledEnd: true,
              status: true,
              version: true,
            },
          });
          if (!existing) throw notFound('Appointment not found.');
          if (body.expectedVersion !== undefined && body.expectedVersion !== existing.version) {
            throw conflict(
              'VERSION_CONFLICT',
              'This appointment was updated by someone else. Refresh and try again.',
              [{ field: 'expectedVersion', message: `Expected version ${existing.version}.` }],
            );
          }

          if (isReschedule) {
            if (!['SCHEDULED', 'CONFIRMED'].includes(existing.status)) {
              throw conflict(
                'INVALID_STATUS_TRANSITION',
                `An appointment that is ${STATUS_LABELS[existing.status] || existing.status.toLowerCase()} cannot be rescheduled.`,
              );
            }
            const targetDoctorId = body.doctorId
              ? normalizeId(body.doctorId)
              : existing.doctorId;
            const doctorChanged = targetDoctorId !== existing.doctorId;
            if (doctorChanged) {
              const doctor = await findActiveDoctor(tenant.clinicId, targetDoctorId);
              if (!doctor) throw notFound('Doctor not found.');
            }
            const doctorProfile = await tx.doctorProfile.findFirst({
              where: { id: targetDoctorId, clinicId: tenant.clinicId },
              select: { id: true, consultationMinutes: true },
            });
            if (!doctorProfile) throw notFound('Doctor not found.');

            let service = null;
            if (existing.serviceId) {
              service = await tx.service.findFirst({
                where: { id: existing.serviceId, clinicId: tenant.clinicId },
                select: { defaultDurationMinutes: true },
              });
            }
            const durationMinutes = normalizeDuration(
              service?.defaultDurationMinutes ?? doctorProfile.consultationMinutes,
            );
            const newStart = body.scheduledStart
              ? new Date(body.scheduledStart)
              : existing.scheduledStart;
            const newEnd = new Date(newStart.getTime() + durationMinutes * 60_000);

            const slotContext = await fetchSlotContext(tx, {
              clinicId: tenant.clinicId,
              doctorId: targetDoctorId,
              timeZone,
              start: newStart,
              durationMinutes,
              excludeAppointmentId: existing.id,
            });
            const slots = computeDaySlots({
              blocks: slotContext.blocks,
              dateKey: slotContext.dateKey,
              timeZone,
              durationMinutes,
              appointments: slotContext.appointments,
              now,
            });
            const match = slots.find((slot) => slot.start.getTime() === newStart.getTime());
            assertSlotAvailable(match, slotContext.dateKey);

            const updateResult = await tx.appointment.updateMany({
              where: { id: existing.id, clinicId: tenant.clinicId, version: existing.version },
              data: {
                doctorId: targetDoctorId,
                scheduledStart: newStart,
                scheduledEnd: newEnd,
                version: { increment: 1 },
              },
            });
            if (updateResult.count !== 1) {
              throw conflict(
                'VERSION_CONFLICT',
                'This appointment was updated by someone else. Refresh and try again.',
              );
            }
            const newVersion = existing.version + 1;
            const changedFields = [];
            if (body.scheduledStart !== undefined) changedFields.push('scheduledStart');
            if (body.doctorId !== undefined) changedFields.push('doctorId');
            await writeAuditLog(
              {
                clinicId: tenant.clinicId,
                actorUserId: tenant.userId,
                action: 'appointment.rescheduled',
                entityType: 'Appointment',
                entityId: existing.id,
                metadata: {
                  doctorId: targetDoctorId,
                  scheduledStart: newStart.toISOString(),
                  changedFields,
                },
              },
              tx,
            );

            const eventDataBase = {
              clinicId: tenant.clinicId,
              type: 'appointment.updated',
              appointmentId: existing.id,
              entityVersion: newVersion,
              doctorId: targetDoctorId,
              scheduledStart: newStart,
              scheduledEnd: newEnd,
              status: existing.status,
              occurredAt: now,
            };
            events.push(await enqueueAppointmentEvent(tx, eventDataBase));
            if (!doctorChanged) {
              events.push(
                await enqueueRealtimeEvent(tx, {
                  topic: doctorTopic(tenant.clinicId, targetDoctorId),
                  type: 'appointment.updated',
                  clinicId: tenant.clinicId,
                  entityId: existing.id,
                  entityVersion: newVersion,
                  data: {
                    doctorId: targetDoctorId,
                    scheduledStart: newStart.toISOString(),
                    scheduledEnd: newEnd.toISOString(),
                    status: existing.status,
                  },
                  occurredAt: now,
                }),
              );
            } else {
              // Notify the previous doctor so their calendar removes the visit.
              events.push(
                await enqueueRealtimeEvent(tx, {
                  topic: doctorTopic(tenant.clinicId, existing.doctorId),
                  type: 'appointment.updated',
                  clinicId: tenant.clinicId,
                  entityId: existing.id,
                  entityVersion: newVersion,
                  data: {
                    doctorId: targetDoctorId,
                    scheduledStart: newStart.toISOString(),
                    scheduledEnd: newEnd.toISOString(),
                    status: existing.status,
                  },
                  occurredAt: now,
                }),
              );
              events.push(
                await enqueueRealtimeEvent(tx, {
                  topic: doctorTopic(tenant.clinicId, targetDoctorId),
                  type: 'appointment.updated',
                  clinicId: tenant.clinicId,
                  entityId: existing.id,
                  entityVersion: newVersion,
                  data: {
                    doctorId: targetDoctorId,
                    scheduledStart: newStart.toISOString(),
                    scheduledEnd: newEnd.toISOString(),
                    status: existing.status,
                  },
                  occurredAt: now,
                }),
              );
            }

            const row = await tx.appointment.findUnique({
              where: { id: existing.id },
              include: appointmentInclude,
            });
            return { row, doctorId: targetDoctorId };
          }

          // Status and/or reason update.
          const nextStatus = body.status ?? existing.status;
          if (body.status !== undefined) {
            if (body.status === existing.status) {
              throw conflict(
                'INVALID_STATUS_TRANSITION',
                `This appointment is already ${STATUS_LABELS[existing.status] || existing.status.toLowerCase()}.`,
              );
            }
            const transitions = isDoctor ? DOCTOR_TRANSITIONS : STAFF_TRANSITIONS;
            const allowed = transitions[existing.status] || [];
            if (!allowed.includes(body.status)) {
              throw conflict(
                'INVALID_STATUS_TRANSITION',
                `An appointment cannot move from ${STATUS_LABELS[existing.status] || existing.status.toLowerCase()} to ${STATUS_LABELS[body.status] || body.status.toLowerCase()}.`,
              );
            }
          }
          const updates = { version: { increment: 1 } };
          if (body.status !== undefined) {
            updates.status = body.status;
            if (body.status === 'COMPLETED') updates.completedAt = now;
            if (body.status === 'CANCELLED') {
              updates.cancelledAt = now;
              updates.cancelReason = body.cancelReason ?? null;
            }
          }
          if (body.reason !== undefined) updates.reason = body.reason;

          const updateResult = await tx.appointment.updateMany({
            where: { id: existing.id, clinicId: tenant.clinicId, version: existing.version },
            data: updates,
          });
          if (updateResult.count !== 1) {
            throw conflict(
              'VERSION_CONFLICT',
              'This appointment was updated by someone else. Refresh and try again.',
            );
          }
          const newVersion = existing.version + 1;
          if (body.status !== undefined) {
            await writeAuditLog(
              {
                clinicId: tenant.clinicId,
                actorUserId: tenant.userId,
                action: 'appointment.status_changed',
                entityType: 'Appointment',
                entityId: existing.id,
                metadata: {
                  fromStatus: existing.status,
                  toStatus: body.status,
                },
              },
              tx,
            );
          } else {
            await writeAuditLog(
              {
                clinicId: tenant.clinicId,
                actorUserId: tenant.userId,
                action: 'appointment.updated',
                entityType: 'Appointment',
                entityId: existing.id,
                metadata: { changedFields: ['reason'] },
              },
              tx,
            );
          }

          const eventType =
            body.status === 'CANCELLED' ? 'appointment.cancelled' : 'appointment.updated';
          const eventData = {
            doctorId: existing.doctorId,
            scheduledStart: existing.scheduledStart.toISOString(),
            scheduledEnd: existing.scheduledEnd.toISOString(),
            status: nextStatus,
          };
          events = [
            await enqueueRealtimeEvent(tx, {
              topic: clinicTopic(tenant.clinicId, 'appointments'),
              type: eventType,
              clinicId: tenant.clinicId,
              entityId: existing.id,
              entityVersion: newVersion,
              data: eventData,
              occurredAt: now,
            }),
            await enqueueRealtimeEvent(tx, {
              topic: doctorTopic(tenant.clinicId, existing.doctorId),
              type: eventType,
              clinicId: tenant.clinicId,
              entityId: existing.id,
              entityVersion: newVersion,
              data: eventData,
              occurredAt: now,
            }),
          ];

          const row = await tx.appointment.findUnique({
            where: { id: existing.id },
            include: appointmentInclude,
          });
          return { row, doctorId: existing.doctorId };
        });
      } catch (error) {
        if (error instanceof AppError) throw error;
        if (isExclusionViolation(error)) {
          throw conflict(
            'APPOINTMENT_CONFLICT',
            'This doctor already has an appointment overlapping that time. Choose another slot.',
          );
        }
        throw error;
      }

      await publishRealtimeEvents(events);
      res.json({
        appointment: await serializeAppointmentRow(tenant.clinicId, result.row),
      });
    } catch (error) {
      next(error);
    }
  },
);

/* -------------------------------------------------------------------------- */
/* Cancel                                                                     */
/* -------------------------------------------------------------------------- */

appointmentsRouter.post(
  '/appointments/:id/cancel',
  requireAuth,
  requirePermission('appointments.manage'),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(paramsSchema, req.params, 'Appointment not found.');
      const body = parseWithSchema(cancelBodySchema, req.body, 'Check the cancellation details.');
      const tenant = req.tenant;
      const now = new Date();
      let events = [];
      let row;

      await withTenant(tenant, async (tx) => {
        const existing = await tx.appointment.findFirst({
          where: { id: params.id, clinicId: tenant.clinicId },
          select: {
            id: true,
            doctorId: true,
            scheduledStart: true,
            scheduledEnd: true,
            status: true,
            version: true,
          },
        });
        if (!existing) throw notFound('Appointment not found.');
        if (existing.status === 'CANCELLED') {
          throw conflict('APPOINTMENT_ALREADY_CANCELLED', 'This appointment is already cancelled.');
        }
        if (!['SCHEDULED', 'CONFIRMED'].includes(existing.status)) {
          throw conflict(
            'INVALID_STATUS_TRANSITION',
            `An appointment that is ${STATUS_LABELS[existing.status] || existing.status.toLowerCase()} cannot be cancelled.`,
          );
        }
        if (body.expectedVersion !== undefined && body.expectedVersion !== existing.version) {
          throw conflict(
            'VERSION_CONFLICT',
            'This appointment was updated by someone else. Refresh and try again.',
            [{ field: 'expectedVersion', message: `Expected version ${existing.version}.` }],
          );
        }
        const updateResult = await tx.appointment.updateMany({
          where: { id: existing.id, clinicId: tenant.clinicId, version: existing.version },
          data: {
            status: 'CANCELLED',
            cancelReason: body.cancelReason,
            cancelledAt: now,
            version: { increment: 1 },
          },
        });
        if (updateResult.count !== 1) {
          throw conflict(
            'VERSION_CONFLICT',
            'This appointment was updated by someone else. Refresh and try again.',
          );
        }
        await writeAuditLog(
          {
            clinicId: tenant.clinicId,
            actorUserId: tenant.userId,
            action: 'appointment.cancelled',
            entityType: 'Appointment',
            entityId: existing.id,
            metadata: { fromStatus: existing.status },
          },
          tx,
        );
        const data = {
          doctorId: existing.doctorId,
          scheduledStart: existing.scheduledStart.toISOString(),
          scheduledEnd: existing.scheduledEnd.toISOString(),
          status: 'CANCELLED',
        };
        events = [
          await enqueueRealtimeEvent(tx, {
            topic: clinicTopic(tenant.clinicId, 'appointments'),
            type: 'appointment.cancelled',
            clinicId: tenant.clinicId,
            entityId: existing.id,
            entityVersion: existing.version + 1,
            data,
            occurredAt: now,
          }),
          await enqueueRealtimeEvent(tx, {
            topic: doctorTopic(tenant.clinicId, existing.doctorId),
            type: 'appointment.cancelled',
            clinicId: tenant.clinicId,
            entityId: existing.id,
            entityVersion: existing.version + 1,
            data,
            occurredAt: now,
          }),
        ];
        row = await tx.appointment.findUnique({
          where: { id: existing.id },
          include: appointmentInclude,
        });
      });

      await publishRealtimeEvents(events);
      res.json({ appointment: await serializeAppointmentRow(tenant.clinicId, row) });
    } catch (error) {
      next(error);
    }
  },
);

/* -------------------------------------------------------------------------- */
/* Check-in                                                                   */
/* -------------------------------------------------------------------------- */

appointmentsRouter.post(
  '/appointments/:id/check-in',
  requireAuth,
  requirePermission('appointments.manage'),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(paramsSchema, req.params, 'Appointment not found.');
      const body = parseWithSchema(checkInBodySchema, req.body ?? {}, 'Check the check-in request.');
      const tenant = req.tenant;
      const idemKey = parseIdempotencyKey(req);
      const scope = 'appointments.check_in';
      const requestHash = idemKey
        ? idempotencyRequestHash({ scope, appointmentId: params.id, body })
        : null;
      const timeZone = await loadClinicTimezone(tenant.clinicId);
      const now = new Date();
      const dateKey = clinicDateKey(timeZone, now);
      const counterDate = clinicDateToUtcDate(dateKey);

      let replay = null;
      let events = [];
      let payload = null;

      try {
        payload = await withTenant(tenant, async (tx) => {
          if (idemKey) {
            const claim = await claimIdempotency(tx, {
              clinicId: tenant.clinicId,
              scope,
              key: idemKey,
              requestHash,
            });
            if (claim.replay) {
              replay = claim.response;
              return null;
            }
          }

          const existing = await tx.appointment.findFirst({
            where: { id: params.id, clinicId: tenant.clinicId },
            select: {
              id: true,
              clinicId: true,
              patientId: true,
              doctorId: true,
              departmentId: true,
              serviceId: true,
              status: true,
              version: true,
            },
          });
          if (!existing) throw notFound('Appointment not found.');
          if (existing.status === 'CHECKED_IN') {
            throw conflict(
              'APPOINTMENT_ALREADY_CHECKED_IN',
              'This appointment is already checked in.',
            );
          }
          if (!['SCHEDULED', 'CONFIRMED'].includes(existing.status)) {
            throw conflict(
              'INVALID_STATUS_TRANSITION',
              `An appointment that is ${STATUS_LABELS[existing.status] || existing.status.toLowerCase()} cannot be checked in.`,
            );
          }
          if (body.expectedVersion !== undefined && body.expectedVersion !== existing.version) {
            throw conflict(
              'VERSION_CONFLICT',
              'This appointment was updated by someone else. Refresh and try again.',
              [{ field: 'expectedVersion', message: `Expected version ${existing.version}.` }],
            );
          }

          const updated = await tx.appointment.updateMany({
            where: {
              id: existing.id,
              clinicId: tenant.clinicId,
              version: existing.version,
              status: { in: ['SCHEDULED', 'CONFIRMED'] },
            },
            data: {
              status: 'CHECKED_IN',
              checkedInAt: now,
              version: { increment: 1 },
            },
          });
          if (updated.count !== 1) {
            const current = await tx.appointment.findFirst({
              where: { id: existing.id, clinicId: tenant.clinicId },
              select: { status: true },
            });
            if (current?.status === 'CHECKED_IN') {
              throw conflict(
                'APPOINTMENT_ALREADY_CHECKED_IN',
                'This appointment is already checked in.',
              );
            }
            throw conflict(
              'VERSION_CONFLICT',
              'This appointment was updated by someone else. Refresh and try again.',
            );
          }

          const counterRows = await tx.$queryRaw`
            INSERT INTO queue_counters (clinic_id, counter_date, next_value)
            VALUES (${tenant.clinicId}::uuid, ${dateKey}::date, 1)
            ON CONFLICT (clinic_id, counter_date) DO UPDATE
              SET next_value = queue_counters.next_value + 1
            RETURNING next_value
          `;
          const tokenNumber = Number(counterRows[0]?.next_value);
          if (!Number.isInteger(tokenNumber) || tokenNumber < 1) {
            throw new Error('Queue counter did not return a positive token number');
          }

          const queueEntry = await tx.queueEntry.create({
            data: {
              id: crypto.randomUUID(),
              clinicId: tenant.clinicId,
              counterDate,
              tokenNumber,
              patientId: existing.patientId,
              appointmentId: existing.id,
              departmentId: existing.departmentId,
              serviceId: existing.serviceId,
              priority: 'NORMAL',
              status: 'WAITING',
              waitingSince: now,
              assignedDoctorId: existing.doctorId,
              createdById: tenant.userId,
              version: 1,
            },
          });

          await tx.queueEvent.create({
            data: {
              id: crypto.randomUUID(),
              clinicId: tenant.clinicId,
              queueEntryId: queueEntry.id,
              type: 'created',
              fromStatus: null,
              toStatus: 'WAITING',
              actorUserId: tenant.userId,
              metadata: { appointmentId: existing.id, tokenNumber },
            },
          });

          await writeAuditLog(
            {
              clinicId: tenant.clinicId,
              actorUserId: tenant.userId,
              action: 'appointment.checked_in',
              entityType: 'Appointment',
              entityId: existing.id,
              metadata: {
                queueEntryId: queueEntry.id,
                tokenNumber,
                doctorId: existing.doctorId,
              },
            },
            tx,
          );

          const newVersion = existing.version + 1;
          const appointmentsTopic = clinicTopic(tenant.clinicId, 'appointments');
          const queueTopic = clinicTopic(tenant.clinicId, 'queue');
          const doctorChannel = doctorTopic(tenant.clinicId, existing.doctorId);
          const checkedInData = {
            doctorId: existing.doctorId,
            status: 'CHECKED_IN',
            queueEntryId: queueEntry.id,
          };
          const queueCreatedData = {
            tokenNumber,
            priority: 'NORMAL',
            status: 'WAITING',
            doctorId: existing.doctorId,
          };
          events = [
            await enqueueRealtimeEvent(tx, {
              topic: appointmentsTopic,
              type: 'appointment.checked_in',
              clinicId: tenant.clinicId,
              entityId: existing.id,
              entityVersion: newVersion,
              data: checkedInData,
              occurredAt: now,
            }),
            await enqueueRealtimeEvent(tx, {
              topic: doctorChannel,
              type: 'appointment.checked_in',
              clinicId: tenant.clinicId,
              entityId: existing.id,
              entityVersion: newVersion,
              data: checkedInData,
              occurredAt: now,
            }),
            await enqueueRealtimeEvent(tx, {
              topic: queueTopic,
              type: 'queue.entry.created',
              clinicId: tenant.clinicId,
              entityId: queueEntry.id,
              entityVersion: queueEntry.version,
              data: queueCreatedData,
              occurredAt: now,
            }),
            await enqueueRealtimeEvent(tx, {
              topic: doctorChannel,
              type: 'queue.entry.created',
              clinicId: tenant.clinicId,
              entityId: queueEntry.id,
              entityVersion: queueEntry.version,
              data: queueCreatedData,
              occurredAt: now,
            }),
            await enqueueDisplayStateEvent(tx, {
              clinicId: tenant.clinicId,
              timeZone,
              now,
            }),
          ];

          const row = await tx.appointment.findUnique({
            where: { id: existing.id },
            include: appointmentInclude,
          });
          const responsePayload = {
            appointment: await serializeAppointmentRow(tenant.clinicId, row),
            queueEntry: {
              id: queueEntry.id,
              tokenNumber: queueEntry.tokenNumber,
              counterDate: dateKey,
              status: queueEntry.status,
              priority: queueEntry.priority,
              assignedDoctorId: queueEntry.assignedDoctorId,
              waitingSince: queueEntry.waitingSince.toISOString(),
              version: queueEntry.version,
            },
          };
          if (idemKey) {
            await completeIdempotency(tx, {
              clinicId: tenant.clinicId,
              scope,
              key: idemKey,
              response: responsePayload,
            });
          }
          return responsePayload;
        });
      } catch (error) {
        if (error instanceof AppError) throw error;
        if (isUniqueViolation(error, 'queue_entries_one_active_per_patient')) {
          throw conflict(
            'PATIENT_ALREADY_IN_QUEUE',
            'This patient already has an active queue entry in this clinic. Complete or cancel the existing queue entry before checking in.',
          );
        }
        if (isUniqueViolation(error, 'queue_entries_one_active_per_appointment')) {
          throw conflict(
            'APPOINTMENT_ALREADY_CHECKED_IN',
            'This appointment already has an active queue entry.',
          );
        }
        throw error;
      }

      if (replay) {
        res.setHeader('Idempotent-Replayed', 'true');
        res.json(replay);
        return;
      }
      await publishRealtimeEvents(events);
      res.json(payload);
    } catch (error) {
      next(error);
    }
  },
);
