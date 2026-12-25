export const APPOINTMENT_STATUS_LABELS = {
  REQUESTED: 'Requested',
  SCHEDULED: 'Scheduled',
  CONFIRMED: 'Confirmed',
  CHECKED_IN: 'Checked in',
  IN_CONSULTATION: 'In consultation',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
  NO_SHOW: 'No-show',
};

export const APPOINTMENT_STATUS_TONES = {
  REQUESTED: 'neutral',
  SCHEDULED: 'info',
  CONFIRMED: 'brand',
  CHECKED_IN: 'warning',
  IN_CONSULTATION: 'info',
  COMPLETED: 'success',
  CANCELLED: 'neutral',
  NO_SHOW: 'danger',
};

export const APPOINTMENT_STATUS_OPTIONS = Object.keys(APPOINTMENT_STATUS_LABELS);

export function appointmentStatusLabel(status) {
  return APPOINTMENT_STATUS_LABELS[status] || status || 'Unknown';
}

export function appointmentStatusTone(status) {
  return APPOINTMENT_STATUS_TONES[status] || 'neutral';
}

/** Allowed staff status transitions exposed in the UI (mirrors the API matrix). */
export const STAFF_STATUS_TRANSITIONS = {
  SCHEDULED: ['CONFIRMED', 'NO_SHOW'],
  CONFIRMED: ['NO_SHOW'],
  CHECKED_IN: ['COMPLETED'],
  IN_CONSULTATION: ['COMPLETED'],
};

export const STATUS_ACTION_LABELS = {
  CONFIRMED: 'Confirm appointment',
  NO_SHOW: 'Mark no-show',
  COMPLETED: 'Mark completed',
};

export function canCheckInStatus(status) {
  return status === 'SCHEDULED' || status === 'CONFIRMED';
}

export function canRescheduleStatus(status) {
  return status === 'SCHEDULED' || status === 'CONFIRMED';
}

export function canCancelStatus(status) {
  return status === 'SCHEDULED' || status === 'CONFIRMED';
}

export function availableStatusActions(status) {
  return STAFF_STATUS_TRANSITIONS[status] || [];
}
