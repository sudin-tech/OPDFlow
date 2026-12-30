import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getEnv } from '../../config/env.js';
import { writeAuditLog } from '../../lib/audit.js';
import { AppError, badRequest, conflict, forbidden, notFound, unprocessable } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { prisma } from '../../lib/prisma.js';
import { enforceRateLimit } from '../../lib/rate-limit.js';
import { nextEntityVersion, publishRealtimeEvents, clinicTopic, enqueueRealtimeEvent } from '../../lib/realtime-publish.js';
import { getStorage } from '../../lib/storage/index.js';
import {
  DOCUMENT_MIME_EXTENSIONS,
  DOWNLOAD_URL_TTL_SECONDS,
  UPLOAD_URL_TTL_SECONDS,
  contentTypeMatches,
  extensionForMime,
} from '../../lib/storage/constants.js';
import { matchesMagicBytes } from '../../lib/storage/magic.js';
import { generateOpaqueToken, hashOpaqueToken } from '../../lib/tokens.js';
import { parseWithSchema } from '../../lib/validation.js';
import { withTenant } from '../../lib/with-tenant.js';
import { requireAuth } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/authorize.js';
import { doctorPanelPatientWhere, normalizeId, requireDoctorId } from '../lab/lab-shared.js';

export const documentsRouter = Router();
export const publicDocumentsRouter = Router();

const DOCUMENT_KINDS = Object.freeze([
  'LAB_REPORT',
  'REFERRAL',
  'PRESCRIPTION_SCAN',
  'CONSENT',
  'IDENTITY',
  'OTHER',
]);
const RECEPTION_KINDS = new Set(['CONSENT', 'IDENTITY']);

const uuidSchema = z.string().uuid('Enter a valid identifier.');
const nullableText = (max) =>
  z
    .union([z.string().trim().max(max, `Use at most ${max} characters.`), z.null()])
    .transform((value) => (value ? value : null));

const paramsSchema = z.object({ id: uuidSchema }).strict();
const shareParamsSchema = z.object({ id: uuidSchema, shareId: uuidSchema }).strict();

const uploadBodySchema = z
  .object({
    patientId: uuidSchema,
    consultationId: z.union([uuidSchema, z.null()]).optional(),
    labOrderId: z.union([uuidSchema, z.null()]).optional(),
    kind: z.enum(DOCUMENT_KINDS),
    title: nullableText(200).optional(),
    mimeType: z.string().trim().min(1, 'Choose a file type.').max(120),
    sizeBytes: z
      .number({ invalid_type_error: 'Provide the file size in bytes.' })
      .int('The file size must be a whole number of bytes.')
      .positive('The file cannot be empty.'),
    checksumSha256: z
      .string()
      .trim()
      .regex(/^[a-fA-F0-9]{64}$/, 'The checksum must be a SHA-256 hex digest.')
      .transform((value) => value.toLowerCase())
      .optional(),
  })
  .strict();

const completeBodySchema = z
  .object({
    checksumSha256: z
      .string()
      .trim()
      .regex(/^[a-fA-F0-9]{64}$/, 'The checksum must be a SHA-256 hex digest.')
      .transform((value) => value.toLowerCase())
      .optional(),
  })
  .strict();

const listQuerySchema = z
  .object({
    patientId: uuidSchema.optional(),
    consultationId: uuidSchema.optional(),
    labOrderId: uuidSchema.optional(),
    kind: z.enum(DOCUMENT_KINDS).optional(),
    status: z.enum(['PENDING', 'READY', 'QUARANTINED']).optional(),
    limit: z.coerce
      .number({ invalid_type_error: 'Provide a limit as a number.' })
      .int('The limit must be a whole number.')
      .min(1, 'Use at least 1 item.')
      .max(100, 'Use at most 100 items.')
      .optional()
      .default(50),
  })
  .strict();

