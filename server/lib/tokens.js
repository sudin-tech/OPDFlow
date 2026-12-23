import crypto from 'node:crypto';

/** 32 random bytes = 256 bits, encoded as URL-safe base64 (43 chars). */
export const INVITATION_TOKEN_BYTES = 32;

/**
 * Generate an opaque, unguessable token for invitation links.
 * Only the SHA-256 hash is persisted; the raw token appears only in the link.
 */
export function generateOpaqueToken(bytes = INVITATION_TOKEN_BYTES) {
  if (!Number.isInteger(bytes) || bytes < 16 || bytes > 128) {
    throw new Error('Token byte length must be between 16 and 128');
  }
  return crypto.randomBytes(bytes).toString('base64url');
}

/** Hash an opaque token for storage/lookup. Never store the raw token. */
export function hashOpaqueToken(token) {
  if (typeof token !== 'string' || token.length === 0) {
    throw new Error('Token must be a non-empty string');
  }
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}
