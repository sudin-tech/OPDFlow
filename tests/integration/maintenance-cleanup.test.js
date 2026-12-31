import crypto from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runMaintenanceCleanup } from '../../server/lib/maintenance-cleanup.js';
import { prisma } from '../../server/lib/prisma.js';
import { configureRealtimePublisherForTests } from '../../server/lib/realtime-publish.js';
import { getStorage } from '../../server/lib/storage/index.js';
import { createPatient, resetDatabase } from '../helpers/db.js';
import { buildPhase5Fixtures } from '../helpers/phase5.js';

const NOW = new Date('2026-12-31T12:00:00.000Z');
const STALE = new Date(NOW.getTime() - 25 * 60 * 60 * 1000);
const RECENT = new Date(NOW.getTime() - 23 * 60 * 60 * 1000);
const PDF_BYTES = Buffer.from('%PDF-1.4\nsynthetic\n%%EOF\n');

let fx;
let patient;
let published;

function capturePublishes() {
  published = [];
  configureRealtimePublisherForTests({
    fetchImpl: async (_url, init) => {
      published.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    },
    retryDelaysMs: [],
  });
}

function publishMessages() {
  return published.flatMap((body) => body.messages);
}

async function createDocument({
  status = 'PENDING',
  createdAt = STALE,
  title = 'Synthetic secret document title',
  withObject = true,
} = {}) {
  const id = crypto.randomUUID();
  const storageKey = `clinics/${fx.clinicA.id}/documents/${id}/${crypto.randomUUID()}.pdf`;
  const document = await prisma.document.create({
    data: {
      id,
      clinicId: fx.clinicA.id,
      patientId: patient.id,
      uploadedById: fx.adminA.user.id,
      kind: 'OTHER',
      status,
      storageKey,
      mimeType: 'application/pdf',
      sizeBytes: BigInt(PDF_BYTES.length),
      title,
      createdAt,
    },
  });
  if (withObject) {
    await getStorage().putObjectBytes({ key: storageKey, bytes: PDF_BYTES });
  }
  return document;
}

async function createIdempotencyKey({
  status = 'COMPLETED',
  createdAt = STALE,
} = {}) {
  const data = {
    id: crypto.randomUUID(),
    clinicId: fx.clinicA.id,
    scope: 'patients.create',
    key: crypto.randomUUID(),
    requestHash: crypto.randomBytes(32).toString('hex'),
    status,
    createdAt,
    updatedAt: createdAt,
  };
  if (status === 'COMPLETED') {
    data.responseJson = { status: 201, body: { patient: { id: crypto.randomUUID() } } };
  }
  return prisma.idempotencyKey.create({ data });
}

