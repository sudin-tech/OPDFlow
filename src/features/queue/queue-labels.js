/**
 * Queue display labels and pure row/action helpers. The API re-checks every
 * rule; these only decide what the queue board offers for a role and status.
 */

export const QUEUE_STATUS_LABELS = Object.freeze({
  WAITING: 'Waiting',
  CALLED: 'Called',
  IN_CONSULTATION: 'In consultation',
  COMPLETED: 'Completed',
  SKIPPED: 'Skipped',
  CANCELLED: 'Cancelled',
});

export const QUEUE_STATUS_TONES = Object.freeze({
  WAITING: 'info',
  CALLED: 'warning',
  IN_CONSULTATION: 'brand',
  COMPLETED: 'success',
  SKIPPED: 'neutral',
  CANCELLED: 'neutral',
});

export const QUEUE_PRIORITY_LABELS = Object.freeze({
  EMERGENCY: 'Emergency',
  HIGH: 'High',
  NORMAL: 'Normal',
});

export const QUEUE_PRIORITY_TONES = Object.freeze({
  EMERGENCY: 'danger',
  HIGH: 'warning',
  NORMAL: 'neutral',
});

/** Priority values in the order they are offered when registering. */
export const QUEUE_PRIORITY_OPTIONS = Object.freeze(['NORMAL', 'HIGH', 'EMERGENCY']);

export const QUEUE_STATUS_FILTERS = Object.freeze([
  { value: '', label: 'Active queue' },
  { value: 'WAITING', label: 'Waiting' },
  { value: 'CALLED', label: 'Called' },
  { value: 'IN_CONSULTATION', label: 'In consultation' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'SKIPPED', label: 'Skipped' },
  { value: 'CANCELLED', label: 'Cancelled' },
]);

export const SKIP_REASON_OPTIONS = Object.freeze([
  { value: 'PATIENT_NOT_PRESENT', label: 'Patient not present' },
  { value: 'PATIENT_REQUESTED', label: 'Patient requested' },
  { value: 'EMERGENCY', label: 'Emergency' },
  { value: 'OTHER', label: 'Other' },
]);

export const ALLOCATION_METHOD_LABELS = Object.freeze({
  AUTO: 'Automatic allocation',
  MANUAL: 'Manual override',
});

export const ALLOCATION_REASON_LABELS = Object.freeze({
  MEMBERSHIP_NOT_ACTIVE: 'doctor membership is not active',
  NOT_ACCEPTING_QUEUE: 'not accepting queue patients',
  DEPARTMENT_MISMATCH: 'different department',
  CAPACITY_FULL: 'at active capacity',
  AVAILABILITY_UNAVAILABLE: 'no active availability in the next 60 minutes',
  NO_ACTIVE_DOCTORS: 'no active doctors in this clinic',
  NO_ELIGIBLE_DOCTOR: 'no eligible doctor',
});

export const QUEUE_EVENT_LABELS = Object.freeze({
  created: 'Added to queue',
  called: 'Called',
  started: 'Consultation started',
  completed: 'Consultation completed',
  skipped: 'Skipped',
  cancelled: 'Cancelled',
  reentered: 'Re-entered queue',
  priority_changed: 'Priority changed',
  allocated: 'Doctor allocated',
  allocation_skipped: 'Doctor allocation skipped',
  reentry_linked: 'Linked to re-entry',
});

export const QUEUE_REALTIME_EVENTS = Object.freeze([
  'queue.entry.created',
  'queue.entry.updated',
  'queue.entry.called',
  'queue.entry.skipped',
  'queue.entry.reentered',
  'queue.entry.completed',
  'queue.allocation.updated',
]);

export function queueStatusLabel(status) {
  return QUEUE_STATUS_LABELS[status] || status || 'Unknown';
}

export function queueStatusTone(status) {
  return QUEUE_STATUS_TONES[status] || 'neutral';
}

export function queuePriorityLabel(priority) {
  return QUEUE_PRIORITY_LABELS[priority] || priority || 'Normal';
}

export function queuePriorityTone(priority) {
  return QUEUE_PRIORITY_TONES[priority] || 'neutral';
}

export function skipReasonLabel(code) {
  return SKIP_REASON_OPTIONS.find((option) => option.value === code)?.label || code || 'Skipped';
}

export function allocationMethodLabel(method) {
  return ALLOCATION_METHOD_LABELS[method] || method || 'Allocation';
}

export function allocationReasonLabel(reason) {
  if (!reason) return 'No eligible doctor';
  return String(reason)
    .split(',')
    .map((part) => ALLOCATION_REASON_LABELS[part.trim()] || part.trim())
    .join('; ');
}

export function queueEventLabel(type) {
  return QUEUE_EVENT_LABELS[type] || type || 'Event';
}

