import { beforeEach, describe, expect, it } from 'vitest';
import {
  checkRateLimit,
  enforceRateLimit,
  pruneRateLimits,
  resetRateLimitsForTests,
} from '../../server/lib/rate-limit.js';

describe('fixed-window rate limiter', () => {
  beforeEach(() => {
    resetRateLimitsForTests();
  });

  it('allows requests up to the limit and then blocks until the window resets', () => {
    const options = { limit: 3, windowMs: 60_000 };
    expect(checkRateLimit('user-a', { ...options, now: 1000 })).toMatchObject({ allowed: true, remaining: 2 });
    expect(checkRateLimit('user-a', { ...options, now: 1001 })).toMatchObject({ allowed: true, remaining: 1 });
    expect(checkRateLimit('user-a', { ...options, now: 1002 })).toMatchObject({ allowed: true, remaining: 0 });

    const blocked = checkRateLimit('user-a', { ...options, now: 30_000 });
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(31);
    expect(blocked.remaining).toBe(0);

    const afterReset = checkRateLimit('user-a', { ...options, now: 61_000 });
    expect(afterReset.allowed).toBe(true);
    expect(afterReset.remaining).toBe(2);
  });

  it('keeps separate buckets per key', () => {
    expect(checkRateLimit('user-a', { limit: 1, windowMs: 10_000, now: 0 }).allowed).toBe(true);
    expect(checkRateLimit('user-a', { limit: 1, windowMs: 10_000, now: 1 }).allowed).toBe(false);
    expect(checkRateLimit('user-b', { limit: 1, windowMs: 10_000, now: 1 }).allowed).toBe(true);
  });

  it('throws a typed AppError with Retry-After seconds when enforced', () => {
    enforceRateLimit('token:user-a', { limit: 1, windowMs: 60_000 });
    let error;
    try {
      enforceRateLimit('token:user-a', { limit: 1, windowMs: 60_000 });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeDefined();
    expect(error.status).toBe(429);
    expect(error.code).toBe('RATE_LIMITED');
    expect(error.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(error.retryAfterSeconds).toBeLessThanOrEqual(60);
    expect(error.message).toMatch(/Too many requests/);
  });

  it('prunes expired buckets', () => {
    checkRateLimit('expired', { limit: 5, windowMs: 1000, now: 0 });
    checkRateLimit('active', { limit: 5, windowMs: 10_000, now: 0 });
    pruneRateLimits(5000);
    expect(checkRateLimit('expired', { limit: 5, windowMs: 1000, now: 5000 }).remaining).toBe(4);
    expect(checkRateLimit('active', { limit: 5, windowMs: 10_000, now: 5000 }).remaining).toBe(3);
  });
});
