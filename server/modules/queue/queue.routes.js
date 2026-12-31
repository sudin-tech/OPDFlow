import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { writeAuditLog } from '../../lib/audit.js';
import { loadClinicTimezone } from '../../lib/clinic-context.js';
import { enqueueDisplayStateEvent } from '../../lib/display-state.js';
import {
  clinicDateKey,
  clinicDateToUtcDate,
  clinicLocalMinutes,
  isValidDateKey,
  weekdayForDateKey,
} from '../../lib/clinic-time.js';
import { findActiveDoctor, loadDoctorDisplayNames } from '../../lib/directory.js';
import { AppError, conflict, forbidden, notFound, unprocessable, validationError } from '../../lib/errors.js';
import {
  claimIdempotency,
  completeIdempotency,
  idempotencyRequestHash,
  parseIdempotencyKey,
} from '../../lib/idempotency.js';
import { isUniqueViolation } from '../../lib/pg-errors.js';
import { prisma } from '../../lib/prisma.js';
import {
  ALLOCATION_WINDOW_MINUTES,
  DEFAULT_MAX_ACTIVE_QUEUE,
  buildAutoAllocationExplanation,
  buildManualAllocationExplanation,
  computeDoctorLoad,
  evaluateAllocationCandidate,
  selectAllocationCandidate,
} from '../../lib/queue-allocation.js';
import {
  countActiveQueueDoctors,
  listAllocationDoctors,
  loadAvailabilityBlocks,
  loadDoctorLoadContext,
  loadDoctorQueueCounts,
  loadQueueOrderingSnapshot,
  loadRecentCompletedConsultationTimes,
  loadUpcomingAppointmentCounts,
} from '../../lib/queue-directory.js';
import {
  ALLOCATION_STATUSES,
  QUEUE_ACTIVE_STATUSES,
  QUEUE_PRIORITIES,
  QUEUE_STATUSES,
  canChangePriority,
  canQueueAction,
  computeQueueMetrics,
  orderQueueEntries,
  reentryCarriedWaitSeconds,
  reentryLimitReached,
} from '../../lib/queue-engine.js';
import { buildWaitEstimate } from '../../lib/queue-estimate.js';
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
  completeLinkedConsultationForQueue,
  serializeConsultationRow,
  startConsultationForQueueEntry,
  transitionAppointmentStatus,
} from '../consultations/consultation-shared.js';

export const queueRouter = Router();

const STATUS_LABELS = {
  WAITING: 'waiting',
  CALLED: 'called',
  IN_CONSULTATION: 'in consultation',
  COMPLETED: 'completed',
  SKIPPED: 'skipped',
  CANCELLED: 'cancelled',
};

const SKIP_REASON_CODES = ['PATIENT_NOT_PRESENT', 'PATIENT_REQUESTED', 'EMERGENCY', 'OTHER'];
const ACTIVE_STATUS_SET = new Set(QUEUE_ACTIVE_STATUSES);
const WAITING_STATUS_SET = new Set(['WAITING', 'CALLED']);

const uuidSchema = z.string().uuid('Enter a valid identifier.');
const dateKeySchema = z
  .string()
  .trim()
  .refine((value) => isValidDateKey(value), 'Use a valid date in YYYY-MM-DD form.');
const expectedVersionSchema = z
  .number({ invalid_type_error: 'Provide the version as a number.' })
  .int('The version must be a whole number.')
  .min(1, 'The version must be at least 1.')
  .optional();
const nullableText = (max) =>
  z
    .union([z.string().trim().max(max, `Use at most ${max} characters.`), z.null()])
    .transform((value) => (value ? value : null));
const optionalId = z.union([uuidSchema, z.null()]).optional();

const listQuerySchema = z
  .object({
    date: dateKeySchema.optional(),
    doctorId: uuidSchema.optional(),
    status: z.enum(QUEUE_STATUSES).optional(),
  })
  .strict();

const countsQuerySchema = z.object({ date: dateKeySchema.optional() }).strict();
const estimateQuerySchema = z.object({ entryId: uuidSchema }).strict();
const paramsSchema = z.object({ id: uuidSchema }).strict();

const phoneSchema = z
  .string()
  .trim()
  .min(5, 'Enter a valid phone number.')
  .max(30, 'Use at most 30 characters.')
  .regex(/^[0-9+\-()\s]+$/, 'Use digits, spaces, +, - or parentheses only.');

const patientIdentitySchema = z
  .object({
    fullName: z
      .string()
      .trim()
      .min(1, 'Enter the patient’s full name.')
      .max(120, 'Use at most 120 characters.'),
    phone: phoneSchema,
    dateOfBirth: z.union([dateKeySchema, z.null()]).optional(),
    gender: z.union([z.enum(['MALE', 'FEMALE', 'OTHER']), z.null()]).optional(),
    address: nullableText(240).optional(),
  })
  .strict();

const walkInBodySchema = z
  .object({
    patientId: uuidSchema.optional(),
    patient: patientIdentitySchema.optional(),
    priority: z.enum(QUEUE_PRIORITIES).optional().default('NORMAL'),
    departmentId: optionalId,
    serviceId: optionalId,
    doctorId: optionalId,
    overrideReason: z
      .string()
      .trim()
      .min(1, 'Add a reason for assigning a doctor manually.')
      .max(500, 'Use at most 500 characters.')
      .optional(),
  })
  .strict();

const createEntryBodySchema = z
  .object({
    patientId: uuidSchema,
    appointmentId: optionalId,
    priority: z.enum(QUEUE_PRIORITIES).optional().default('NORMAL'),
    departmentId: optionalId,
    serviceId: optionalId,
    doctorId: optionalId,
    overrideReason: z
      .string()
      .trim()
      .min(1, 'Add a reason for assigning a doctor manually.')
      .max(500, 'Use at most 500 characters.')
      .optional(),
  })
  .strict();

const actionBodySchema = z.object({ expectedVersion: expectedVersionSchema }).strict();
const skipBodySchema = z
  .object({
    reasonCode: z.enum(SKIP_REASON_CODES).optional().default('PATIENT_NOT_PRESENT'),
    expectedVersion: expectedVersionSchema,
  })
  .strict();
const cancelBodySchema = z
  .object({
    cancelReason: z
      .string()
      .trim()
      .min(1, 'Add a reason for cancelling this queue entry.')
      .max(500, 'Use at most 500 characters.'),
    expectedVersion: expectedVersionSchema,
  })
  .strict();
const priorityBodySchema = z
  .object({
    priority: z.enum(QUEUE_PRIORITIES),
    reason: z
      .string()
      .trim()
      .min(1, 'Add a reason for changing the priority.')
      .max(200, 'Use at most 200 characters.'),
    expectedVersion: expectedVersionSchema,
  })
  .strict();
const allocateBodySchema = z
  .object({
    doctorId: uuidSchema,
    overrideReason: z
      .string()
      .trim()
      .min(1, 'Add a reason for the manual allocation.')
      .max(500, 'Use at most 500 characters.'),
    expectedVersion: expectedVersionSchema,
  })
  .strict();

const entryInclude = {
  patient: { select: { id: true, patientCode: true, fullName: true, phone: true } },
  department: { select: { id: true, name: true } },
  service: { select: { id: true, name: true } },
  allocations: {
    where: { releasedAt: null },
    orderBy: { allocatedAt: 'desc' },
    take: 1,
    select: {
      id: true,
      doctorId: true,
      method: true,
      loadScore: true,
      overrideReason: true,
      allocatedById: true,
      allocatedAt: true,
      explanation: true,
    },
  },
};

function normalizeId(value) {
  return typeof value === 'string' ? value.toLowerCase() : null;
}

function iso(value) {
  return value ? new Date(value).toISOString() : null;
}

function dateKeyFromDbDate(value) {
  if (!value) return null;
  if (typeof value === 'string') return value.slice(0, 10);
  return value.toISOString().slice(0, 10);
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

function parseDateOfBirth(value, timeZone) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const todayKey = clinicDateKey(timeZone, new Date());
  if (value > todayKey) {
    throw validationError(
      [{ field: 'patient.dateOfBirth', message: 'Date of birth cannot be in the future.' }],
      'Check the patient details.',
    );
  }
  return new Date(`${value}T00:00:00.000Z`);
}

function mapLockedRow(row) {
  return {
    id: row.id,
    clinicId: row.clinic_id,
    counterDate: row.counter_date,
    tokenNumber: Number(row.token_number),
    patientId: row.patient_id,
    appointmentId: row.appointment_id ?? null,
    departmentId: row.department_id ?? null,
    serviceId: row.service_id ?? null,
    priority: row.priority,
    status: row.status,
    waitingSince: new Date(row.waiting_since),
    carriedWaitSeconds: Number(row.carried_wait_seconds ?? 0),
    reentryOfId: row.reentry_of_id ?? null,
    assignedDoctorId: row.assigned_doctor_id ?? null,
    calledAt: row.called_at ? new Date(row.called_at) : null,
    startedAt: row.started_at ? new Date(row.started_at) : null,
    endedAt: row.ended_at ? new Date(row.ended_at) : null,
    skippedAt: row.skipped_at ? new Date(row.skipped_at) : null,
    completedAt: row.completed_at ? new Date(row.completed_at) : null,
    cancelledAt: row.cancelled_at ? new Date(row.cancelled_at) : null,
    cancelReason: row.cancel_reason ?? null,
    createdById: row.created_by,
    version: Number(row.version),
    createdAt: row.created_at ? new Date(row.created_at) : null,
    updatedAt: row.updated_at ? new Date(row.updated_at) : null,
  };
}

async function lockQueueEntry(tx, clinicId, id) {
  const rows = await tx.$queryRaw`
    SELECT
      id, clinic_id, counter_date, token_number, patient_id, appointment_id,
      department_id, service_id, priority::text AS priority, status::text AS status,
      waiting_since, carried_wait_seconds, reentry_of_id, assigned_doctor_id,
      called_at, started_at, ended_at, skipped_at, completed_at, cancelled_at,
      cancel_reason, created_by, version, created_at, updated_at
    FROM queue_entries
    WHERE id = ${id}::uuid AND clinic_id = ${clinicId}::uuid
    FOR UPDATE
  `;
  if (!rows[0]) return null;
  return mapLockedRow(rows[0]);
}

function assertExpectedVersion(row, expectedVersion) {
  if (expectedVersion !== undefined && expectedVersion !== row.version) {
    throw conflict(
      'VERSION_CONFLICT',
      'This queue entry was updated by someone else. Refresh and try again.',
      [
        {
          field: 'expectedVersion',
          message: `Expected version ${expectedVersion}, current version ${row.version}.`,
        },
      ],
    );
  }
}

function assertQueueAction(action, row) {
  if (!canQueueAction(action, row.status)) {
    throw conflict(
      'INVALID_STATUS_TRANSITION',
      `A queue entry that is ${STATUS_LABELS[row.status] || row.status.toLowerCase()} cannot be ${action === 'complete' ? 'completed' : action === 'call' ? 'called' : action === 'start' ? 'started' : action === 'skip' ? 'skipped' : action === 'cancel' ? 'cancelled' : 'updated'}.`,
    );
  }
}

function assertAllocatable(row) {
  if (!ALLOCATION_STATUSES.includes(row.status)) {
    throw unprocessable(
      'NOT_ALLOCATABLE',
      `A queue entry that is ${STATUS_LABELS[row.status] || row.status.toLowerCase()} cannot be allocated.`,
    );
  }
}

function serializeAllocation(allocation) {
  if (!allocation) return null;
  return {
    id: allocation.id,
    doctorId: allocation.doctorId,
    method: allocation.method,
    loadScore: allocation.loadScore === null || allocation.loadScore === undefined
      ? null
      : Number(allocation.loadScore),
    overrideReason: allocation.overrideReason ?? null,
    allocatedById: allocation.allocatedById ?? null,
    allocatedAt: iso(allocation.allocatedAt),
    explanation: allocation.explanation ?? null,
  };
}

