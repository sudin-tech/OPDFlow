import { toDateKey } from '../../lib/clinic-date.js';
import { formatClinicTime } from '../../lib/format.js';
import { REALTIME_STATUS } from '../../lib/realtime-registry.js';

export function combineRealtimeStatus(statuses) {
  if (statuses.every((status) => status === REALTIME_STATUS.LIVE)) return REALTIME_STATUS.LIVE;
  if (statuses.some((status) => status === REALTIME_STATUS.RECONNECTING)) {
    return REALTIME_STATUS.RECONNECTING;
  }
  return REALTIME_STATUS.OFFLINE;
}

export const CONSULTATION_REALTIME_EVENTS = Object.freeze([
  'consultation.started',
  'consultation.updated',
  'consultation.completed',
]);

export const LAB_ORDER_REALTIME_EVENTS = Object.freeze(['lab.order.created', 'lab.order.updated']);

export const CONSULTATION_STATUS_LABELS = Object.freeze({
  IN_PROGRESS: 'In progress',
  COMPLETED: 'Completed',
  AMENDED: 'Amended',
});

export const CONSULTATION_STATUS_TONES = Object.freeze({
  IN_PROGRESS: 'info',
  COMPLETED: 'success',
  AMENDED: 'warning',
});

export const CONSULTATION_STATUS_FILTERS = Object.freeze([
  { value: '', label: 'All statuses' },
  { value: 'IN_PROGRESS', label: 'In progress' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'AMENDED', label: 'Amended' },
]);

export const LAB_ORDER_STATUS_LABELS = Object.freeze({
  ORDERED: 'Ordered',
  SAMPLE_COLLECTED: 'Sample collected',
  PROCESSING: 'Processing',
  RESULT_READY: 'Result ready',
  CANCELLED: 'Cancelled',
});

export const LAB_ORDER_STATUS_TONES = Object.freeze({
  ORDERED: 'warning',
  SAMPLE_COLLECTED: 'info',
  PROCESSING: 'info',
  RESULT_READY: 'success',
  CANCELLED: 'neutral',
});

export const LAB_PRIORITY_LABELS = Object.freeze({
  EMERGENCY: 'Emergency',
  HIGH: 'High',
  NORMAL: 'Normal',
});

export const LAB_PRIORITY_TONES = Object.freeze({
  EMERGENCY: 'danger',
  HIGH: 'warning',
  NORMAL: 'neutral',
});

export const LAB_PRIORITY_OPTIONS = Object.freeze(['NORMAL', 'HIGH', 'EMERGENCY']);

export const VITAL_PRESETS = Object.freeze([
  { key: 'bpSystolic', label: 'BP systolic', unit: 'mmHg' },
  { key: 'bpDiastolic', label: 'BP diastolic', unit: 'mmHg' },
  { key: 'pulse', label: 'Pulse', unit: 'bpm' },
  { key: 'temperatureC', label: 'Temperature', unit: '°C' },
  { key: 'spo2', label: 'SpO2', unit: '%' },
  { key: 'respiratoryRate', label: 'Respiratory rate', unit: '/min' },
  { key: 'weightKg', label: 'Weight', unit: 'kg' },
]);

const PRESET_BY_KEY = new Map(VITAL_PRESETS.map((preset) => [preset.key, preset]));
export const VITALS_KEY_RE = /^[a-zA-Z][a-zA-Z0-9_.-]{0,39}$/;
const FORBIDDEN_VITAL_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_VITALS_KEYS = 40;

let customRowSeq = 0;

export function consultationStatusLabel(status) {
  return CONSULTATION_STATUS_LABELS[status] || status || 'Unknown';
}

export function consultationStatusTone(status) {
  return CONSULTATION_STATUS_TONES[status] || 'neutral';
}

export function labOrderStatusLabel(status) {
  return LAB_ORDER_STATUS_LABELS[status] || status || 'Unknown';
}

export function labOrderStatusTone(status) {
  return LAB_ORDER_STATUS_TONES[status] || 'neutral';
}

export function labPriorityLabel(priority) {
  return LAB_PRIORITY_LABELS[priority] || priority || 'Normal';
}

export function labPriorityTone(priority) {
  return LAB_PRIORITY_TONES[priority] || 'neutral';
}

export function humanizeKey(key) {
  const spaced = String(key)
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .trim();
  return spaced ? spaced.charAt(0).toUpperCase() + spaced.slice(1) : 'Value';
}

export function vitalKeyLabel(key) {
  return PRESET_BY_KEY.get(key)?.label || humanizeKey(key);
}

export function vitalUnit(key) {
  return PRESET_BY_KEY.get(key)?.unit || '';
}

