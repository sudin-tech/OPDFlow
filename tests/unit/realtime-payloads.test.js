import { describe, expect, it } from 'vitest';
import {
  EVENT_CATALOG,
  FORBIDDEN_KEYS,
  buildRealtimeEnvelope,
  findForbiddenKeys,
  isForbiddenKey,
  normalizeKey,
} from '../../server/lib/realtime-payload.js';

const IDS = {
  event: '10000000-0000-4000-8000-000000000001',
  clinicA: '20000000-0000-4000-8000-000000000001',
  clinicB: '20000000-0000-4000-8000-000000000002',
  entity: '30000000-0000-4000-8000-000000000001',
  doctor: '40000000-0000-4000-8000-000000000001',
  appointment: '50000000-0000-4000-8000-000000000001',
  queueEntry: '60000000-0000-4000-8000-000000000001',
  membership: '70000000-0000-4000-8000-000000000001',
};

const OCCURRED_AT = '2026-12-20T05:42:11.123Z';
const ENVELOPE_KEYS = ['clinicId', 'data', 'entity', 'id', 'occurredAt', 'type', 'v'];
const ENTITY_KEYS = ['id', 'type', 'version'];

// Deterministic sample data per event type. Every value is an ID, enum,
// timestamp, number, or boolean: no names, free text, or clinical data.
const SAMPLE_DATA = {
  'queue.entry.created': {
    tokenNumber: 12,
    priority: 'NORMAL',
    status: 'WAITING',
    doctorId: IDS.doctor,
  },
  'queue.entry.updated': {
    status: 'CALLED',
    priority: 'HIGH',
    doctorId: IDS.doctor,
    tokenNumber: 12,
  },
  'queue.entry.called': { tokenNumber: 12, status: 'CALLED', doctorId: IDS.doctor },
  'queue.entry.skipped': { status: 'SKIPPED', tokenNumber: 12, reentryOfId: IDS.queueEntry },
  'queue.entry.reentered': { status: 'WAITING', tokenNumber: 13, reentryOfId: IDS.queueEntry },
  'queue.entry.completed': { status: 'COMPLETED', tokenNumber: 12 },
  'queue.allocation.updated': {
    queueEntryId: IDS.queueEntry,
    doctorId: IDS.doctor,
    method: 'AUTO',
  },
  'appointment.created': {
    doctorId: IDS.doctor,
    scheduledStart: '2026-12-20T09:00:00.000Z',
    scheduledEnd: '2026-12-20T09:15:00.000Z',
    status: 'SCHEDULED',
  },
  'appointment.updated': {
    doctorId: IDS.doctor,
    scheduledStart: '2026-12-20T09:30:00.000Z',
    scheduledEnd: '2026-12-20T09:45:00.000Z',
    status: 'CONFIRMED',
  },
  'appointment.cancelled': {
    doctorId: IDS.doctor,
    scheduledStart: '2026-12-20T09:30:00.000Z',
    scheduledEnd: '2026-12-20T09:45:00.000Z',
    status: 'CANCELLED',
  },
  'appointment.checked_in': {
    doctorId: IDS.doctor,
    status: 'CHECKED_IN',
    queueEntryId: IDS.queueEntry,
  },
  'consultation.started': {
    doctorId: IDS.doctor,
    appointmentId: IDS.appointment,
    queueEntryId: IDS.queueEntry,
    status: 'IN_PROGRESS',
  },
  'consultation.updated': {
    doctorId: IDS.doctor,
    appointmentId: IDS.appointment,
    queueEntryId: IDS.queueEntry,
    status: 'IN_PROGRESS',
  },
  'consultation.completed': {
    doctorId: IDS.doctor,
    appointmentId: IDS.appointment,
    queueEntryId: IDS.queueEntry,
    status: 'COMPLETED',
  },
  'lab.order.created': { priority: 'NORMAL', status: 'ORDERED' },
  'lab.order.updated': { priority: 'EMERGENCY', status: 'RESULT_READY' },
  'document.updated': { kind: 'LAB_REPORT', status: 'READY' },
  'doctor.queue.changed': { waitingCount: 4, inConsultationCount: 1 },
  'doctor.availability.updated': {
    doctorId: IDS.doctor,
    dayOfWeek: 1,
    slotMinutes: 15,
    isActive: true,
  },
  'display.state.changed': {
    currentToken: 12,
    currentRoom: 'Room 1',
    upcomingTokens: [13, 14, 15],
    updatedAt: OCCURRED_AT,
  },
  'notification.created': {
    kind: 'INVITATION_ACCEPTED',
    entityId: IDS.membership,
    entityType: 'membership',
  },
  'membership.changed': { clinicId: IDS.clinicA, status: 'ACTIVE' },
  'clinic.created': { status: 'ONBOARDING', onboardingStep: 'PROFILE' },
  'clinic.status_changed': { status: 'SUSPENDED', onboardingStep: 'COMPLETE' },
  'clinic.onboarding_updated': { status: 'ACTIVE', onboardingStep: 'COMPLETE' },
};

