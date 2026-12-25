import crypto from 'node:crypto';

/**
 * Recognise PostgreSQL constraint errors that Prisma wraps in several shapes
 * (driver-adapter errors under `meta.driverAdapterError.cause`, raw query
 * errors, PrismaClientKnownRequestError, or nested causes) without exposing
 * database text to callers.
 */
export function pgErrorInfo(error) {
  const codes = new Set();
  const text = [];
  const seen = new Set();

  function visit(value, depth) {
    if (value === null || value === undefined || depth > 8) return;
    if (typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      for (const item of value.slice(0, 20)) visit(item, depth + 1);
      return;
    }
    for (const key of ['code', 'originalCode', 'sqlState', 'sqlstate']) {
      if (typeof value[key] === 'string' && /^[0-9A-Z]{5}$/.test(value[key])) {
        codes.add(value[key]);
      }
    }
    for (const key of ['message', 'detail', 'constraint', 'originalMessage']) {
      if (typeof value[key] === 'string') text.push(value[key]);
    }
    for (const key of Object.keys(value)) {
      if (key === 'stack' || key === 'clientVersion' || key === 'meta') continue;
      const child = value[key];
      if (child && typeof child === 'object') visit(child, depth + 1);
    }
    // Prisma attaches driver errors under meta; walk its nested shape too.
    if (value.meta && typeof value.meta === 'object') {
      for (const key of Object.keys(value.meta)) {
        const child = value.meta[key];
        if (child && typeof child === 'object') visit(child, depth + 1);
      }
    }
  }

  visit(error, 0);
  return { codes, text: text.join(' ') };
}

/** True when the error is a PostgreSQL exclusion-constraint violation. */
export function isExclusionViolation(error, constraintName) {
  const { codes, text } = pgErrorInfo(error);
  if (!codes.has('23P01')) return false;
  if (!constraintName) return true;
  return text.includes(constraintName);
}

/** True when the error is a PostgreSQL unique-constraint violation for a constraint/index. */
export function isUniqueViolation(error, constraintName) {
  const { codes, text } = pgErrorInfo(error);
  if (!codes.has('23505')) {
    // Some Prisma wrappers only surface the constraint name in the message.
    return Boolean(constraintName) && text.includes(constraintName) && /unique|duplicate/i.test(text);
  }
  if (!constraintName) return true;
  return text.includes(constraintName);
}

/** Deterministic JSON stringify with sorted object keys for request hashing. */
export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  const keys = Object.keys(value)
    .filter((key) => value[key] !== undefined)
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
}

export function hashRequestPayload(value) {
  return crypto.createHash('sha256').update(stableStringify(value)).digest('hex');
}
