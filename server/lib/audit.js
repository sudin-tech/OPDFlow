import crypto from 'node:crypto';
import { prisma } from './prisma.js';

/**
 * Append an audit log row. Never pass passwords, tokens, secrets, or clinical
 * payloads in metadata. Callers inside a business transaction pass `client`
 * (the transaction client) so the audit row commits atomically with the change.
 */
export async function writeAuditLog(
  {
    clinicId = null,
    actorUserId = null,
    action,
    entityType = null,
    entityId = null,
    metadata = null,
    ipHash = null,
  },
  client = prisma,
) {
  if (!action || typeof action !== 'string') {
    throw new Error('Audit action is required');
  }
  return client.auditLog.create({
    data: {
      id: crypto.randomUUID(),
      clinicId,
      actorUserId,
      action,
      entityType,
      entityId,
      ...(metadata ? { metadata } : {}),
      ipHash,
    },
  });
}
