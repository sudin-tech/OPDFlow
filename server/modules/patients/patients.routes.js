import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { writeAuditLog } from '../../lib/audit.js';
import { loadClinicTimezone } from '../../lib/clinic-context.js';
import {
  clinicDateKey,
  clinicDateToUtcDate,
  isValidDateKey,
} from '../../lib/clinic-time.js';
import { loadDoctorDisplayNames } from '../../lib/directory.js';
import { conflict, forbidden, notFound, validationError } from '../../lib/errors.js';
import {
  claimIdempotency,
  completeIdempotency,
  idempotencyRequestHash,
  parseIdempotencyKey,
} from '../../lib/idempotency.js';
import { parseWithSchema } from '../../lib/validation.js';
import { withTenant } from '../../lib/with-tenant.js';
import { requireAuth } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/authorize.js';

export const patientsRouter = Router();

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuidSchema = z.string().uuid('Enter a valid identifier.');
const dateKeySchema = z
  .string()
  .trim()
  .refine((value) => isValidDateKey(value), 'Use a valid date in YYYY-MM-DD form.');
const phoneSchema = z
  .string()
  .trim()
  .min(5, 'Enter a valid phone number.')
  .max(30, 'Use at most 30 characters.')
  .regex(/^[0-9+\-()\s]+$/, 'Use digits, spaces, +, - or parentheses only.');
const nullableText = (max) =>
  z
    .union([z.string().trim().max(max, `Use at most ${max} characters.`), z.null()])
    .transform((value) => (value ? value : null));

const optionalDateOfBirth = z.union([dateKeySchema, z.null()]).optional();
const optionalGender = z
  .union([z.enum(['MALE', 'FEMALE', 'OTHER']), z.null()])
  .optional();
const expectedVersionSchema = z
  .number({ invalid_type_error: 'Provide the version as a number.' })
  .int('The version must be a whole number.')
  .min(1, 'The version must be at least 1.')
  .optional();

const listQuerySchema = z
  .object({
    query: z.string().trim().max(120, 'Use at most 120 characters.').optional(),
    cursor: z.string().trim().max(240, 'The page cursor is not valid.').optional(),
    limit: z.coerce
      .number({ invalid_type_error: 'Provide a page size as a number.' })
      .int('The page size must be a whole number.')
      .min(1, 'Use at least 1 item per page.')
      .max(50, 'Use at most 50 items per page.')
      .optional()
      .default(20),
  })
  .strict();

const createPatientBodySchema = z
  .object({
    fullName: z
      .string()
      .trim()
      .min(1, 'Enter the patient’s full name.')
      .max(120, 'Use at most 120 characters.'),
    phone: phoneSchema,
    dateOfBirth: optionalDateOfBirth,
    gender: optionalGender,
    address: nullableText(240).optional(),
    allergiesSummary: nullableText(500).optional(),
  })
  .strict();

const updatePatientBodySchema = z
  .object({
    fullName: z
      .string()
      .trim()
      .min(1, 'Enter the patient’s full name.')
      .max(120, 'Use at most 120 characters.')
      .optional(),
    phone: phoneSchema.optional(),
    dateOfBirth: optionalDateOfBirth,
    gender: optionalGender,
    address: nullableText(240).optional(),
    allergiesSummary: nullableText(500).optional(),
    expectedVersion: expectedVersionSchema,
  })
  .strict();

const paramsSchema = z.object({ id: uuidSchema }).strict();
const timelineQuerySchema = z
  .object({
    limit: z.coerce
      .number({ invalid_type_error: 'Provide a limit as a number.' })
      .int('The limit must be a whole number.')
      .min(1, 'Use at least 1 item.')
      .max(50, 'Use at most 50 items.')
      .optional()
      .default(25),
  })
  .strict();

function normalizeId(value) {
  return typeof value === 'string' ? value.toLowerCase() : null;
}

function dateOnly(date) {
  return date ? date.toISOString().slice(0, 10) : null;
}

function encodeCursor(row) {
  return Buffer.from(
    JSON.stringify({ createdAt: row.createdAt.toISOString(), id: row.id }),
  ).toString('base64url');
}