function serializeQueueEntry(row, doctorNames, now) {
  const metrics = computeQueueMetrics(row, now);
  const activeAllocation = row.allocations?.[0] || null;
  const doctorInfo = row.assignedDoctorId ? doctorNames.get(row.assignedDoctorId) : null;
  return {
    id: row.id,
    clinicId: row.clinicId,
    counterDate: dateKeyFromDbDate(row.counterDate),
    tokenNumber: row.tokenNumber,
    status: row.status,
    priority: row.priority,
    version: row.version,
    waitingSince: iso(row.waitingSince),
    carriedWaitSeconds: row.carriedWaitSeconds,
    waitSeconds: metrics.waitSeconds,
    effectiveWaitMinutes: Math.round(metrics.effectiveWaitMinutes * 10) / 10,
    agingMinutes: Math.round(metrics.agingMinutes * 10) / 10,
    priorityBase: metrics.priorityBase,
    score: Math.round(metrics.score * 100) / 100,
    originalWaitingStartedAt: metrics.originalWaitingStartedAt.toISOString(),
    patient: row.patient
      ? {
          id: row.patient.id,
          patientCode: row.patient.patientCode,
          fullName: row.patient.fullName,
          phone: row.patient.phone,
        }
      : { id: row.patientId },
    patientId: row.patientId,
    appointmentId: row.appointmentId ?? null,
    reentryOfId: row.reentryOfId ?? null,
    departmentId: row.departmentId ?? null,
    departmentName: row.department?.name ?? null,
    serviceId: row.serviceId ?? null,
    serviceName: row.service?.name ?? null,
    assignedDoctorId: row.assignedDoctorId ?? null,
    doctor: row.assignedDoctorId
      ? {
          id: row.assignedDoctorId,
          name: doctorInfo?.name || 'Doctor',
        }
      : null,
    allocation: serializeAllocation(activeAllocation),
    calledAt: iso(row.calledAt),
    startedAt: iso(row.startedAt),
    endedAt: iso(row.endedAt),
    skippedAt: iso(row.skippedAt),
    completedAt: iso(row.completedAt),
    cancelledAt: iso(row.cancelledAt),
    cancelReason: row.cancelReason ?? null,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

async function serializeRows(clinicId, rows, now = new Date(), preloadedNames = null) {
  const doctorNames = preloadedNames || (await loadDoctorDisplayNames(
    clinicId,
    rows.map((row) => row.assignedDoctorId).filter(Boolean),
  ));
  return rows.map((row) => serializeQueueEntry(row, doctorNames, now));
}

async function serializeRow(clinicId, row, now = new Date(), preloadedNames = null) {
  const names = preloadedNames || (await loadDoctorDisplayNames(
    clinicId,
    [row.assignedDoctorId].filter(Boolean),
  ));
  return serializeQueueEntry(row, names, now);
}

function serializePatientSummary(patient) {
  return {
    id: patient.id,
    patientCode: patient.patientCode,
    fullName: patient.fullName,
    phone: patient.phone,
  };
}

async function writeQueueEvent(
  tx,
  { clinicId, queueEntryId, type, fromStatus = null, toStatus = null, actorUserId, metadata = null },
) {
  return tx.queueEvent.create({
    data: {
      id: crypto.randomUUID(),
      clinicId,
      queueEntryId,
      type,
      fromStatus,
      toStatus,
      actorUserId,
      metadata,
    },
  });
}

async function issueQueueToken(tx, clinicId, dateKey) {
  const rows = await tx.$queryRaw`
    INSERT INTO queue_counters (clinic_id, counter_date, next_value)
    VALUES (${clinicId}::uuid, ${dateKey}::date, 1)
    ON CONFLICT (clinic_id, counter_date) DO UPDATE
      SET next_value = queue_counters.next_value + 1
    RETURNING next_value
  `;
  const tokenNumber = Number(rows[0]?.next_value);
  if (!Number.isInteger(tokenNumber) || tokenNumber < 1) {
    throw new Error('Queue counter did not return a positive token number');
  }
  return tokenNumber;
}

async function releaseActiveAllocations(tx, clinicId, queueEntryId, releasedAt, excludeId = null) {
  await tx.doctorAllocation.updateMany({
    where: {
      clinicId,
      queueEntryId,
      releasedAt: null,
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
    data: { releasedAt },
  });
}

async function createAllocation(tx, {
  clinicId,
  queueEntryId,
  doctorId,
  method,
  loadScore = null,
  explanation,
  overrideReason = null,
  allocatedById = null,
  allocatedAt = new Date(),
}) {
  return tx.doctorAllocation.create({
    data: {
      id: crypto.randomUUID(),
      clinicId,
      queueEntryId,
      doctorId,
      method,
      loadScore: loadScore === null || loadScore === undefined ? null : String(loadScore),
      explanation,
      overrideReason,
      allocatedById,
      allocatedAt,
    },
  });
}

function queueEntryEventData(entry, overrides = {}) {
  return {
    tokenNumber: entry.tokenNumber,
    priority: entry.priority,
    status: entry.status,
    doctorId: entry.assignedDoctorId ?? null,
    ...overrides,
  };
}

async function enqueueQueueEntryEvent(tx, {
  clinicId,
  type,
  entry,
  data,
  occurredAt,
  doctorIds = [],
}) {
  const rows = [];
  rows.push(
    await enqueueRealtimeEvent(tx, {
      topic: clinicTopic(clinicId, 'queue'),
      type,
      clinicId,
      entityId: entry.id,
      entityVersion: entry.version,
      data,
      occurredAt,
    }),
  );
  const uniqueDoctors = [...new Set(doctorIds.filter(Boolean))];
  for (const doctorId of uniqueDoctors) {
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

async function enqueueAllocationEvent(tx, {
  clinicId,
  allocation,
  queueEntryId,
  occurredAt,
  doctorIds = [],
}) {
  const data = {
    queueEntryId,
    doctorId: allocation.doctorId,
    method: allocation.method,
  };
  const rows = [];
  rows.push(
    await enqueueRealtimeEvent(tx, {
      topic: clinicTopic(clinicId, 'queue'),
      type: 'queue.allocation.updated',
      clinicId,
      entityId: allocation.id,
      entityVersion: 1,
      data,
      occurredAt,
    }),
  );
  for (const doctorId of [...new Set(doctorIds.filter(Boolean))]) {
    rows.push(
      await enqueueRealtimeEvent(tx, {
        topic: doctorTopic(clinicId, doctorId),
        type: 'queue.allocation.updated',
        clinicId,
        entityId: allocation.id,
        entityVersion: 1,
        data,
        occurredAt,
      }),
    );
  }
  return rows;
}

/* -------------------------------------------------------------------------- */
/* Allocation and estimate context                                            */
/* -------------------------------------------------------------------------- */

async function resolveVisitScope(tx, clinicId, { departmentId, serviceId }) {
  let service = null;
  if (serviceId) {
    service = await tx.service.findFirst({
      where: { id: serviceId, clinicId, isActive: true },
      select: { id: true, departmentId: true, name: true },
    });
    if (!service) throw notFound('Service not found.');
  }
  let resolvedDepartmentId = departmentId || null;
  if (departmentId) {
    const department = await tx.department.findFirst({
      where: { id: departmentId, clinicId, isActive: true },
      select: { id: true },
    });
    if (!department) throw notFound('Department not found.');
  } else if (service?.departmentId) {
    resolvedDepartmentId = service.departmentId;
  }
  return {
    departmentId: resolvedDepartmentId,
    serviceId: service?.id ?? null,
    serviceDepartmentId: service?.departmentId ?? null,
  };
}

/**
 * Compute the deterministic automatic allocation for a prospective queue entry.
 * Runs before the business transaction opens; persists nothing itself.
 */
async function computeAutoAllocation({
  clinicId,
  timeZone,
  now,
  visitDepartmentId,
}) {
  const dateKey = clinicDateKey(timeZone, now);
  const counterDate = clinicDateToUtcDate(dateKey);
  const dayOfWeek = weekdayForDateKey(dateKey);
  const nowLocalMinutes = clinicLocalMinutes(timeZone, now);
  const doctors = await listAllocationDoctors(clinicId);
  const doctorIds = doctors.map((doctor) => doctor.doctorId);
  const [blocks, queueCounts, upcomingCounts] = await Promise.all([
    loadAvailabilityBlocks(clinicId, doctorIds, dayOfWeek),
    loadDoctorQueueCounts(clinicId, counterDate, doctorIds),
    loadUpcomingAppointmentCounts(
      clinicId,
      doctorIds,
      now,
      new Date(now.getTime() + 60 * 60 * 1000),
    ),
  ]);

  const candidates = doctors.map((doctor) => {
    const counts = queueCounts.get(doctor.doctorId) || {
      waitingCount: 0,
      inConsultationCount: 0,
      activeCount: 0,
    };
    return evaluateAllocationCandidate({
      doctorId: doctor.doctorId,
      isAcceptingQueue: doctor.isAcceptingQueue,
      membershipStatus: doctor.membershipStatus,
      doctorDepartmentId: doctor.departmentId,
      visitDepartmentId: visitDepartmentId || null,
      blocks: blocks.filter((block) => block.doctorId === doctor.doctorId),
      nowLocalMinutes,
      dayOfWeek,
      windowMinutes: ALLOCATION_WINDOW_MINUTES,
      counts: {
        ...counts,
        upcomingAppointmentsNextHour: upcomingCounts.get(doctor.doctorId) || 0,
      },
      maxActive: DEFAULT_MAX_ACTIVE_QUEUE,
    });
  });

  const chosen = selectAllocationCandidate(candidates);
  const explanation = buildAutoAllocationExplanation({
    queueEntryId: null,
    evaluatedAt: now,
    candidates,
    chosenDoctorId: chosen?.doctorId || null,
    maxActive: DEFAULT_MAX_ACTIVE_QUEUE,
    windowMinutes: ALLOCATION_WINDOW_MINUTES,
  });
  return {
    chosen,
    candidates,
    explanation,
    decision: chosen ? 'ALLOCATED' : 'NO_ELIGIBLE_DOCTOR',
  };
}

async function loadManualAllocationContext(clinicId, timeZone, now, doctorId) {
  const dateKey = clinicDateKey(timeZone, now);
  const counterDate = clinicDateToUtcDate(dateKey);
  const counts = await loadDoctorLoadContext(clinicId, counterDate, [doctorId]);
  return {
    counts: counts.get(doctorId) || {
      waitingCount: 0,
      inConsultationCount: 0,
      activeCount: 0,
      upcomingAppointmentsNextHour: 0,
    },
  };
}

/* -------------------------------------------------------------------------- */
/* List and counters                                                          */
/* -------------------------------------------------------------------------- */

queueRouter.get(
  '/queue',
  requireAuth,
  requirePermission('queue.read'),
  async (req, res, next) => {
    try {
      const query = parseWithSchema(listQuerySchema, req.query, 'Check the queue filters.');
      const tenant = req.tenant;
      const timeZone = await loadClinicTimezone(tenant.clinicId);
      const now = new Date();
      const dateKey = query.date || clinicDateKey(timeZone, now);
      const counterDate = clinicDateToUtcDate(dateKey);
      let doctorId = normalizeId(query.doctorId);
      if (tenant.role === 'DOCTOR') {
        const own = requireDoctorId(tenant);
        if (doctorId && doctorId !== own) {
          throw forbidden('FORBIDDEN', 'You can only filter the queue for yourself.');
        }
        doctorId = null;
      }

      const rows = await withTenant(tenant, (tx) =>
        tx.queueEntry.findMany({
          where: {
            clinicId: tenant.clinicId,
            counterDate,
            ...(doctorId ? { assignedDoctorId: doctorId } : {}),
          },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          include: entryInclude,
        }),
      );

      const byStatus = Object.fromEntries(QUEUE_STATUSES.map((status) => [status, 0]));
      const byPriority = Object.fromEntries(QUEUE_PRIORITIES.map((priority) => [priority, 0]));
      for (const row of rows) {
        byStatus[row.status] = (byStatus[row.status] || 0) + 1;
        byPriority[row.priority] = (byPriority[row.priority] || 0) + 1;
      }
      const filteredRows = query.status
        ? rows.filter((row) => row.status === query.status)
        : rows.filter((row) => ACTIVE_STATUS_SET.has(row.status));
      const ordered = orderQueueEntries(filteredRows, now);
      const serialized = await serializeRows(tenant.clinicId, ordered, now);

      res.json({
        date: dateKey,
        timezone: timeZone,
        entries: serialized,
        counts: {
          total: rows.length,
          active: rows.filter((row) => ACTIVE_STATUS_SET.has(row.status)).length,
          waiting: rows.filter((row) => WAITING_STATUS_SET.has(row.status)).length,
          inConsultation: rows.filter((row) => row.status === 'IN_CONSULTATION').length,
          byStatus,
          byPriority,
        },
        generatedAt: now.toISOString(),
      });
    } catch (error) {
      next(error);
    }
  },
);

queueRouter.get(
  '/queue/counters',
  requireAuth,
  requirePermission('queue.read'),
  async (req, res, next) => {
    try {
      const query = parseWithSchema(countsQuerySchema, req.query, 'Check the counter date.');
      const tenant = req.tenant;
      const timeZone = await loadClinicTimezone(tenant.clinicId);
      const now = new Date();
      const dateKey = query.date || clinicDateKey(timeZone, now);
      const counterDate = clinicDateToUtcDate(dateKey);

      // Aggregate-only service query so doctor RLS does not undercount the day.
      const [counter, statusGroups, priorityGroups] = await Promise.all([
        prisma.queueCounter.findUnique({
          where: {
            clinicId_counterDate: { clinicId: tenant.clinicId, counterDate },
          },
          select: { nextValue: true },
        }),
        prisma.queueEntry.groupBy({
          by: ['status'],
          where: { clinicId: tenant.clinicId, counterDate },
          _count: { _all: true },
        }),
        prisma.queueEntry.groupBy({
          by: ['priority'],
          where: { clinicId: tenant.clinicId, counterDate },
          _count: { _all: true },
        }),
      ]);
      const countsByStatus = Object.fromEntries(QUEUE_STATUSES.map((status) => [status, 0]));
      for (const group of statusGroups) {
        countsByStatus[group.status] = Number(group._count?._all ?? 0);
      }
      const countsByPriority = Object.fromEntries(QUEUE_PRIORITIES.map((priority) => [priority, 0]));
      for (const group of priorityGroups) {
        countsByPriority[group.priority] = Number(group._count?._all ?? 0);
      }
      const issuedCount = Object.values(countsByStatus).reduce((sum, count) => sum + count, 0);
      res.json({
        date: dateKey,
        timezone: timeZone,
        lastIssuedTokenNumber: counter ? counter.nextValue : 0,
        nextTokenNumber: counter ? counter.nextValue + 1 : 1,
        issuedCount,
        countsByStatus,
        countsByPriority,
        generatedAt: now.toISOString(),
      });
    } catch (error) {
      next(error);
    }
  },
);

/* -------------------------------------------------------------------------- */
/* Create from existing patient or appointment                                */
/* -------------------------------------------------------------------------- */

function assertDoctorOverrideReason(body) {
  if (body.overrideReason && !body.doctorId) {
    throw validationError(
      [{ field: 'overrideReason', message: 'An override reason is only used with a manual doctor assignment.' }],
      'Check the queue request.',
    );
  }
  if (body.doctorId && !body.overrideReason) {
    throw validationError(
      [{ field: 'overrideReason', message: 'Add a reason for assigning a doctor manually.' }],
      'Check the queue request.',
    );
  }
}

async function resolveDoctorForManualAssignment(clinicId, doctorId) {
  const doctor = await findActiveDoctor(clinicId, doctorId);
  if (!doctor) throw notFound('Doctor not found.');
  return doctor;
}

queueRouter.post(
  '/queue/entries',
  requireAuth,
  requirePermission('queue.manage'),
  async (req, res, next) => {
    try {
      const body = parseWithSchema(
        createEntryBodySchema,
        req.body ?? {},
        'Check the queue entry details.',
      );
      assertDoctorOverrideReason(body);
      const tenant = req.tenant;
      const idemKey = parseIdempotencyKey(req);
      const scope = 'queue.entries.create';
      const requestHash = idemKey ? idempotencyRequestHash({ scope, body }) : null;
      const timeZone = await loadClinicTimezone(tenant.clinicId);
      const now = new Date();
      const dateKey = clinicDateKey(timeZone, now);
      const counterDate = clinicDateToUtcDate(dateKey);

      const manualDoctorId = body.doctorId ? normalizeId(body.doctorId) : null;
      if (manualDoctorId) await resolveDoctorForManualAssignment(tenant.clinicId, manualDoctorId);
      const entryId = crypto.randomUUID();

      // Tenant-scoped preflight read in its own short transaction. Allocation
      // inputs use the service client, so they are loaded outside the write
      // transaction; runtime uses a single pooled connection (`connection_limit=1`).
      const preflight = await withTenant(tenant, async (tx) => {
        const patient = await tx.patientProfile.findFirst({
          where: { id: normalizeId(body.patientId), clinicId: tenant.clinicId },
          select: { id: true, patientCode: true, fullName: true, phone: true },
        });
        if (!patient) throw notFound('Patient not found.');

        let appointment = null;
        if (body.appointmentId) {
          appointment = await tx.appointment.findFirst({
            where: {
              id: normalizeId(body.appointmentId),
              clinicId: tenant.clinicId,
              patientId: patient.id,
            },
            select: {
              id: true,
              doctorId: true,
              departmentId: true,
              serviceId: true,
              status: true,
              version: true,
            },
          });
          if (!appointment) throw notFound('Appointment not found.');
          // Status is re-checked inside the write transaction after the
          // idempotency claim so a replayed request can return its original
          // response even though the appointment is now CHECKED_IN.
        }

        const scopeIds = await resolveVisitScope(tx, tenant.clinicId, {
          departmentId: body.departmentId
            ? normalizeId(body.departmentId)
            : appointment?.departmentId ?? null,
          serviceId: body.serviceId
            ? normalizeId(body.serviceId)
            : appointment?.serviceId ?? null,
        });
        return { patient, appointment, scopeIds };
      });

      const { patient, appointment, scopeIds } = preflight;
      const effectiveDoctorId = manualDoctorId || appointment?.doctorId || null;
      const effectivePriority = body.priority || 'NORMAL';

      let autoAllocation = null;
      if (!effectiveDoctorId) {
        autoAllocation = await computeAutoAllocation({
          clinicId: tenant.clinicId,
          timeZone,
          now,
          visitDepartmentId: scopeIds.departmentId || scopeIds.serviceDepartmentId || null,
        });
      } else if (manualDoctorId) {
        const context = await loadManualAllocationContext(
          tenant.clinicId,
          timeZone,
          now,
          manualDoctorId,
        );
        autoAllocation = {
          manual: true,
          doctorId: manualDoctorId,
          counts: context.counts,
          explanation: buildManualAllocationExplanation({
            queueEntryId: entryId,
            doctorId: manualDoctorId,
            previousDoctorId: null,
            evaluatedAt: now,
            counts: context.counts,
            note: 'Assigned during queue registration.',
          }),
          decision: 'ALLOCATED',
        };
      } else if (appointment?.doctorId) {
        autoAllocation = {
          appointmentDoctor: true,
          doctorId: appointment.doctorId,
          explanation: buildAutoAllocationExplanation({
            queueEntryId: entryId,
            evaluatedAt: now,
            candidates: [],
            chosenDoctorId: appointment.doctorId,
            note: 'Assigned to the appointment doctor at check-in.',
          }),
          decision: 'ALLOCATED',
        };
      }

      const plannedDoctorId =
        autoAllocation?.decision === 'ALLOCATED' ? autoAllocation.doctorId : null;
      const doctorNames = plannedDoctorId
        ? await loadDoctorDisplayNames(tenant.clinicId, [plannedDoctorId])
        : new Map();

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

          const currentPatient = await tx.patientProfile.findFirst({
            where: { id: patient.id, clinicId: tenant.clinicId },
            select: { id: true },
          });
          if (!currentPatient) throw notFound('Patient not found.');

          if (appointment) {
            const currentAppointment = await tx.appointment.findFirst({
              where: { id: appointment.id, clinicId: tenant.clinicId, patientId: patient.id },
              select: { status: true },
            });
            if (!currentAppointment) throw notFound('Appointment not found.');
            if (currentAppointment.status === 'CHECKED_IN') {
              throw conflict(
                'APPOINTMENT_ALREADY_CHECKED_IN',
                'This appointment is already checked in.',
              );
            }
            if (!['SCHEDULED', 'CONFIRMED'].includes(currentAppointment.status)) {
              throw conflict(
                'INVALID_STATUS_TRANSITION',
                `An appointment that is ${currentAppointment.status.toLowerCase().replace('_', ' ')} cannot be checked in.`,
              );
            }
          }

          let appointmentEvents = [];
          if (appointment) {
            const updated = await tx.appointment.updateMany({
              where: {
                id: appointment.id,
                clinicId: tenant.clinicId,
                version: appointment.version,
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
                where: { id: appointment.id, clinicId: tenant.clinicId },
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
          }

          const tokenNumber = await issueQueueToken(tx, tenant.clinicId, dateKey);
          const assignedDoctorId = autoAllocation?.decision === 'ALLOCATED'
            ? autoAllocation.doctorId
            : effectiveDoctorId || null;
          const created = await tx.queueEntry.create({
            data: {
              id: entryId,
              clinicId: tenant.clinicId,
              counterDate,
              tokenNumber,
              patientId: patient.id,
              appointmentId: appointment?.id ?? null,
              departmentId: scopeIds.departmentId || null,
              serviceId: scopeIds.serviceId || null,
              priority: effectivePriority,
              status: 'WAITING',
              waitingSince: now,
              assignedDoctorId,
              createdById: tenant.userId,
              version: 1,
            },
          });

          let allocation = null;
          let allocationDecision = null;
          if (autoAllocation) {
            if (autoAllocation.decision === 'ALLOCATED' && autoAllocation.manual) {
              allocation = await createAllocation(tx, {
                clinicId: tenant.clinicId,
                queueEntryId: created.id,
                doctorId: autoAllocation.doctorId,
                method: 'MANUAL',
                loadScore: autoAllocation.explanation.doctorLoad.loadScore,
                explanation: { ...autoAllocation.explanation, queueEntryId: created.id },
                overrideReason: body.overrideReason || 'Assigned during queue registration.',
                allocatedById: tenant.userId,
                allocatedAt: now,
              });
              allocationDecision = {
                decision: 'ALLOCATED',
                method: 'MANUAL',
                doctorId: allocation.doctorId,
                message: 'A doctor was assigned manually with a recorded reason.',
              };
            } else if (autoAllocation.decision === 'ALLOCATED') {
              allocation = await createAllocation(tx, {
                clinicId: tenant.clinicId,
                queueEntryId: created.id,
                doctorId: assignedDoctorId,
                method: 'AUTO',
                loadScore: autoAllocation.chosen?.loadScore ?? null,
                explanation: {
                  ...autoAllocation.explanation,
                  queueEntryId: created.id,
                },
                allocatedById: null,
                allocatedAt: now,
              });
              allocationDecision = {
                decision: 'ALLOCATED',
                method: 'AUTO',
                doctorId: allocation.doctorId,
                message: 'The doctor with the lowest current load and an active availability window was assigned.',
              };
            } else {
              allocationDecision = {
                decision: 'NO_ELIGIBLE_DOCTOR',
                method: 'AUTO',
                reason: autoAllocation.explanation.reason,
                message: autoAllocation.explanation.message,
                candidateCount: autoAllocation.candidates.length,
              };
            }
          }

          await writeQueueEvent(tx, {
            clinicId: tenant.clinicId,
            queueEntryId: created.id,
            type: 'created',
            fromStatus: null,
            toStatus: 'WAITING',
            actorUserId: tenant.userId,
            metadata: {
              tokenNumber,
              priority: effectivePriority,
              appointmentId: appointment?.id ?? null,
              assignedDoctorId,
              source: appointment ? 'APPOINTMENT' : 'EXISTING_PATIENT',
            },
          });
          if (allocation) {
            await writeQueueEvent(tx, {
              clinicId: tenant.clinicId,
              queueEntryId: created.id,
              type: 'allocated',
              fromStatus: null,
              toStatus: 'WAITING',
              actorUserId: tenant.userId,
              metadata: {
                doctorId: allocation.doctorId,
                method: allocation.method,
                previousDoctorId: null,
              },
            });
          } else if (allocationDecision?.decision === 'NO_ELIGIBLE_DOCTOR') {
            await writeQueueEvent(tx, {
              clinicId: tenant.clinicId,
              queueEntryId: created.id,
              type: 'allocation_skipped',
              fromStatus: null,
              toStatus: 'WAITING',
              actorUserId: tenant.userId,
              metadata: allocationDecision,
            });
          }

          if (appointment) {
            const newAppointmentVersion = appointment.version + 1;
            const appointmentData = {
              doctorId: appointment.doctorId,
              status: 'CHECKED_IN',
              queueEntryId: created.id,
            };
            appointmentEvents = [
              await enqueueRealtimeEvent(tx, {
                topic: clinicTopic(tenant.clinicId, 'appointments'),
                type: 'appointment.checked_in',
                clinicId: tenant.clinicId,
                entityId: appointment.id,
                entityVersion: newAppointmentVersion,
                data: appointmentData,
                occurredAt: now,
              }),
              await enqueueRealtimeEvent(tx, {
                topic: doctorTopic(tenant.clinicId, appointment.doctorId),
                type: 'appointment.checked_in',
                clinicId: tenant.clinicId,
                entityId: appointment.id,
                entityVersion: newAppointmentVersion,
                data: appointmentData,
                occurredAt: now,
              }),
            ];
          }

          await writeAuditLog(
            {
              clinicId: tenant.clinicId,
              actorUserId: tenant.userId,
              action: appointment
                ? 'appointment.checked_in'
                : 'queue.entry_created',
              entityType: appointment ? 'Appointment' : 'QueueEntry',
              entityId: appointment ? appointment.id : created.id,
              metadata: {
                queueEntryId: created.id,
                tokenNumber,
                priority: effectivePriority,
                doctorId: assignedDoctorId,
                method: allocation?.method ?? null,
                overrideReason: allocation?.method === 'MANUAL' ? body.overrideReason : null,
              },
            },
            tx,
          );
          if (allocation?.method === 'MANUAL') {
            await writeAuditLog(
              {
                clinicId: tenant.clinicId,
                actorUserId: tenant.userId,
                action: 'queue.manually_allocated',
                entityType: 'QueueEntry',
                entityId: created.id,
                metadata: {
                  queueEntryId: created.id,
                  doctorId: allocation.doctorId,
                  previousDoctorId: null,
                  method: 'MANUAL',
                  overrideReason: body.overrideReason,
                  source: 'QUEUE_ENTRY',
                },
              },
              tx,
            );
          }

          events = [
            ...appointmentEvents,
            ...(await enqueueQueueEntryEvent(tx, {
              clinicId: tenant.clinicId,
              type: 'queue.entry.created',
              entry: created,
              data: queueEntryEventData(created),
              occurredAt: now,
              doctorIds: [assignedDoctorId],
            })),
          ];
          if (allocation) {
            events.push(
              ...(await enqueueAllocationEvent(tx, {
                clinicId: tenant.clinicId,
                allocation,
                queueEntryId: created.id,
                occurredAt: now,
                doctorIds: [allocation.doctorId],
              })),
            );
          }
          events.push(
            await enqueueDisplayStateEvent(tx, { clinicId: tenant.clinicId, timeZone, now }),
          );

          const row = await tx.queueEntry.findUnique({
            where: { id: created.id },
            include: entryInclude,
          });
          const responsePayload = {
            entry: serializeQueueEntry(row, doctorNames, now),
            allocationDecision,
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
            'This patient already has an active queue entry in this clinic. Complete or cancel the existing entry first.',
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
        res.status(201).json(replay);
        return;
      }
      await publishRealtimeEvents(events);
      res.status(201).json(payload);
    } catch (error) {
      next(error);
    }
  },
);

/* -------------------------------------------------------------------------- */
/* Walk-in registration                                                       */
/* -------------------------------------------------------------------------- */

queueRouter.post(
  '/queue/walk-ins',
  requireAuth,
  requirePermission('queue.manage'),
  async (req, res, next) => {
    try {
      const body = parseWithSchema(
        walkInBodySchema,
        req.body ?? {},
        'Check the walk-in details.',
      );
      assertDoctorOverrideReason(body);
      if ((body.patientId && body.patient) || (!body.patientId && !body.patient)) {
        throw validationError(
          [
            {
              field: 'patient',
              message: 'Provide either an existing patientId or new patient details.',
            },
          ],
          'Check the walk-in details.',
        );
      }
      assertDoctorOverrideReason(body);
      const tenant = req.tenant;
      const idemKey = parseIdempotencyKey(req);
      const scope = 'queue.walk_ins';
      const requestHash = idemKey ? idempotencyRequestHash({ scope, body }) : null;
      const timeZone = await loadClinicTimezone(tenant.clinicId);
      const now = new Date();
      const dateKey = clinicDateKey(timeZone, now);
      const counterDate = clinicDateToUtcDate(dateKey);
      const resolvedDob = body.patient
        ? parseDateOfBirth(body.patient.dateOfBirth, timeZone) ?? null
        : null;

      const manualDoctorId = body.doctorId ? normalizeId(body.doctorId) : null;
      if (manualDoctorId) await resolveDoctorForManualAssignment(tenant.clinicId, manualDoctorId);

      // Short tenant-scoped read to validate the patient/visit scope before
      // loading allocation inputs outside the write transaction.
      const preflight = await withTenant(tenant, async (tx) => {
        if (body.patientId) {
          const existing = await tx.patientProfile.findFirst({
            where: { id: normalizeId(body.patientId), clinicId: tenant.clinicId },
            select: { id: true },
          });
          if (!existing) throw notFound('Patient not found.');
        }
        const scopeIds = await resolveVisitScope(tx, tenant.clinicId, {
          departmentId: body.departmentId ? normalizeId(body.departmentId) : null,
          serviceId: body.serviceId ? normalizeId(body.serviceId) : null,
        });
        return { scopeIds };
      });
      const { scopeIds } = preflight;
      const effectivePriority = body.priority || 'NORMAL';
      const entryId = crypto.randomUUID();

      let allocationPlan = null;
      if (manualDoctorId) {
        const context = await loadManualAllocationContext(
          tenant.clinicId,
          timeZone,
          now,
          manualDoctorId,
        );
        allocationPlan = {
          decision: 'ALLOCATED',
          method: 'MANUAL',
          doctorId: manualDoctorId,
          loadScore: computeDoctorLoad(context.counts),
          explanation: buildManualAllocationExplanation({
            queueEntryId: entryId,
            doctorId: manualDoctorId,
            evaluatedAt: now,
            counts: context.counts,
            note: 'Assigned during walk-in registration.',
          }),
          overrideReason: body.overrideReason || 'Assigned during walk-in registration.',
        };
      } else {
        const auto = await computeAutoAllocation({
          clinicId: tenant.clinicId,
          timeZone,
          now,
          visitDepartmentId: scopeIds.departmentId || scopeIds.serviceDepartmentId || null,
        });
        allocationPlan = auto.chosen
          ? {
              decision: 'ALLOCATED',
              method: 'AUTO',
              doctorId: auto.chosen.doctorId,
              loadScore: auto.chosen.loadScore,
              explanation: auto.explanation,
              overrideReason: null,
            }
          : {
              decision: 'NO_ELIGIBLE_DOCTOR',
              method: 'AUTO',
              doctorId: null,
              reason: auto.explanation.reason,
              message: auto.explanation.message,
              explanation: auto.explanation,
              candidateCount: auto.candidates.length,
            };
      }
      const plannedDoctorId =
        allocationPlan.decision === 'ALLOCATED' ? allocationPlan.doctorId : null;
      const doctorNames = plannedDoctorId
        ? await loadDoctorDisplayNames(tenant.clinicId, [plannedDoctorId])
        : new Map();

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

          let patient;
          let createdPatient = false;
          if (body.patientId) {
            patient = await tx.patientProfile.findFirst({
              where: { id: normalizeId(body.patientId), clinicId: tenant.clinicId },
              select: { id: true, patientCode: true, fullName: true, phone: true },
            });
            if (!patient) throw notFound('Patient not found.');
          } else {
            const counterRows = await tx.$queryRaw`
              INSERT INTO patient_counters (clinic_id, next_value)
              VALUES (${tenant.clinicId}::uuid, 1)
              ON CONFLICT (clinic_id) DO UPDATE
                SET next_value = patient_counters.next_value + 1
              RETURNING next_value
            `;
            const sequence = Number(counterRows[0]?.next_value);
            if (!Number.isInteger(sequence) || sequence < 1) {
              throw new Error('Patient counter did not return a positive value');
            }
            const patientCode = `CLN-${String(sequence).padStart(6, '0')}`;
            patient = await tx.patientProfile.create({
              data: {
                id: crypto.randomUUID(),
                clinicId: tenant.clinicId,
                patientCode,
                fullName: body.patient.fullName,
                phone: body.patient.phone,
                dateOfBirth: resolvedDob,
                gender: body.patient.gender ?? null,
                address: body.patient.address ?? null,
                createdById: tenant.userId,
                version: 1,
              },
              select: { id: true, patientCode: true, fullName: true, phone: true },
            });
            createdPatient = true;
            await writeAuditLog(
              {
                clinicId: tenant.clinicId,
                actorUserId: tenant.userId,
                action: 'patient.created',
                entityType: 'PatientProfile',
                entityId: patient.id,
                metadata: { patientCode: patient.patientCode, source: 'walk_in' },
              },
              tx,
            );
          }

          const tokenNumber = await issueQueueToken(tx, tenant.clinicId, dateKey);
          const assignedDoctorId = allocationPlan.decision === 'ALLOCATED' ? allocationPlan.doctorId : null;
          const created = await tx.queueEntry.create({
            data: {
              id: entryId,
              clinicId: tenant.clinicId,
              counterDate,
              tokenNumber,
              patientId: patient.id,
              departmentId: scopeIds.departmentId || null,
              serviceId: scopeIds.serviceId || null,
              priority: effectivePriority,
              status: 'WAITING',
              waitingSince: now,
              assignedDoctorId,
              createdById: tenant.userId,
              version: 1,
            },
          });

          let allocation = null;
          let allocationDecision;
          if (allocationPlan.decision === 'ALLOCATED') {
            allocation = await createAllocation(tx, {
              clinicId: tenant.clinicId,
              queueEntryId: created.id,
              doctorId: allocationPlan.doctorId,
              method: allocationPlan.method,
              loadScore: allocationPlan.loadScore ?? null,
              explanation: { ...allocationPlan.explanation, queueEntryId: created.id },
              overrideReason: allocationPlan.overrideReason,
              allocatedById: allocationPlan.method === 'MANUAL' ? tenant.userId : null,
              allocatedAt: now,
            });
            allocationDecision = {
              decision: 'ALLOCATED',
              method: allocation.method,
              doctorId: allocation.doctorId,
              message:
                allocation.method === 'MANUAL'
                  ? 'A doctor was assigned manually with a recorded reason.'
                  : 'The doctor with the lowest current load and an active availability window was assigned.',
            };
          } else {
            allocationDecision = {
              decision: 'NO_ELIGIBLE_DOCTOR',
              method: 'AUTO',
              reason: allocationPlan.reason,
              message: allocationPlan.message,
              candidateCount: allocationPlan.candidateCount,
            };
          }

          await writeQueueEvent(tx, {
            clinicId: tenant.clinicId,
            queueEntryId: created.id,
            type: 'created',
            fromStatus: null,
            toStatus: 'WAITING',
            actorUserId: tenant.userId,
            metadata: {
              tokenNumber,
              priority: effectivePriority,
              assignedDoctorId,
              source: 'WALK_IN',
            },
          });
          if (allocation) {
            await writeQueueEvent(tx, {
              clinicId: tenant.clinicId,
              queueEntryId: created.id,
              type: 'allocated',
              fromStatus: null,
              toStatus: 'WAITING',
              actorUserId: tenant.userId,
              metadata: {
                doctorId: allocation.doctorId,
                method: allocation.method,
                previousDoctorId: null,
              },
            });
          } else {
            await writeQueueEvent(tx, {
              clinicId: tenant.clinicId,
              queueEntryId: created.id,
              type: 'allocation_skipped',
              fromStatus: null,
              toStatus: 'WAITING',
              actorUserId: tenant.userId,
              metadata: allocationDecision,
            });
          }

          await writeAuditLog(
            {
              clinicId: tenant.clinicId,
              actorUserId: tenant.userId,
              action: 'queue.entry_created',
              entityType: 'QueueEntry',
              entityId: created.id,
              metadata: {
                tokenNumber,
                priority: effectivePriority,
                doctorId: assignedDoctorId,
                method: allocation?.method ?? null,
                overrideReason: allocation?.method === 'MANUAL' ? body.overrideReason : null,
                source: 'WALK_IN',
              },
            },
            tx,
          );
          if (allocation?.method === 'MANUAL') {
            await writeAuditLog(
              {
                clinicId: tenant.clinicId,
                actorUserId: tenant.userId,
                action: 'queue.manually_allocated',
                entityType: 'QueueEntry',
                entityId: created.id,
                metadata: {
                  queueEntryId: created.id,
                  doctorId: allocation.doctorId,
                  previousDoctorId: null,
                  method: 'MANUAL',
                  overrideReason: body.overrideReason,
                  source: 'WALK_IN',
                },
              },
              tx,
            );
          }

          events = await enqueueQueueEntryEvent(tx, {
            clinicId: tenant.clinicId,
            type: 'queue.entry.created',
            entry: created,
            data: queueEntryEventData(created),
            occurredAt: now,
            doctorIds: [assignedDoctorId],
          });
          if (allocation) {
            events.push(
              ...(await enqueueAllocationEvent(tx, {
                clinicId: tenant.clinicId,
                allocation,
                queueEntryId: created.id,
                occurredAt: now,
                doctorIds: [allocation.doctorId],
              })),
            );
          }
          events.push(
            await enqueueDisplayStateEvent(tx, { clinicId: tenant.clinicId, timeZone, now }),
          );

          const row = await tx.queueEntry.findUnique({
            where: { id: created.id },
            include: entryInclude,
          });
          const responsePayload = {
            entry: serializeQueueEntry(row, doctorNames, now),
            patient: serializePatientSummary(patient),
            createdPatient,
            allocationDecision,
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
            'This patient already has an active queue entry in this clinic. Complete or cancel the existing entry first.',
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
      res.status(201).json(payload);
    } catch (error) {
      next(error);
    }
  },
);

/* -------------------------------------------------------------------------- */
/* Detail and timeline                                                        */
/* -------------------------------------------------------------------------- */

queueRouter.get(
  '/queue/entries/:id',
  requireAuth,
  requirePermission('queue.read'),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(paramsSchema, req.params, 'Queue entry not found.');
      const tenant = req.tenant;
      if (tenant.role === 'DOCTOR') requireDoctorId(tenant);
      const result = await withTenant(tenant, async (tx) => {
        const row = await tx.queueEntry.findFirst({
          where: { id: params.id, clinicId: tenant.clinicId },
          include: entryInclude,
        });
        if (!row) return null;
        const [events, allocations] = await Promise.all([
          tx.queueEvent.findMany({
            where: { clinicId: tenant.clinicId, queueEntryId: row.id },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            select: {
              id: true,
              type: true,
              fromStatus: true,
              toStatus: true,
              actorUserId: true,
              metadata: true,
              createdAt: true,
            },
          }),
          tx.doctorAllocation.findMany({
            where: { clinicId: tenant.clinicId, queueEntryId: row.id },
            orderBy: [{ allocatedAt: 'desc' }, { id: 'asc' }],
            select: {
              id: true,
              doctorId: true,
              method: true,
              loadScore: true,
              overrideReason: true,
              allocatedById: true,
              allocatedAt: true,
              releasedAt: true,
              explanation: true,
            },
          }),
        ]);
        return { row, events, allocations };
      });
      if (!result) throw notFound('Queue entry not found.');
      const now = new Date();
      const entry = await serializeRow(tenant.clinicId, result.row, now);
      res.json({
        entry,
        events: result.events.map((event) => ({
          id: event.id,
          type: event.type,
          fromStatus: event.fromStatus ?? null,
          toStatus: event.toStatus ?? null,
          actorUserId: event.actorUserId ?? null,
          metadata: event.metadata ?? null,
          createdAt: event.createdAt.toISOString(),
        })),
        allocations: result.allocations.map((allocation) => ({
          ...serializeAllocation(allocation),
          releasedAt: iso(allocation.releasedAt),
        })),
        generatedAt: now.toISOString(),
      });
    } catch (error) {
      next(error);
    }
  },
);

/* -------------------------------------------------------------------------- */
/* Transitions                                                                */
/* -------------------------------------------------------------------------- */

async function loadEntryAfterMutation(tx, clinicId, id) {
  return tx.queueEntry.findUnique({ where: { id, clinicId }, include: entryInclude });
}

async function selfClaimForDoctor(tx, {
  tenant,
  row,
  now,
  source,
  events,
}) {
  const doctorId = requireDoctorId(tenant);
  const allocation = await createAllocation(tx, {
    clinicId: tenant.clinicId,
    queueEntryId: row.id,
    doctorId,
    method: 'AUTO',
    loadScore: null,
    explanation: buildAutoAllocationExplanation({
      queueEntryId: row.id,
      evaluatedAt: now,
      candidates: [],
      chosenDoctorId: doctorId,
      note: `Doctor self-assigned an unassigned entry when ${source}.`,
    }),
    allocatedById: tenant.userId,
    allocatedAt: now,
  });
  await writeQueueEvent(tx, {
    clinicId: tenant.clinicId,
    queueEntryId: row.id,
    type: 'allocated',
    fromStatus: row.status,
    toStatus: row.status,
    actorUserId: tenant.userId,
    metadata: {
      doctorId,
      method: 'AUTO',
      previousDoctorId: null,
      source: 'DOCTOR_SELF_CLAIM',
    },
  });
  events.push(
    ...(await enqueueAllocationEvent(tx, {
      clinicId: tenant.clinicId,
      allocation,
      queueEntryId: row.id,
      occurredAt: now,
      doctorIds: [doctorId],
    })),
  );
  return allocation;
}

queueRouter.post(
  '/queue/entries/:id/call',
  requireAuth,
  requirePermission('queue.call'),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(paramsSchema, req.params, 'Queue entry not found.');
      const body = parseWithSchema(actionBodySchema, req.body ?? {}, 'Check the call request.');
      const tenant = req.tenant;
      const isDoctor = tenant.role === 'DOCTOR';
      if (isDoctor) requireDoctorId(tenant);
      const timeZone = await loadClinicTimezone(tenant.clinicId);
      const now = new Date();
      let events = [];
      let updatedRow = null;

      await withTenant(tenant, async (tx) => {
        const row = await lockQueueEntry(tx, tenant.clinicId, params.id);
        if (!row) throw notFound('Queue entry not found.');
        assertExpectedVersion(row, body.expectedVersion);
        assertQueueAction('call', row);

        let assignedDoctorId = row.assignedDoctorId ?? null;
        let selfClaimed = false;
        if (isDoctor) {
          const own = requireDoctorId(tenant);
          if (!assignedDoctorId) {
            assignedDoctorId = own;
            selfClaimed = true;
          } else if (assignedDoctorId !== own) {
            throw forbidden('FORBIDDEN', 'This queue entry is assigned to another doctor.');
          }
        }

        const changed = await tx.queueEntry.updateMany({
          where: { id: row.id, clinicId: tenant.clinicId, version: row.version },
          data: {
            status: 'CALLED',
            calledAt: now,
            assignedDoctorId,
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
          ...row,
          status: 'CALLED',
          calledAt: now,
          assignedDoctorId,
          version: row.version + 1,
        };

        if (selfClaimed) {
          await selfClaimForDoctor(tx, {
            tenant,
            row: { ...row, status: 'CALLED' },
            now,
            source: 'calling',
            events,
          });
        }

        await writeQueueEvent(tx, {
          clinicId: tenant.clinicId,
          queueEntryId: row.id,
          type: 'called',
          fromStatus: 'WAITING',
          toStatus: 'CALLED',
          actorUserId: tenant.userId,
          metadata: {
            tokenNumber: row.tokenNumber,
            doctorId: assignedDoctorId,
            selfAssigned: selfClaimed,
          },
        });
        await writeAuditLog(
          {
            clinicId: tenant.clinicId,
            actorUserId: tenant.userId,
            action: 'queue.entry_called',
            entityType: 'QueueEntry',
            entityId: row.id,
            metadata: {
              tokenNumber: row.tokenNumber,
              doctorId: assignedDoctorId,
            },
          },
          tx,
        );

        events.push(
          ...(await enqueueQueueEntryEvent(tx, {
            clinicId: tenant.clinicId,
            type: 'queue.entry.called',
            entry: updated,
            data: {
              tokenNumber: updated.tokenNumber,
              status: 'CALLED',
              doctorId: assignedDoctorId ?? null,
            },
            occurredAt: now,
            doctorIds: [assignedDoctorId],
          })),
          await enqueueDisplayStateEvent(tx, { clinicId: tenant.clinicId, timeZone, now }),
        );
        updatedRow = await loadEntryAfterMutation(tx, tenant.clinicId, row.id);
      });

      await publishRealtimeEvents(events);
      res.json({ entry: await serializeRow(tenant.clinicId, updatedRow, now) });
    } catch (error) {
      next(error);
    }
  },
);

queueRouter.post(
  '/queue/entries/:id/start',
  requireAuth,
  requirePermission('queue.start'),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(paramsSchema, req.params, 'Queue entry not found.');
      const body = parseWithSchema(actionBodySchema, req.body ?? {}, 'Check the start request.');
      const tenant = req.tenant;
      const isDoctor = tenant.role === 'DOCTOR';
      if (isDoctor) requireDoctorId(tenant);
      const timeZone = await loadClinicTimezone(tenant.clinicId);
      const now = new Date();
      let events = [];
      let updatedRow = null;
      let consultationRow = null;

      await withTenant(tenant, async (tx) => {
        const row = await lockQueueEntry(tx, tenant.clinicId, params.id);
        if (!row) throw notFound('Queue entry not found.');
        assertExpectedVersion(row, body.expectedVersion);
        assertQueueAction('start', row);

        let assignedDoctorId = row.assignedDoctorId ?? null;
        let selfClaimed = false;
        if (isDoctor) {
          const own = requireDoctorId(tenant);
          if (!assignedDoctorId) {
            assignedDoctorId = own;
            selfClaimed = true;
          } else if (assignedDoctorId !== own) {
            throw forbidden('FORBIDDEN', 'This queue entry is assigned to another doctor.');
          }
        }

        const changed = await tx.queueEntry.updateMany({
          where: { id: row.id, clinicId: tenant.clinicId, version: row.version },
          data: {
            status: 'IN_CONSULTATION',
            startedAt: now,
            assignedDoctorId,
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
          ...row,
          status: 'IN_CONSULTATION',
          startedAt: now,
          assignedDoctorId,
          version: row.version + 1,
        };

        if (selfClaimed) {
          await selfClaimForDoctor(tx, {
            tenant,
            row: { ...row, status: 'IN_CONSULTATION' },
            now,
            source: 'starting the consultation',
            events,
          });
        }

        await writeQueueEvent(tx, {
          clinicId: tenant.clinicId,
          queueEntryId: row.id,
          type: 'started',
          fromStatus: 'CALLED',
          toStatus: 'IN_CONSULTATION',
          actorUserId: tenant.userId,
          metadata: {
            tokenNumber: row.tokenNumber,
            doctorId: assignedDoctorId,
            selfAssigned: selfClaimed,
          },
        });
        await writeAuditLog(
          {
            clinicId: tenant.clinicId,
            actorUserId: tenant.userId,
            action: 'queue.consultation_started',
            entityType: 'QueueEntry',
            entityId: row.id,
            metadata: {
              tokenNumber: row.tokenNumber,
              doctorId: assignedDoctorId,
            },
          },
          tx,
        );

        events.push(
          ...(await enqueueQueueEntryEvent(tx, {
            clinicId: tenant.clinicId,
            type: 'queue.entry.updated',
            entry: updated,
            data: queueEntryEventData(updated),
            occurredAt: now,
            doctorIds: [assignedDoctorId],
          })),
        );
        if (isDoctor) {
          consultationRow = await startConsultationForQueueEntry(tx, {
            tenant,
            queueRow: { ...updated, appointmentId: row.appointmentId ?? null },
            now,
            events,
          });
        }
        events.push(
          await enqueueDisplayStateEvent(tx, { clinicId: tenant.clinicId, timeZone, now }),
        );
        updatedRow = await loadEntryAfterMutation(tx, tenant.clinicId, row.id);
      });

      await publishRealtimeEvents(events);
      res.json({
        entry: await serializeRow(tenant.clinicId, updatedRow, now),
        consultation: consultationRow
          ? await serializeConsultationRow(tenant.clinicId, consultationRow)
          : null,
      });
    } catch (error) {
      next(error);
    }
  },
);

queueRouter.post(
  '/queue/entries/:id/complete',
  requireAuth,
  requirePermission('queue.complete'),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(paramsSchema, req.params, 'Queue entry not found.');
      const body = parseWithSchema(actionBodySchema, req.body ?? {}, 'Check the complete request.');
      const tenant = req.tenant;
      if (tenant.role === 'DOCTOR') requireDoctorId(tenant);
      if (tenant.role === 'CLINIC_ADMIN') {
        const activeConsultation = await prisma.consultation.findFirst({
          where: {
            clinicId: tenant.clinicId,
            queueEntryId: params.id,
            status: 'IN_PROGRESS',
          },
          select: { id: true },
        });
        if (activeConsultation) {
          throw conflict(
            'CONSULTATION_IN_PROGRESS',
            'A doctor must complete the active consultation before this queue entry can be completed.',
          );
        }
      }
      const timeZone = await loadClinicTimezone(tenant.clinicId);
      const now = new Date();
      let events = [];
      let updatedRow = null;
      let consultationRow = null;

      await withTenant(tenant, async (tx) => {
        const row = await lockQueueEntry(tx, tenant.clinicId, params.id);
        if (!row) throw notFound('Queue entry not found.');
        assertExpectedVersion(row, body.expectedVersion);
        assertQueueAction('complete', row);

        const changed = await tx.queueEntry.updateMany({
          where: { id: row.id, clinicId: tenant.clinicId, version: row.version },
          data: {
            status: 'COMPLETED',
            completedAt: now,
            endedAt: now,
            version: { increment: 1 },
          },
        });
        if (changed.count !== 1) {
          throw conflict(
            'VERSION_CONFLICT',
            'This queue entry was updated by someone else. Refresh and try again.',
          );
        }
        await releaseActiveAllocations(tx, tenant.clinicId, row.id, now);

        const updated = {
          ...row,
          status: 'COMPLETED',
          completedAt: now,
          endedAt: now,
          version: row.version + 1,
        };
        await writeQueueEvent(tx, {
          clinicId: tenant.clinicId,
          queueEntryId: row.id,
          type: 'completed',
          fromStatus: 'IN_CONSULTATION',
          toStatus: 'COMPLETED',
          actorUserId: tenant.userId,
          metadata: { tokenNumber: row.tokenNumber, doctorId: row.assignedDoctorId ?? null },
        });
        await writeAuditLog(
          {
            clinicId: tenant.clinicId,
            actorUserId: tenant.userId,
            action: 'queue.entry_completed',
            entityType: 'QueueEntry',
            entityId: row.id,
            metadata: {
              tokenNumber: row.tokenNumber,
              doctorId: row.assignedDoctorId ?? null,
            },
          },
          tx,
        );
        events = await enqueueQueueEntryEvent(tx, {
          clinicId: tenant.clinicId,
          type: 'queue.entry.completed',
          entry: updated,
          data: { status: 'COMPLETED', tokenNumber: row.tokenNumber },
          occurredAt: now,
          doctorIds: [row.assignedDoctorId],
        });
        if (tenant.role !== 'CLINIC_ADMIN') {
          consultationRow = await completeLinkedConsultationForQueue(tx, {
            tenant,
            queueEntryId: row.id,
            now,
            events,
          });
        }
        if (row.appointmentId) {
          const appointment = await tx.appointment.findFirst({
            where: { id: row.appointmentId, clinicId: tenant.clinicId },
            select: {
              id: true,
              doctorId: true,
              scheduledStart: true,
              scheduledEnd: true,
              status: true,
              version: true,
            },
          });
          if (
            appointment &&
            ['CHECKED_IN', 'IN_CONSULTATION'].includes(appointment.status)
          ) {
            await transitionAppointmentStatus(tx, {
              tenant,
              appointment,
              nextStatus: 'COMPLETED',
              now,
              events,
            });
          }
        }
        events.push(
          await enqueueDisplayStateEvent(tx, { clinicId: tenant.clinicId, timeZone, now }),
        );
        updatedRow = await loadEntryAfterMutation(tx, tenant.clinicId, row.id);
      });

      await publishRealtimeEvents(events);
      res.json({
        entry: await serializeRow(tenant.clinicId, updatedRow, now),
        consultation: consultationRow
          ? await serializeConsultationRow(tenant.clinicId, consultationRow)
          : null,
      });
    } catch (error) {
      next(error);
    }
  },
);

queueRouter.post(
  '/queue/entries/:id/skip',
  requireAuth,
  requirePermission('queue.manage'),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(paramsSchema, req.params, 'Queue entry not found.');
      const body = parseWithSchema(skipBodySchema, req.body ?? {}, 'Check the skip request.');
      const tenant = req.tenant;
      const timeZone = await loadClinicTimezone(tenant.clinicId);
      const now = new Date();
      let events = [];
      let updatedRow = null;

      await withTenant(tenant, async (tx) => {
        const row = await lockQueueEntry(tx, tenant.clinicId, params.id);
        if (!row) throw notFound('Queue entry not found.');
        assertExpectedVersion(row, body.expectedVersion);
        assertQueueAction('skip', row);

        const changed = await tx.queueEntry.updateMany({
          where: { id: row.id, clinicId: tenant.clinicId, version: row.version },
          data: {
            status: 'SKIPPED',
            skippedAt: now,
            version: { increment: 1 },
          },
        });
        if (changed.count !== 1) {
          throw conflict(
            'VERSION_CONFLICT',
            'This queue entry was updated by someone else. Refresh and try again.',
          );
        }
        await releaseActiveAllocations(tx, tenant.clinicId, row.id, now);

        const updated = {
          ...row,
          status: 'SKIPPED',
          skippedAt: now,
          version: row.version + 1,
        };
        await writeQueueEvent(tx, {
          clinicId: tenant.clinicId,
          queueEntryId: row.id,
          type: 'skipped',
          fromStatus: row.status,
          toStatus: 'SKIPPED',
          actorUserId: tenant.userId,
          metadata: { reasonCode: body.reasonCode, tokenNumber: row.tokenNumber },
        });
        await writeAuditLog(
          {
            clinicId: tenant.clinicId,
            actorUserId: tenant.userId,
            action: 'queue.entry_skipped',
            entityType: 'QueueEntry',
            entityId: row.id,
            metadata: {
              fromStatus: row.status,
              reasonCode: body.reasonCode,
              tokenNumber: row.tokenNumber,
            },
          },
          tx,
        );
        events = await enqueueQueueEntryEvent(tx, {
          clinicId: tenant.clinicId,
          type: 'queue.entry.skipped',
          entry: updated,
          data: {
            status: 'SKIPPED',
            tokenNumber: row.tokenNumber,
            reentryOfId: row.reentryOfId ?? null,
          },
          occurredAt: now,
          doctorIds: [row.assignedDoctorId],
        });
        events.push(
          await enqueueDisplayStateEvent(tx, { clinicId: tenant.clinicId, timeZone, now }),
        );
        updatedRow = await loadEntryAfterMutation(tx, tenant.clinicId, row.id);
      });

      await publishRealtimeEvents(events);
      res.json({ entry: await serializeRow(tenant.clinicId, updatedRow, now) });
    } catch (error) {
      next(error);
    }
  },
);

queueRouter.post(
  '/queue/entries/:id/cancel',
  requireAuth,
  requirePermission('queue.manage'),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(paramsSchema, req.params, 'Queue entry not found.');
      const body = parseWithSchema(cancelBodySchema, req.body ?? {}, 'Check the cancellation details.');
      const tenant = req.tenant;
      const timeZone = await loadClinicTimezone(tenant.clinicId);
      const now = new Date();
      let events = [];
      let updatedRow = null;

      await withTenant(tenant, async (tx) => {
        const row = await lockQueueEntry(tx, tenant.clinicId, params.id);
        if (!row) throw notFound('Queue entry not found.');
        assertExpectedVersion(row, body.expectedVersion);
        assertQueueAction('cancel', row);

        const changed = await tx.queueEntry.updateMany({
          where: { id: row.id, clinicId: tenant.clinicId, version: row.version },
          data: {
            status: 'CANCELLED',
            cancelledAt: now,
            cancelReason: body.cancelReason,
            version: { increment: 1 },
          },
        });
        if (changed.count !== 1) {
          throw conflict(
            'VERSION_CONFLICT',
            'This queue entry was updated by someone else. Refresh and try again.',
          );
        }
        await releaseActiveAllocations(tx, tenant.clinicId, row.id, now);

        const updated = {
          ...row,
          status: 'CANCELLED',
          cancelledAt: now,
          cancelReason: body.cancelReason,
          version: row.version + 1,
        };
        await writeQueueEvent(tx, {
          clinicId: tenant.clinicId,
          queueEntryId: row.id,
          type: 'cancelled',
          fromStatus: row.status,
          toStatus: 'CANCELLED',
          actorUserId: tenant.userId,
          metadata: { tokenNumber: row.tokenNumber },
        });
        await writeAuditLog(
          {
            clinicId: tenant.clinicId,
            actorUserId: tenant.userId,
            action: 'queue.entry_cancelled',
            entityType: 'QueueEntry',
            entityId: row.id,
            metadata: { fromStatus: row.status, tokenNumber: row.tokenNumber },
          },
          tx,
        );
        events = await enqueueQueueEntryEvent(tx, {
          clinicId: tenant.clinicId,
          type: 'queue.entry.updated',
          entry: updated,
          data: queueEntryEventData(updated, { status: 'CANCELLED' }),
          occurredAt: now,
          doctorIds: [row.assignedDoctorId],
        });
        events.push(
          await enqueueDisplayStateEvent(tx, { clinicId: tenant.clinicId, timeZone, now }),
        );
        updatedRow = await loadEntryAfterMutation(tx, tenant.clinicId, row.id);
      });

      await publishRealtimeEvents(events);
      res.json({ entry: await serializeRow(tenant.clinicId, updatedRow, now) });
    } catch (error) {
      next(error);
    }
  },
);

/* -------------------------------------------------------------------------- */
/* Priority and manual allocation                                             */
/* -------------------------------------------------------------------------- */

queueRouter.patch(
  '/queue/entries/:id/priority',
  requireAuth,
  requirePermission('queue.priority'),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(paramsSchema, req.params, 'Queue entry not found.');
      const body = parseWithSchema(priorityBodySchema, req.body ?? {}, 'Check the priority change.');
      const tenant = req.tenant;
      if (tenant.role === 'DOCTOR') requireDoctorId(tenant);
      const timeZone = await loadClinicTimezone(tenant.clinicId);
      const now = new Date();
      let events = [];
      let updatedRow = null;

      await withTenant(tenant, async (tx) => {
        const row = await lockQueueEntry(tx, tenant.clinicId, params.id);
        if (!row) throw notFound('Queue entry not found.');
        assertExpectedVersion(row, body.expectedVersion);
        if (!canChangePriority(row.status)) {
          throw conflict(
            'INVALID_STATUS_TRANSITION',
            `A queue entry that is ${STATUS_LABELS[row.status] || row.status.toLowerCase()} cannot change priority.`,
          );
        }
        if (row.priority === body.priority) {
          throw unprocessable('PRIORITY_UNCHANGED', 'This queue entry already has that priority.');
        }
        if (tenant.role === 'DOCTOR' && !row.assignedDoctorId) {
          throw unprocessable(
            'UNASSIGNED_ENTRY',
            'Unassigned queue entries must be allocated to a doctor before their priority is changed.',
          );
        }

        const changed = await tx.queueEntry.updateMany({
          where: { id: row.id, clinicId: tenant.clinicId, version: row.version },
          data: { priority: body.priority, version: { increment: 1 } },
        });
        if (changed.count !== 1) {
          throw conflict(
            'VERSION_CONFLICT',
            'This queue entry was updated by someone else. Refresh and try again.',
          );
        }
        const updated = { ...row, priority: body.priority, version: row.version + 1 };
        await writeQueueEvent(tx, {
          clinicId: tenant.clinicId,
          queueEntryId: row.id,
          type: 'priority_changed',
          fromStatus: row.status,
          toStatus: row.status,
          actorUserId: tenant.userId,
          metadata: {
            fromPriority: row.priority,
            toPriority: body.priority,
            reason: body.reason,
            tokenNumber: row.tokenNumber,
          },
        });
        await writeAuditLog(
          {
            clinicId: tenant.clinicId,
            actorUserId: tenant.userId,
            action: 'queue.priority_changed',
            entityType: 'QueueEntry',
            entityId: row.id,
            metadata: {
              fromPriority: row.priority,
              toPriority: body.priority,
              reason: body.reason,
              tokenNumber: row.tokenNumber,
            },
          },
          tx,
        );
        events = await enqueueQueueEntryEvent(tx, {
          clinicId: tenant.clinicId,
          type: 'queue.entry.updated',
          entry: updated,
          data: queueEntryEventData(updated),
          occurredAt: now,
          doctorIds: [row.assignedDoctorId],
        });
        events.push(
          await enqueueDisplayStateEvent(tx, { clinicId: tenant.clinicId, timeZone, now }),
        );
        updatedRow = await loadEntryAfterMutation(tx, tenant.clinicId, row.id);
      });

      await publishRealtimeEvents(events);
      res.json({ entry: await serializeRow(tenant.clinicId, updatedRow, now) });
    } catch (error) {
      next(error);
    }
  },
);

