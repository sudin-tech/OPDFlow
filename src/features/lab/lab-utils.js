/**
 * Label maps and pure transition helpers for the lab workflow. The API
 * re-checks every transition and role; these only shape what the UI offers.
 */

export const LAB_STATUS_TONES = Object.freeze({
  ORDERED: 'warning',
  SAMPLE_COLLECTED: 'info',
  PROCESSING: 'info',
  RESULT_READY: 'success',
  CANCELLED: 'neutral',
});

export const LAB_ITEM_STATUS_TONES = Object.freeze({
  PENDING: 'warning',
  COMPLETED: 'success',
  CANCELLED: 'neutral',
});

export const LAB_PRIORITY_TONES = Object.freeze({
  EMERGENCY: 'danger',
  HIGH: 'warning',
  NORMAL: 'neutral',
});

export const LAB_PRIORITY_OPTIONS = Object.freeze(['NORMAL', 'HIGH', 'EMERGENCY']);

export const LAB_STATUS_FILTERS = Object.freeze([
  { value: '', label: 'All statuses' },
  { value: 'ORDERED', label: 'Ordered' },
  { value: 'SAMPLE_COLLECTED', label: 'Sample collected' },
  { value: 'PROCESSING', label: 'Processing' },
  { value: 'RESULT_READY', label: 'Result ready' },
  { value: 'CANCELLED', label: 'Cancelled' },
]);

const NEXT_STATUS = Object.freeze({
  ORDERED: 'SAMPLE_COLLECTED',
  SAMPLE_COLLECTED: 'PROCESSING',
  PROCESSING: 'RESULT_READY',
});

const NEXT_STATUS_ACTIONS = Object.freeze({
  ORDERED: 'Mark sample collected',
  SAMPLE_COLLECTED: 'Start processing',
  PROCESSING: 'Mark result ready',
});

export function nextLabStatus(status) {
  return NEXT_STATUS[status] || null;
}

export function nextLabStatusActionLabel(status) {
  return NEXT_STATUS_ACTIONS[status] || null;
}

export function canCancelLabOrder(order) {
  return order?.status === 'ORDERED';
}

export function pendingLabItems(order) {
  return (order?.items || []).filter((item) => item.status === 'PENDING');
}

export function allLabItemsCompleted(order) {
  const items = order?.items || [];
  return items.length > 0 && items.every((item) => item.status === 'COMPLETED');
}

export function labItemStatusTone(status) {
  return LAB_ITEM_STATUS_TONES[status] || 'neutral';
}

export function labPriorityTone(priority) {
  return LAB_PRIORITY_TONES[priority] || 'neutral';
}