const shareCreateBodySchema = z
  .object({
    expiresInHours: z
      .number({ invalid_type_error: 'Provide the expiry in hours as a number.' })
      .int('The expiry must be a whole number of hours.')
      .min(1, 'Shares must last at least 1 hour.')
      .max(168, 'Shares can last at most 168 hours.')
      .optional()
      .default(24),
    maxAccesses: z
      .union([
        z
          .number({ invalid_type_error: 'Provide max accesses as a number.' })
          .int('Max accesses must be a whole number.')
          .min(1, 'Allow at least 1 access.')
          .max(50, 'Allow at most 50 accesses.'),
        z.null(),
      ])
      .optional()
      .default(null),
  })
  .strict();

const resolveBodySchema = z
  .object({
    token: z.string().trim().min(1, 'A share token is required.').max(256),
  })
  .strict();

function clientIp(req) {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function hashIp(req) {
  const secret = getEnv().BETTER_AUTH_SECRET || 'opdflow-share-ip';
  return crypto.createHash('sha256').update(`${secret}:${clientIp(req)}`).digest('hex');
}

function truncateUserAgent(req) {
  const raw = req.get?.('user-agent');
  if (typeof raw !== 'string' || raw.trim().length === 0) return null;
  return raw.trim().slice(0, 200);
}

function documentWhereForTenant(tenant, { doctorId = null } = {}) {
  const where = { clinicId: tenant.clinicId };
  if (tenant.role === 'RECEPTIONIST') {
    where.kind = { in: [...RECEPTION_KINDS] };
  } else if (tenant.role === 'LAB_TECHNICIAN') {
    where.OR = [{ kind: 'LAB_REPORT' }, { labOrderId: { not: null } }];
  }
  if (tenant.role === 'DOCTOR') {
    where.patient = doctorPanelPatientWhere(tenant.clinicId, doctorId);
  }
  return where;
}

function canUploadKind(role, kind, labOrderId) {
  if (role === 'CLINIC_ADMIN' || role === 'DOCTOR' || role === 'NURSE') return true;
  if (role === 'RECEPTIONIST') return RECEPTION_KINDS.has(kind);
  if (role === 'LAB_TECHNICIAN') return kind === 'LAB_REPORT' || Boolean(labOrderId);
  return false;
}

function canDeleteDocument(tenant, document) {
  return (
    tenant.role === 'CLINIC_ADMIN' ||
    tenant.role === 'DOCTOR' ||
    normalizeId(document.uploadedById) === normalizeId(tenant.userId)
  );
}

function serializeDocument(row, { includePatient = false } = {}) {
  const payload = {
    id: row.id,
    clinicId: row.clinicId,
    patientId: row.patientId,
    consultationId: row.consultationId ?? null,
    labOrderId: row.labOrderId ?? null,
    uploadedById: row.uploadedById,
    kind: row.kind,
    status: row.status,
    title: row.title ?? null,
    mimeType: row.mimeType,
    sizeBytes: Number(row.sizeBytes),
    checksumSha256: row.checksumSha256 ?? null,
    createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : null,
    updatedAt: row.updatedAt ? new Date(row.updatedAt).toISOString() : null,
  };
  if (includePatient && row.patient) {
    payload.patient = {
      id: row.patient.id,
      patientCode: row.patient.patientCode,
      fullName: row.patient.fullName,
    };
  }
  return payload;
}

function serializeShare(row) {
  return {
    id: row.id,
    documentId: row.documentId,
    createdById: row.createdById,
    expiresAt: new Date(row.expiresAt).toISOString(),
    maxAccesses: row.maxAccesses ?? null,
    accessCount: row.accessCount,
    revokedAt: row.revokedAt ? new Date(row.revokedAt).toISOString() : null,
    createdAt: new Date(row.createdAt).toISOString(),
    updatedAt: new Date(row.updatedAt).toISOString(),
  };
}

function allowedDocumentMimes() {
  const env = getEnv();
  const configured = env.UPLOAD_ALLOWED_MIME.split(',')
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
  return configured.filter((mime) => DOCUMENT_MIME_EXTENSIONS[mime]);
}

function documentDownloadName(document) {
  const extension = extensionForMime(document.mimeType) || 'bin';
  const base = String(document.title || 'document')
    .replace(/[\r\n"\\/]/g, '_')
    .trim()
    .slice(0, 80);
  return `${base || 'document'}.${extension}`;
}

async function enqueueDocumentEvent(tx, { clinicId, document, occurredAt }) {
  const entityVersion = await nextEntityVersion(tx, 'document', document.id);
  return enqueueRealtimeEvent(tx, {
    topic: clinicTopic(clinicId, 'documents'),
    type: 'document.updated',
    clinicId,
    entityId: document.id,
    entityVersion,
    data: { kind: document.kind, status: document.status },
    occurredAt,
  });
}

/* -------------------------------------------------------------------------- */
/* Upload                                                                     */
/* -------------------------------------------------------------------------- */

documentsRouter.post(
  '/documents/uploads',
  requireAuth,
  requirePermission('documents.upload'),
  async (req, res, next) => {
    try {
      const tenant = req.tenant;
      enforceRateLimit(`document-upload-sign:${tenant.clinicId}:${tenant.userId}`, {
        limit: 30,
        windowMs: 60 * 60_000,
      });
      const body = parseWithSchema(uploadBodySchema, req.body ?? {}, 'Check the document upload.');
      const env = getEnv();
      const mimeType = body.mimeType.toLowerCase();
      const extension = extensionForMime(mimeType);
      if (!extension || !allowedDocumentMimes().includes(mimeType)) {
        throw badRequest('This file type is not allowed. Upload PDF, JPEG, PNG, or WebP files.');
      }
      if (body.sizeBytes > env.UPLOAD_MAX_BYTES) {
        throw badRequest(`Documents must be ${Math.floor(env.UPLOAD_MAX_BYTES / (1024 * 1024))} MB or smaller.`);
      }
      if (!canUploadKind(tenant.role, body.kind, body.labOrderId)) {
        throw forbidden('FORBIDDEN', 'Your role cannot upload this kind of document.');
      }
      const doctorId = tenant.role === 'DOCTOR' ? requireDoctorId(tenant) : null;

      const document = await withTenant(tenant, async (tx) => {
        const patient = await tx.patientProfile.findFirst({
          where: {
            id: body.patientId,
            clinicId: tenant.clinicId,
            ...(doctorId ? doctorPanelPatientWhere(tenant.clinicId, doctorId) : {}),
          },
          select: { id: true },
        });
        if (!patient) throw notFound('Patient not found.');

        if (body.consultationId) {
          const consultation = await tx.consultation.findFirst({
            where: {
              id: body.consultationId,
              clinicId: tenant.clinicId,
              ...(doctorId ? { doctorId } : {}),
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
        }

        if (body.labOrderId) {
          const labOrder = await tx.labOrder.findFirst({
            where: {
              id: body.labOrderId,
              clinicId: tenant.clinicId,
              ...(doctorId ? { orderedById: tenant.userId } : {}),
            },
            select: { id: true, patientId: true },
          });
          if (!labOrder) throw notFound('Lab order not found.');
          if (labOrder.patientId !== patient.id) {
            throw unprocessable(
              'PATIENT_MISMATCH',
              'The lab order does not belong to the selected patient.',
            );
          }
        }

        const documentId = crypto.randomUUID();
        const storageKey = `clinics/${tenant.clinicId}/documents/${documentId}/${crypto.randomUUID()}.${extension}`;
        const created = await tx.document.create({
          data: {
            id: documentId,
            clinicId: tenant.clinicId,
            patientId: patient.id,
            consultationId: body.consultationId || null,
            labOrderId: body.labOrderId || null,
            uploadedById: tenant.userId,
            kind: body.kind,
            status: 'PENDING',
            storageKey,
            mimeType,
            sizeBytes: BigInt(body.sizeBytes),
            checksumSha256: body.checksumSha256 ?? null,
            title: body.title ?? null,
          },
        });
        await writeAuditLog(
          {
            clinicId: tenant.clinicId,
            actorUserId: tenant.userId,
            action: 'document.upload_initiated',
            entityType: 'Document',
            entityId: created.id,
            metadata: {
              patientId: patient.id,
              kind: created.kind,
              mimeType: created.mimeType,
              sizeBytes: Number(created.sizeBytes),
            },
          },
          tx,
        );
        return created;
      });

      const signed = await getStorage().createUploadUrl({
        key: document.storageKey,
        mimeType: document.mimeType,
        sizeBytes: Number(document.sizeBytes),
        expiresInSeconds: UPLOAD_URL_TTL_SECONDS,
      });
      res.status(201).json({
        documentId: document.id,
        uploadUrl: signed.url,
        method: signed.method,
        headers: signed.headers,
        expiresAt: signed.expiresAt,
        maxBytes: env.UPLOAD_MAX_BYTES,
      });
    } catch (error) {
      next(error);
    }
  },
);

documentsRouter.post(
  '/documents/:id/upload-url',
  requireAuth,
  requirePermission('documents.upload'),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(paramsSchema, req.params, 'Document not found.');
      const tenant = req.tenant;
      enforceRateLimit(`document-upload-resign:${tenant.clinicId}:${tenant.userId}`, {
        limit: 60,
        windowMs: 60 * 60_000,
      });
      const doctorId = tenant.role === 'DOCTOR' ? requireDoctorId(tenant) : null;
      const document = await withTenant(tenant, (tx) =>
        tx.document.findFirst({
          where: {
            id: params.id,
            ...documentWhereForTenant(tenant, { doctorId }),
          },
        }),
      );
      if (!document) throw notFound('Document not found.');
      if (document.status !== 'PENDING') {
        throw conflict('DOCUMENT_NOT_PENDING', 'Only pending uploads can be re-signed.');
      }
      if (
        tenant.role !== 'CLINIC_ADMIN' &&
        normalizeId(document.uploadedById) !== normalizeId(tenant.userId)
      ) {
        throw forbidden('FORBIDDEN', 'Only the uploader can re-sign this upload.');
      }
      const signed = await getStorage().createUploadUrl({
        key: document.storageKey,
        mimeType: document.mimeType,
        sizeBytes: Number(document.sizeBytes),
        expiresInSeconds: UPLOAD_URL_TTL_SECONDS,
      });
      res.json({
        documentId: document.id,
        uploadUrl: signed.url,
        method: signed.method,
        headers: signed.headers,
        expiresAt: signed.expiresAt,
        maxBytes: getEnv().UPLOAD_MAX_BYTES,
      });
    } catch (error) {
      next(error);
    }
  },
);

documentsRouter.post(
  '/documents/:id/complete',
  requireAuth,
  requirePermission('documents.upload'),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(paramsSchema, req.params, 'Document not found.');
      const body = parseWithSchema(completeBodySchema, req.body ?? {}, 'Check the upload completion.');
      const tenant = req.tenant;
      const env = getEnv();
      enforceRateLimit(`document-complete:${tenant.clinicId}:${tenant.userId}`, {
        limit: 120,
        windowMs: 60 * 60_000,
      });
      const doctorId = tenant.role === 'DOCTOR' ? requireDoctorId(tenant) : null;

      const document = await withTenant(tenant, (tx) =>
        tx.document.findFirst({
          where: { id: params.id, ...documentWhereForTenant(tenant, { doctorId }) },
        }),
      );
      if (!document || document.status === 'DELETED') throw notFound('Document not found.');
      if (document.status === 'READY') {
        res.json({ document: serializeDocument(document) });
        return;
      }
      if (document.status === 'QUARANTINED') {
        throw conflict('DOCUMENT_QUARANTINED', 'This document failed validation and cannot be used.');
      }

      const storage = getStorage();
      const head = await storage.headObject({ key: document.storageKey });
      if (!head) {
        throw new AppError(
          404,
          'UPLOAD_NOT_FOUND',
          'The uploaded file was not found. Upload the file and try again.',
        );
      }

      const now = new Date();
      let quarantined = false;
      let quarantineError = null;
      let finalRow = null;
      let event = null;

      try {
        const declaredSize = Number(document.sizeBytes);
        if (head.size <= 0 || head.size > env.UPLOAD_MAX_BYTES || head.size !== declaredSize) {
          quarantined = true;
          quarantineError = badRequest('The uploaded file size does not match the declared size.');
        } else if (!contentTypeMatches(head.contentType, document.mimeType)) {
          quarantined = true;
          quarantineError = badRequest('The uploaded file type does not match its contents.');
        } else {
          let bytes;
          try {
            bytes = await storage.getObjectBytes({
              key: document.storageKey,
              maxBytes: env.UPLOAD_MAX_BYTES,
            });
          } catch (error) {
            if (error instanceof AppError) throw error;
            quarantined = true;
            quarantineError = badRequest('The uploaded file could not be read.');
          }
          if (!quarantined) {
            if (bytes.length !== head.size || !matchesMagicBytes(bytes, document.mimeType)) {
              quarantined = true;
              quarantineError = new AppError(
                422,
                'FILE_CONTENT_MISMATCH',
                'The uploaded file is not a valid PDF, JPEG, PNG, or WebP file.',
              );
            } else {
              const checksum = crypto.createHash('sha256').update(bytes).digest('hex');
              const expected = body.checksumSha256 || document.checksumSha256;
              if (expected && checksum !== expected) {
                quarantined = true;
                quarantineError = new AppError(
                  422,
                  'CHECKSUM_MISMATCH',
                  'The uploaded file did not match its declared checksum.',
                );
              } else {
                finalRow = await withTenant(tenant, async (tx) => {
                  const updated = await tx.document.updateMany({
                    where: {
                      id: document.id,
                      clinicId: tenant.clinicId,
                      status: 'PENDING',
                    },
                    data: {
                      status: 'READY',
                      sizeBytes: BigInt(head.size),
                      checksumSha256: checksum,
                    },
                  });
                  if (updated.count !== 1) {
                    throw conflict(
                      'DOCUMENT_STATE_CHANGED',
                      'This document was updated by someone else. Refresh and try again.',
                    );
                  }
                  const row = await tx.document.findUnique({ where: { id: document.id } });
                  await writeAuditLog(
                    {
                      clinicId: tenant.clinicId,
                      actorUserId: tenant.userId,
                      action: 'document.completed',
                      entityType: 'Document',
                      entityId: row.id,
                      metadata: {
                        kind: row.kind,
                        mimeType: row.mimeType,
                        sizeBytes: Number(row.sizeBytes),
                      },
                    },
                    tx,
                  );
                  event = await enqueueDocumentEvent(tx, {
                    clinicId: tenant.clinicId,
                    document: row,
                    occurredAt: now,
                  });
                  return row;
                });
              }
            }
          }
        }
      } catch (error) {
        logger.warn(
          {
            event: 'document.complete_failed',
            clinicId: tenant.clinicId,
            documentId: document.id,
            errorName: error?.name || 'Error',
          },
          'Document completion failed',
        );
        throw error;
      }

      if (quarantined) {
        await withTenant(tenant, async (tx) => {
          const updated = await tx.document.updateMany({
            where: { id: document.id, clinicId: tenant.clinicId, status: 'PENDING' },
            data: { status: 'QUARANTINED' },
          });
          if (updated.count !== 1) return;
          const row = await tx.document.findUnique({ where: { id: document.id } });
          await writeAuditLog(
            {
              clinicId: tenant.clinicId,
              actorUserId: tenant.userId,
              action: 'document.quarantined',
              entityType: 'Document',
              entityId: row.id,
              metadata: { kind: row.kind, mimeType: row.mimeType },
            },
            tx,
          );
          event = await enqueueDocumentEvent(tx, {
            clinicId: tenant.clinicId,
            document: row,
            occurredAt: now,
          });
        });
        await publishRealtimeEvents(event ? [event] : []);
        throw quarantineError;
      }

      await publishRealtimeEvents(event ? [event] : []);
      res.json({ document: serializeDocument(finalRow) });
    } catch (error) {
      next(error);
    }
  },
);

/* -------------------------------------------------------------------------- */
/* Read / download / delete                                                   */
/* -------------------------------------------------------------------------- */

documentsRouter.get(
  '/documents',
  requireAuth,
  requirePermission('documents.view'),
  async (req, res, next) => {
    try {
      const query = parseWithSchema(listQuerySchema, req.query, 'Check the document filters.');
      const tenant = req.tenant;
      const doctorId = tenant.role === 'DOCTOR' ? requireDoctorId(tenant) : null;
      const rows = await withTenant(tenant, (tx) =>
        tx.document.findMany({
          where: {
            ...documentWhereForTenant(tenant, { doctorId }),
            status: query.status || { not: 'DELETED' },
            ...(query.patientId ? { patientId: query.patientId } : {}),
            ...(query.consultationId ? { consultationId: query.consultationId } : {}),
            ...(query.labOrderId ? { labOrderId: query.labOrderId } : {}),
            ...(query.kind ? { kind: query.kind } : {}),
          },
          include: {
            patient: { select: { id: true, patientCode: true, fullName: true } },
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: query.limit,
        }),
      );
      res.json({
        documents: rows.map((row) => serializeDocument(row, { includePatient: true })),
      });
    } catch (error) {
      next(error);
    }
  },
);

documentsRouter.get(
  '/documents/:id',
  requireAuth,
  requirePermission('documents.view'),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(paramsSchema, req.params, 'Document not found.');
      const tenant = req.tenant;
      const doctorId = tenant.role === 'DOCTOR' ? requireDoctorId(tenant) : null;
      const row = await withTenant(tenant, (tx) =>
        tx.document.findFirst({
          where: {
            id: params.id,
            ...documentWhereForTenant(tenant, { doctorId }),
            status: { not: 'DELETED' },
          },
          include: {
            patient: { select: { id: true, patientCode: true, fullName: true } },
          },
        }),
      );
      if (!row) throw notFound('Document not found.');
      res.json({ document: serializeDocument(row, { includePatient: true }) });
    } catch (error) {
      next(error);
    }
  },
);

documentsRouter.get(
  '/documents/:id/download-url',
  requireAuth,
  requirePermission('documents.view'),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(paramsSchema, req.params, 'Document not found.');
      const tenant = req.tenant;
      enforceRateLimit(`document-download:${tenant.clinicId}:${tenant.userId}`, {
        limit: 60,
        windowMs: 60_000,
      });
      const doctorId = tenant.role === 'DOCTOR' ? requireDoctorId(tenant) : null;
      const document = await withTenant(tenant, (tx) =>
        tx.document.findFirst({
          where: {
            id: params.id,
            ...documentWhereForTenant(tenant, { doctorId }),
            status: { not: 'DELETED' },
          },
        }),
      );
      if (!document) throw notFound('Document not found.');
      if (document.status !== 'READY') {
        throw conflict('DOCUMENT_NOT_READY', 'This document is not available for download.');
      }
      const signed = await getStorage().createDownloadUrl({
        key: document.storageKey,
        expiresInSeconds: DOWNLOAD_URL_TTL_SECONDS,
        downloadName: documentDownloadName(document),
        mimeType: document.mimeType,
      });
      res.json({ url: signed.url, expiresAt: signed.expiresAt });
    } catch (error) {
      next(error);
    }
  },
);

