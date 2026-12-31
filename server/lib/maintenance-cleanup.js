import { z } from 'zod';
import { writeAuditLog } from './audit.js';
import { prisma } from './prisma.js';
import { enqueueRealtimeEvent, nextEntityVersion, publishRealtimeEvents } from './realtime-publish.js';
import { getStorage } from './storage/index.js';

export const DEFAULT_PENDING_WINDOW_HOURS = 24;
export const DEFAULT_IDEMPOTENCY_RETENTION_HOURS = 24;
export const DEFAULT_BATCH_SIZE = 100;
export const MAX_BATCH_SIZE = 500;
export const DEFAULT_MAX_BATCHES = 20;
export const MAX_MAX_BATCHES = 1000;
const TRANSACTION_TIMEOUT_MS = 60_000;
const MAX_WINDOW_HOURS = 24 * 365;

const hoursSchema = z.number().int().min(1).max(MAX_WINDOW_HOURS);

export const cleanupOptionsSchema = z
  .object({
    dryRun: z.boolean().default(false),
    now: z.date().optional(),
    pendingWindowHours: hoursSchema.default(DEFAULT_PENDING_WINDOW_HOURS),
    idempotencyRetentionHours: hoursSchema.default(DEFAULT_IDEMPOTENCY_RETENTION_HOURS),
    batchSize: z.number().int().min(1).max(MAX_BATCH_SIZE).default(DEFAULT_BATCH_SIZE),
    maxBatches: z.number().int().min(1).max(MAX_MAX_BATCHES).default(DEFAULT_MAX_BATCHES),
  })
  .strict();

export function maintenanceUsage() {
  return [
    'Usage: npm run maintenance:cleanup -- [options]',
    '',
    'Options:',
    '  --dry-run                         Count stale rows without changing data',
    `  --pending-hours=<1..${MAX_WINDOW_HOURS}>             Stale PENDING document window (default ${DEFAULT_PENDING_WINDOW_HOURS})`,
    `  --idempotency-hours=<1..${MAX_WINDOW_HOURS}>         Idempotency key retention (default ${DEFAULT_IDEMPOTENCY_RETENTION_HOURS})`,
    `  --batch-size=<1..${MAX_BATCH_SIZE}>                 Rows per transaction batch (default ${DEFAULT_BATCH_SIZE})`,
    `  --max-batches=<1..${MAX_MAX_BATCHES}>              Maximum batches per table (default ${DEFAULT_MAX_BATCHES})`,
    '  --help                            Show this help',
  ].join('\n');
}

/**
 * Parse CLI arguments for the maintenance cleanup script. Accepts only the
 * documented flags and bounds them through the same schema used by the library.
 */
export function parseMaintenanceArgs(argv = []) {
  const raw = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = String(argv[index]);
    if (arg === '--dry-run') {
      raw.dryRun = true;
      continue;
    }
    const match = arg.match(/^--(pending-hours|idempotency-hours|batch-size|max-batches)(?:=(.*))?$/);
    if (!match) throw new Error(`Unknown option: ${arg}`);
    const key = {
      'pending-hours': 'pendingWindowHours',
      'idempotency-hours': 'idempotencyRetentionHours',
      'batch-size': 'batchSize',
      'max-batches': 'maxBatches',
    }[match[1]];
    let value = match[2];
    if (value === undefined) {
      index += 1;
      if (index >= argv.length) throw new Error(`Missing value for --${match[1]}`);
      value = String(argv[index]);
    }
    if (!/^\d+$/.test(value)) throw new Error(`Invalid value for --${match[1]}: ${value}`);
    raw[key] = Number(value);
  }
  const result = cleanupOptionsSchema.safeParse(raw);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new Error(`${issue.path.join('.') || 'option'}: ${issue.message}`);
  }
  return result.data;
}

function hoursAgo(now, hours) {
  return new Date(now.getTime() - hours * 60 * 60 * 1000);
}