describe('maintenance cleanup', () => {
  beforeEach(async () => {
    await resetDatabase();
    fx = await buildPhase5Fixtures();
    capturePublishes();
    patient = await createPatient({
      clinicId: fx.clinicA.id,
      createdById: fx.receptionA.user.id,
      patientCode: `MNT-${crypto.randomUUID().slice(0, 8)}`,
      fullName: 'Maintenance Synthetic Patient',
    });
  });

  afterEach(() => {
    capturePublishes();
  });

  it('dry-run reports stale candidates without deleting data, storage, or audit', async () => {
    const staleDoc = await createDocument();
    const recentDoc = await createDocument({ createdAt: RECENT });
    const staleKey = await createIdempotencyKey();
    const recentKey = await createIdempotencyKey({ createdAt: RECENT });

    const summary = await runMaintenanceCleanup({ dryRun: true, now: NOW });

    expect(summary).toMatchObject({
      dryRun: true,
      now: NOW.toISOString(),
      windows: { pendingDocumentsHours: 24, idempotencyKeysHours: 24 },
      documents: {
        cutoff: new Date(NOW.getTime() - 24 * 60 * 60 * 1000).toISOString(),
        candidates: 1,
        deleted: 0,
        batches: 0,
        limitReached: false,
      },
      idempotencyKeys: { candidates: 1, deleted: 0, batches: 0, limitReached: false },
    });

    const rows = await prisma.document.findMany({
      where: { id: { in: [staleDoc.id, recentDoc.id] } },
      select: { id: true, status: true },
    });
    expect(rows).toEqual(
      expect.arrayContaining([
        { id: staleDoc.id, status: 'PENDING' },
        { id: recentDoc.id, status: 'PENDING' },
      ]),
    );
    expect(await getStorage().headObject({ key: staleDoc.storageKey })).not.toBeNull();
    expect(
      await prisma.idempotencyKey.findMany({ where: { id: { in: [staleKey.id, recentKey.id] } } }),
    ).toHaveLength(2);
    expect(await prisma.auditLog.count()).toBe(0);
    expect(await prisma.realtimeEvent.count({ where: { entityId: staleDoc.id } })).toBe(0);
    expect(publishMessages()).toEqual([]);
  });

  it('cleans stale pending documents and expired idempotency keys with privacy-safe audit and events', async () => {
    const staleWithObject = await createDocument({ title: 'Private Title A' });
    const staleMissingObject = await createDocument({ withObject: false, title: 'Private Title B' });
    const recentPending = await createDocument({ createdAt: RECENT });
    const staleReady = await createDocument({ status: 'READY', createdAt: STALE });
    const staleQuarantined = await createDocument({ status: 'QUARANTINED', createdAt: STALE });
    const staleCompletedKey = await createIdempotencyKey({ status: 'COMPLETED' });
    const staleInProgressKey = await createIdempotencyKey({ status: 'IN_PROGRESS' });
    const recentKey = await createIdempotencyKey({ createdAt: RECENT });
    const storage = getStorage();
    expect(await storage.headObject({ key: recentPending.storageKey })).not.toBeNull();

    const summary = await runMaintenanceCleanup({ now: NOW, batchSize: 50, maxBatches: 2 });

    expect(summary).toMatchObject({
      dryRun: false,
      documents: { candidates: 2, deleted: 2, batches: 1, limitReached: false },
      idempotencyKeys: { candidates: 2, deleted: 2, batches: 1, limitReached: false },
    });

    const documents = await prisma.document.findMany({
      where: {
        id: {
          in: [
            staleWithObject.id,
            staleMissingObject.id,
            recentPending.id,
            staleReady.id,
            staleQuarantined.id,
          ],
        },
      },
      select: { id: true, status: true },
    });
    const statusById = Object.fromEntries(documents.map((row) => [row.id, row.status]));
    expect(statusById).toEqual({
      [staleWithObject.id]: 'DELETED',
      [staleMissingObject.id]: 'DELETED',
      [recentPending.id]: 'PENDING',
      [staleReady.id]: 'READY',
      [staleQuarantined.id]: 'QUARANTINED',
    });
    expect(await storage.headObject({ key: staleWithObject.storageKey })).toBeNull();
    expect(await storage.headObject({ key: recentPending.storageKey })).not.toBeNull();

    const audits = await prisma.auditLog.findMany({
      where: { action: 'document.pending_cleaned' },
      orderBy: { createdAt: 'asc' },
    });
    expect(audits).toHaveLength(2);
    for (const audit of audits) {
      expect(audit.clinicId).toBe(fx.clinicA.id);
      expect(audit.actorUserId).toBeNull();
      expect(audit.entityType).toBe('Document');
      expect(audit.metadata).toEqual({ kind: 'OTHER' });
    }
    expect(new Set(audits.map((audit) => audit.entityId))).toEqual(
      new Set([staleWithObject.id, staleMissingObject.id]),
    );
    expect(JSON.stringify(audits)).not.toContain('Private Title');
    expect(JSON.stringify(audits)).not.toContain('clinics/');
    expect(JSON.stringify(audits)).not.toContain(patient.fullName);
    expect(JSON.stringify(audits)).not.toContain(patient.patientCode);

    const events = await prisma.realtimeEvent.findMany({
      where: { eventType: 'document.updated', entityId: { in: [staleWithObject.id, staleMissingObject.id] } },
    });
    expect(events).toHaveLength(2);
    for (const event of events) {
      expect(event.channel).toBe(`clinic:${fx.clinicA.id}:documents`);
      expect(event.publishedAt).not.toBeNull();
      expect(event.payload.data).toEqual({ kind: 'OTHER', status: 'DELETED' });
    }
    const eventText = JSON.stringify(events.map((event) => event.payload));
    expect(eventText).not.toContain('Private Title');
    expect(eventText).not.toContain('clinics/');
    expect(eventText).not.toContain(patient.fullName);
    expect(await prisma.realtimeEvent.count({ where: { entityId: recentPending.id } })).toBe(0);

    const messages = publishMessages().filter((message) => message.event === 'document.updated');
    expect(messages).toHaveLength(2);
    expect(messages.every((message) => message.payload.data.status === 'DELETED')).toBe(true);
    expect(JSON.stringify(messages)).not.toContain('Private Title');
    expect(JSON.stringify(messages)).not.toContain('clinics/');

    const remainingKeys = await prisma.idempotencyKey.findMany({
      where: { id: { in: [staleCompletedKey.id, staleInProgressKey.id, recentKey.id] } },
      select: { id: true },
    });
    expect(remainingKeys).toEqual([{ id: recentKey.id }]);

    const maintenanceAudits = await prisma.auditLog.findMany({
      where: { action: 'maintenance.idempotency_cleaned' },
    });
    expect(maintenanceAudits).toHaveLength(1);
    expect(maintenanceAudits[0]).toMatchObject({
      clinicId: null,
      actorUserId: null,
      entityType: null,
      entityId: null,
      metadata: {
        deleted: 2,
        retentionHours: 24,
        cutoff: new Date(NOW.getTime() - 24 * 60 * 60 * 1000).toISOString(),
      },
    });
  });

  it('rolls back the document transaction on storage failure and succeeds on retry', async () => {
    const staleDoc = await createDocument({ title: 'Retry Title' });
    const failingStorage = {
      deleteObject: async () => {
        throw new Error('storage unavailable');
      },
    };

    await expect(
      runMaintenanceCleanup({ now: NOW }, { storage: failingStorage }),
    ).rejects.toThrow('storage unavailable');

    const stillPending = await prisma.document.findUnique({ where: { id: staleDoc.id } });
    expect(stillPending.status).toBe('PENDING');
    expect(await getStorage().headObject({ key: staleDoc.storageKey })).not.toBeNull();
    expect(await prisma.auditLog.count()).toBe(0);
    expect(await prisma.realtimeEvent.count({ where: { entityId: staleDoc.id } })).toBe(0);
    expect(publishMessages()).toEqual([]);

    const summary = await runMaintenanceCleanup({ now: NOW });
    expect(summary.documents).toMatchObject({ deleted: 1, batches: 1, limitReached: false });
    const cleaned = await prisma.document.findUnique({ where: { id: staleDoc.id } });
    expect(cleaned.status).toBe('DELETED');
    expect(await getStorage().headObject({ key: staleDoc.storageKey })).toBeNull();
    expect(await prisma.auditLog.count({ where: { action: 'document.pending_cleaned' } })).toBe(1);
    expect(await prisma.realtimeEvent.count({ where: { entityId: staleDoc.id } })).toBe(1);
    expect(publishMessages().filter((message) => message.event === 'document.updated')).toHaveLength(1);
  });

  it('skips rows locked by a concurrent transaction and cleans them on the next run', async () => {
    const staleDoc = await createDocument();
    let releaseLock;
    const gate = new Promise((resolve) => {
      releaseLock = resolve;
    });
    let lockReady;
    const ready = new Promise((resolve) => {
      lockReady = resolve;
    });
    const holder = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM documents WHERE id = ${staleDoc.id}::uuid FOR UPDATE`;
      lockReady();
      await gate;
    });
    await ready;

    const first = await runMaintenanceCleanup({ now: NOW, batchSize: 1, maxBatches: 1 });
    expect(first.documents).toMatchObject({ deleted: 0, batches: 1, limitReached: false });
    expect((await prisma.document.findUnique({ where: { id: staleDoc.id } })).status).toBe('PENDING');
    expect(await getStorage().headObject({ key: staleDoc.storageKey })).not.toBeNull();

    releaseLock();
    await holder;

    const second = await runMaintenanceCleanup({ now: NOW, batchSize: 1, maxBatches: 1 });
    expect(second.documents).toMatchObject({ deleted: 1, batches: 1, limitReached: true });
    expect((await prisma.document.findUnique({ where: { id: staleDoc.id } })).status).toBe('DELETED');
  });

  it('bounds work per run with batchSize and maxBatches and reports limitReached', async () => {
    const docs = [await createDocument(), await createDocument(), await createDocument()];
    const keys = [
      await createIdempotencyKey(),
      await createIdempotencyKey(),
      await createIdempotencyKey(),
    ];

    const first = await runMaintenanceCleanup({ now: NOW, batchSize: 2, maxBatches: 1 });
    expect(first.documents).toMatchObject({ deleted: 2, batches: 1, limitReached: true });
    expect(first.idempotencyKeys).toMatchObject({ deleted: 2, batches: 1, limitReached: true });
    expect(
      await prisma.document.count({ where: { id: { in: docs.map((doc) => doc.id) }, status: 'PENDING' } }),
    ).toBe(1);
    expect(await prisma.idempotencyKey.count({ where: { id: { in: keys.map((key) => key.id) } } })).toBe(1);

    const second = await runMaintenanceCleanup({ now: NOW, batchSize: 2, maxBatches: 1 });
    expect(second.documents).toMatchObject({ deleted: 1, batches: 1, limitReached: false });
    expect(second.idempotencyKeys).toMatchObject({ deleted: 1, batches: 1, limitReached: false });
    expect(
      await prisma.document.count({ where: { id: { in: docs.map((doc) => doc.id) }, status: 'DELETED' } }),
    ).toBe(3);
    expect(await prisma.idempotencyKey.count({ where: { id: { in: keys.map((key) => key.id) } } })).toBe(0);
    const maintenanceAudits = await prisma.auditLog.findMany({
      where: { action: 'maintenance.idempotency_cleaned' },
      orderBy: { createdAt: 'asc' },
    });
    expect(maintenanceAudits.map((audit) => audit.metadata.deleted)).toEqual([2, 1]);

    const third = await runMaintenanceCleanup({ now: NOW, batchSize: 2, maxBatches: 1 });
    expect(third.documents).toMatchObject({ deleted: 0, batches: 1, limitReached: false });
    expect(third.idempotencyKeys).toMatchObject({ deleted: 0, batches: 1, limitReached: false });
    expect(await prisma.auditLog.count({ where: { action: 'maintenance.idempotency_cleaned' } })).toBe(2);
  });
});