const NULL_CLINIC_EVENTS = new Set([
  'notification.created',
  'membership.changed',
  'clinic.created',
  'clinic.status_changed',
  'clinic.onboarding_updated',
]);

function buildSamples() {
  return Object.keys(EVENT_CATALOG).map((type) => {
    const entry = EVENT_CATALOG[type];
    const envelope = buildRealtimeEnvelope({
      id: IDS.event,
      type,
      clinicId: NULL_CLINIC_EVENTS.has(type) ? null : IDS.clinicA,
      occurredAt: OCCURRED_AT,
      entity: { type: entry.entityType, id: IDS.entity, version: 3 },
      data: SAMPLE_DATA[type],
    });
    return { type, envelope };
  });
}

describe('realtime payload snapshot', () => {
  it('has deterministic sample data for every catalogued event type', () => {
    expect(Object.keys(SAMPLE_DATA).sort()).toEqual(Object.keys(EVENT_CATALOG).sort());
    for (const [type, entry] of Object.entries(EVENT_CATALOG)) {
      for (const key of entry.dataKeys) {
        expect(SAMPLE_DATA[type], `${type}.${key}`).toHaveProperty(key);
      }
      expect(Object.keys(SAMPLE_DATA[type]).sort()).toEqual([...entry.dataKeys].sort());
    }
  });

  it('matches the committed envelope snapshot for every event type', () => {
    expect(buildSamples()).toMatchSnapshot();
  });

  it('emits only the exact envelope, entity and allowlisted data keys', () => {
    for (const { type, envelope } of buildSamples()) {
      expect(envelope.v).toBe(1);
      expect(Object.keys(envelope).sort()).toEqual(ENVELOPE_KEYS);
      expect(Object.keys(envelope.entity).sort()).toEqual(ENTITY_KEYS);
      expect(envelope.type).toBe(type);
      expect(envelope.entity.type).toBe(EVENT_CATALOG[type].entityType);
      expect(envelope.entity.version).toBe(3);
      expect(Object.keys(envelope.data).sort()).toEqual([...EVENT_CATALOG[type].dataKeys].sort());
      expect(findForbiddenKeys(envelope)).toEqual([]);
      for (const value of Object.values(envelope.data)) {
        if (Array.isArray(value)) {
          expect(value.every((item) => typeof item === 'number')).toBe(true);
        } else {
          expect(['string', 'number', 'boolean']).toContain(typeof value);
        }
      }
    }
  });
});