documentsRouter.delete(
  '/documents/:id',
  requireAuth,
  requirePermission('documents.upload'),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(paramsSchema, req.params, 'Document not found.');
      const tenant = req.tenant;
      const doctorId = tenant.role === 'DOCTOR' ? requireDoctorId(tenant) : null;
      const now = new Date();
      let event = null;

      await withTenant(tenant, async (tx) => {
        const document = await tx.document.findFirst({
          where: {
            id: params.id,
            ...documentWhereForTenant(tenant, { doctorId }),
            status: { not: 'DELETED' },
          },
        });
        if (!document) throw notFound('Document not found.');
        if (!canDeleteDocument(tenant, document)) {
          throw forbidden('FORBIDDEN', 'Only the uploader, a doctor, or a clinic admin can delete this document.');
        }
        const updated = await tx.document.updateMany({
          where: { id: document.id, clinicId: tenant.clinicId, status: { not: 'DELETED' } },
          data: { status: 'DELETED' },
        });
        if (updated.count !== 1) throw notFound('Document not found.');
        const row = await tx.document.findUnique({ where: { id: document.id } });
        await writeAuditLog(
          {
            clinicId: tenant.clinicId,
            actorUserId: tenant.userId,
            action: 'document.deleted',
            entityType: 'Document',
            entityId: row.id,
            metadata: { kind: row.kind },
          },
          tx,
        );
        event = await enqueueDocumentEvent(tx, {
          clinicId: tenant.clinicId,
          document: row,
          occurredAt: now,
        });
      });

      await publishRealtimeEvents(event ? [event] : []);
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  },
);

