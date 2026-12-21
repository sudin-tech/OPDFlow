import crypto from 'node:crypto';
import { argon2id, argon2Verify } from 'hash-wasm';

/**
 * Hash a password with Argon2id (hash-wasm, PHC encoded string).
 * Parameters follow OWASP's second recommended configuration (19 MiB is minimum;
 * we use 64 MiB, 3 iterations, parallelism 1 for an MVP clinic console).
 */
export async function hashPassword(password) {
  if (typeof password !== 'string' || password.length === 0) {
    throw new Error('Password must be a non-empty string');
  }
  return argon2id({
    password,
    salt: crypto.randomBytes(16),
    parallelism: 1,
    iterations: 3,
    memorySize: 65536,
    hashLength: 32,
    outputType: 'encoded',
  });
}

export async function verifyPassword({ hash, password }) {
  if (!hash || typeof password !== 'string') return false;
  try {
    return await argon2Verify({ password, hash });
  } catch {
    return false;
  }
}
