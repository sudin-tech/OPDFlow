import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { writeAuditLog } from '../../lib/audit.js';
import { loadClinicTimezone } from '../../lib/clinic-context.js';
import { clinicDayRangeUtc, isValidDateKey } from '../../lib/clinic-time.js';
import { conflict, forbidden, notFound, unprocessable } from '../../lib/errors.js';
import { publishRealtimeEvents } from '../../lib/realtime-publish.js';
import { parseWithSchema } from '../../lib/validation.js';
import { withTenant } from '../../lib/with-tenant.js';
import { requireAuth } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/authorize.js';
import {
  LAB_ORDER_STATUSES,
  LAB_PRIORITIES,
  doctorIdForOrderedBy,
  doctorPanelPatientWhere,
  enqueueLabEvent,
  iso,
  labOrderBodySchema,
  labOrderInclude,
  requireDoctorId,
  resolveLabItems,
  serializeLabOrder,
  uuidSchema,
} from './lab-shared.js';

export const labRouter = Router();

const nullableText = (max) =>
  z
    .union([z.string().trim().max(max, `Use at most ${max} characters.`), z.null()])
    .transform((value) => (value ? value : null));

const dateKeySchema = z
  .string()
  .trim()
  .refine((value) => isValidDateKey(value), 'Use a valid date in YYYY-MM-DD form.');

const testCodeSchema = z
  .string()
  .trim()
  .min(1, 'Enter a test code.')
  .max(32, 'Use at most 32 characters.')
  .regex(/^[A-Za-z0-9_-]+$/, 'Use letters, digits, hyphens or underscores only.')
  .transform((value) => value.toUpperCase());

const testParamsSchema = z.object({ id: uuidSchema }).strict();

const listTestsQuerySchema = z
  .object({
    includeInactive: z.enum(['true', 'false']).optional(),
  })
  .strict();

const createTestBodySchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Enter a test name.')
      .max(160, 'Use at most 160 characters.'),
    code: testCodeSchema,
    isActive: z.boolean().optional().default(true),
  })
  .strict();

const updateTestBodySchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Enter a test name.')
      .max(160, 'Use at most 160 characters.')
      .optional(),
    code: testCodeSchema.optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine(
    (value) => value.name !== undefined || value.code !== undefined || value.isActive !== undefined,
    'Provide at least one lab test field to update.',
  );

const listOrdersQuerySchema = z
  .object({
    status: z.enum(LAB_ORDER_STATUSES).optional(),
    date: dateKeySchema.optional(),
    patientId: uuidSchema.optional(),
    limit: z.coerce
      .number({ invalid_type_error: 'Provide a limit as a number.' })
      .int('The limit must be a whole number.')
      .min(1, 'Use at least 1 item.')
      .max(100, 'Use at most 100 items.')
      .optional()
      .default(50),
  })
  .strict();

const createOrderBodySchema = z
  .object({
    patientId: uuidSchema,
    consultationId: z.union([uuidSchema, z.null()]).optional(),
    priority: z.enum(LAB_PRIORITIES).optional().default('NORMAL'),
    notes: nullableText(1000).optional(),
    items: z
      .array(labOrderBodySchema.shape.items.element)
      .min(1, 'Add at least one lab test.')
      .max(30, 'Add at most 30 lab tests.'),
  })
  .strict();

const orderParamsSchema = z.object({ id: uuidSchema }).strict();

const statusBodySchema = z
  .object({
    status: z.enum(LAB_ORDER_STATUSES),
    expectedVersion: z
      .number({ invalid_type_error: 'Provide the version as a number.' })
      .int('The version must be a whole number.')
      .min(1, 'The version must be at least 1.')
      .optional(),
  })
  .strict();

const resultParamsSchema = z
  .object({ id: uuidSchema, itemId: uuidSchema })
  .strict();

const resultBodySchema = z
  .object({
    resultSummary: nullableText(1000).optional(),
    resultValue: nullableText(200).optional(),
    resultUnit: nullableText(60).optional(),
    reportDocumentId: z.union([uuidSchema, z.null()]).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const hasResult =
      (value.resultSummary !== undefined && value.resultSummary !== null) ||
      (value.resultValue !== undefined && value.resultValue !== null) ||
      (value.resultUnit !== undefined && value.resultUnit !== null);
    if (!hasResult) {
      ctx.addIssue({
        code: 'custom',
        message: 'Provide at least one result field.',
      });
    }
  });

