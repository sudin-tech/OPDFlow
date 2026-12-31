import { clinicDateKey } from './clinic-time.js';
import { compareQueueEntries } from './queue-engine.js';
import {
  clinicTopic,
  enqueueRealtimeEvent,
  nextEntityVersion,
} from './realtime-publish.js';

export const DISPLAY_CURRENT_LIMIT = 3;
export const DISPLAY_UPCOMING_LIMIT = 5;

function isoOrNull(value) {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function serializeCurrentRow(row) {
  return {
    tokenNumber: Number(row.tokenNumber),
    status: row.status,
    priority: row.priority,
    roomLabel: row.roomLabel || null,
    doctorLabel: row.doctorLabel || null,
    calledAt: isoOrNull(row.calledAt),
    startedAt: isoOrNull(row.startedAt),
  };
}

/**
 * Sanitized waiting-room snapshot shared by the public display endpoint and
 * display.state.changed broadcasts. Uses an RLS-safe database helper so a
 * doctor-scoped tenant transaction sees the same clinic-wide board as REST,
 * without ever reading patient rows.
 */
export async function loadDisplaySnapshot(db, { clinicId, timeZone, now = new Date() }) {
  const day = clinicDateKey(timeZone, now);
  const rows = await db.$queryRaw`
    SELECT app.load_display_queue_rows(${clinicId}::uuid, ${day}::date) AS snapshot
  `;
  const raw = rows[0]?.snapshot || {};
  const current = (Array.isArray(raw.current) ? raw.current : [])
    .slice(0, DISPLAY_CURRENT_LIMIT)
    .map(serializeCurrentRow);
  const waiting = (Array.isArray(raw.waiting) ? raw.waiting : []).map((row) => ({
    id: row.id,
    tokenNumber: Number(row.tokenNumber),
    status: row.status,
    priority: row.priority,
    waitingSince: new Date(row.waitingSince),
    carriedWaitSeconds: Number(row.carriedWaitSeconds ?? 0),
  }));
  const upcoming = waiting
    .sort((left, right) => compareQueueEntries(left, right, now))
    .slice(0, DISPLAY_UPCOMING_LIMIT)
    .map((row) => ({
      tokenNumber: row.tokenNumber,
      status: row.status,
      priority: row.priority,
    }));

  return {
    day,
    serverTime: now.toISOString(),
    current,
    upcoming,
  };
}

export function displayStateData(snapshot) {
  const leading = snapshot.current[0] || null;
  return {
    currentToken: leading ? leading.tokenNumber : null,
    currentRoom: leading ? leading.roomLabel : null,
    upcomingTokens: snapshot.upcoming.map((entry) => entry.tokenNumber),
    updatedAt: snapshot.serverTime,
  };
}

/** Enqueue one coalesced display hint inside a tenant mutation transaction. */
export async function enqueueDisplayStateEvent(tx, { clinicId, timeZone, now = new Date() }) {
  const snapshot = await loadDisplaySnapshot(tx, { clinicId, timeZone, now });
  const entityVersion = await nextEntityVersion(tx, 'display_state', clinicId);
  return enqueueRealtimeEvent(tx, {
    topic: clinicTopic(clinicId, 'display'),
    type: 'display.state.changed',
    clinicId,
    entityId: clinicId,
    entityVersion,
    data: displayStateData(snapshot),
    occurredAt: now,
  });
}