queueRouter.post(
  '/queue/entries/:id/allocate',
  requireAuth,
  requirePermission('queue.allocate'),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(paramsSchema, req.params, 'Queue entry not found.');
      const body = parseWithSchema(allocateBodySchema, req.body ?? {}, 'Check the allocation details.');
      const tenant = req.tenant;
      const targetDoctorId = normalizeId(body.doctorId);
      if (tenant.role === 'DOCTOR') {
        const own = requireDoctorId(tenant);
        if (targetDoctorId !== own) {
          throw forbidden('FORBIDDEN', 'Doctors can only allocate a queue entry to themselves.');
        }
      }
      await resolveDoctorForManualAssignment(tenant.clinicId, targetDoctorId);
      const timeZone = await loadClinicTimezone(tenant.clinicId);
      const now = new Date();
      const context = await loadManualAllocationContext(
        tenant.clinicId,
        timeZone,
        now,
        targetDoctorId,
      );
      let events = [];
      let updatedRow = null;

      await withTenant(tenant, async (tx) => {
        const row = await lockQueueEntry(tx, tenant.clinicId, params.id);
        if (!row) throw notFound('Queue entry not found.');
        assertExpectedVersion(row, body.expectedVersion);
        assertAllocatable(row);
        if (tenant.role === 'DOCTOR' && row.assignedDoctorId && row.assignedDoctorId !== targetDoctorId) {
          throw forbidden('FORBIDDEN', 'This queue entry is assigned to another doctor.');
        }

        const releaseResult = await tx.doctorAllocation.updateMany({
          where: { clinicId: tenant.clinicId, queueEntryId: row.id, releasedAt: null },
          data: { releasedAt: now },
        });

        const changed = await tx.queueEntry.updateMany({
          where: { id: row.id, clinicId: tenant.clinicId, version: row.version },
          data: { assignedDoctorId: targetDoctorId, version: { increment: 1 } },
        });
        if (changed.count !== 1) {
          throw conflict(
            'VERSION_CONFLICT',
            'This queue entry was updated by someone else. Refresh and try again.',
          );
        }

        const explanation = buildManualAllocationExplanation({
          queueEntryId: row.id,
          doctorId: targetDoctorId,
          previousDoctorId: row.assignedDoctorId ?? null,
          evaluatedAt: now,
          counts: context.counts,
          note: 'Manual allocation override with a recorded reason.',
        });
        const allocation = await createAllocation(tx, {
          clinicId: tenant.clinicId,
          queueEntryId: row.id,
          doctorId: targetDoctorId,
          method: 'MANUAL',
          loadScore: explanation.doctorLoad.loadScore,
          explanation,
          overrideReason: body.overrideReason,
          allocatedById: tenant.userId,
          allocatedAt: now,
        });

        const updated = {
          ...row,
          assignedDoctorId: targetDoctorId,
          version: row.version + 1,
        };
        await writeQueueEvent(tx, {
          clinicId: tenant.clinicId,
          queueEntryId: row.id,
          type: 'allocated',
          fromStatus: row.status,
          toStatus: row.status,
          actorUserId: tenant.userId,
          metadata: {
            doctorId: targetDoctorId,
            previousDoctorId: row.assignedDoctorId ?? null,
            method: 'MANUAL',
            releasedAllocationCount: releaseResult.count,
          },
        });
        await writeAuditLog(
          {
            clinicId: tenant.clinicId,
            actorUserId: tenant.userId,
            action: 'queue.manually_allocated',
            entityType: 'QueueEntry',
            entityId: row.id,
            metadata: {
              queueEntryId: row.id,
              doctorId: targetDoctorId,
              previousDoctorId: row.assignedDoctorId ?? null,
              method: 'MANUAL',
              overrideReason: body.overrideReason,
            },
          },
          tx,
        );

        const doctorIds = [row.assignedDoctorId, targetDoctorId].filter(Boolean);
        events = await enqueueQueueEntryEvent(tx, {
          clinicId: tenant.clinicId,
          type: 'queue.entry.updated',
          entry: updated,
          data: queueEntryEventData(updated),
          occurredAt: now,
          doctorIds,
        });
        events.push(
          ...(await enqueueAllocationEvent(tx, {
            clinicId: tenant.clinicId,
            allocation,
            queueEntryId: row.id,
            occurredAt: now,
            doctorIds,
          })),
          await enqueueDisplayStateEvent(tx, { clinicId: tenant.clinicId, timeZone, now }),
        );
        updatedRow = await loadEntryAfterMutation(tx, tenant.clinicId, row.id);
      });

      await publishRealtimeEvents(events);
      res.json({ entry: await serializeRow(tenant.clinicId, updatedRow, now) });
    } catch (error) {
      next(error);
    }
  },
);