function serializeTest(row) {
  return {
    id: row.id,
    clinicId: row.clinicId,
    name: row.name,
    code: row.code,
    isActive: row.isActive,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

function orderPatientSelect(patient) {
  if (!patient) return null;
  return {
    id: patient.id,
    patientCode: patient.patientCode,
    fullName: patient.fullName,
  };
}

function serializeOrderForRole(row, role, { patient = null } = {}) {
  return {
    ...serializeLabOrder(row, { includeClinical: role !== 'CLINIC_ADMIN' }),
    patient: orderPatientSelect(patient || row.patient),
  };
}

async function lockLabOrder(tx, clinicId, id) {
  const rows = await tx.$queryRaw`
    SELECT id
    FROM lab_orders
    WHERE id = ${id}::uuid AND clinic_id = ${clinicId}::uuid
    FOR UPDATE
  `;
  return rows.length > 0;
}

function lockOrderWhere(tenant, id) {
  if (tenant.role === 'DOCTOR') {
    return { id, clinicId: tenant.clinicId, orderedById: tenant.userId };
  }
  return { id, clinicId: tenant.clinicId };
}

/* -------------------------------------------------------------------------- */
/* Test catalog                                                               */
/* -------------------------------------------------------------------------- */

labRouter.get(
  '/lab/tests',
  requireAuth,
  requirePermission('lab.orders.read'),
  async (req, res, next) => {
    try {
      const query = parseWithSchema(listTestsQuerySchema, req.query, 'Check the lab test filters.');
      const tenant = req.tenant;
      const includeInactive = query.includeInactive === 'true';
      if (includeInactive && !['CLINIC_ADMIN', 'LAB_TECHNICIAN'].includes(tenant.role)) {
        throw forbidden('FORBIDDEN', 'Only clinic admins and lab technicians can view inactive tests.');
      }
      const rows = await withTenant(tenant, (tx) =>
        tx.labTest.findMany({
          where: {
            clinicId: tenant.clinicId,
            ...(includeInactive ? {} : { isActive: true }),
          },
          orderBy: [{ name: 'asc' }, { code: 'asc' }],
          take: 500,
        }),
      );
      res.json({ tests: rows.map(serializeTest) });
    } catch (error) {
      next(error);
    }
  },
);

labRouter.post(
  '/lab/tests',
  requireAuth,
  requirePermission('lab.tests.manage'),
  async (req, res, next) => {
    try {
      const body = parseWithSchema(createTestBodySchema, req.body ?? {}, 'Check the lab test.');
      const tenant = req.tenant;
      let created;
      try {
        created = await withTenant(tenant, async (tx) => {
          const duplicate = await tx.labTest.findFirst({
            where: { clinicId: tenant.clinicId, code: body.code },
            select: { id: true },
          });
          if (duplicate) {
            throw conflict('LAB_TEST_DUPLICATE', 'A lab test with this code already exists.');
          }
          const row = await tx.labTest.create({
            data: {
              id: crypto.randomUUID(),
              clinicId: tenant.clinicId,
              name: body.name,
              code: body.code,
              isActive: body.isActive,
            },
          });
          await writeAuditLog(
            {
              clinicId: tenant.clinicId,
              actorUserId: tenant.userId,
              action: 'lab.test_created',
              entityType: 'LabTest',
              entityId: row.id,
              metadata: { code: row.code, isActive: row.isActive },
            },
            tx,
          );
          return row;
        });
      } catch (error) {
        if (error?.code === 'P2002') {
          throw conflict('LAB_TEST_DUPLICATE', 'A lab test with this code already exists.');
        }
        throw error;
      }
      res.status(201).json({ test: serializeTest(created) });
    } catch (error) {
      next(error);
    }
  },
);

labRouter.patch(
  '/lab/tests/:id',
  requireAuth,
  requirePermission('lab.tests.manage'),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(testParamsSchema, req.params, 'Lab test not found.');
      const body = parseWithSchema(updateTestBodySchema, req.body ?? {}, 'Check the lab test.');
      const tenant = req.tenant;
      let updated;
      try {
        updated = await withTenant(tenant, async (tx) => {
          const existing = await tx.labTest.findFirst({
            where: { id: params.id, clinicId: tenant.clinicId },
          });
          if (!existing) throw notFound('Lab test not found.');
          if (body.code && body.code !== existing.code) {
            const duplicate = await tx.labTest.findFirst({
              where: { clinicId: tenant.clinicId, code: body.code, id: { not: existing.id } },
              select: { id: true },
            });
            if (duplicate) {
              throw conflict('LAB_TEST_DUPLICATE', 'A lab test with this code already exists.');
            }
          }
          const row = await tx.labTest.update({
            where: { id: existing.id },
            data: {
              ...(body.name !== undefined ? { name: body.name } : {}),
              ...(body.code !== undefined ? { code: body.code } : {}),
              ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
            },
          });
          await writeAuditLog(
            {
              clinicId: tenant.clinicId,
              actorUserId: tenant.userId,
              action: 'lab.test_updated',
              entityType: 'LabTest',
              entityId: row.id,
              metadata: {
                code: row.code,
                changedFields: ['name', 'code', 'isActive'].filter(
                  (field) => body[field] !== undefined && body[field] !== existing[field],
                ),
              },
            },
            tx,
          );
          return row;
        });
      } catch (error) {
        if (error?.code === 'P2002') {
          throw conflict('LAB_TEST_DUPLICATE', 'A lab test with this code already exists.');
        }
        throw error;
      }
      res.json({ test: serializeTest(updated) });
    } catch (error) {
      next(error);
    }
  },
);

