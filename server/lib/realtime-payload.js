/**
 * Realtime payload catalog and envelope builder.
 *
 * Every broadcast payload is constructed from an explicit allowlist. Never spread
 * a database row into `data`. No PHI/PII may appear in any payload
 * (see docs/REALTIME.md section 4).
 */

export const FORBIDDEN_KEYS = Object.freeze([
  'name',
  'fullName',
  'firstName',
  'lastName',
  'patientName',
  'doctorName',
  'displayName',
  'email',
  'phone',
  'mobile',
  'phoneNumber',
  'address',
  'dob',
  'dateOfBirth',
  'age',
  'gender',
  'nationalId',
  'citizenshipNumber',
  'registrationNumber',
  'diagnosis',
  'diagnoses',
  'chiefComplaint',
  'notes',
  'clinicalNotes',
  'prescription',
  'prescriptions',
  'medications',
  'labResult',
  'resultText',
  'documentTitle',
  'fileName',
  'originalName',
  'storageKey',
  'objectKey',
  'signedUrl',
  'url',
  'token',
  'shareToken',
  'accessToken',
  'refreshToken',
  'secret',
]);

const forbiddenNormalized = new Set(
  FORBIDDEN_KEYS.map((key) => key.replace(/[^a-z0-9]/gi, '').toLowerCase()),
);

export function normalizeKey(key) {
  return String(key).replace(/[^a-z0-9]/gi, '').toLowerCase();
}

export function isForbiddenKey(key) {
  return forbiddenNormalized.has(normalizeKey(key));
}

/** Allowed event catalogue: type -> { entityType, dataKeys }. */
export const EVENT_CATALOG = Object.freeze({
  'queue.entry.created': {
    entityType: 'queue_entry',
    dataKeys: ['tokenNumber', 'priority', 'status', 'doctorId'],
  },
  'queue.entry.updated': {
    entityType: 'queue_entry',
    dataKeys: ['status', 'priority', 'doctorId', 'tokenNumber'],
  },
  'queue.entry.called': {
    entityType: 'queue_entry',
    dataKeys: ['tokenNumber', 'status', 'doctorId'],
  },
  'queue.entry.skipped': {
    entityType: 'queue_entry',
    dataKeys: ['status', 'tokenNumber', 'reentryOfId'],
  },
  'queue.entry.reentered': {
    entityType: 'queue_entry',
    dataKeys: ['status', 'tokenNumber', 'reentryOfId'],
  },
  'queue.entry.completed': {
    entityType: 'queue_entry',
    dataKeys: ['status', 'tokenNumber'],
  },
  'queue.allocation.updated': {
    entityType: 'queue_allocation',
    dataKeys: ['queueEntryId', 'doctorId', 'method'],
  },
  'appointment.created': {
    entityType: 'appointment',
    dataKeys: ['doctorId', 'scheduledStart', 'scheduledEnd', 'status'],
  },
  'appointment.updated': {
    entityType: 'appointment',
    dataKeys: ['doctorId', 'scheduledStart', 'scheduledEnd', 'status'],
  },
  'appointment.cancelled': {
    entityType: 'appointment',
    dataKeys: ['doctorId', 'scheduledStart', 'scheduledEnd', 'status'],
  },
  'appointment.checked_in': {
    entityType: 'appointment',
    dataKeys: ['doctorId', 'status', 'queueEntryId'],
  },
  'consultation.started': {
    entityType: 'consultation',
    dataKeys: ['doctorId', 'appointmentId', 'queueEntryId', 'status'],
  },
  'consultation.updated': {
    entityType: 'consultation',
    dataKeys: ['doctorId', 'appointmentId', 'queueEntryId', 'status'],
  },
  'consultation.completed': {
    entityType: 'consultation',
    dataKeys: ['doctorId', 'appointmentId', 'queueEntryId', 'status'],
  },
  'lab.order.created': {
    entityType: 'lab_order',
    dataKeys: ['priority', 'status'],
  },
  'lab.order.updated': {
    entityType: 'lab_order',
    dataKeys: ['priority', 'status'],
  },
  'document.updated': {
    entityType: 'document',
    dataKeys: ['kind', 'status'],
  },
  'doctor.queue.changed': {
    entityType: 'doctor_queue',
    dataKeys: ['waitingCount', 'inConsultationCount'],
  },
  'doctor.availability.updated': {
    entityType: 'doctor_availability',
    dataKeys: ['doctorId', 'dayOfWeek', 'slotMinutes', 'isActive'],
  },
  'display.state.changed': {
    entityType: 'display_state',
    dataKeys: ['currentToken', 'currentRoom', 'upcomingTokens', 'updatedAt'],
  },
  'notification.created': {
    entityType: 'notification',
    dataKeys: ['kind', 'entityId', 'entityType'],
  },
  'membership.changed': {
    entityType: 'membership',
    dataKeys: ['clinicId', 'status'],
  },
  'clinic.created': {
    entityType: 'clinic',
    dataKeys: ['status', 'onboardingStep'],
  },
  'clinic.status_changed': {
    entityType: 'clinic',
    dataKeys: ['status', 'onboardingStep'],
  },
  'clinic.onboarding_updated': {
    entityType: 'clinic',
    dataKeys: ['status', 'onboardingStep'],
  },
});

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertUuid(value, label) {
  if (typeof value !== 'string' || !UUID_RE.test(value)) {
    throw new Error(`${label} must be a UUID`);
  }
}

