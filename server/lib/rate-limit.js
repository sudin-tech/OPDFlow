import { rateLimited } from './errors.js';

/**
 * In-memory fixed-window rate limiter.
 *
 * This is only suitable for local development and single-instance tests. Hosted
 * deployments must use platform-level controls or a shared store
 * (see docs/SECURITY.md section on rate limiting).
 */
const buckets = new Map();

export function checkRateLimit(key, { limit, windowMs, now = Date.now() }) {
  const existing = buckets.get(key);
  if (!existing || existing.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, remaining: limit - 1, resetAt: now + windowMs };
  }
  if (existing.count >= limit) {
    const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
    return { allowed: false, remaining: 0, resetAt: existing.resetAt, retryAfterSeconds };
  }
  existing.count += 1;
  return { allowed: true, remaining: limit - existing.count, resetAt: existing.resetAt };
}

export function enforceRateLimit(key, options) {
  const result = checkRateLimit(key, options);
  if (!result.allowed) {
    const error = rateLimited(result.retryAfterSeconds);
    error.rateLimit = result;
    throw error;
  }
  return result;
}

export function resetRateLimitsForTests() {
  buckets.clear();
}

export function pruneRateLimits(now = Date.now()) {
  for (const [key, bucket] of buckets.entries()) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}