export function newCustomVitalRow() {
  customRowSeq += 1;
  return { id: `vital-row-${customRowSeq}`, key: '', type: 'number', value: '' };
}

export function vitalsObjectToForm(vitals) {
  const presets = {};
  for (const preset of VITAL_PRESETS) presets[preset.key] = '';
  const custom = [];
  if (vitals && typeof vitals === 'object' && !Array.isArray(vitals)) {
    for (const [key, value] of Object.entries(vitals)) {
      if (value === null || value === undefined) continue;
      if (PRESET_BY_KEY.has(key)) {
        presets[key] = String(value);
      } else {
        customRowSeq += 1;
        const type = typeof value === 'boolean' ? 'boolean' : typeof value === 'number' ? 'number' : 'text';
        custom.push({
          id: `vital-row-${customRowSeq}`,
          key,
          type,
          value: String(value),
        });
      }
    }
  }
  return { presets, custom };
}

/**
 * Convert the vitals editor state into the flat API object. Blank presets and
 * fully blank custom rows are omitted; invalid keys/values return field errors.
 */
export function vitalsFormToObject(vitalsForm) {
  const value = {};
  const errors = {};

  for (const preset of VITAL_PRESETS) {
    const raw = String(vitalsForm.presets?.[preset.key] ?? '').trim();
    if (raw === '') continue;
    const numeric = Number(raw);
    if (!Number.isFinite(numeric)) {
      errors[`vitals.${preset.key}`] = 'Enter a number.';
      continue;
    }
    value[preset.key] = numeric;
  }

  const customKeys = new Set();
  for (const row of vitalsForm.custom || []) {
    const key = String(row.key ?? '').trim();
    const raw = String(row.value ?? '').trim();
    const blank = !key && raw === '';
    if (blank) continue;
    if (!key) {
      errors[`vitals.${row.id}.key`] = 'Enter a vital name.';
      continue;
    }
    if (!VITALS_KEY_RE.test(key)) {
      errors[`vitals.${row.id}.key`] =
        'Start with a letter and use letters, digits, _, . or - (max 40).';
      continue;
    }
    if (FORBIDDEN_VITAL_KEYS.has(key)) {
      errors[`vitals.${row.id}.key`] = 'This vital name is not allowed.';
      continue;
    }
    if (PRESET_BY_KEY.has(key)) {
      errors[`vitals.${row.id}.key`] = 'Use the preset field for this vital.';
      continue;
    }
    if (customKeys.has(key)) {
      errors[`vitals.${row.id}.key`] = 'Each vital name can appear once.';
      continue;
    }
    if (row.type === 'boolean') {
      value[key] = raw === 'true';
    } else if (row.type === 'number') {
      const numeric = Number(raw);
      if (raw === '' || !Number.isFinite(numeric)) {
        errors[`vitals.${row.id}.value`] = 'Enter a number.';
        continue;
      }
      value[key] = numeric;
    } else {
      if (raw === '') {
        errors[`vitals.${row.id}.value`] = 'Enter a value.';
        continue;
      }
      if (raw.length > 120) {
        errors[`vitals.${row.id}.value`] = 'Use at most 120 characters.';
        continue;
      }
      value[key] = raw;
    }
    customKeys.add(key);
  }

  if (Object.keys(value).length > MAX_VITALS_KEYS) {
    errors.vitals = `Record at most ${MAX_VITALS_KEYS} vitals per consultation.`;
  }

  return { value, errors };
}

export function canonicalVitals(vitals) {
  if (!vitals || typeof vitals !== 'object' || Array.isArray(vitals)) return '{}';
  const sorted = {};
  for (const key of Object.keys(vitals).sort()) {
    const value = vitals[key];
    if (value === null || value === undefined || value === '') continue;
    sorted[key] = value;
  }
  return JSON.stringify(sorted);
}

function formatterParts(date, timeZone) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(date);
  const lookup = (type) => Number(parts.find((part) => part.type === type)?.value || 0);
  return {
    year: lookup('year'),
    month: lookup('month'),
    day: lookup('day'),
    hour: lookup('hour'),
    minute: lookup('minute'),
    second: lookup('second'),
  };
}

function timeZoneOffsetMs(date, timeZone) {
  const parts = formatterParts(date, timeZone);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return asUtc - date.getTime();
}

/**
 * Convert a clinic-local date key and time (HH:MM) into an ISO instant carrying
 * the clinic timezone offset. Follow-up dates use 09:00 clinic time.
 */