/* -------------------------------------------------------------------------- */
/* Re-entry after skip                                                        */
/* -------------------------------------------------------------------------- */

queueRouter.post(
  '/queue/entries/:id/reenter',
  requireAuth,
  requirePermission('queue.manage'),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(paramsSchema, req.params, 'Queue entry not found.');
      const body = parseWithSchema(actionBodySchema, req.body ?? {}, 'Check the re-entry request.');
      const tenant = req.tenant;
      const timeZone = await loadClinicTimezone(tenant.clinicId);
      const now = new Date();
      const dateKey = clinicDateKey(timeZone, now);
      const counterDate = clinicDateToUtcDate(dateKey);
      let events = [];
      let payload = null;
      const entryId = crypto.randomUUID();

      // Preflight read outside the write transaction so doctor preservation and
      // automatic allocation inputs can use the service client safely.
      const preflight = await withTenant(tenant, async (tx) => {
        const predecessorRow = await tx.queueEntry.findFirst({
          where: { id: params.id, clinicId: tenant.clinicId },
          select: {
            id: true,
            counterDate: true,
            status: true,
            departmentId: true,
            serviceId: true,
            assignedDoctorId: true,
          },
        });
        if (!predecessorRow) throw notFound('Queue entry not found.');
        if (predecessorRow.status !== 'SKIPPED') {
          throw conflict(
            'INVALID_STATUS_TRANSITION',
            'Only a skipped queue entry can be re-entered.',
          );
        }
        if (dateKeyFromDbDate(predecessorRow.counterDate) !== dateKey) {
          throw unprocessable(
            'REENTRY_DAY_CLOSED',
            'A skipped queue entry can only be re-entered on the same clinic day.',
          );
        }
        const scope = await resolveVisitScope(tx, tenant.clinicId, {
          departmentId: predecessorRow.departmentId,
          serviceId: predecessorRow.serviceId,
        });
        return {
          predecessorRow,
          visitDepartmentId: scope.departmentId || scope.serviceDepartmentId || null,
        };
      });
      const { predecessorRow, visitDepartmentId } = preflight;

      const activeDoctors = await listAllocationDoctors(tenant.clinicId);
      const activeDoctorIds = new Set(activeDoctors.map((doctor) => doctor.doctorId));
      let preservedDoctorId = null;
      let allocationPlan = null;
      if (
        predecessorRow.assignedDoctorId &&
        activeDoctorIds.has(predecessorRow.assignedDoctorId)
      ) {
        preservedDoctorId = predecessorRow.assignedDoctorId;
        allocationPlan = {
          decision: 'ALLOCATED',
          method: 'AUTO',
          doctorId: preservedDoctorId,
          loadScore: null,
          explanation: buildAutoAllocationExplanation({
            queueEntryId: entryId,
            evaluatedAt: now,
            candidates: [],
            chosenDoctorId: preservedDoctorId,
            note: 'Previous doctor preserved on re-entry.',
          }),
        };
      } else {
        const auto = await computeAutoAllocation({
          clinicId: tenant.clinicId,
          timeZone,
          now,
          visitDepartmentId,
        });
        allocationPlan = auto.chosen
          ? {
              decision: 'ALLOCATED',
              method: 'AUTO',
              doctorId: auto.chosen.doctorId,
              loadScore: auto.chosen.loadScore,
              explanation: auto.explanation,
            }
          : {
              decision: 'NO_ELIGIBLE_DOCTOR',
              method: 'AUTO',
              doctorId: null,
              reason: auto.explanation.reason,
              message: auto.explanation.message,
              explanation: auto.explanation,
              candidateCount: auto.candidates.length,
            };
      }
      const plannedDoctorId =
        allocationPlan.decision === 'ALLOCATED' ? allocationPlan.doctorId : null;
      const doctorNames = plannedDoctorId
        ? await loadDoctorDisplayNames(tenant.clinicId, [plannedDoctorId])
        : new Map();

      await withTenant(tenant, async (tx) => {
        const predecessor = await lockQueueEntry(tx, tenant.clinicId, params.id);
        if (!predecessor) throw notFound('Queue entry not found.');
        assertExpectedVersion(predecessor, body.expectedVersion);
        if (predecessor.status !== 'SKIPPED') {
          throw conflict(
            'INVALID_STATUS_TRANSITION',
            'Only a skipped queue entry can be re-entered.',
          );
        }
        const predecessorDateKey = dateKeyFromDbDate(predecessor.counterDate);
        if (predecessorDateKey !== dateKey) {
          throw unprocessable(
            'REENTRY_DAY_CLOSED',
            'A skipped queue entry can only be re-entered on the same clinic day.',
          );
        }

        const existingReentry = await tx.queueEntry.findFirst({
          where: {
            clinicId: tenant.clinicId,
            reentryOfId: predecessor.id,
          },
          select: { id: true },
        });
        if (existingReentry) {
          throw conflict(
            'REENTRY_ALREADY_CREATED',
            'This skipped entry has already been re-entered.',
          );
        }

        // Walk the re-entry chain to enforce the same-day chain limit.
        let chainDepth = 0;
        let cursor = predecessor;
        const seen = new Set([predecessor.id]);
        while (cursor.reentryOfId && chainDepth < 10) {
          if (seen.has(cursor.reentryOfId)) break;
          seen.add(cursor.reentryOfId);
          const parent = await tx.$queryRaw`
            SELECT id, reentry_of_id, counter_date
            FROM queue_entries
            WHERE id = ${cursor.reentryOfId}::uuid AND clinic_id = ${tenant.clinicId}::uuid
            LIMIT 1
          `;
          if (!parent[0]) break;
          if (dateKeyFromDbDate(parent[0].counter_date) !== dateKey) break;
          chainDepth += 1;
          cursor = {
            id: parent[0].id,
            reentryOfId: parent[0].reentry_of_id ?? null,
            counterDate: parent[0].counter_date,
          };
        }
        if (reentryLimitReached(chainDepth)) {
          throw unprocessable(
            'REENTRY_LIMIT_REACHED',
            'This patient has reached the same-day re-entry limit for this queue chain.',
          );
        }

        const carriedWaitSeconds = reentryCarriedWaitSeconds(predecessor, now);
        const tokenNumber = await issueQueueToken(tx, tenant.clinicId, dateKey);
        const assignedDoctorId = allocationPlan.decision === 'ALLOCATED' ? allocationPlan.doctorId : null;
        const created = await tx.queueEntry.create({
          data: {
            id: entryId,
            clinicId: tenant.clinicId,
            counterDate,
            tokenNumber,
            patientId: predecessor.patientId,
            appointmentId: predecessor.appointmentId,
            departmentId: predecessor.departmentId,
            serviceId: predecessor.serviceId,
            priority: predecessor.priority,
            status: 'WAITING',
            waitingSince: now,
            carriedWaitSeconds,
            reentryOfId: predecessor.id,
            assignedDoctorId,
            createdById: tenant.userId,
            version: 1,
          },
        });

        let allocation = null;
        let allocationDecision;
        if (allocationPlan.decision === 'ALLOCATED') {
          allocation = await createAllocation(tx, {
            clinicId: tenant.clinicId,
            queueEntryId: created.id,
            doctorId: allocationPlan.doctorId,
            method: 'AUTO',
            loadScore: allocationPlan.loadScore ?? null,
            explanation: { ...allocationPlan.explanation, queueEntryId: created.id },
            overrideReason: null,
            allocatedById: null,
            allocatedAt: now,
          });
          allocationDecision = {
            decision: 'ALLOCATED',
            method: 'AUTO',
            doctorId: allocation.doctorId,
            message: preservedDoctorId
              ? 'The previous doctor was preserved for the re-entry.'
              : 'The doctor with the lowest current load and an active availability window was assigned.',
          };
        } else {
          allocationDecision = {
            decision: 'NO_ELIGIBLE_DOCTOR',
            method: 'AUTO',
            reason: allocationPlan.reason,
            message: allocationPlan.message,
            candidateCount: allocationPlan.candidateCount,
          };
        }

        await writeQueueEvent(tx, {
          clinicId: tenant.clinicId,
          queueEntryId: created.id,
          type: 'reentered',
          fromStatus: null,
          toStatus: 'WAITING',
          actorUserId: tenant.userId,
          metadata: {
            reentryOfId: predecessor.id,
            tokenNumber,
            carriedWaitSeconds,
            priority: predecessor.priority,
            assignedDoctorId,
          },
        });
        await writeQueueEvent(tx, {
          clinicId: tenant.clinicId,
          queueEntryId: predecessor.id,
          type: 'reentry_linked',
          fromStatus: 'SKIPPED',
          toStatus: 'SKIPPED',
          actorUserId: tenant.userId,
          metadata: { reentryEntryId: created.id },
        });
        if (allocation) {
          await writeQueueEvent(tx, {
            clinicId: tenant.clinicId,
            queueEntryId: created.id,
            type: 'allocated',
            fromStatus: null,
            toStatus: 'WAITING',
            actorUserId: tenant.userId,
            metadata: {
              doctorId: allocation.doctorId,
              method: 'AUTO',
              previousDoctorId: null,
              preservedDoctor: Boolean(preservedDoctorId),
            },
          });
        } else {
          await writeQueueEvent(tx, {
            clinicId: tenant.clinicId,
            queueEntryId: created.id,
            type: 'allocation_skipped',
            fromStatus: null,
            toStatus: 'WAITING',
            actorUserId: tenant.userId,
            metadata: allocationDecision,
          });
        }
        await writeAuditLog(
          {
            clinicId: tenant.clinicId,
            actorUserId: tenant.userId,
            action: 'queue.entry_reentered',
            entityType: 'QueueEntry',
            entityId: created.id,
            metadata: {
              reentryOfId: predecessor.id,
              tokenNumber,
              carriedWaitSeconds,
              chainDepth: chainDepth + 1,
              doctorId: assignedDoctorId,
            },
          },
          tx,
        );

        events = await enqueueQueueEntryEvent(tx, {
          clinicId: tenant.clinicId,
          type: 'queue.entry.reentered',
          entry: created,
          data: {
            status: 'WAITING',
            tokenNumber,
            reentryOfId: predecessor.id,
          },
          occurredAt: now,
          doctorIds: [assignedDoctorId],
        });
        if (allocation) {
          events.push(
            ...(await enqueueAllocationEvent(tx, {
              clinicId: tenant.clinicId,
              allocation,
              queueEntryId: created.id,
              occurredAt: now,
              doctorIds: [allocation.doctorId],
            })),
          );
        }
        events.push(
          await enqueueDisplayStateEvent(tx, { clinicId: tenant.clinicId, timeZone, now }),
        );

        const row = await tx.queueEntry.findUnique({
          where: { id: created.id },
          include: entryInclude,
        });
        payload = {
          entry: serializeQueueEntry(row, doctorNames, now),
          reentryOfId: predecessor.id,
          carriedWaitSeconds,
          allocationDecision,
        };
      });

      await publishRealtimeEvents(events);
      res.status(201).json(payload);
    } catch (error) {
      next(error);
    }
  },
);