function assertFlatDataValue(key, value) {
  if (value === null) return;
  if (Array.isArray(value)) {
    // The only declared list field is upcomingTokens (numbers only).
    if (key !== 'upcomingTokens' || !value.every((item) => typeof item === 'number')) {
      throw new Error(`Realtime payload field "${key}" must not contain nested objects`);
    }
    return;
  }
  const type = typeof value;
  if (type !== 'string' && type !== 'number' && type !== 'boolean') {
    throw new Error(`Realtime payload field "${key}" must be a primitive value`);
  }
}

/**
 * Validate and build a versioned broadcast envelope.
 *
 * @param {object} input
 * @param {string} input.id Event UUID (realtime_events.id)
 * @param {string} input.type Event type from EVENT_CATALOG
 * @param {string|null} [input.clinicId] Clinic UUID, or null for non-clinic events
 * @param {string} [input.occurredAt] ISO timestamp
 * @param {{ type: string, id: string, version: number }} input.entity
 * @param {Record<string, unknown>} [input.data]
 */
export function buildRealtimeEnvelope({
  id,
  type,
  clinicId = null,
  occurredAt = new Date().toISOString(),
  entity,
  data = {},
}) {
  const entry = EVENT_CATALOG[type];
  if (!entry) {
    throw new Error(`Unknown realtime event type: ${String(type)}`);
  }
  assertUuid(id, 'Event id');
  assertUuid(entity?.id, 'Entity id');
  if (!entity || entity.type !== entry.entityType) {
    throw new Error(`Entity type for ${type} must be ${entry.entityType}`);
  }
  if (!Number.isInteger(entity.version) || entity.version < 1) {
    throw new Error('Entity version must be a positive integer');
  }
  if (clinicId !== null) assertUuid(clinicId, 'clinicId');
  if (typeof occurredAt !== 'string' || Number.isNaN(Date.parse(occurredAt))) {
    throw new Error('occurredAt must be an ISO timestamp');
  }

  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('data must be a plain object');
  }
  const allowed = new Set(entry.dataKeys);
  for (const key of Object.keys(data)) {
    if (isForbiddenKey(key)) {
      throw new Error(`Forbidden realtime payload key: ${key}`);
    }
    if (!allowed.has(key)) {
      throw new Error(`Unexpected realtime payload field "${key}" for ${type}`);
    }
    assertFlatDataValue(key, data[key]);
  }

  return {
    v: 1,
    id,
    type,
    clinicId,
    occurredAt,
    entity: { type: entity.type, id: entity.id, version: entity.version },
    data: { ...data },
  };
}

/**
 * Recursively scan an arbitrary value for forbidden keys. Returns a list of paths.
 * Used by tests and by publish-time defensive checks.
 */
export function findForbiddenKeys(value, path = '$') {
  const hits = [];
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      hits.push(...findForbiddenKeys(item, `${path}[${index}]`));
    });
    return hits;
  }
  if (value && typeof value === 'object') {
    for (const [key, nested] of Object.entries(value)) {
      const nextPath = `${path}.${key}`;
      if (isForbiddenKey(key)) hits.push(nextPath);
      hits.push(...findForbiddenKeys(nested, nextPath));
    }
  }
  return hits;
}
