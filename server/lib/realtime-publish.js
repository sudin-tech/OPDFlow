import crypto from 'node:crypto';
import { getEnv } from '../config/env.js';
import { logger } from './logger.js';
import { prisma } from './prisma.js';
import { EVENT_CATALOG, buildRealtimeEnvelope, findForbiddenKeys } from './realtime-payload.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const TOPIC_PATTERNS = [
  /^clinic:[0-9a-f-]{36}:(?:queue|appointments|clinical|lab|documents|presence|display)$/i,
  /^clinic:[0-9a-f-]{36}:doctor:[0-9a-f-]{36}$/i,
  /^user:[0-9a-f-]{36}$/i,
  /^platform:clinics$/,
];

export const clinicTopic = (clinicId, channel) => `clinic:${clinicId}:${channel}`;
export const doctorTopic = (clinicId, doctorId) => `clinic:${clinicId}:doctor:${doctorId}`;
export const userTopic = (userId) => `user:${userId}`;
export const PLATFORM_TOPIC = 'platform:clinics';

export function isValidTopic(topic) {
  return typeof topic === 'string' && TOPIC_PATTERNS.some((pattern) => pattern.test(topic));
}

export function assertValidTopic(topic) {
  if (!isValidTopic(topic)) {
    throw new Error(`Invalid realtime topic: ${String(topic)}`);
  }
}

/**
 * Build and insert a transactional realtime_events row using the caller's
 * transaction client. The complete envelope is stored so publish/drain send
 * exactly the validated payload.
 */
export async function enqueueRealtimeEvent(
  tx,
  { topic, type, clinicId = null, entityId, entityVersion, data = {}, occurredAt = new Date() },
) {
  assertValidTopic(topic);
  const entry = EVENT_CATALOG[type];
  if (!entry) throw new Error(`Unknown realtime event type: ${String(type)}`);
  const isClinicTopic = topic.startsWith('clinic:');
  if (isClinicTopic) {
    if (!UUID_RE.test(String(clinicId || ''))) {
      throw new Error('Clinic topics require a clinicId');
    }
    if (!topic.startsWith(`clinic:${clinicId}:`)) {
      throw new Error('Clinic topic does not match clinicId');
    }
  }
  const occurred = occurredAt instanceof Date ? occurredAt : new Date(occurredAt);
  if (Number.isNaN(occurred.getTime())) throw new Error('occurredAt must be a valid date');
  const id = crypto.randomUUID();
  const envelope = buildRealtimeEnvelope({
    id,
    type,
    clinicId: isClinicTopic ? clinicId : null,
    occurredAt: occurred.toISOString(),
    entity: { type: entry.entityType, id: entityId, version: entityVersion },
    data,
  });
  const forbidden = findForbiddenKeys(envelope);
  if (forbidden.length > 0) {
    throw new Error(`Realtime envelope contains forbidden keys: ${forbidden.join(', ')}`);
  }

  // Tenant transactions run as `authenticated`, which has INSERT but not SELECT
  // on realtime_events, so avoid INSERT ... RETURNING (Prisma `create`). The
  // constructed row carries everything the post-commit publisher needs.
  const row = {
    id,
    clinicId: clinicId || null,
    channel: topic,
    eventType: type,
    entityType: entry.entityType,
    entityId,
    entityVersion,
    payload: envelope,
    occurredAt: occurred,
    publishedAt: null,
    attempts: 0,
    lastError: null,
  };
  await tx.$executeRaw`
    INSERT INTO realtime_events (
      id, clinic_id, channel, event_type, entity_type, entity_id,
      entity_version, payload, occurred_at
    ) VALUES (
      ${id}::uuid, ${row.clinicId}::uuid, ${topic}, ${type}, ${entry.entityType},
      ${entityId}::uuid, ${entityVersion}, ${JSON.stringify(envelope)}::jsonb, ${occurred}
    )
  `;
  return row;
}

/** Compute the next entity version from persisted events (used where the entity has no version column). */
export async function nextEntityVersion(tx, entityType, entityId) {
  const rows = await tx.$queryRaw`
    SELECT app.next_realtime_entity_version(${entityType}, ${entityId}::uuid) AS version
  `;
  return Number(rows[0]?.version ?? 1);
}