/* -------------------------------------------------------------------------- */
/* Shares                                                                     */
/* -------------------------------------------------------------------------- */

documentsRouter.post(
  '/documents/:id/shares',
  requireAuth,
  requirePermission('documents.share'),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(paramsSchema, req.params, 'Document not found.');
      const body = parseWithSchema(shareCreateBodySchema, req.body ?? {}, 'Check the share settings.');
      const tenant = req.tenant;
      enforceRateLimit(`document-share-create:${tenant.clinicId}:${tenant.userId}`, {
        limit: 60,
        windowMs: 60 * 60_000,
      });
      const doctorId = tenant.role === 'DOCTOR' ? requireDoctorId(tenant) : null;
      const token = generateOpaqueToken(32);
      const tokenHash = hashOpaqueToken(token);
      const expiresAt = new Date(Date.now() + body.expiresInHours * 60 * 60_000);

      const share = await withTenant(tenant, async (tx) => {
        const document = await tx.document.findFirst({
          where: {
            id: params.id,
            ...documentWhereForTenant(tenant, { doctorId }),
            status: { not: 'DELETED' },
          },
        });
        if (!document) throw notFound('Document not found.');
        if (document.status !== 'READY') {
          throw conflict('DOCUMENT_NOT_READY', 'Only a ready document can be shared.');
        }
        const created = await tx.documentShare.create({
          data: {
            clinicId: tenant.clinicId,
            documentId: document.id,
            createdById: tenant.userId,
            tokenHash,
            expiresAt,
            maxAccesses: body.maxAccesses,
          },
        });
        await writeAuditLog(
          {
            clinicId: tenant.clinicId,
            actorUserId: tenant.userId,
            action: 'document.share_created',
            entityType: 'DocumentShare',
            entityId: created.id,
            metadata: {
              documentId: document.id,
              expiresAt: expiresAt.toISOString(),
              maxAccesses: body.maxAccesses,
            },
          },
          tx,
        );
        return created;
      });

      const origin = String(getEnv().APP_ORIGIN).replace(/\/+$/, '');
      res.status(201).json({
        share: serializeShare(share),
        token,
        shareUrl: `${origin}/share#${token}`,
      });
    } catch (error) {
      next(error);
    }
  },
);

