import crypto from 'node:crypto';
import { z } from 'zod';
import { forbidden, unprocessable } from '../../lib/errors.js';
import {
  clinicTopic,
  doctorTopic,
  enqueueRealtimeEvent,
} from '../../lib/realtime-publish.js';

export const LAB_PRIORITIES = Object.freeze(['EMERGENCY', 'HIGH', 'NORMAL']);
export const LAB_ORDER_STATUSES = Object.freeze([
  'ORDERED',
  'SAMPLE_COLLECTED',
  'PROCESSING',
  'RESULT_READY',
  'CANCELLED',
]);
export const LAB_ITEM_STATUSES = Object.freeze(['PENDING', 'COMPLETED', 'CANCELLED']);

export const uuidSchema = z.string().uuid('Enter a valid identifier.');
const nullableText = (max) =>
  z
    .union([z.string().trim().max(max, `Use at most ${max} characters.`), z.null()])
    .transform((value) => (value ? value : null));

export const expectedVersionSchema = z
  .number({ invalid_type_error: 'Provide the version as a number.' })
  .int('The version must be a whole number.')
  .min(1, 'The version must be at least 1.');

export function normalizeId(value) {
  return typeof value === 'string' ? value.toLowerCase() : null;
}

export function iso(value) {
  return value ? new Date(value).toISOString() : null;
}

export function requireDoctorId(tenant) {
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
export function doctorPanelPatientWhere(clinicId, doctorId) {
  return {
    OR: [
      { appointments: { some: { clinicId, doctorId } } },
      { consultations: { some: { clinicId, doctorId } } },
      { queueEntries: { some: { clinicId, assignedDoctorId: doctorId } } },
    ],
  };
}

export const labOrderItemSchema = z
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

export const labOrderBodySchema = z
  .object({
    priority: z.enum(LAB_PRIORITIES).optional().default('NORMAL'),
    notes: nullableText(1000).optional(),
    items: z
      .array(labOrderItemSchema)
      .min(1, 'Add at least one lab test.')
      .max(30, 'Add at most 30 lab tests.'),
  })
  .strict();

export const labCancelBodySchema = z
  .object({ expectedVersion: expectedVersionSchema.optional() })
  .strict();

export const labOrderInclude = {
  items: {
    orderBy: { createdAt: 'asc' },
  },
};

export function serializeLabOrder(row, { includeClinical = true } = {}) {
  return {
    id: row.id,
    clinicId: row.clinicId,
    patientId: row.patientId,
    consultationId: row.consultationId ?? null,
    orderedById: row.orderedById,
    priority: row.priority,
    status: row.status,
    notes: includeClinical ? (row.notes ?? null) : null,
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
      ...(includeClinical
        ? {
            resultSummary: item.resultSummary ?? null,
            resultValue: item.resultValue ?? null,
            resultUnit: item.resultUnit ?? null,
          }
        : {}),
    })),
  };
}

/** Resolve selected catalog tests to immutable order item snapshots. */
export async function resolveLabItems(tx, clinicId, items) {
  const resolvedItems = [];
  for (const item of items) {
    if (item.labTestId) {
      const labTest = await tx.labTest.findFirst({
        where: { id: item.labTestId, clinicId },
        select: { id: true, name: true, isActive: true },
      });
      if (!labTest || !labTest.isActive) {
        throw unprocessable('LAB_TEST_NOT_FOUND', 'One of the selected lab tests is not available.');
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
  return resolvedItems;
}

export async function enqueueLabEvent(
  tx,
  { clinicId, type, labOrder, occurredAt, doctorId, data },
) {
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

/** Resolve the doctor profile id that owns an order, for doctor-topic fanout. */
export async function doctorIdForOrderedBy(tx, clinicId, orderedById) {
  if (!orderedById) return null;
  const profile = await tx.doctorProfile.findFirst({
    where: { clinicId, membership: { userId: orderedById, clinicId } },
    select: { id: true },
  });
  return profile?.id || null;
}