/* -------------------------------------------------------------------------- */
/* Waiting-time estimate                                                      */
/* -------------------------------------------------------------------------- */

queueRouter.get(
  '/queue/estimate',
  requireAuth,
  requirePermission('queue.read'),
  async (req, res, next) => {
    try {
      const query = parseWithSchema(estimateQuerySchema, req.query, 'Check the estimate request.');
      const tenant = req.tenant;
      if (tenant.role === 'DOCTOR') requireDoctorId(tenant);
      const timeZone = await loadClinicTimezone(tenant.clinicId);
      const now = new Date();
      const entry = await withTenant(tenant, (tx) =>
        tx.queueEntry.findFirst({
          where: { id: normalizeId(query.entryId), clinicId: tenant.clinicId },
          select: {
            id: true,
            counterDate: true,
            status: true,
            priority: true,
            waitingSince: true,
            carriedWaitSeconds: true,
            assignedDoctorId: true,
            departmentId: true,
            serviceId: true,
          },
        }),
      );
      if (!entry) throw notFound('Queue entry not found.');

      const generatedAt = now.toISOString();
      if (!['WAITING', 'CALLED', 'IN_CONSULTATION'].includes(entry.status)) {
        res.json({
          entryId: entry.id,
          estimate: {
            available: false,
            estimate: true,
            label: 'Estimate',
            reason: 'NOT_WAITING',
            message: 'This queue entry is no longer waiting.',
            generatedAt,
          },
          generatedAt,
        });
        return;
      }
      if (entry.status === 'IN_CONSULTATION') {
        res.json({
          entryId: entry.id,
          estimate: {
            available: false,
            estimate: true,
            label: 'Estimate',
            reason: 'IN_CONSULTATION',
            message: 'This patient is already in consultation.',
            generatedAt,
          },
          generatedAt,
        });
        return;
      }

      const counterDate = entry.counterDate;
      const snapshot = await loadQueueOrderingSnapshot(tenant.clinicId, counterDate);
      const waitingEntries = orderQueueEntries(
        snapshot.filter((item) => WAITING_STATUS_SET.has(item.status)),
        now,
      );
      const index = waitingEntries.findIndex((item) => item.id === entry.id);
      const waitingAhead = index < 0 ? 0 : index;
      const [activeDoctors, completions] = await Promise.all([
        countActiveQueueDoctors(tenant.clinicId, entry.departmentId || null),
        loadRecentCompletedConsultationTimes(tenant.clinicId, 30),
      ]);
      const estimate = buildWaitEstimate({
        entry,
        waitingAhead,
        activeDoctors,
        completions,
        now,
      });
      res.json({
        entryId: entry.id,
        timezone: timeZone,
        estimate,
        generatedAt,
      });
    } catch (error) {
      next(error);
    }
  },
);