async function cleanupPendingDocuments(db, { dryRun, now, windowHours, batchSize, maxBatches, storage }) {
  const cutoff = hoursAgo(now, windowHours);
  if (dryRun) {
    const candidates = await db.document.count({
      where: { status: 'PENDING', createdAt: { lt: cutoff } },
    });
    return {
      cutoff: cutoff.toISOString(),
      candidates,
      deleted: 0,
      batches: 0,
      limitReached: false,
    };
  }

  let deleted = 0;
  let batches = 0;
  let limitReached = false;
  let resolvedStorage = storage || null;

  while (batches < maxBatches) {
    const batch = await db.$transaction(
      async (tx) => {
        const rows = await tx.$queryRaw`
          SELECT id, clinic_id, kind, storage_key
          FROM documents
          WHERE status = 'PENDING'
            AND created_at < ${cutoff}
          ORDER BY created_at ASC
          LIMIT ${batchSize}
          FOR UPDATE SKIP LOCKED
        `;
        if (rows.length === 0) return { cleaned: 0, events: [] };

        if (!resolvedStorage) resolvedStorage = getStorage();
        const events = [];
        for (const row of rows) {
          // Delete the stored object before marking the row DELETED. A storage
          // failure aborts the transaction so the document stays PENDING and
          // remains eligible for the next maintenance run.
          await resolvedStorage.deleteObject({ key: row.storage_key });
          const updated = await tx.document.update({
            where: { id: row.id },
            data: { status: 'DELETED' },
            select: { id: true, clinicId: true, kind: true, status: true },
          });
          await writeAuditLog(
            {
              clinicId: updated.clinicId,
              actorUserId: null,
              action: 'document.pending_cleaned',
              entityType: 'Document',
              entityId: updated.id,
              metadata: { kind: updated.kind },
            },
            tx,
          );
          const entityVersion = await nextEntityVersion(tx, 'document', updated.id);
          const event = await enqueueRealtimeEvent(tx, {
            topic: `clinic:${updated.clinicId}:documents`,
            type: 'document.updated',
            clinicId: updated.clinicId,
            entityId: updated.id,
            entityVersion,
            data: { kind: updated.kind, status: updated.status },
            occurredAt: now,
          });
          events.push(event);
        }
        return { cleaned: rows.length, events };
      },
      { maxWait: 5000, timeout: TRANSACTION_TIMEOUT_MS },
    );

    batches += 1;
    deleted += batch.cleaned;
    if (batch.events.length > 0) await publishRealtimeEvents(batch.events);
    if (batch.cleaned < batchSize) break;
    if (batches === maxBatches) limitReached = true;
  }

  return {
    cutoff: cutoff.toISOString(),
    candidates: deleted,
    deleted,
    batches,
    limitReached,
  };
}

async function cleanupIdempotencyKeys(db, { dryRun, now, retentionHours, batchSize, maxBatches }) {
  const cutoff = hoursAgo(now, retentionHours);
  if (dryRun) {
    const candidates = await db.idempotencyKey.count({
      where: { createdAt: { lt: cutoff } },
    });
    return {
      cutoff: cutoff.toISOString(),
      candidates,
      deleted: 0,
      batches: 0,
      limitReached: false,
    };
  }

  let deleted = 0;
  let batches = 0;
  let limitReached = false;
  while (batches < maxBatches) {
    const removed = await db.$transaction(
      async (tx) =>
        tx.$executeRaw`
          WITH victims AS (
            SELECT id
            FROM idempotency_keys
            WHERE created_at < ${cutoff}
            ORDER BY created_at ASC
            LIMIT ${batchSize}
            FOR UPDATE SKIP LOCKED
          )
          DELETE FROM idempotency_keys
          WHERE id IN (SELECT id FROM victims)
        `,
      { maxWait: 5000, timeout: TRANSACTION_TIMEOUT_MS },
    );
    batches += 1;
    deleted += removed;
    if (removed < batchSize) break;
    if (batches === maxBatches) limitReached = true;
  }

  if (deleted > 0) {
    await writeAuditLog(
      {
        clinicId: null,
        actorUserId: null,
        action: 'maintenance.idempotency_cleaned',
        entityType: null,
        entityId: null,
        metadata: {
          deleted,
          retentionHours,
          cutoff: cutoff.toISOString(),
        },
      },
      db,
    );
  }

  return {
    cutoff: cutoff.toISOString(),
    candidates: deleted,
    deleted,
    batches,
    limitReached,
  };
}

/**
 * Maintenance cleanup for stale PENDING document uploads and expired
 * idempotency keys. Intended to be invoked manually (CLI) or from tests; no
 * cron or HTTP route is added. Tenant RLS stays intact and this service path
 * uses the same database role as the platform realtime purge.
 */
export async function runMaintenanceCleanup(options = {}, deps = {}) {
  const parsed = cleanupOptionsSchema.parse(options);
  const now = parsed.now ?? new Date();
  const db = deps.db ?? prisma;
  const documents = await cleanupPendingDocuments(db, {
    dryRun: parsed.dryRun,
    now,
    windowHours: parsed.pendingWindowHours,
    batchSize: parsed.batchSize,
    maxBatches: parsed.maxBatches,
    storage: deps.storage,
  });
  const idempotencyKeys = await cleanupIdempotencyKeys(db, {
    dryRun: parsed.dryRun,
    now,
    retentionHours: parsed.idempotencyRetentionHours,
    batchSize: parsed.batchSize,
    maxBatches: parsed.maxBatches,
  });
  return {
    dryRun: parsed.dryRun,
    now: now.toISOString(),
    windows: {
      pendingDocumentsHours: parsed.pendingWindowHours,
      idempotencyKeysHours: parsed.idempotencyRetentionHours,
    },
    batchSize: parsed.batchSize,
    maxBatches: parsed.maxBatches,
    documents,
    idempotencyKeys,
  };
}