/* -------------------------------------------------------------------------- */
/* Orders                                                                     */
/* -------------------------------------------------------------------------- */

labRouter.get(
  '/lab/orders',
  requireAuth,
  requirePermission('lab.orders.read'),
  async (req, res, next) => {
    try {
      const query = parseWithSchema(listOrdersQuerySchema, req.query, 'Check the lab order filters.');
      const tenant = req.tenant;
      let dateRange = null;
      if (query.date) {
        const timeZone = await loadClinicTimezone(tenant.clinicId);
        dateRange = clinicDayRangeUtc(query.date, timeZone);
      }
      const rows = await withTenant(tenant, (tx) =>
        tx.labOrder.findMany({
          where: {
            clinicId: tenant.clinicId,
            ...(tenant.role === 'DOCTOR' ? { orderedById: tenant.userId } : {}),
            ...(query.status ? { status: query.status } : {}),
            ...(query.patientId ? { patientId: query.patientId } : {}),
            ...(dateRange ? { orderedAt: { gte: dateRange.start, lt: dateRange.end } } : {}),
          },
          include: {
            ...labOrderInclude,
            patient: { select: { id: true, patientCode: true, fullName: true } },
          },
          orderBy: [{ orderedAt: 'desc' }, { createdAt: 'desc' }],
          take: query.limit,
        }),
      );
      res.json({
        labOrders: rows.map((row) => serializeOrderForRole(row, tenant.role)),
      });
    } catch (error) {
      next(error);
    }
  },
);

labRouter.get(
  '/lab/orders/:id',
  requireAuth,
  requirePermission('lab.orders.read'),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(orderParamsSchema, req.params, 'Lab order not found.');
      const tenant = req.tenant;
      if (tenant.role === 'DOCTOR') requireDoctorId(tenant);
      const row = await withTenant(tenant, (tx) =>
        tx.labOrder.findFirst({
          where: lockOrderWhere(tenant, params.id),
          include: {
            ...labOrderInclude,
            patient: { select: { id: true, patientCode: true, fullName: true } },
          },
        }),
      );
      if (!row) throw notFound('Lab order not found.');
      res.json({ labOrder: serializeOrderForRole(row, tenant.role) });
    } catch (error) {
      next(error);
    }
  },
);

