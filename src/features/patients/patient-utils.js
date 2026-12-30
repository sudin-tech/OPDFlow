export const GENDER_LABELS = Object.freeze({
  MALE: 'Male',
  FEMALE: 'Female',
  OTHER: 'Other',
});

export const QUEUE_STATUS_LABELS = Object.freeze({
  WAITING: 'Waiting',
  CALLED: 'Called',
  IN_CONSULTATION: 'In consultation',
  COMPLETED: 'Completed',
  SKIPPED: 'Skipped',
  CANCELLED: 'Cancelled',
});

export const QUEUE_STATUS_TONES = Object.freeze({
  WAITING: 'warning',
  CALLED: 'info',
  IN_CONSULTATION: 'info',
  COMPLETED: 'success',
  SKIPPED: 'neutral',
  CANCELLED: 'neutral',
});

export const QUEUE_PRIORITY_LABELS = Object.freeze({
  EMERGENCY: 'Emergency',
  HIGH: 'High',
  NORMAL: 'Normal',
});

export const DOCUMENT_KIND_LABELS = Object.freeze({
  LAB_REPORT: 'Lab report',
  REFERRAL: 'Referral',
  PRESCRIPTION_SCAN: 'Prescription scan',
  CONSENT: 'Consent form',
  IDENTITY: 'Identity document',
  OTHER: 'Other document',
});

export const DOCUMENT_STATUS_LABELS = Object.freeze({
  PENDING: 'Pending',
  READY: 'Ready',
  QUARANTINED: 'Quarantined',
  DELETED: 'Deleted',
});

export const LAB_ORDER_STATUS_LABELS = Object.freeze({
  ORDERED: 'Ordered',
  SAMPLE_COLLECTED: 'Sample collected',
  PROCESSING: 'Processing',
  RESULT_READY: 'Result ready',
  CANCELLED: 'Cancelled',
});

export const CONSULTATION_STATUS_LABELS = Object.freeze({
  IN_PROGRESS: 'In progress',
  COMPLETED: 'Completed',
  AMENDED: 'Amended',
});

function labelFrom(map, value, fallback) {
  return map[value] || fallback || value || 'Unknown';
}

export function genderLabel(value) {
  return GENDER_LABELS[value] || 'Not recorded';
}

export function queueStatusLabel(value) {
  return labelFrom(QUEUE_STATUS_LABELS, value);
}

export function queueStatusTone(value) {
  return QUEUE_STATUS_TONES[value] || 'neutral';
}

export function queuePriorityLabel(value) {
  return labelFrom(QUEUE_PRIORITY_LABELS, value, 'Normal');
}

export function documentKindLabel(value) {
  return labelFrom(DOCUMENT_KIND_LABELS, value, 'Document');
}

export function documentStatusLabel(value) {
  return labelFrom(DOCUMENT_STATUS_LABELS, value);
}

export function labOrderStatusLabel(value) {
  return labelFrom(LAB_ORDER_STATUS_LABELS, value);
}

export function labPriorityLabel(value) {
  return labelFrom(QUEUE_PRIORITY_LABELS, value, 'Normal');
}

export function consultationStatusLabel(value) {
  return labelFrom(CONSULTATION_STATUS_LABELS, value);
}

export function formatBytes(value) {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes < 0) return 'Size not recorded';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
