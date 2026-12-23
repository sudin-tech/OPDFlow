import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getEnv } from '../../config/env.js';
import { writeAuditLog } from '../../lib/audit.js';
import { AppError, badRequest, conflict, notFound, validationError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { prisma } from '../../lib/prisma.js';
import { enforceRateLimit } from '../../lib/rate-limit.js';
import { getStorage } from '../../lib/storage/index.js';
import {
  DOWNLOAD_URL_TTL_SECONDS,
  LOGO_MAX_BYTES,
  LOGO_MIME_EXTENSIONS,
  LOGO_MIME_TYPES,
  UPLOAD_URL_TTL_SECONDS,
  contentTypeMatches,
  mimeForExtension,
} from '../../lib/storage/constants.js';
import { matchesMagicBytes } from '../../lib/storage/magic.js';
import { parseWithSchema } from '../../lib/validation.js';
import { withTenant } from '../../lib/with-tenant.js';
import { requireAuth } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/authorize.js';

export const clinicRouter = Router();

const MAX_PAGE_SIZE = 100;
const uuidSchema = z.string().uuid('Enter a valid identifier.');
const timeStringSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:mm in 24-hour time.');
const nullableText = (max) =>
  z
    .union([z.string().trim().max(max), z.null()])
    .transform((value) => (value ? value : null));
const nullableEmail = z
  .union([z.string().trim().toLowerCase().email('Enter a valid email address.').max(160), z.null()])
  .transform((value) => (value ? value : null));
const nullablePhone = z
  .union([z.string().trim().max(30), z.null()])
  .transform((value) => (value ? value : null));

const timezoneSchema = z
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

const updateClinicBodySchema = z
  .object({
    name: z.string().trim().min(2, 'Enter the clinic name.').max(120).optional(),
    displayName: z.string().trim().min(2, 'Enter the clinic display name.').max(120).optional(),
    phone: nullablePhone.optional(),
    email: nullableEmail.optional(),
    address: nullableText(250).optional(),
    timezone: timezoneSchema.optional(),
    currency: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/, 'Use a 3-letter currency code such as NPR.')
      .optional(),
  })
  .strict();

const logoInitBodySchema = z
  .object({
    mimeType: z.enum(LOGO_MIME_TYPES, {
      errorMap: () => ({ message: 'Upload a PNG, JPEG, or WebP image.' }),
    }),
    sizeBytes: z
      .number({ invalid_type_error: 'Provide the file size in bytes.' })
      .int('File size must be a whole number of bytes.')
      .min(1, 'The file is empty.')
      .max(LOGO_MAX_BYTES, 'Clinic logos must be 512 KB or smaller.'),
  })
  .strict();

const logoCompleteBodySchema = z
  .object({
    uploadId: uuidSchema,
    mimeType: z.enum(LOGO_MIME_TYPES, {
      errorMap: () => ({ message: 'Upload a PNG, JPEG, or WebP image.' }),
    }),
    sizeBytes: z.number().int().min(1).max(LOGO_MAX_BYTES).optional(),
  })
  .strict();

const hoursBodySchema = z
  .object({
    hours: z
      .array(
        z
          .object({
            dayOfWeek: z.number().int().min(0).max(6),
            opensAt: timeStringSchema,
            closesAt: timeStringSchema,
            isClosed: z.boolean(),
          })
          .strict(),
      )
      .length(7, 'Provide opening hours for all seven days.'),
  })
  .strict()
  .superRefine((value, ctx) => {
    const days = new Set();
    value.hours.forEach((day, index) => {
      if (days.has(day.dayOfWeek)) {
        ctx.addIssue({
          code: 'custom',
          path: ['hours', index, 'dayOfWeek'],
          message: 'Each weekday can appear only once.',
        });
      }
      days.add(day.dayOfWeek);
      if (!day.isClosed) {
        const [openH, openM] = day.opensAt.split(':').map(Number);
        const [closeH, closeM] = day.closesAt.split(':').map(Number);
        if (openH * 60 + openM >= closeH * 60 + closeM) {
          ctx.addIssue({
            code: 'custom',
            path: ['hours', index, 'closesAt'],
            message: 'Closing time must be after opening time.',
          });
        }
      }
    });
    for (let day = 0; day <= 6; day += 1) {
      if (!days.has(day)) {
        ctx.addIssue({
          code: 'custom',
          path: ['hours'],
          message: 'Provide opening hours for every weekday (0-6).',
        });
      }
    }
  });

const departmentCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .min(2, 'Use at least 2 characters for the code.')
  .max(20, 'Use at most 20 characters for the code.')
  .regex(/^[A-Z0-9][A-Z0-9_-]*$/, 'Use letters, numbers, underscores, or hyphens.');

const createDepartmentBodySchema = z
  .object({
    name: z.string().trim().min(2, 'Enter the department name.').max(100),
    code: departmentCodeSchema,
    description: nullableText(300).optional(),
  })
  .strict();

const updateDepartmentBodySchema = z
  .object({
    name: z.string().trim().min(2, 'Enter the department name.').max(100).optional(),
    description: nullableText(300).optional(),
    isActive: z.boolean().optional(),
  })
  .strict();

const moneySchema = z
  .union([z.string(), z.number()])
  .transform((value) => String(value).trim())
  .refine((value) => /^\d{1,10}(?:\.\d{1,2})?$/.test(value), 'Enter an amount like 500 or 500.00.');

const createServiceBodySchema = z
  .object({
    name: z.string().trim().min(2, 'Enter the service name.').max(100),
    code: departmentCodeSchema,
    departmentId: z.string().uuid().nullable().optional(),
    defaultDurationMinutes: z.number().int().min(5).max(240).optional().default(15),
    price: moneySchema.nullable().optional(),
  })
  .strict();

const updateServiceBodySchema = z
  .object({
    name: z.string().trim().min(2, 'Enter the service name.').max(100).optional(),
    departmentId: z.string().uuid().nullable().optional(),
    defaultDurationMinutes: z.number().int().min(5).max(240).optional(),
    price: moneySchema.nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .strict();

const auditQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).optional().default(50),
  })
  .strict();

