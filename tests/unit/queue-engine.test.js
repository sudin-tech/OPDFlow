import { describe, expect, it } from 'vitest';
import {
  MAX_REENTRIES_PER_DAY,
  actionTargetStatus,
  canAllocateStatus,
  canChangePriority,
  canQueueAction,
  compareQueueEntries,
  computeQueueMetrics,
  computeQueueScore,
  effectiveWaitSeconds,
  orderQueueEntries,
  originalWaitingStartedAt,
  reentryCarriedWaitSeconds,
  reentryLimitReached,
} from '../../server/lib/queue-engine.js';

const NOW = new Date('2026-12-25T06:00:00.000Z');

function entry(overrides = {}) {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    priority: 'NORMAL',
    status: 'WAITING',
    waitingSince: new Date('2026-12-25T05:00:00.000Z'),
    carriedWaitSeconds: 0,
    ...overrides,
  };
}

describe('queue priority scoring', () => {
  it('uses priority base plus aging capped at 120 minutes', () => {
    const waiting = new Date(NOW.getTime() - 30 * 60_000);
    expect(computeQueueScore(entry({ priority: 'NORMAL', waitingSince: waiting }), NOW)).toBe(30);
    expect(computeQueueScore(entry({ priority: 'HIGH', waitingSince: waiting }), NOW)).toBe(150);
    expect(computeQueueScore(entry({ priority: 'EMERGENCY', waitingSince: waiting }), NOW)).toBe(270);
    const longWait = new Date(NOW.getTime() - 300 * 60_000);
    expect(computeQueueScore(entry({ priority: 'NORMAL', waitingSince: longWait }), NOW)).toBe(120);
  });

  it('adds carried wait credit from a skipped predecessor', () => {
    const waiting = new Date(NOW.getTime() - 10 * 60_000);
    const reentry = entry({ waitingSince: waiting, carriedWaitSeconds: 50 * 60 });
    expect(effectiveWaitSeconds(reentry, NOW)).toBe(60 * 60);
    expect(computeQueueScore(reentry, NOW)).toBe(60);
    expect(originalWaitingStartedAt(reentry).toISOString()).toBe(
      new Date(NOW.getTime() - 60 * 60_000).toISOString(),
    );
  });

  it('never produces negative wait when waitingSince is in the future', () => {
    const future = new Date(NOW.getTime() + 5 * 60_000);
    expect(effectiveWaitSeconds(entry({ waitingSince: future }), NOW)).toBe(0);
    expect(computeQueueScore(entry({ waitingSince: future }), NOW)).toBe(0);
  });

  it('returns a full read-time explanation', () => {
    const waiting = new Date(NOW.getTime() - 20 * 60_000);
    const metrics = computeQueueMetrics(
      entry({ priority: 'HIGH', waitingSince: waiting, carriedWaitSeconds: 600 }),
      NOW,
    );
    expect(metrics.waitSeconds).toBe(30 * 60);
    expect(metrics.agingMinutes).toBe(30);
    expect(metrics.priorityBase).toBe(120);
    expect(metrics.score).toBe(150);
    expect(metrics.originalWaitingStartedAt.toISOString()).toBe(
      new Date(NOW.getTime() - 30 * 60_000).toISOString(),
    );
  });
});

describe('queue ordering', () => {
  it('orders by score desc, original waiting start asc, then id asc', () => {
    const earlier = new Date(NOW.getTime() - 60 * 60_000);
    const later = new Date(NOW.getTime() - 30 * 60_000);
    const entries = [
      entry({ id: 'b', priority: 'NORMAL', waitingSince: earlier }),
      entry({ id: 'a', priority: 'NORMAL', waitingSince: earlier }),
      entry({ id: 'c', priority: 'HIGH', waitingSince: later }),
      entry({ id: 'd', priority: 'EMERGENCY', waitingSince: later }),
    ];
    const ordered = orderQueueEntries(entries, NOW);
    expect(ordered.map((item) => item.id)).toEqual(['d', 'c', 'a', 'b']);
  });

  it('uses reconstructed original waiting start for tie-breaks after re-entry', () => {
    const first = entry({
      id: 'z',
      priority: 'NORMAL',
      waitingSince: new Date(NOW.getTime() - 10 * 60_000),
      carriedWaitSeconds: 50 * 60,
    });
    const second = entry({
      id: 'a',
      priority: 'NORMAL',
      waitingSince: new Date(NOW.getTime() - 50 * 60_000),
      carriedWaitSeconds: 10 * 60,
    });
    expect(computeQueueScore(first, NOW)).toBe(60);
    expect(computeQueueScore(second, NOW)).toBe(60);
    expect(compareQueueEntries(second, first, NOW)).toBeLessThan(0);
  });
});

describe('queue transition rules', () => {
  it('allows only the documented status moves', () => {
    expect(canQueueAction('call', 'WAITING')).toBe(true);
    expect(canQueueAction('call', 'CALLED')).toBe(false);
    expect(canQueueAction('start', 'CALLED')).toBe(true);
    expect(canQueueAction('start', 'WAITING')).toBe(false);
    expect(canQueueAction('complete', 'IN_CONSULTATION')).toBe(true);
    expect(canQueueAction('complete', 'CALLED')).toBe(false);
    expect(canQueueAction('skip', 'WAITING')).toBe(true);
    expect(canQueueAction('skip', 'CALLED')).toBe(true);
    expect(canQueueAction('skip', 'IN_CONSULTATION')).toBe(false);
    expect(canQueueAction('cancel', 'WAITING')).toBe(true);
    expect(canQueueAction('cancel', 'CALLED')).toBe(true);
    expect(canQueueAction('cancel', 'IN_CONSULTATION')).toBe(false);
    expect(actionTargetStatus('call')).toBe('CALLED');
    expect(actionTargetStatus('start')).toBe('IN_CONSULTATION');
    expect(actionTargetStatus('complete')).toBe('COMPLETED');
    expect(actionTargetStatus('skip')).toBe('SKIPPED');
    expect(actionTargetStatus('cancel')).toBe('CANCELLED');
    expect(actionTargetStatus('unknown')).toBeNull();
  });

  it('limits priority and allocation to waiting/called statuses', () => {
    expect(canChangePriority('WAITING')).toBe(true);
    expect(canChangePriority('CALLED')).toBe(true);
    expect(canChangePriority('IN_CONSULTATION')).toBe(false);
    expect(canChangePriority('SKIPPED')).toBe(false);
    expect(canAllocateStatus('WAITING')).toBe(true);
    expect(canAllocateStatus('CALLED')).toBe(true);
    expect(canAllocateStatus('COMPLETED')).toBe(false);
  });
});

describe('re-entry rules', () => {
  it('carries the full effective wait credit of the skipped entry', () => {
    const skipped = entry({
      waitingSince: new Date(NOW.getTime() - 20 * 60_000),
      carriedWaitSeconds: 15 * 60,
    });
    expect(reentryCarriedWaitSeconds(skipped, NOW)).toBe(35 * 60);
  });

  it('rejects once the same-day chain limit is reached', () => {
    expect(reentryLimitReached(0)).toBe(false);
    expect(reentryLimitReached(MAX_REENTRIES_PER_DAY - 1)).toBe(false);
    expect(reentryLimitReached(MAX_REENTRIES_PER_DAY)).toBe(true);
    expect(reentryLimitReached(MAX_REENTRIES_PER_DAY + 1)).toBe(true);
  });
});