describe('realtime payload builder guards', () => {
  it('rejects unknown event types', () => {
    expect(() =>
      buildRealtimeEnvelope({
        id: IDS.event,
        type: 'queue.entry.deleted',
        clinicId: IDS.clinicA,
        entity: { type: 'queue_entry', id: IDS.entity, version: 1 },
      }),
    ).toThrow(/Unknown realtime event type/);
  });

  it('rejects forbidden keys even when injected into data', () => {
    for (const key of ['patientName', 'phone', 'diagnosis', 'share_token', 'resultText', 'StorageKey']) {
      expect(() =>
        buildRealtimeEnvelope({
          id: IDS.event,
          type: 'queue.entry.created',
          clinicId: IDS.clinicA,
          entity: { type: 'queue_entry', id: IDS.entity, version: 1 },
          data: { status: 'WAITING', [key]: 'canary-do-not-leak' },
        }),
      ).toThrow(/Forbidden realtime payload key/);
    }
  });

  it('rejects fields outside the event allowlist', () => {
    expect(() =>
      buildRealtimeEnvelope({
        id: IDS.event,
        type: 'queue.entry.completed',
        clinicId: IDS.clinicA,
        entity: { type: 'queue_entry', id: IDS.entity, version: 2 },
        data: { status: 'COMPLETED', priority: 'NORMAL' },
      }),
    ).toThrow(/Unexpected realtime payload field "priority"/);
  });

  it('rejects nested objects, arrays in wrong fields and non-primitive values', () => {
    const base = {
      id: IDS.event,
      clinicId: IDS.clinicA,
      entity: { type: 'queue_entry', id: IDS.entity, version: 1 },
    };
    expect(() =>
      buildRealtimeEnvelope({ ...base, type: 'queue.entry.created', data: { status: { evil: 1 } } }),
    ).toThrow(/primitive/);
    expect(() =>
      buildRealtimeEnvelope({
        ...base,
        type: 'queue.entry.created',
        data: { status: ['WAITING'] },
      }),
    ).toThrow(/nested objects/);
    const displayBase = {
      id: IDS.event,
      clinicId: IDS.clinicA,
      entity: { type: 'display_state', id: IDS.entity, version: 1 },
    };
    expect(() =>
      buildRealtimeEnvelope({
        ...displayBase,
        type: 'display.state.changed',
        data: { upcomingTokens: [1, '14'] },
      }),
    ).toThrow(/nested objects/);
    // The only list field allows numbers only.
    expect(
      buildRealtimeEnvelope({
        ...displayBase,
        type: 'display.state.changed',
        data: { upcomingTokens: [13, 14] },
      }).data.upcomingTokens,
    ).toEqual([13, 14]);
  });

  it('rejects malformed ids, versions, timestamps, clinic ids and entity types', () => {
    const type = 'queue.entry.created';
    const entity = { type: 'queue_entry', id: IDS.entity, version: 1 };
    expect(() =>
      buildRealtimeEnvelope({ id: 'bad', type, clinicId: IDS.clinicA, entity }),
    ).toThrow(/Event id/);
    expect(() =>
      buildRealtimeEnvelope({ id: IDS.event, type, clinicId: IDS.clinicA, entity: { ...entity, id: 'bad' } }),
    ).toThrow(/Entity id/);
    expect(() =>
      buildRealtimeEnvelope({ id: IDS.event, type, clinicId: 'bad', entity }),
    ).toThrow(/clinicId/);
    expect(() =>
      buildRealtimeEnvelope({ id: IDS.event, type, clinicId: IDS.clinicA, entity: { ...entity, version: 0 } }),
    ).toThrow(/version/);
    expect(() =>
      buildRealtimeEnvelope({ id: IDS.event, type, clinicId: IDS.clinicA, entity: { ...entity, version: 1.5 } }),
    ).toThrow(/version/);
    expect(() =>
      buildRealtimeEnvelope({ id: IDS.event, type, clinicId: IDS.clinicA, entity: { ...entity, type: 'appointment' } }),
    ).toThrow(/Entity type/);
    expect(() =>
      buildRealtimeEnvelope({
        id: IDS.event,
        type,
        clinicId: IDS.clinicA,
        occurredAt: 'not-a-date',
        entity,
      }),
    ).toThrow(/occurredAt/);
    expect(() =>
      buildRealtimeEnvelope({
        id: IDS.event,
        type,
        clinicId: IDS.clinicA,
        entity,
        data: ['status'],
      }),
    ).toThrow(/plain object/);
    expect(() =>
      buildRealtimeEnvelope({
        id: IDS.event,
        type,
        clinicId: IDS.clinicA,
        entity,
        data: { status: undefined },
      }),
    ).toThrow(/primitive/);
  });

  it('defaults data to an empty object and clinicId to null when omitted', () => {
    const envelope = buildRealtimeEnvelope({
      id: IDS.event,
      type: 'doctor.queue.changed',
      entity: { type: 'doctor_queue', id: IDS.entity, version: 5 },
    });
    expect(envelope.clinicId).toBeNull();
    expect(envelope.data).toEqual({});
  });
});

describe('forbidden key scanning', () => {
  const documentedMinimumKeys = [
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
  ];

  it('covers the documented forbidden key list', () => {
    for (const key of documentedMinimumKeys) {
      expect(FORBIDDEN_KEYS, key).toContain(key);
    }
  });

  it('matches keys case-insensitively and across separators', () => {
    for (const key of [
      'PatientName',
      'patient_name',
      'PATIENT-NAME',
      'phone number',
      'share.token',
      'storage_key',
      'Result Text',
    ]) {
      expect(isForbiddenKey(key), key).toBe(true);
    }
    expect(normalizeKey('Patient_Name')).toBe('patientname');
    expect(isForbiddenKey('tokenNumber')).toBe(false);
    expect(isForbiddenKey('doctorId')).toBe(false);
    expect(isForbiddenKey('status')).toBe(false);
  });

  it('recursively finds forbidden keys in nested structures and paths', () => {
    const hits = findForbiddenKeys({
      v: 1,
      entity: { type: 'patient', id: IDS.entity },
      data: {
        status: 'WAITING',
        nested: { patient_name: 'x', list: [{ phone: '9800000000' }, { age: 30 }] },
      },
    });
    expect(hits).toEqual([
      '$.data.nested.patient_name',
      '$.data.nested.list[0].phone',
      '$.data.nested.list[1].age',
    ]);
  });

  it('contains no forbidden keys in the allowlisted catalogue', () => {
    for (const [type, entry] of Object.entries(EVENT_CATALOG)) {
      for (const key of entry.dataKeys) {
        expect(isForbiddenKey(key), `${type}.${key}`).toBe(false);
      }
      expect(entry.dataKeys.length, type).toBeGreaterThan(0);
    }
  });
});