export function clinicDateTimeToIso(dateKey, time = '09:00', timeZone = 'Asia/Kathmandu') {
  const [year, month, day] = dateKey.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  const guessUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  let offset = timeZoneOffsetMs(new Date(guessUtc), timeZone);
  let timestamp = guessUtc - offset;
  const adjustedOffset = timeZoneOffsetMs(new Date(timestamp), timeZone);
  if (adjustedOffset !== offset) {
    timestamp = guessUtc - adjustedOffset;
  }
  return new Date(timestamp).toISOString();
}

export function formFromConsultation(consultation, timeZone) {
  return {
    chiefComplaint: consultation.chiefComplaint || '',
    notes: consultation.notes || '',
    diagnosis: consultation.diagnosis || '',
    followUpDateKey: consultation.followUpAt
      ? toDateKey(new Date(consultation.followUpAt), timeZone)
      : '',
    followUpNote: consultation.followUpNote || '',
    vitalsForm: vitalsObjectToForm(consultation.vitals),
  };
}

export function snapshotFromForm(form) {
  const presets = {};
  for (const preset of VITAL_PRESETS) {
    presets[preset.key] = String(form.vitalsForm?.presets?.[preset.key] ?? '').trim();
  }
  const custom = (form.vitalsForm?.custom || [])
    .map((row) => ({
      key: String(row.key ?? '').trim(),
      type: row.type || 'text',
      value: String(row.value ?? '').trim(),
    }))
    .filter((row) => row.key !== '' || row.value !== '');
  return JSON.stringify({
    chiefComplaint: (form.chiefComplaint || '').trim(),
    notes: (form.notes || '').trim(),
    diagnosis: (form.diagnosis || '').trim(),
    followUpDateKey: form.followUpDateKey || '',
    followUpNote: (form.followUpNote || '').trim(),
    vitals: { presets, custom },
  });
}

function normalizedText(value) {
  const trimmed = (value || '').trim();
  return trimmed ? trimmed : null;
}

/**
 * Build the minimal PATCH body from the saved consultation and the editor
 * form. Returns `{ body, errors }`; body is null when nothing changed.
 */
export function buildConsultationPatch(consultation, form, timeZone) {
  const { value: vitalsValue, errors } = vitalsFormToObject(form.vitalsForm);
  if (Object.keys(errors).length > 0) return { body: null, errors };

  const body = {};
  const chiefComplaint = normalizedText(form.chiefComplaint);
  if (chiefComplaint !== (consultation.chiefComplaint || null)) body.chiefComplaint = chiefComplaint;
  const notes = normalizedText(form.notes);
  if (notes !== (consultation.notes || null)) body.notes = notes;
  const diagnosis = normalizedText(form.diagnosis);
  if (diagnosis !== (consultation.diagnosis || null)) body.diagnosis = diagnosis;
  const followUpNote = normalizedText(form.followUpNote);
  if (followUpNote !== (consultation.followUpNote || null)) body.followUpNote = followUpNote;

  const existingFollowUpKey = consultation.followUpAt
    ? toDateKey(new Date(consultation.followUpAt), timeZone)
    : '';
  if ((form.followUpDateKey || '') !== existingFollowUpKey) {
    body.followUpAt = form.followUpDateKey
      ? clinicDateTimeToIso(form.followUpDateKey, '09:00', timeZone)
      : null;
  }

  if (canonicalVitals(vitalsValue) !== canonicalVitals(consultation.vitals)) {
    body.vitals = Object.keys(vitalsValue).length > 0 ? vitalsValue : null;
  }

  if (Object.keys(body).length === 0) return { body: null, errors: {} };
  body.expectedVersion = consultation.version;
  return { body, errors: {} };
}

export function consultationFlowStages(consultation, timeZone) {
  const completed = consultation.status === 'COMPLETED' || consultation.status === 'AMENDED';
  const startedLabel = consultation.startedAt
    ? formatClinicTime(new Date(consultation.startedAt), timeZone)
    : undefined;
  const completedLabel = consultation.completedAt
    ? formatClinicTime(new Date(consultation.completedAt), timeZone)
    : undefined;
  return [
    { key: 'registered', label: 'Registered', state: 'completed', timestamp: startedLabel },
    { key: 'called', label: 'Called', state: 'completed' },
    {
      key: 'consult',
      label: 'Consult',
      state: completed ? 'completed' : 'current',
    },
    {
      key: 'completed',
      label: 'Completed',
      state: completed ? 'completed' : 'upcoming',
      timestamp: completed ? completedLabel : undefined,
    },
  ];
}

export function prescriptionItemLabel(item) {
  const parts = [item.medicationName, item.dose].filter(Boolean);
  return parts.join(' ') || 'Medication';
}