documentsRouter.get(
  '/documents/:id/shares',
  requireAuth,
  requirePermission('documents.share'),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(paramsSchema, req.params, 'Document not found.');
      const tenant = req.tenant;
      const doctorId = tenant.role === 'DOCTOR' ? requireDoctorId(tenant) : null;
      const shares = await withTenant(tenant, async (tx) => {
        const document = await tx.document.findFirst({
          where: {
            id: params.id,
            ...documentWhereForTenant(tenant, { doctorId }),
            status: { not: 'DELETED' },
          },
          select: { id: true },
        });
        if (!document) throw notFound('Document not found.');
        return tx.documentShare.findMany({
          where: { clinicId: tenant.clinicId, documentId: document.id },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 100,
        });
      });
      res.json({ shares: shares.map(serializeShare) });
    } catch (error) {
      next(error);
    }
  },
);

documentsRouter.delete(
  '/documents/:id/shares/:shareId',
  requireAuth,
  requirePermission('documents.share'),
  async (req, res, next) => {
    try {
      const params = parseWithSchema(shareParamsSchema, req.params, 'Share not found.');
      const tenant = req.tenant;
      const doctorId = tenant.role === 'DOCTOR' ? requireDoctorId(tenant) : null;
      const share = await withTenant(tenant, async (tx) => {
        const document = await tx.document.findFirst({
          where: {
            id: params.id,
            ...documentWhereForTenant(tenant, { doctorId }),
          },
          select: { id: true },
        });
        if (!document) throw notFound('Share not found.');
        const existing = await tx.documentShare.findFirst({
          where: {
            id: params.shareId,
            clinicId: tenant.clinicId,
            documentId: document.id,
          },
        });
        if (!existing) throw notFound('Share not found.');
        if (existing.revokedAt) return existing;
        const revoked = await tx.documentShare.update({
          where: { id: existing.id },
          data: { revokedAt: new Date() },
        });
        await writeAuditLog(
          {
            clinicId: tenant.clinicId,
            actorUserId: tenant.userId,
            action: 'document.share_revoked',
            entityType: 'DocumentShare',
            entityId: revoked.id,
            metadata: { documentId: document.id },
          },
          tx,
        );
        return revoked;
      });
      res.json({ share: serializeShare(share) });
    } catch (error) {
      next(error);
    }
  },
);

