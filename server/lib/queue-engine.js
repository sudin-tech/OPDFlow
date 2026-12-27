/**
 * Pure queue scoring, ordering, transition rules, and re-entry helpers.
 *
 * Algorithm of record: docs/PROJECT_SPEC.md 6.1-6.2 and ADR-013.
 * Nothing here reads the database or the clock implicitly; callers pass `now`
 * so tests are deterministic and the API computes the score at read time.
 */

export const QUEUE_PRIORITIES = Object.freeze(['EMERGENCY', 'HIGH', 'NORMAL']);
export const QUEUE_STATUSES = Object.freeze([
  'WAITING',
  'CALLED',
  'IN_CONSULTATION',
  'COMPLETED',
  'SKIPPED',
  'CANCELLED',
]);
export const QUEUE_ACTIVE_STATUSES = Object.freeze(['WAITING', 'CALLED', 'IN_CONSULTATION']);
export const QUEUE_WAITING_STATUSES = Object.freeze(['WAITING', 'CALLED']);
export const QUEUE_TERMINAL_STATUSES = Object.freeze(['COMPLETED', 'SKIPPED', 'CANCELLED']);

export const PRIORITY_BASE = Object.freeze({
  EMERGENCY: 240,
  HIGH: 120,
  NORMAL: 0,
});

export const AGING_CAP_MINUTES = 120;
export const MAX_REENTRIES_PER_DAY = 3;

/** Status/version transitions allowed for queue mutations. */
export const QUEUE_ACTION_RULES = Object.freeze({
  call: { from: Object.freeze(['WAITING']), to: 'CALLED' },
  start: { from: Object.freeze(['CALLED']), to: 'IN_CONSULTATION' },
  complete: { from: Object.freeze(['IN_CONSULTATION']), to: 'COMPLETED' },
  skip: { from: Object.freeze(['WAITING', 'CALLED']), to: 'SKIPPED' },
  cancel: { from: Object.freeze(['WAITING', 'CALLED']), to: 'CANCELLED' },
});

/** Priorities may change while the patient is still waiting to be seen. */
export const PRIORITY_CHANGE_STATUSES = Object.freeze(['WAITING', 'CALLED']);

/** Manual/auto allocation is allowed while the entry is still waiting/called. */
export const ALLOCATION_STATUSES = Object.freeze(['WAITING', 'CALLED']);

function toDate(value) {
  return value instanceof Date ? value : new Date(value);
}

function carriedSeconds(entry) {
  const value = Number(entry?.carriedWaitSeconds ?? 0);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/**
 * Effective wait in whole seconds: time since this entry started waiting plus
 * any wait credit carried from a skipped predecessor.
 */
export function effectiveWaitSeconds(entry, now = new Date()) {
  const waitingSince = toDate(entry.waitingSince);
  const current = toDate(now);
  const sinceMs = current.getTime() - waitingSince.getTime();
  const ownSeconds = Number.isFinite(sinceMs) ? Math.max(0, Math.floor(sinceMs / 1000)) : 0;
  return ownSeconds + carriedSeconds(entry);
}

/** The original waiting start, reconstructed from carried credit. */
export function originalWaitingStartedAt(entry) {
  const waitingSince = toDate(entry.waitingSince);
  return new Date(waitingSince.getTime() - carriedSeconds(entry) * 1000);
}

export function priorityBase(priority) {
  const base = PRIORITY_BASE[priority];
  return base === undefined ? PRIORITY_BASE.NORMAL : base;
}

/** score = base + min(effective wait minutes, 120) */
export function computeQueueScore(entry, now = new Date()) {
  const waitSeconds = effectiveWaitSeconds(entry, now);
  const agingMinutes = Math.min(waitSeconds / 60, AGING_CAP_MINUTES);
  return priorityBase(entry.priority) + agingMinutes;
}

/** Full read-time explanation for one entry. */
export function computeQueueMetrics(entry, now = new Date()) {
  const waitSeconds = effectiveWaitSeconds(entry, now);
  const effectiveWaitMinutes = waitSeconds / 60;
  const agingMinutes = Math.min(effectiveWaitMinutes, AGING_CAP_MINUTES);
  const base = priorityBase(entry.priority);
  return {
    waitSeconds,
    effectiveWaitMinutes,
    agingMinutes,
    priorityBase: base,
    score: base + agingMinutes,
    originalWaitingStartedAt: originalWaitingStartedAt(entry),
  };
}

/**
 * Higher score first; ties broken by earlier original waiting start, then by
 * entry id ascending so ordering is fully deterministic across reads.
 */
export function compareQueueEntries(left, right, now = new Date()) {
  const scoreDiff = computeQueueScore(right, now) - computeQueueScore(left, now);
  if (scoreDiff !== 0) return scoreDiff;
  const leftStart = originalWaitingStartedAt(left).getTime();
  const rightStart = originalWaitingStartedAt(right).getTime();
  if (leftStart !== rightStart) return leftStart - rightStart;
  return String(left.id).localeCompare(String(right.id));
}

export function orderQueueEntries(entries, now = new Date()) {
  return [...entries].sort((left, right) => compareQueueEntries(left, right, now));
}

/** True when `action` can move an entry currently in `status`. */
export function canQueueAction(action, status) {
  const rule = QUEUE_ACTION_RULES[action];
  if (!rule) return false;
  return rule.from.includes(status);
}

export function actionTargetStatus(action) {
  return QUEUE_ACTION_RULES[action]?.to ?? null;
}

export function canChangePriority(status) {
  return PRIORITY_CHANGE_STATUSES.includes(status);
}

export function canAllocateStatus(status) {
  return ALLOCATION_STATUSES.includes(status);
}

/** Wait credit carried onto a re-entry row. */
export function reentryCarriedWaitSeconds(skippedEntry, now = new Date()) {
  return effectiveWaitSeconds(skippedEntry, now);
}

/** Same-day re-entry limit check. A count equal to the limit is rejected. */
export function reentryLimitReached(sameDayReentryCount) {
  return Number(sameDayReentryCount) >= MAX_REENTRIES_PER_DAY;
}

export function isActiveQueueStatus(status) {
  return QUEUE_ACTIVE_STATUSES.includes(status);
}