function serializeTime(date) {
  const hours = String(date.getUTCHours()).padStart(2, '0');
  const minutes = String(date.getUTCMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

function parseTimeToDate(value) {
  const [hours, minutes] = value.split(':').map(Number);
  return new Date(Date.UTC(1970, 0, 1, hours, minutes, 0));
}

function serializeHours(rows) {
  const byDay = new Map(rows.map((row) => [row.dayOfWeek, row]));
  return Array.from({ length: 7 }, (_, dayOfWeek) => {
    const row = byDay.get(dayOfWeek);
    if (!row) {
      return { dayOfWeek, opensAt: '09:00', closesAt: '17:00', isClosed: dayOfWeek === 6 };
    }
    return {
      dayOfWeek: row.dayOfWeek,
      opensAt: serializeTime(row.opensAt),
      closesAt: serializeTime(row.closesAt),
      isClosed: row.isClosed,
    };
  });
}

async function signedLogo(clinic) {
  if (!clinic.logoKey) return { logoUrl: null, logoExpiresAt: null };
  try {
    const extension = String(clinic.logoKey).split('.').pop();
    const signed = await getStorage().createDownloadUrl({
      key: clinic.logoKey,
      expiresInSeconds: DOWNLOAD_URL_TTL_SECONDS,
      downloadName: `${clinic.slug || 'clinic'}-logo`,
      mimeType: mimeForExtension(extension),
    });
    return { logoUrl: signed.url, logoExpiresAt: signed.expiresAt };
  } catch (error) {
    logger.warn(
      { event: 'clinic.logo_signing_failed', clinicId: clinic.id, errorName: error?.name || 'Error' },
      'Could not sign clinic logo URL',
    );
    return { logoUrl: null, logoExpiresAt: null };
  }
}

async function serializeClinicProfile(clinic) {
  const logo = await signedLogo(clinic);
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
    logoUrl: logo.logoUrl,
    logoExpiresAt: logo.logoExpiresAt,
    createdAt: clinic.createdAt.toISOString(),
    updatedAt: clinic.updatedAt.toISOString(),
  };
}

function serializeDepartment(department) {
  return {
    id: department.id,
    name: department.name,
    code: department.code,
    description: department.description ?? null,
    isActive: department.isActive,
    serviceCount:
      typeof department._count?.services === 'number'
        ? department._count.services
        : Array.isArray(department.services)
          ? department.services.length
          : 0,
    createdAt: department.createdAt.toISOString(),
    updatedAt: department.updatedAt.toISOString(),
  };
}

function serializeService(service) {
  return {
    id: service.id,
    name: service.name,
    code: service.code,
    departmentId: service.departmentId ?? null,
    department: service.department
      ? { id: service.department.id, name: service.department.name, code: service.department.code }
      : null,
    defaultDurationMinutes: service.defaultDurationMinutes,
    price: service.price === null || service.price === undefined ? null : service.price.toString(),
    isActive: service.isActive,
    createdAt: service.createdAt.toISOString(),
    updatedAt: service.updatedAt.toISOString(),
  };
}

/* -------------------------------------------------------------------------- */
/* Clinic profile and logo                                                     */
/* -------------------------------------------------------------------------- */

clinicRouter.get(
  '/clinic',
  requireAuth,
  requirePermission('clinic.settings.read'),
  async (req, res, next) => {
    try {
      const result = await withTenant(req.tenant, async (tx) => {
        const clinic = await tx.clinic.findUnique({
          where: { id: req.tenant.clinicId },
          include: { openingHours: { orderBy: { dayOfWeek: 'asc' } } },
        });
        if (!clinic) throw notFound('Clinic not found.');
        return clinic;
      });
      const { openingHours, ...clinicRow } = result;
      const profile = await serializeClinicProfile(clinicRow);
      res.json({ clinic: profile, hours: serializeHours(openingHours) });
    } catch (error) {
      next(error);
    }
  },
);

clinicRouter.patch(
  '/clinic',
  requireAuth,
  requirePermission('clinic.settings.manage'),
  async (req, res, next) => {
    try {
      const body = parseWithSchema(updateClinicBodySchema, req.body, 'Check the clinic details.');
      if (Object.keys(body).length === 0) {
        throw validationError([{ field: '(root)', message: 'Provide at least one field to update.' }]);
      }
      const updated = await withTenant(req.tenant, async (tx) => {
        const existing = await tx.clinic.findUnique({ where: { id: req.tenant.clinicId } });
        if (!existing) throw notFound('Clinic not found.');
        const changedFields = Object.keys(body).filter(
          (field) => (existing[field] ?? null) !== (body[field] ?? null),
        );
        if (changedFields.length === 0) return existing;
        const clinic = await tx.clinic.update({
          where: { id: req.tenant.clinicId },
          data: body,
        });
        await writeAuditLog(
          {
            clinicId: req.tenant.clinicId,
            actorUserId: req.tenant.userId,
            action: 'clinic.updated',
            entityType: 'Clinic',
            entityId: req.tenant.clinicId,
            metadata: { changedFields },
          },
          tx,
        );
        return clinic;
      });
      res.json({ clinic: await serializeClinicProfile(updated) });
    } catch (error) {
      next(error);
    }
  },
);

clinicRouter.post(
  '/clinic/logo',
  requireAuth,
  requirePermission('clinic.settings.manage'),
  async (req, res, next) => {
    try {
      enforceRateLimit(`clinic-logo-sign:${req.tenant.userId}`, { limit: 30, windowMs: 60 * 60_000 });
      const body = parseWithSchema(logoInitBodySchema, req.body, 'Check the logo file.');
      const env = getEnv();
      const allowed = env.UPLOAD_ALLOWED_MIME.split(',')
        .map((value) => value.trim().toLowerCase())
        .filter(Boolean);
      if (!allowed.includes(body.mimeType)) {
        throw badRequest('This image type is not enabled for uploads.');
      }
      const uploadId = crypto.randomUUID();
      const extension = LOGO_MIME_EXTENSIONS[body.mimeType];
      const key = `clinics/${req.tenant.clinicId}/branding/logo/${uploadId}.${extension}`;
      const signed = await getStorage().createUploadUrl({
        key,
        mimeType: body.mimeType,
        sizeBytes: body.sizeBytes,
        expiresInSeconds: UPLOAD_URL_TTL_SECONDS,
      });
      res.status(201).json({
        uploadId,
        uploadUrl: signed.url,
        method: signed.method,
        headers: signed.headers,
        expiresAt: signed.expiresAt,
        maxBytes: LOGO_MAX_BYTES,
      });
    } catch (error) {
      next(error);
    }
  },
);

clinicRouter.post(
  '/clinic/logo/complete',
  requireAuth,
  requirePermission('clinic.settings.manage'),
  async (req, res, next) => {
    try {
      enforceRateLimit(`clinic-logo-complete:${req.tenant.userId}`, { limit: 60, windowMs: 60 * 60_000 });
      const body = parseWithSchema(logoCompleteBodySchema, req.body, 'Check the uploaded logo.');
      const extension = LOGO_MIME_EXTENSIONS[body.mimeType];
      const key = `clinics/${req.tenant.clinicId}/branding/logo/${body.uploadId}.${extension}`;
      const storage = getStorage();
      const head = await storage.headObject({ key });
      if (!head) {
        throw new AppError(404, 'UPLOAD_NOT_FOUND', 'The uploaded logo was not found. Upload the file and try again.');
      }
      const cleanup = async () => {
        try {
          await storage.deleteObject({ key });
        } catch (error) {
          logger.warn(
            { event: 'clinic.logo_cleanup_failed', clinicId: req.tenant.clinicId, errorName: error?.name || 'Error' },
            'Could not remove an invalid logo upload',
          );
        }
      };
      if (head.size <= 0 || head.size > LOGO_MAX_BYTES) {
        await cleanup();
        throw badRequest('Clinic logos must be 512 KB or smaller.');
      }
      if (body.sizeBytes !== undefined && head.size !== body.sizeBytes) {
        throw badRequest('The uploaded file size does not match the declared size.');
      }
      if (!contentTypeMatches(head.contentType, body.mimeType)) {
        await cleanup();
        throw badRequest('The uploaded file type does not match its contents.');
      }
      let bytes;
      try {
        bytes = await storage.getObjectBytes({ key, maxBytes: LOGO_MAX_BYTES });
      } catch (error) {
        await cleanup();
        if (error instanceof AppError) throw error;
        throw badRequest('The uploaded logo could not be read.');
      }
      if (!matchesMagicBytes(bytes, body.mimeType)) {
        await cleanup();
        throw new AppError(
          400,
          'FILE_CONTENT_MISMATCH',
          'The uploaded file is not a valid PNG, JPEG, or WebP image.',
        );
      }

      let oldKey = null;
      let updated;
      try {
        updated = await withTenant(req.tenant, async (tx) => {
          const existing = await tx.clinic.findUnique({
            where: { id: req.tenant.clinicId },
            select: { id: true, logoKey: true },
          });
          if (!existing) throw notFound('Clinic not found.');
          oldKey = existing.logoKey;
          const clinic = await tx.clinic.update({
            where: { id: req.tenant.clinicId },
            data: { logoKey: key },
          });
          await writeAuditLog(
            {
              clinicId: req.tenant.clinicId,
              actorUserId: req.tenant.userId,
              action: 'clinic.logo_updated',
              entityType: 'Clinic',
              entityId: req.tenant.clinicId,
              metadata: { mimeType: body.mimeType, sizeBytes: head.size },
            },
            tx,
          );
          return clinic;
        });
      } catch (error) {
        await cleanup();
        throw error;
      }
      if (oldKey && oldKey !== key) {
        try {
          await storage.deleteObject({ key: oldKey });
        } catch (error) {
          logger.warn(
            { event: 'clinic.old_logo_cleanup_failed', clinicId: req.tenant.clinicId, errorName: error?.name || 'Error' },
            'Could not remove the previous clinic logo',
          );
        }
      }
      res.json({ clinic: await serializeClinicProfile(updated) });
    } catch (error) {
      next(error);
    }
  },
);

/* -------------------------------------------------------------------------- */
/* Opening hours                                                               */
/* -------------------------------------------------------------------------- */

clinicRouter.get(
  '/clinic/hours',
  requireAuth,
  requirePermission('clinic.settings.read'),
  async (req, res, next) => {
    try {
      const rows = await withTenant(req.tenant, (tx) =>
        tx.clinicOpeningHour.findMany({
          where: { clinicId: req.tenant.clinicId },
          orderBy: { dayOfWeek: 'asc' },
        }),
      );
      res.json({ hours: serializeHours(rows) });
    } catch (error) {
      next(error);
    }
  },
);

clinicRouter.put(
  '/clinic/hours',
  requireAuth,
  requirePermission('clinic.settings.manage'),
  async (req, res, next) => {
    try {
      const body = parseWithSchema(hoursBodySchema, req.body, 'Check the opening hours.');
      const rows = await withTenant(req.tenant, async (tx) => {
        for (const day of body.hours) {
          const data = {
            opensAt: parseTimeToDate(day.opensAt),
            closesAt: parseTimeToDate(day.closesAt),
            isClosed: day.isClosed,
          };
          await tx.clinicOpeningHour.upsert({
            where: {
              clinicId_dayOfWeek: { clinicId: req.tenant.clinicId, dayOfWeek: day.dayOfWeek },
            },
            update: data,
            create: { clinicId: req.tenant.clinicId, dayOfWeek: day.dayOfWeek, ...data },
          });
        }
        await writeAuditLog(
          {
            clinicId: req.tenant.clinicId,
            actorUserId: req.tenant.userId,
            action: 'clinic.hours_updated',
            entityType: 'ClinicOpeningHour',
            entityId: null,
            metadata: { days: 7 },
          },
          tx,
        );
        return tx.clinicOpeningHour.findMany({
          where: { clinicId: req.tenant.clinicId },
          orderBy: { dayOfWeek: 'asc' },
        });
      });
      res.json({ hours: serializeHours(rows) });
    } catch (error) {
      next(error);
    }
  },
);

/* -------------------------------------------------------------------------- */
/* Departments                                                                 */
/* -------------------------------------------------------------------------- */

clinicRouter.get(
  '/clinic/departments',
  requireAuth,
  requirePermission('clinic.settings.read'),
  async (req, res, next) => {
    try {
      const departments = await withTenant(req.tenant, (tx) =>
        tx.department.findMany({
          where: { clinicId: req.tenant.clinicId },
          orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
          include: { _count: { select: { services: true } } },
        }),
      );
      res.json({ departments: departments.map(serializeDepartment) });
    } catch (error) {
      next(error);
    }
  },
);

clinicRouter.post(
  '/clinic/departments',
  requireAuth,
  requirePermission('clinic.settings.manage'),
  async (req, res, next) => {
    try {
      const body = parseWithSchema(createDepartmentBodySchema, req.body, 'Check the department details.');
      try {
        const department = await withTenant(req.tenant, async (tx) => {
          const duplicate = await tx.department.findFirst({
            where: { clinicId: req.tenant.clinicId, code: body.code },
            select: { id: true },
          });
          if (duplicate) throw conflict('DEPARTMENT_CODE_TAKEN', 'A department with this code already exists.');
          const created = await tx.department.create({
            data: {
              id: crypto.randomUUID(),
              clinicId: req.tenant.clinicId,
              name: body.name,
              code: body.code,
              description: body.description ?? null,
            },
            include: { _count: { select: { services: true } } },
          });
          await writeAuditLog(
            {
              clinicId: req.tenant.clinicId,
              actorUserId: req.tenant.userId,
              action: 'department.created',
              entityType: 'Department',
              entityId: created.id,
              metadata: { code: created.code },
            },
            tx,
          );
          return created;
        });
        res.status(201).json({ department: serializeDepartment(department) });
      } catch (error) {
        if (error?.code === 'P2002') {
          throw conflict('DEPARTMENT_CODE_TAKEN', 'A department with this code already exists.');
        }
        throw error;
      }
    } catch (error) {
      next(error);
    }
  },
);

clinicRouter.patch(
  '/clinic/departments/:id',
  requireAuth,
  requirePermission('clinic.settings.manage'),
  async (req, res, next) => {
    try {
      const id = parseWithSchema(uuidSchema, req.params.id, 'Department not found.');
      const body = parseWithSchema(updateDepartmentBodySchema, req.body, 'Check the department details.');
      const changedFields = Object.keys(body);
      if (changedFields.length === 0) {
        throw validationError([{ field: '(root)', message: 'Provide at least one field to update.' }]);
      }
      const updated = await withTenant(req.tenant, async (tx) => {
        const existing = await tx.department.findFirst({
          where: { id, clinicId: req.tenant.clinicId },
        });
        if (!existing) throw notFound('Department not found.');
        const department = await tx.department.update({
          where: { id },
          data: body,
          include: { _count: { select: { services: true } } },
        });
        await writeAuditLog(
          {
            clinicId: req.tenant.clinicId,
            actorUserId: req.tenant.userId,
            action: 'department.updated',
            entityType: 'Department',
            entityId: id,
            metadata: { changedFields },
          },
          tx,
        );
        return department;
      });
      res.json({ department: serializeDepartment(updated) });
    } catch (error) {
      next(error);
    }
  },
);

clinicRouter.delete(
  '/clinic/departments/:id',
  requireAuth,
  requirePermission('clinic.settings.manage'),
  async (req, res, next) => {
    try {
      const id = parseWithSchema(uuidSchema, req.params.id, 'Department not found.');
      const department = await withTenant(req.tenant, async (tx) => {
        const existing = await tx.department.findFirst({
          where: { id, clinicId: req.tenant.clinicId },
        });
        if (!existing) throw notFound('Department not found.');
        const updated = await tx.department.update({
          where: { id },
          data: { isActive: false },
          include: { _count: { select: { services: true } } },
        });
        await writeAuditLog(
          {
            clinicId: req.tenant.clinicId,
            actorUserId: req.tenant.userId,
            action: 'department.deactivated',
            entityType: 'Department',
            entityId: id,
            metadata: { code: existing.code },
          },
          tx,
        );
        return updated;
      });
      res.json({ department: serializeDepartment(department) });
    } catch (error) {
      next(error);
    }
  },
);

/* -------------------------------------------------------------------------- */
/* Services                                                                    */
/* -------------------------------------------------------------------------- */

async function assertDepartmentInClinic(tx, clinicId, departmentId) {
  if (!departmentId) return;
  const department = await tx.department.findFirst({
    where: { id: departmentId, clinicId },
    select: { id: true },
  });
  if (!department) {
    throw validationError(
      [{ field: 'departmentId', message: 'Choose a department that belongs to this clinic.' }],
      'Check the service details.',
    );
  }
}

clinicRouter.get(
  '/clinic/services',
  requireAuth,
  requirePermission('clinic.settings.read'),
  async (req, res, next) => {
    try {
      const services = await withTenant(req.tenant, (tx) =>
        tx.service.findMany({
          where: { clinicId: req.tenant.clinicId },
          orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
          include: { department: { select: { id: true, name: true, code: true } } },
        }),
      );
      res.json({ services: services.map(serializeService) });
    } catch (error) {
      next(error);
    }
  },
);

clinicRouter.post(
  '/clinic/services',
  requireAuth,
  requirePermission('clinic.settings.manage'),
  async (req, res, next) => {
    try {
      const body = parseWithSchema(createServiceBodySchema, req.body, 'Check the service details.');
      try {
        const service = await withTenant(req.tenant, async (tx) => {
          await assertDepartmentInClinic(tx, req.tenant.clinicId, body.departmentId ?? null);
          const duplicate = await tx.service.findFirst({
            where: { clinicId: req.tenant.clinicId, code: body.code },
            select: { id: true },
          });
          if (duplicate) throw conflict('SERVICE_CODE_TAKEN', 'A service with this code already exists.');
          const created = await tx.service.create({
            data: {
              id: crypto.randomUUID(),
              clinicId: req.tenant.clinicId,
              departmentId: body.departmentId ?? null,
              name: body.name,
              code: body.code,
              defaultDurationMinutes: body.defaultDurationMinutes,
              price: body.price ?? null,
            },
            include: { department: { select: { id: true, name: true, code: true } } },
          });
          await writeAuditLog(
            {
              clinicId: req.tenant.clinicId,
              actorUserId: req.tenant.userId,
              action: 'service.created',
              entityType: 'Service',
              entityId: created.id,
              metadata: { code: created.code, departmentId: created.departmentId },
            },
            tx,
          );
          return created;
        });
        res.status(201).json({ service: serializeService(service) });
      } catch (error) {
        if (error?.code === 'P2002') {
          throw conflict('SERVICE_CODE_TAKEN', 'A service with this code already exists.');
        }
        throw error;
      }
    } catch (error) {
      next(error);
    }
  },
);

clinicRouter.patch(
  '/clinic/services/:id',
  requireAuth,
  requirePermission('clinic.settings.manage'),
  async (req, res, next) => {
    try {
      const id = parseWithSchema(uuidSchema, req.params.id, 'Service not found.');
      const body = parseWithSchema(updateServiceBodySchema, req.body, 'Check the service details.');
      const changedFields = Object.keys(body);
      if (changedFields.length === 0) {
        throw validationError([{ field: '(root)', message: 'Provide at least one field to update.' }]);
      }
      const updated = await withTenant(req.tenant, async (tx) => {
        const existing = await tx.service.findFirst({
          where: { id, clinicId: req.tenant.clinicId },
        });
        if (!existing) throw notFound('Service not found.');
        if (body.departmentId !== undefined) {
          await assertDepartmentInClinic(tx, req.tenant.clinicId, body.departmentId);
        }
        const service = await tx.service.update({
          where: { id },
          data: {
            ...(body.name !== undefined ? { name: body.name } : {}),
            ...(body.departmentId !== undefined ? { departmentId: body.departmentId } : {}),
            ...(body.defaultDurationMinutes !== undefined
              ? { defaultDurationMinutes: body.defaultDurationMinutes }
              : {}),
            ...(body.price !== undefined ? { price: body.price } : {}),
            ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
          },
          include: { department: { select: { id: true, name: true, code: true } } },
        });
        await writeAuditLog(
          {
            clinicId: req.tenant.clinicId,
            actorUserId: req.tenant.userId,
            action: 'service.updated',
            entityType: 'Service',
            entityId: id,
            metadata: { changedFields },
          },
          tx,
        );
        return service;
      });
      res.json({ service: serializeService(updated) });
    } catch (error) {
      next(error);
    }
  },
);

/* -------------------------------------------------------------------------- */
/* Clinic audit log                                                            */
/* -------------------------------------------------------------------------- */

clinicRouter.get(
  '/clinic/audit',
  requireAuth,
  requirePermission('clinic.audit.read'),
  async (req, res, next) => {
    try {
      const query = parseWithSchema(auditQuerySchema, req.query, 'Invalid audit filters.');
      const result = await withTenant(req.tenant, async (tx) => {
        const where = { clinicId: req.tenant.clinicId };
        const [total, logs] = await Promise.all([
          tx.auditLog.count({ where }),
          tx.auditLog.findMany({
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
            },
          }),
        ]);
        return { total, logs };
      });
      // auth_users is service-only under RLS, so resolve actor display fields
      // after the tenant transaction using only the IDs present in these logs.
      const actorIds = [
        ...new Set(result.logs.map((log) => log.actorUserId).filter(Boolean)),
      ];
      const actors = actorIds.length
        ? await prisma.user.findMany({
            where: { id: { in: actorIds } },
            select: { id: true, name: true, email: true },
          })
        : [];
      const actorsById = new Map(actors.map((actor) => [actor.id, actor]));
      res.json({
        logs: result.logs.map((log) => {
          const actor = log.actorUserId ? actorsById.get(log.actorUserId) : null;
          return {
            id: log.id,
            clinicId: log.clinicId,
            actorUserId: log.actorUserId,
            actor: actor ? { id: actor.id, name: actor.name, email: actor.email } : null,
            action: log.action,
            entityType: log.entityType,
            entityId: log.entityId,
            metadata: log.metadata ?? null,
            createdAt: log.createdAt.toISOString(),
          };
        }),
        pagination: {
          page: query.page,
          limit: query.limit,
          total: result.total,
          totalPages: Math.max(1, Math.ceil(result.total / query.limit)),
        },
      });
    } catch (error) {
      next(error);
    }
  },
);