/* -------------------------------------------------------------------------- */
/* Public share resolution                                                    */
/* -------------------------------------------------------------------------- */

function shareUnavailable() {
  return new AppError(404, 'SHARE_UNAVAILABLE', 'This share link is not available.');
}

publicDocumentsRouter.post('/share/resolve', async (req, res, next) => {
  try {
    const ip = clientIp(req);
    enforceRateLimit(`share-resolve:ip:${ip}`, { limit: 60, windowMs: 60_000 });
    const body = parseWithSchema(resolveBodySchema, req.body ?? {}, 'Check the share token.');
    const tokenHash = hashOpaqueToken(body.token);
    enforceRateLimit(`share-resolve:token:${tokenHash}`, { limit: 30, windowMs: 60_000 });

    const now = new Date();
    const result = await prisma.$transaction(async (tx) => {
      const updated = await tx.$queryRaw`
        UPDATE document_shares ds
        SET access_count = ds.access_count + 1,
            updated_at = ${now}
        WHERE ds.token_hash = ${tokenHash}
          AND ds.revoked_at IS NULL
          AND ds.expires_at > ${now}
          AND (ds.max_accesses IS NULL OR ds.access_count < ds.max_accesses)
          AND EXISTS (
            SELECT 1
            FROM documents d
            WHERE d.id = ds.document_id
              AND d.clinic_id = ds.clinic_id
              AND d.status = 'READY'
          )
        RETURNING
          ds.id, ds.clinic_id, ds.document_id, ds.expires_at,
          ds.max_accesses, ds.access_count
      `;
      const share = updated[0];
      if (!share) return null;

      const document = await tx.document.findFirst({
        where: {
          id: share.document_id,
          clinicId: share.clinic_id,
          status: 'READY',
        },
      });
      if (!document) return null;
      const clinic = await tx.clinic.findUnique({
        where: { id: share.clinic_id },
        select: { displayName: true, name: true },
      });
      if (!clinic) return null;

      const ipHash = hashIp(req);
      const userAgent = truncateUserAgent(req);
      await tx.documentShareAccess.create({
        data: {
          shareId: share.id,
          accessedAt: now,
          ipHash,
          userAgent,
        },
      });
      await writeAuditLog(
        {
          clinicId: share.clinic_id,
          actorUserId: null,
          action: 'document.share_accessed',
          entityType: 'DocumentShare',
          entityId: share.id,
          metadata: {
            documentId: document.id,
            accessCount: Number(share.access_count),
          },
          ipHash,
        },
        tx,
      );
      const signed = await getStorage().createDownloadUrl({
        key: document.storageKey,
        expiresInSeconds: DOWNLOAD_URL_TTL_SECONDS,
        downloadName: documentDownloadName(document),
        mimeType: document.mimeType,
      });
      return { share, document, clinic, signed };
    });

    if (!result) throw shareUnavailable();

    const { share, document, clinic, signed } = result;
    res.json({
      clinic: {
        displayName: clinic.displayName || clinic.name,
      },
      document: {
        title: document.title ?? null,
        kind: document.kind,
        mimeType: document.mimeType,
        sizeBytes: Number(document.sizeBytes),
      },
      share: {
        expiresAt: new Date(share.expires_at).toISOString(),
        maxAccesses: share.max_accesses ?? null,
        accessCount: Number(share.access_count),
      },
      url: signed.url,
      expiresAt: signed.expiresAt,
    });
  } catch (error) {
    if (error instanceof AppError && error.code === 'RATE_LIMITED') {
      next(error);
      return;
    }
    if (error instanceof AppError) {
      next(error);
      return;
    }
    // Uniform failure for anything that looks like a lookup problem; never leak
    // whether a token existed, expired, was revoked, or was exhausted.
    next(shareUnavailable());
  }
});