let fetchImpl = (...args) => fetch(...args);
let retryDelaysMs = [250, 750];

/** Test hook: replace network fetch/timers so integration tests stay deterministic. */
export function configureRealtimePublisherForTests({ fetchImpl: nextFetch, retryDelaysMs: nextDelays } = {}) {
  fetchImpl = nextFetch || ((...args) => fetch(...args));
  retryDelaysMs = Array.isArray(nextDelays) ? [...nextDelays] : [250, 750];
}

function sleep(ms) {
  if (!ms || ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sanitizeError(error) {
  const status = error?.status ? `HTTP ${error.status}` : '';
  const message = typeof error?.message === 'string' ? error.message : '';
  const fallback = error?.name && error.name !== 'Error' ? error.name : 'publish_failed';
  return [status, message || fallback].filter(Boolean).join(': ').slice(0, 180);
}

/**
 * Publish already-committed event rows through the Supabase Broadcast REST API.
 * Never throws: business requests always succeed once committed. Bounded retries
 * are 250ms/750ms after the first attempt. Failures leave rows for drain.
 */
export async function publishRealtimeEvents(rows) {
  const list = Array.isArray(rows) ? rows.filter(Boolean) : [];
  if (list.length === 0) {
    return { ok: true, publishedIds: [], failedIds: [], attempts: 0, error: null };
  }
  const ids = list.map((row) => row.id);
  const channels = list.map((row) => row.channel);
  const env = getEnv();
  const baseUrl = String(env.SUPABASE_URL || '').replace(/\/+$/, '');
  const url = `${baseUrl}/realtime/v1/api/broadcast`;
  const messages = list.map((row) => ({
    topic: row.channel,
    event: row.eventType,
    payload: row.payload,
    private: true,
  }));

  let ok = false;
  let attempts = 0;
  let lastError = null;

  if (!baseUrl) {
    lastError = 'SUPABASE_URL is not configured';
  } else {
    const maxAttempts = 1 + Math.max(0, retryDelaysMs.length);
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      attempts += 1;
      try {
        const response = await fetchImpl(url, {
          method: 'POST',
          headers: {
            apikey: env.SUPABASE_SECRET_KEY,
            Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ messages }),
          signal: AbortSignal.timeout(2000),
        });
        if (response?.ok) {
          ok = true;
          lastError = null;
          break;
        }
        lastError = `HTTP ${response?.status ?? 0}`;
      } catch (error) {
        lastError = sanitizeError(error);
      }
      if (attempt < maxAttempts - 1) {
        await sleep(retryDelaysMs[attempt] ?? 0);
      }
    }
  }

  try {
    if (ok) {
      await prisma.realtimeEvent.updateMany({
        where: { id: { in: ids }, publishedAt: null },
        data: {
          publishedAt: new Date(),
          attempts: { increment: attempts },
          lastError: null,
        },
      });
      logger.info(
        { event: 'realtime.published', eventIds: ids, topics: channels, attempts },
        'Realtime events published',
      );
    } else {
      const safeError = String(lastError || 'publish_failed').slice(0, 180);
      await prisma.realtimeEvent.updateMany({
        where: { id: { in: ids } },
        data: { attempts: { increment: Math.max(1, attempts) }, lastError: safeError },
      });
      logger.warn(
        { event: 'realtime.publish_failed', eventIds: ids, topics: channels, attempts, error: safeError },
        'Realtime publish failed; rows remain for drain',
      );
    }
  } catch (error) {
    logger.warn(
      { event: 'realtime.publish_record_failed', eventIds: ids, errorName: error?.name || 'Error' },
      'Failed to record realtime publish outcome',
    );
    return {
      ok: false,
      publishedIds: [],
      failedIds: ids,
      attempts,
      error: 'publish_record_failed',
    };
  }

  return {
    ok,
    publishedIds: ok ? ids : [],
    failedIds: ok ? [] : ids,
    attempts,
    error: ok ? null : String(lastError || 'publish_failed').slice(0, 180),
  };
}