function decodeCursor(raw) {
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (
      !parsed ||
      typeof parsed.createdAt !== 'string' ||
      typeof parsed.id !== 'string' ||
      Number.isNaN(Date.parse(parsed.createdAt)) ||
      !UUID_RE.test(parsed.id)
    ) {
      throw new Error('invalid cursor');
    }
    return { createdAt: new Date(parsed.createdAt), id: parsed.id };
  } catch {
    throw validationError(
      [{ field: 'cursor', message: 'The page cursor is not valid. Start from the first page.' }],
      'Check the page cursor.',
    );
  }
}

function canSeeAllergies(role) {
  return role === 'CLINIC_ADMIN' || role === 'DOCTOR' || role === 'NURSE';
}

function canSeeClinical(role) {
  return role === 'DOCTOR' || role === 'NURSE';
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

/** Doctor panel: patients connected to the doctor by an appointment, consultation, or assigned queue entry. */
function panelWhere(clinicId, doctorId) {
  return {
    OR: [
      { appointments: { some: { clinicId, doctorId } } },
      { consultations: { some: { clinicId, doctorId } } },
      { queueEntries: { some: { clinicId, assignedDoctorId: doctorId } } },
    ],
  };
}

function serializePatientSummary(row) {
  return {
    id: row.id,
    clinicId: row.clinicId,
    patientCode: row.patientCode,
    fullName: row.fullName,
    phone: row.phone,
    dateOfBirth: dateOnly(row.dateOfBirth),
    gender: row.gender ?? null,
    address: row.address ?? null,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Role-shaped patient record: reception never receives allergy information. */
function serializePatientDetail(row, role) {
  const detail = serializePatientSummary(row);
  if (canSeeAllergies(role)) {
    detail.allergiesSummary = row.allergiesSummary ?? null;
  }
  return detail;
}

function parseDateOfBirth(value, timeZone) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const todayKey = clinicDateKey(timeZone, new Date());
  if (value > todayKey) {
    throw validationError(
      [{ field: 'dateOfBirth', message: 'Date of birth cannot be in the future.' }],
      'Check the date of birth.',
    );
  }
  return clinicDateToUtcDate(value);
}

/* -------------------------------------------------------------------------- */
/* Search and list                                                            */
/* -------------------------------------------------------------------------- */

patientsRouter.get(
  '/patients',
  requireAuth,
  requirePermission('patients.read'),
  async (req, res, next) => {
    try {
      const query = parseWithSchema(listQuerySchema, req.query, 'Check the patient filters.');
      const tenant = req.tenant;
      const doctorId = tenant.role === 'DOCTOR' ? requireDoctorId(tenant) : null;
      const search = query.query || '';
      const filters = [{ clinicId: tenant.clinicId }];

      if (doctorId) {
        filters.push(panelWhere(tenant.clinicId, doctorId));
      }
      if (search) {
        filters.push({
          OR: [
            { fullName: { contains: search, mode: 'insensitive' } },
            { phone: { contains: search } },
            { patientCode: { contains: search, mode: 'insensitive' } },
          ],
        });
      }
      if (query.cursor) {
        const cursor = decodeCursor(query.cursor);
        filters.push({
          OR: [
            { createdAt: { lt: cursor.createdAt } },
            { createdAt: cursor.createdAt, id: { lt: cursor.id } },
          ],
        });
      }

      const rows = await withTenant(tenant, (tx) =>
        tx.patientProfile.findMany({
          where: { AND: filters },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: query.limit + 1,
        }),
      );
      const hasMore = rows.length > query.limit;
      const page = hasMore ? rows.slice(0, query.limit) : rows;
      res.json({
        patients: page.map(serializePatientSummary),
        pageInfo: {
          limit: query.limit,
          nextCursor: hasMore ? encodeCursor(page[page.length - 1]) : null,
        },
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

patientsRouter.post(
  '/patients',
  requireAuth,
  requirePermission('patients.write'),
  async (req, res, next) => {
    try {
      const body = parseWithSchema(createPatientBodySchema, req.body, 'Check the patient details.');
      if (req.tenant.role === 'RECEPTIONIST' && body.allergiesSummary) {
        throw forbidden('FORBIDDEN', 'Reception staff cannot record allergy information.');
      }
      const idemKey = parseIdempotencyKey(req);
      const scope = 'patients.create';
      const requestHash = idemKey
        ? idempotencyRequestHash({ scope, body })
        : null;
      const timeZone = await loadClinicTimezone(req.tenant.clinicId);
      const resolvedDob = parseDateOfBirth(body.dateOfBirth, timeZone) ?? null;

      let replay = null;
      let outcome = null;
      outcome = await withTenant(req.tenant, async (tx) => {
        if (idemKey) {
          const claim = await claimIdempotency(tx, {
            clinicId: req.tenant.clinicId,
            scope,
            key: idemKey,
            requestHash,
          });
          if (claim.replay) {
            replay = claim.response;
            return null;
          }
        }

        // Atomic per-clinic patient code. The upsert/increment is a single
        // statement so concurrent creates never issue the same code.
        const counterRows = await tx.$queryRaw`
          INSERT INTO patient_counters (clinic_id, next_value)
          VALUES (${req.tenant.clinicId}::uuid, 1)
          ON CONFLICT (clinic_id) DO UPDATE
            SET next_value = patient_counters.next_value + 1
          RETURNING next_value
        `;
        const sequence = Number(counterRows[0]?.next_value);
        if (!Number.isInteger(sequence) || sequence < 1) {
          throw new Error('Patient counter did not return a positive value');
        }
        const patientCode = `CLN-${String(sequence).padStart(6, '0')}`;

        const created = await tx.patientProfile.create({
          data: {
            id: crypto.randomUUID(),
            clinicId: req.tenant.clinicId,
            patientCode,
            fullName: body.fullName,
            phone: body.phone,
            dateOfBirth: resolvedDob,
            gender: body.gender ?? null,
            address: body.address ?? null,
            allergiesSummary: body.allergiesSummary ?? null,
            createdById: req.tenant.userId,
            version: 1,
          },
        });

        await writeAuditLog(
          {
            clinicId: req.tenant.clinicId,
            actorUserId: req.tenant.userId,
            action: 'patient.created',
            entityType: 'PatientProfile',
            entityId: created.id,
            metadata: { patientCode: created.patientCode },
          },
          tx,
        );

        const payload = { patient: serializePatientDetail(created, req.tenant.role) };
        if (idemKey) {
          await completeIdempotency(tx, {
            clinicId: req.tenant.clinicId,
            scope,
            key: idemKey,
            response: payload,
          });
        }
        return payload;
      });

      if (replay) {
        res.setHeader('Idempotent-Replayed', 'true');
        res.status(201).json(replay);
        return;
      }
      res.status(201).json(outcome);
    } catch (error) {
      next(error);
    }
  },
);

/* -------------------------------------------------------------------------- */
/* Read detail                                                                */
/* -------------------------------------------------------------------------- */

patientsRouter.get(
  '/patients/:id',
  requireAuth,
  requirePermission('patients.read'),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(paramsSchema, req.params, 'Patient not found.');
      const tenant = req.tenant;
      const doctorId = tenant.role === 'DOCTOR' ? requireDoctorId(tenant) : null;
      const now = new Date();

      const result = await withTenant(tenant, async (tx) => {
        const patient = await tx.patientProfile.findFirst({
          where: {
            id: params.id,
            clinicId: tenant.clinicId,
            ...(doctorId ? panelWhere(tenant.clinicId, doctorId) : {}),
          },
        });
        if (!patient) throw notFound('Patient not found.');

        const appointmentWhere = {
          clinicId: tenant.clinicId,
          patientId: patient.id,
          ...(doctorId ? { doctorId } : {}),
        };
        const queueWhere = {
          clinicId: tenant.clinicId,
          patientId: patient.id,
          ...(doctorId
            ? {
                OR: [
                  { assignedDoctorId: doctorId },
                  { appointment: { doctorId } },
                ],
              }
            : {}),
        };

        const [appointments, queueVisits, appointmentsCount, queueVisitsCount] =
          await Promise.all([
            tx.appointment.findMany({
              where: appointmentWhere,
              orderBy: { scheduledStart: 'desc' },
              take: 5,
              select: {
                id: true,
                doctorId: true,
                scheduledStart: true,
                scheduledEnd: true,
                status: true,
                version: true,
                service: { select: { name: true } },
              },
            }),
            tx.queueEntry.findMany({
              where: queueWhere,
              orderBy: { waitingSince: 'desc' },
              take: 5,
              select: {
                id: true,
                assignedDoctorId: true,
                counterDate: true,
                tokenNumber: true,
                status: true,
                priority: true,
                waitingSince: true,
                appointmentId: true,
                version: true,
              },
            }),
            tx.appointment.count({ where: appointmentWhere }),
            tx.queueEntry.count({ where: queueWhere }),
          ]);

        return { patient, appointments, queueVisits, appointmentsCount, queueVisitsCount };
      });

      const doctorIds = [
        ...result.appointments.map((item) => item.doctorId),
        ...result.queueVisits.map((item) => item.assignedDoctorId),
      ];
      const doctorNames = await loadDoctorDisplayNames(tenant.clinicId, doctorIds);

      res.json({
        patient: serializePatientDetail(result.patient, tenant.role),
        summary: {
          appointmentsCount: result.appointmentsCount,
          queueVisitsCount: result.queueVisitsCount,
        },
        recentVisits: {
          appointments: result.appointments.map((appointment) => ({
            id: appointment.id,
            doctorId: appointment.doctorId,
            doctorName: doctorNames.get(appointment.doctorId)?.name || 'Doctor',
            serviceName: appointment.service?.name ?? null,
            scheduledStart: appointment.scheduledStart.toISOString(),
            scheduledEnd: appointment.scheduledEnd.toISOString(),
            status: appointment.status,
            version: appointment.version,
          })),
          queueVisits: result.queueVisits.map((entry) => ({
            id: entry.id,
            assignedDoctorId: entry.assignedDoctorId ?? null,
            doctorName: entry.assignedDoctorId
              ? doctorNames.get(entry.assignedDoctorId)?.name || 'Doctor'
              : null,
            counterDate: dateOnly(entry.counterDate),
            tokenNumber: entry.tokenNumber,
            status: entry.status,
            priority: entry.priority,
            waitingSince: entry.waitingSince.toISOString(),
            appointmentId: entry.appointmentId ?? null,
            version: entry.version,
          })),
        },
        generatedAt: now.toISOString(),
      });
    } catch (error) {
      next(error);
    }
  },
);

/* -------------------------------------------------------------------------- */
/* Update                                                                     */
/* -------------------------------------------------------------------------- */

patientsRouter.patch(
  '/patients/:id',
  requireAuth,
  requirePermission('patients.read'),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(paramsSchema, req.params, 'Patient not found.');
      const body = parseWithSchema(updatePatientBodySchema, req.body, 'Check the patient details.');
      const tenant = req.tenant;
      const role = tenant.role;
      const changedFields = Object.keys(body).filter((key) => key !== 'expectedVersion');
      if (changedFields.length === 0) {
        throw validationError(
          [{ field: '(root)', message: 'Provide at least one field to update.' }],
          'Check the patient details.',
        );
      }

      if (role === 'DOCTOR') {
        const disallowed = changedFields.filter((field) => field !== 'allergiesSummary');
        if (disallowed.length > 0) {
          throw forbidden(
            'FORBIDDEN',
            'Doctors can only update the allergy summary for patients in their panel.',
          );
        }
      }
      if (role === 'RECEPTIONIST' && changedFields.includes('allergiesSummary')) {
        throw forbidden('FORBIDDEN', 'Reception staff cannot edit allergy information.');
      }

      const timeZone =
        body.dateOfBirth !== undefined
          ? await loadClinicTimezone(tenant.clinicId)
          : 'Asia/Kathmandu';
      const resolvedDob = parseDateOfBirth(body.dateOfBirth, timeZone);
      const doctorId = role === 'DOCTOR' ? requireDoctorId(tenant) : null;

      const updated = await withTenant(tenant, async (tx) => {
        const existing = await tx.patientProfile.findFirst({
          where: {
            id: params.id,
            clinicId: tenant.clinicId,
            ...(doctorId ? panelWhere(tenant.clinicId, doctorId) : {}),
          },
        });
        if (!existing) throw notFound('Patient not found.');

        if (body.expectedVersion !== undefined && body.expectedVersion !== existing.version) {
          throw conflict(
            'VERSION_CONFLICT',
            'This patient record was updated by someone else. Refresh and try again.',
            [{ field: 'expectedVersion', message: `Expected version ${existing.version}.` }],
          );
        }

        const updates = {
          version: { increment: 1 },
          ...(body.fullName !== undefined ? { fullName: body.fullName } : {}),
          ...(body.phone !== undefined ? { phone: body.phone } : {}),
          ...(resolvedDob !== undefined ? { dateOfBirth: resolvedDob } : {}),
          ...(body.gender !== undefined ? { gender: body.gender } : {}),
          ...(body.address !== undefined ? { address: body.address } : {}),
          ...(body.allergiesSummary !== undefined
            ? { allergiesSummary: body.allergiesSummary }
            : {}),
        };

        const result = await tx.patientProfile.updateMany({
          where: { id: existing.id, clinicId: tenant.clinicId, version: existing.version },
          data: updates,
        });
        if (result.count !== 1) {
          throw conflict(
            'VERSION_CONFLICT',
            'This patient record was updated by someone else. Refresh and try again.',
          );
        }

        const row = await tx.patientProfile.findUnique({ where: { id: existing.id } });
        await writeAuditLog(
          {
            clinicId: tenant.clinicId,
            actorUserId: tenant.userId,
            action: 'patient.updated',
            entityType: 'PatientProfile',
            entityId: row.id,
            metadata: { changedFields },
          },
          tx,
        );
        return row;
      });

      res.json({ patient: serializePatientDetail(updated, role) });
    } catch (error) {
      next(error);
    }
  },
);

/* -------------------------------------------------------------------------- */
/* Timeline                                                                   */
/* -------------------------------------------------------------------------- */

patientsRouter.get(
  '/patients/:id/timeline',
  requireAuth,
  requirePermission('patients.timeline'),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(paramsSchema, req.params, 'Patient not found.');
      const query = parseWithSchema(timelineQuerySchema, req.query, 'Check the timeline filters.');
      const tenant = req.tenant;
      const role = tenant.role;
      const doctorId = role === 'DOCTOR' ? requireDoctorId(tenant) : null;
      const includeClinical = canSeeClinical(role);
      const limit = query.limit;

      const result = await withTenant(tenant, async (tx) => {
        const patient = await tx.patientProfile.findFirst({
          where: {
            id: params.id,
            clinicId: tenant.clinicId,
            ...(doctorId ? panelWhere(tenant.clinicId, doctorId) : {}),
          },
          select: { id: true, patientCode: true, fullName: true, version: true },
        });
        if (!patient) throw notFound('Patient not found.');

        const appointmentWhere = {
          clinicId: tenant.clinicId,
          patientId: patient.id,
          ...(doctorId ? { doctorId } : {}),
        };
        const queueWhere = {
          clinicId: tenant.clinicId,
          patientId: patient.id,
          ...(doctorId
            ? {
                OR: [
                  { assignedDoctorId: doctorId },
                  { appointment: { doctorId } },
                ],
              }
            : {}),
        };

        const [appointments, queueVisits, documents, labOrders, consultations] = await Promise.all([
          tx.appointment.findMany({
            where: appointmentWhere,
            orderBy: { scheduledStart: 'desc' },
            take: limit,
            select: {
              id: true,
              doctorId: true,
              scheduledStart: true,
              scheduledEnd: true,
              status: true,
              reason: includeClinical,
              version: true,
              service: { select: { name: true } },
            },
          }),
          tx.queueEntry.findMany({
            where: queueWhere,
            orderBy: { waitingSince: 'desc' },
            take: limit,
            select: {
              id: true,
              assignedDoctorId: true,
              counterDate: true,
              tokenNumber: true,
              status: true,
              priority: true,
              waitingSince: true,
              appointmentId: true,
              version: true,
            },
          }),
          tx.document.findMany({
            where: {
              clinicId: tenant.clinicId,
              patientId: patient.id,
              status: { not: 'DELETED' },
            },
            orderBy: { createdAt: 'desc' },
            take: limit,
            select: {
              id: true,
              kind: true,
              title: true,
              status: true,
              mimeType: true,
              sizeBytes: true,
              consultationId: true,
              labOrderId: true,
              createdAt: true,
            },
          }),
          tx.labOrder.findMany({
            where: {
              clinicId: tenant.clinicId,
              patientId: patient.id,
              ...(doctorId ? { orderedById: tenant.userId } : {}),
            },
            orderBy: { orderedAt: 'desc' },
            take: limit,
            select: {
              id: true,
              status: true,
              priority: true,
              orderedAt: true,
              completedAt: true,
              consultationId: true,
              orderedById: true,
              version: true,
              items: {
                select: {
                  id: true,
                  testName: true,
                  status: true,
                  ...(includeClinical
                    ? { resultSummary: true, resultValue: true, resultUnit: true }
                    : {}),
                },
              },
            },
          }),
          includeClinical
            ? tx.consultation.findMany({
                where: {
                  clinicId: tenant.clinicId,
                  patientId: patient.id,
                  ...(doctorId ? { doctorId } : {}),
                },
                orderBy: { startedAt: 'desc' },
                take: limit,
                select: {
                  id: true,
                  doctorId: true,
                  appointmentId: true,
                  queueEntryId: true,
                  status: true,
                  chiefComplaint: true,
                  vitals: true,
                  notes: true,
                  diagnosis: true,
                  followUpAt: true,
                  followUpNote: true,
                  startedAt: true,
                  completedAt: true,
                  version: true,
                },
              })
            : Promise.resolve(null),
        ]);

        return { patient, appointments, queueVisits, documents, labOrders, consultations };
      });

      const doctorIds = [
        ...result.appointments.map((item) => item.doctorId),
        ...result.queueVisits.map((item) => item.assignedDoctorId),
        ...(result.consultations || []).map((item) => item.doctorId),
      ];
      const doctorNames = await loadDoctorDisplayNames(tenant.clinicId, doctorIds);

      const timeline = {
        appointments: result.appointments.map((appointment) => ({
          id: appointment.id,
          doctorId: appointment.doctorId,
          doctorName: doctorNames.get(appointment.doctorId)?.name || 'Doctor',
          serviceName: appointment.service?.name ?? null,
          scheduledStart: appointment.scheduledStart.toISOString(),
          scheduledEnd: appointment.scheduledEnd.toISOString(),
          status: appointment.status,
          ...(includeClinical ? { reason: appointment.reason ?? null } : {}),
          version: appointment.version,
        })),
        queueVisits: result.queueVisits.map((entry) => ({
          id: entry.id,
          assignedDoctorId: entry.assignedDoctorId ?? null,
          doctorName: entry.assignedDoctorId
            ? doctorNames.get(entry.assignedDoctorId)?.name || 'Doctor'
            : null,
          counterDate: dateOnly(entry.counterDate),
          tokenNumber: entry.tokenNumber,
          status: entry.status,
          priority: entry.priority,
          waitingSince: entry.waitingSince.toISOString(),
          appointmentId: entry.appointmentId ?? null,
          version: entry.version,
        })),
        documents: result.documents.map((document) => ({
          id: document.id,
          kind: document.kind,
          title: document.title ?? null,
          status: document.status,
          mimeType: document.mimeType,
          sizeBytes: Number(document.sizeBytes),
          consultationId: document.consultationId ?? null,
          labOrderId: document.labOrderId ?? null,
          createdAt: document.createdAt.toISOString(),
        })),
        labOrders: result.labOrders.map((order) => ({
          id: order.id,
          status: order.status,
          priority: order.priority,
          orderedAt: order.orderedAt.toISOString(),
          completedAt: order.completedAt ? order.completedAt.toISOString() : null,
          consultationId: order.consultationId ?? null,
          orderedById: order.orderedById,
          version: order.version,
          items: order.items.map((item) => ({
            id: item.id,
            testName: item.testName,
            status: item.status,
            ...(includeClinical
              ? {
                  resultSummary: item.resultSummary ?? null,
                  resultValue: item.resultValue ?? null,
                  resultUnit: item.resultUnit ?? null,
                }
              : {}),
          })),
        })),
      };

      if (includeClinical) {
        timeline.consultations = result.consultations.map((consultation) => ({
          id: consultation.id,
          doctorId: consultation.doctorId,
          doctorName: doctorNames.get(consultation.doctorId)?.name || 'Doctor',
          appointmentId: consultation.appointmentId ?? null,
          queueEntryId: consultation.queueEntryId ?? null,
          status: consultation.status,
          chiefComplaint: consultation.chiefComplaint ?? null,
          vitals: consultation.vitals ?? null,
          notes: consultation.notes ?? null,
          diagnosis: consultation.diagnosis ?? null,
          followUpAt: consultation.followUpAt ? consultation.followUpAt.toISOString() : null,
          followUpNote: consultation.followUpNote ?? null,
          startedAt: consultation.startedAt.toISOString(),
          completedAt: consultation.completedAt ? consultation.completedAt.toISOString() : null,
          version: consultation.version,
        }));
      }

      res.json({
        patient: {
          id: result.patient.id,
          patientCode: result.patient.patientCode,
          fullName: result.patient.fullName,
          version: result.patient.version,
        },
        timeline,
        generatedAt: new Date().toISOString(),
      });
    } catch (error) {
      next(error);
    }
  },
);
