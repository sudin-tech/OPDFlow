import crypto from 'node:crypto';
import { conflict, validationError } from './errors.js';
import { hashRequestPayload } from './pg-errors.js';

const KEY_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;

/**
 * Read and validate the optional Idempotency-Key header.
 * Returns null when the client did not send the header.
 */
export function parseIdempotencyKey(req) {
  const raw = req.get('Idempotency-Key');
  if (raw === undefined) return null;
  const value = String(raw).trim();
  if (!KEY_PATTERN.test(value)) {
    throw validationError(
      [
        {
          field: 'Idempotency-Key',
          message: 'Use 8 to 128 letters, numbers, dots, colons, underscores, or hyphens.',
        },
      ],
      'Check the Idempotency-Key header.',
    );
  }
  return value;
}

export function idempotencyRequestHash(parts) {
  return hashRequestPayload(parts);
}

/**
 * Claim an idempotency key inside the same tenant transaction as the business
 * mutation. Returns `{ replay: true, response }` when a completed response was
 * already stored, `{ replay: false }` when this transaction owns the key.
 *
 * A failed transaction rolls the claim back so the client can retry.
 */
export async function claimIdempotency(tx, { clinicId, scope, key, requestHash }) {
  const id = crypto.randomUUID();
  const inserted = await tx.$executeRaw`
    INSERT INTO idempotency_keys (
      id, clinic_id, scope, key, request_hash, status
    ) VALUES (
      ${id}::uuid, ${clinicId}::uuid, ${scope}, ${key}, ${requestHash}, 'IN_PROGRESS'
    )
    ON CONFLICT (clinic_id, scope, key) DO NOTHING
  `;
  if (inserted === 1) return { replay: false };

  const rows = await tx.$queryRaw`
    SELECT request_hash, status, response_json
    FROM idempotency_keys
    WHERE clinic_id = ${clinicId}::uuid
      AND scope = ${scope}
      AND key = ${key}
    LIMIT 1
  `;
  const row = rows[0];
  if (!row) {
    throw conflict(
      'IDEMPOTENCY_IN_PROGRESS',
      'A request with this Idempotency-Key is still being processed. Retry shortly.',
    );
  }
  if (row.request_hash !== requestHash) {
    throw conflict(
      'IDEMPOTENCY_KEY_REUSED',
      'This Idempotency-Key was already used with a different request.',
    );
  }
  let response = row.response_json;
  if (typeof response === 'string') {
    try {
      response = JSON.parse(response);
    } catch {
      response = null;
    }
  }
  if (row.status !== 'COMPLETED' || response === null || response === undefined) {
    throw conflict(
      'IDEMPOTENCY_IN_PROGRESS',
      'A request with this Idempotency-Key is still being processed. Retry shortly.',
    );
  }
  return { replay: true, response };
}

/** Store the response for an idempotency key before the transaction commits. */
export async function completeIdempotency(tx, { clinicId, scope, key, response }) {
  await tx.$executeRaw`
    UPDATE idempotency_keys
    SET status = 'COMPLETED',
        response_json = ${JSON.stringify(response)}::jsonb,
        updated_at = now()
    WHERE clinic_id = ${clinicId}::uuid
      AND scope = ${scope}
      AND key = ${key}
  `;
}