labRouter.post(
  '/lab/orders',
  requireAuth,
  requirePermission('lab.orders.create'),
  async (req, res, next) => {
    try {
      const body = parseWithSchema(createOrderBodySchema, req.body ?? {}, 'Check the lab order.');
      const tenant = req.tenant;
      const doctorId = requireDoctorId(tenant);
      const now = new Date();
      let events = [];
      let created = null;

      await withTenant(tenant, async (tx) => {
        const patient = await tx.patientProfile.findFirst({
          where: {
            id: body.patientId,
            clinicId: tenant.clinicId,
            ...doctorPanelPatientWhere(tenant.clinicId, doctorId),
          },
          select: { id: true },
        });
        if (!patient) {
          throw notFound('Patient not found.');
        }

        let consultationId = null;
        if (body.consultationId) {
          const consultation = await tx.consultation.findFirst({
            where: {
              id: body.consultationId,
              clinicId: tenant.clinicId,
              doctorId,
            },
            select: { id: true, patientId: true },
          });
          if (!consultation) throw notFound('Consultation not found.');
          if (consultation.patientId !== patient.id) {
            throw unprocessable(
              'PATIENT_MISMATCH',
              'The consultation does not belong to the selected patient.',
            );
          }
          consultationId = consultation.id;
        }

        const resolvedItems = await resolveLabItems(tx, tenant.clinicId, body.items);
        const labOrderId = crypto.randomUUID();
        await tx.labOrder.create({
          data: {
            id: labOrderId,
            clinicId: tenant.clinicId,
            patientId: patient.id,
            consultationId,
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
          include: {
            ...labOrderInclude,
            patient: { select: { id: true, patientCode: true, fullName: true } },
          },
        });
        await writeAuditLog(
          {
            clinicId: tenant.clinicId,
            actorUserId: tenant.userId,
            action: 'lab.order_created',
            entityType: 'LabOrder',
            entityId: labOrderId,
            metadata: {
              consultationId,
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
      res.status(201).json({ labOrder: serializeOrderForRole(created, tenant.role) });
    } catch (error) {
      next(error);
    }
  },
);

const NEXT_STATUS = Object.freeze({
  ORDERED: 'SAMPLE_COLLECTED',
  SAMPLE_COLLECTED: 'PROCESSING',
  PROCESSING: 'RESULT_READY',
});

labRouter.patch(
  '/lab/orders/:id/status',
  requireAuth,
  requirePermission('lab.orders.status'),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(orderParamsSchema, req.params, 'Lab order not found.');
      const body = parseWithSchema(statusBodySchema, req.body ?? {}, 'Check the status change.');
      const tenant = req.tenant;
      if (tenant.role === 'DOCTOR') requireDoctorId(tenant);
      const now = new Date();
      let events = [];
      let updated = null;

      await withTenant(tenant, async (tx) => {
        const exists = await lockLabOrder(tx, tenant.clinicId, params.id);
        if (!exists) throw notFound('Lab order not found.');
        const order = await tx.labOrder.findFirst({
          where: lockOrderWhere(tenant, params.id),
          include: {
            ...labOrderInclude,
            patient: { select: { id: true, patientCode: true, fullName: true } },
          },
        });
        if (!order) throw notFound('Lab order not found.');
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
        const current = order.status;
        const next = body.status;
        if (next === current) {
          throw conflict('INVALID_STATUS_TRANSITION', `The lab order is already ${current}.`);
        }
        if (next === 'CANCELLED') {
          if (current !== 'ORDERED') {
            throw conflict(
              'INVALID_STATUS_TRANSITION',
              'Only a newly ordered lab request can be cancelled.',
            );
          }
        } else if (NEXT_STATUS[current] !== next) {
          throw conflict(
            'INVALID_STATUS_TRANSITION',
            `Lab orders move from ${current} to ${NEXT_STATUS[current] || 'no further status'}.`,
          );
        }
        if (next === 'RESULT_READY') {
          const incomplete = order.items.filter((item) => item.status !== 'COMPLETED');
          if (order.items.length === 0 || incomplete.length > 0) {
            throw conflict(
              'LAB_RESULTS_INCOMPLETE',
              'Every lab test needs a saved result before the order is ready.',
            );
          }
        }

        const changed = await tx.labOrder.updateMany({
          where: { id: order.id, clinicId: tenant.clinicId, version: order.version },
          data: {
            status: next,
            version: { increment: 1 },
            ...(next === 'RESULT_READY' ? { completedAt: now } : {}),
          },
        });
        if (changed.count !== 1) {
          throw conflict(
            'VERSION_CONFLICT',
            'This lab order was updated by someone else. Refresh and try again.',
          );
        }
        if (next === 'CANCELLED') {
          await tx.labOrderItem.updateMany({
            where: { labOrderId: order.id, clinicId: tenant.clinicId },
            data: { status: 'CANCELLED' },
          });
        }
        updated = await tx.labOrder.findUnique({
          where: { id: order.id },
          include: {
            ...labOrderInclude,
            patient: { select: { id: true, patientCode: true, fullName: true } },
          },
        });
        await writeAuditLog(
          {
            clinicId: tenant.clinicId,
            actorUserId: tenant.userId,
            action: 'lab.order_status_changed',
            entityType: 'LabOrder',
            entityId: order.id,
            metadata: { fromStatus: current, toStatus: next, priority: order.priority },
          },
          tx,
        );
        const doctorId = await doctorIdForOrderedBy(tx, tenant.clinicId, order.orderedById);
        events.push(
          ...(await enqueueLabEvent(tx, {
            clinicId: tenant.clinicId,
            type: 'lab.order.updated',
            labOrder: updated,
            occurredAt: now,
            doctorId,
            data: { priority: updated.priority, status: updated.status },
          })),
        );
      });

      await publishRealtimeEvents(events);
      res.json({ labOrder: serializeOrderForRole(updated, tenant.role) });
    } catch (error) {
      next(error);
    }
  },
);

labRouter.post(
  '/lab/orders/:id/items/:itemId/result',
  requireAuth,
  requirePermission('lab.orders.status'),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(resultParamsSchema, req.params, 'Lab order item not found.');
      const body = parseWithSchema(resultBodySchema, req.body ?? {}, 'Check the lab result.');
      const tenant = req.tenant;
      if (tenant.role === 'DOCTOR') requireDoctorId(tenant);
      let saved = null;

      await withTenant(tenant, async (tx) => {
        const exists = await lockLabOrder(tx, tenant.clinicId, params.id);
        if (!exists) throw notFound('Lab order not found.');
        const order = await tx.labOrder.findFirst({
          where: lockOrderWhere(tenant, params.id),
          include: labOrderInclude,
        });
        if (!order) throw notFound('Lab order not found.');
        if (order.status !== 'PROCESSING') {
          throw conflict(
            'INVALID_STATUS_TRANSITION',
            'Results can only be recorded while the order is processing.',
          );
        }
        const item = order.items.find((candidate) => candidate.id === params.itemId);
        if (!item) throw notFound('Lab order item not found.');
        if (item.status !== 'PENDING') {
          throw conflict('LAB_ITEM_ALREADY_COMPLETED', 'This lab test already has a result.');
        }

        let reportDocumentId = null;
        if (body.reportDocumentId) {
          const report = await tx.document.findFirst({
            where: {
              id: body.reportDocumentId,
              clinicId: tenant.clinicId,
              patientId: order.patientId,
              kind: 'LAB_REPORT',
              status: 'READY',
            },
            select: { id: true },
          });
          if (!report) {
            throw unprocessable(
              'LAB_REPORT_NOT_FOUND',
              'The selected report is not a ready lab report for this patient.',
            );
          }
          reportDocumentId = report.id;
        }

        const itemChanged = await tx.labOrderItem.updateMany({
          where: {
            id: item.id,
            labOrderId: order.id,
            clinicId: tenant.clinicId,
            status: 'PENDING',
          },
          data: {
            status: 'COMPLETED',
            ...(body.resultSummary !== undefined ? { resultSummary: body.resultSummary } : {}),
            ...(body.resultValue !== undefined ? { resultValue: body.resultValue } : {}),
            ...(body.resultUnit !== undefined ? { resultUnit: body.resultUnit } : {}),
          },
        });
        if (itemChanged.count !== 1) {
          throw conflict('LAB_ITEM_ALREADY_COMPLETED', 'This lab test already has a result.');
        }
        if (reportDocumentId) {
          const linked = await tx.document.updateMany({
            where: {
              id: reportDocumentId,
              clinicId: tenant.clinicId,
              patientId: order.patientId,
              status: 'READY',
            },
            data: { labOrderId: order.id },
          });
          if (linked.count !== 1) {
            throw unprocessable(
              'LAB_REPORT_NOT_FOUND',
              'The selected report could not be attached to this order.',
            );
          }
        }
        saved = await tx.labOrder.findUnique({
          where: { id: order.id },
          include: {
            ...labOrderInclude,
            patient: { select: { id: true, patientCode: true, fullName: true } },
          },
        });
        await writeAuditLog(
          {
            clinicId: tenant.clinicId,
            actorUserId: tenant.userId,
            action: 'lab.result_saved',
            entityType: 'LabOrderItem',
            entityId: item.id,
            metadata: {
              labOrderId: order.id,
              hasReport: Boolean(reportDocumentId),
              version: order.version,
            },
          },
          tx,
        );
      });

      res.json({ labOrder: serializeOrderForRole(saved, tenant.role) });
    } catch (error) {
      next(error);
    }
  },
);
