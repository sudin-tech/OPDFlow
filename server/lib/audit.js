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
  const id = crypto.randomUUID();
  // Non-admin clinic roles may insert audit rows without SELECT permission on
  // audit_logs (RLS only grants SELECT to clinic admins). INSERT ... RETURNING
  // would fail for those roles, so execute a plain insert and return the data.
  await client.$executeRaw`
    INSERT INTO audit_logs (
      id, clinic_id, actor_user_id, action, entity_type, entity_id, metadata, ip_hash
    ) VALUES (
      ${id}::uuid, ${clinicId}::uuid, ${actorUserId}::uuid, ${action}, ${entityType},
      ${entityId}::uuid, ${metadata ? JSON.stringify(metadata) : null}::jsonb, ${ipHash}
    )
  `;
  return { id, clinicId, actorUserId, action, entityType, entityId, metadata, ipHash };
}