/** Clinic-local minute of day (0-1439) as a short 12-hour time. */
export function formatMinuteOfDay(minutes) {
  if (minutes === null || minutes === undefined || !Number.isFinite(Number(minutes))) {
    return 'Not available';
  }
  const total = ((Math.round(Number(minutes)) % 1440) + 1440) % 1440;
  const hours24 = Math.floor(total / 60);
  const mins = total % 60;
  const suffix = hours24 >= 12 ? 'PM' : 'AM';
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  return `${hours12}:${String(mins).padStart(2, '0')} ${suffix}`;
}

export function formatLoadScore(score) {
  if (score === null || score === undefined || !Number.isFinite(Number(score))) return 'Not scored';
  return Number(score).toFixed(2);
}

/** Format an elapsed duration in seconds as compact clinic language. */
export function formatWaitDuration(seconds) {
  const safe = Math.max(0, Math.floor(Number(seconds) || 0));
  if (safe < 60) return 'Under 1 min';
  const totalMinutes = Math.floor(safe / 60);
  if (totalMinutes < 60) return `${totalMinutes} min`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes ? `${hours} h ${minutes} min` : `${hours} h`;
}

/** Waiting time in whole minutes at a specific instant, including carried credit. */
export function effectiveWaitSecondsAt(entry, instantMs) {
  if (!entry?.waitingSince) return 0;
  const waitingSinceMs = new Date(entry.waitingSince).getTime();
  if (!Number.isFinite(waitingSinceMs) || !Number.isFinite(instantMs)) return 0;
  const own = Math.max(0, (instantMs - waitingSinceMs) / 1000);
  return Math.floor(own + Math.max(0, Number(entry.carriedWaitSeconds) || 0));
}

/**
 * Wait time that matters for a row: waiting entries keep ticking from the
 * server's generatedAt baseline; called/started rows freeze at the moment the
 * stage began.
 */
export function displayedWaitSeconds(entry, generatedAt, nowMs) {
  if (!entry) return 0;
  const generatedMs = new Date(generatedAt || 0).getTime();
  if (entry.status === 'WAITING' || !entry.status) {
    const base = Number(entry.waitSeconds) || 0;
    const delta =
      Number.isFinite(generatedMs) && Number.isFinite(nowMs)
        ? Math.max(0, (nowMs - generatedMs) / 1000)
        : 0;
    return Math.floor(base + delta);
  }
  if (entry.status === 'CALLED' && entry.calledAt) {
    return effectiveWaitSecondsAt(entry, new Date(entry.calledAt).getTime());
  }
  if (entry.status === 'IN_CONSULTATION' && entry.startedAt) {
    return effectiveWaitSecondsAt(entry, new Date(entry.startedAt).getTime());
  }
  if (entry.status === 'COMPLETED' && entry.completedAt) {
    return effectiveWaitSecondsAt(entry, new Date(entry.completedAt).getTime());
  }
  return Number(entry.waitSeconds) || 0;
}

/** Score explanation text for the detail dialog and row subtext. */
export function describeScore(entry) {
  const base = Number(entry.priorityBase) || 0;
  const aging = Number(entry.agingMinutes) || 0;
  const score = Number(entry.score) || 0;
  return `${queuePriorityLabel(entry.priority)} base ${base} + ${aging.toFixed(1)} aging min = score ${score.toFixed(1)}`;
}

const ROLE_CAN_CALL = new Set(['CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST']);
const ROLE_CAN_START = new Set(['CLINIC_ADMIN', 'DOCTOR', 'NURSE']);
const ROLE_CAN_COMPLETE = new Set(['CLINIC_ADMIN', 'DOCTOR', 'NURSE']);
const ROLE_CAN_PRIORITY = new Set(['CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST']);
const ROLE_CAN_ALLOCATE = new Set(['CLINIC_ADMIN', 'DOCTOR', 'RECEPTIONIST']);

/**
 * Row capabilities for a role. Mirrors the server permission matrix so a
 * restricted role is not offered an action the API will reject. Doctors may
 * call/start unassigned or own entries; completing and priority changes
 * require their own assignment, and they only allocate to themselves.
 */
export function queueRowCapabilities(entry, { role, ownDoctorId = null, canManage = false }) {
  const status = entry?.status;
  const isDoctor = role === 'DOCTOR';
  const assigned = entry?.assignedDoctorId || null;
  const own = Boolean(ownDoctorId) && assigned === ownDoctorId;
  const unassignedOrOwn = !assigned || own;
  const waiting = status === 'WAITING' || status === 'CALLED';

  return {
    call: status === 'WAITING' && ROLE_CAN_CALL.has(role) && (!isDoctor || unassignedOrOwn),
    start: status === 'CALLED' && ROLE_CAN_START.has(role) && (!isDoctor || unassignedOrOwn),
    complete: status === 'IN_CONSULTATION' && ROLE_CAN_COMPLETE.has(role) && (!isDoctor || own),
    priority: waiting && ROLE_CAN_PRIORITY.has(role) && (!isDoctor || own),
    allocate: waiting && ROLE_CAN_ALLOCATE.has(role) && (!isDoctor || !assigned),
    skip: waiting && canManage,
    cancel: waiting && canManage,
    reenter: status === 'SKIPPED' && canManage,
  };
}
