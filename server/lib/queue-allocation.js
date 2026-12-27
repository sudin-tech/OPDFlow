/**
 * Deterministic doctor allocation for the queue (docs/PROJECT_SPEC.md 6.3).
 *
 * load = waiting_count + 1.5 * in_consultation_count
 *      + 0.5 * upcoming_appointments_next_hour
 *
 * Candidates must be active doctors in the clinic who accept queue entries,
 * match the visit department when the doctor declares a department affinity,
 * are available in the allocation window, and are within active capacity.
 * Lowest load wins; ties break by earliest availability start, then doctor id.
 */

export const ALLOCATION_WEIGHTS = Object.freeze({
  waitingCount: 1,
  inConsultationCount: 1.5,
  upcomingAppointmentsNextHour: 0.5,
});

export const DEFAULT_MAX_ACTIVE_QUEUE = 12;
export const ALLOCATION_WINDOW_MINUTES = 60;

export const NO_ELIGIBLE_DOCTOR_MESSAGE =
  'No eligible doctor is available right now. The patient stays in the waiting queue until a doctor is allocated.';

function round4(value) {
  return Math.round((Number(value) + Number.EPSILON) * 10000) / 10000;
}

function timeToMinutes(value) {
  if (value instanceof Date) return value.getUTCHours() * 60 + value.getUTCMinutes();
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && /^\d{1,2}:\d{2}/.test(value)) {
    const [hours, minutes] = value.split(':').map(Number);
    return hours * 60 + minutes;
  }
  return null;
}

function normalizeCounts(counts = {}) {
  const waitingCount = Math.max(0, Number(counts.waitingCount) || 0);
  const inConsultationCount = Math.max(0, Number(counts.inConsultationCount) || 0);
  const upcomingAppointmentsNextHour = Math.max(
    0,
    Number(counts.upcomingAppointmentsNextHour) || 0,
  );
  const activeCount =
    counts.activeCount !== undefined
      ? Math.max(0, Number(counts.activeCount) || 0)
      : waitingCount + inConsultationCount;
  return {
    waitingCount,
    inConsultationCount,
    upcomingAppointmentsNextHour,
    activeCount,
  };
}

export function computeDoctorLoad(counts = {}) {
  const normalized = normalizeCounts(counts);
  return round4(
    normalized.waitingCount * ALLOCATION_WEIGHTS.waitingCount +
      normalized.inConsultationCount * ALLOCATION_WEIGHTS.inConsultationCount +
      normalized.upcomingAppointmentsNextHour * ALLOCATION_WEIGHTS.upcomingAppointmentsNextHour,
  );
}

/**
 * Earliest availability start within the allocation window for a clinic-local
 * minute-of-day, or null when no active block overlaps [now, now + window].
 */
export function availabilityInWindow({
  blocks = [],
  nowLocalMinutes,
  windowMinutes = ALLOCATION_WINDOW_MINUTES,
  dayOfWeek = null,
}) {
  const now = Number(nowLocalMinutes);
  if (!Number.isFinite(now)) return null;
  let earliest = null;
  for (const block of blocks) {
    if (block.isActive === false) continue;
    if (dayOfWeek !== null && block.dayOfWeek !== undefined && block.dayOfWeek !== dayOfWeek) {
      continue;
    }
    const start = timeToMinutes(block.startTime);
    const end = timeToMinutes(block.endTime);
    if (start === null || end === null || end <= start) continue;
    // Overlap with the inclusive window [now, now + windowMinutes].
    if (end <= now || start > now + windowMinutes) continue;
    const candidateStart = Math.max(start, now);
    if (earliest === null || candidateStart < earliest) earliest = candidateStart;
  }
  return earliest;
}

/**
 * Evaluate one doctor candidate against all eligibility rules.
 * Returns a plain, JSON-safe explanation object; never includes patient data.
 */
export function evaluateAllocationCandidate({
  doctorId,
  isAcceptingQueue = true,
  membershipStatus = 'ACTIVE',
  doctorDepartmentId = null,
  visitDepartmentId = null,
  blocks = [],
  nowLocalMinutes = null,
  dayOfWeek = null,
  windowMinutes = ALLOCATION_WINDOW_MINUTES,
  counts = {},
  maxActive = DEFAULT_MAX_ACTIVE_QUEUE,
}) {
  const normalizedCounts = normalizeCounts(counts);
  const loadScore = computeDoctorLoad(normalizedCounts);
  const reasons = [];

  if (membershipStatus !== 'ACTIVE') reasons.push('MEMBERSHIP_NOT_ACTIVE');
  if (!isAcceptingQueue) reasons.push('NOT_ACCEPTING_QUEUE');
  if (
    visitDepartmentId &&
    doctorDepartmentId &&
    doctorDepartmentId !== visitDepartmentId
  ) {
    reasons.push('DEPARTMENT_MISMATCH');
  }
  if (normalizedCounts.activeCount >= maxActive) reasons.push('CAPACITY_FULL');

  let availabilityStartMinutes = null;
  if (nowLocalMinutes === null || nowLocalMinutes === undefined) {
    reasons.push('AVAILABILITY_UNAVAILABLE');
  } else {
    availabilityStartMinutes = availabilityInWindow({
      blocks,
      nowLocalMinutes,
      windowMinutes,
      dayOfWeek,
    });
    if (availabilityStartMinutes === null) reasons.push('AVAILABILITY_UNAVAILABLE');
  }

  return {
    doctorId,
    eligible: reasons.length === 0,
    reasons,
    loadScore,
    counts: normalizedCounts,
    availabilityStartMinutes,
  };
}

/**
 * Pick the best eligible candidate. Candidates must be evaluated explanation
 * objects from evaluateAllocationCandidate().
 */
export function selectAllocationCandidate(candidates = []) {
  const eligible = candidates.filter((candidate) => candidate.eligible);
  if (eligible.length === 0) return null;
  const sorted = [...eligible].sort((left, right) => {
    const loadDiff = left.loadScore - right.loadScore;
    if (loadDiff !== 0) return loadDiff;
    const leftStart = left.availabilityStartMinutes ?? Number.POSITIVE_INFINITY;
    const rightStart = right.availabilityStartMinutes ?? Number.POSITIVE_INFINITY;
    if (leftStart !== rightStart) return leftStart - rightStart;
    return String(left.doctorId).localeCompare(String(right.doctorId));
  });
  return sorted[0];
}

export function summarizeNoEligibleReason(candidates = []) {
  if (candidates.length === 0) return 'NO_ACTIVE_DOCTORS';
  const counts = new Map();
  for (const candidate of candidates) {
    for (const reason of candidate.reasons || []) {
      counts.set(reason, (counts.get(reason) || 0) + 1);
    }
  }
  if (counts.size === 0) return 'NO_ELIGIBLE_DOCTOR';
  return [...counts.entries()]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .map(([reason]) => reason)
    .join(',');
}

/** Explanation stored on doctor_allocations for an automatic allocation. */
export function buildAutoAllocationExplanation({
  queueEntryId,
  evaluatedAt = new Date(),
  candidates = [],
  chosenDoctorId = null,
  maxActive = DEFAULT_MAX_ACTIVE_QUEUE,
  windowMinutes = ALLOCATION_WINDOW_MINUTES,
  note = null,
}) {
  const isAllocated = Boolean(chosenDoctorId);
  return {
    version: 1,
    method: 'AUTO',
    queueEntryId,
    evaluatedAt: new Date(evaluatedAt).toISOString(),
    weights: { ...ALLOCATION_WEIGHTS },
    capacity: { maxActiveQueuePerDoctor: maxActive },
    availabilityWindowMinutes: windowMinutes,
    decision: isAllocated ? 'ALLOCATED' : 'NO_ELIGIBLE_DOCTOR',
    chosenDoctorId: chosenDoctorId || null,
    reason: isAllocated ? null : summarizeNoEligibleReason(candidates),
    message: isAllocated ? null : NO_ELIGIBLE_DOCTOR_MESSAGE,
    note: note || null,
    candidates: candidates.map((candidate) => ({
      doctorId: candidate.doctorId,
      eligible: candidate.eligible,
      reasons: [...candidate.reasons],
      loadScore: candidate.loadScore,
      counts: { ...candidate.counts },
      availabilityStartMinutes: candidate.availabilityStartMinutes ?? null,
    })),
  };
}

/** Explanation stored on doctor_allocations for a manual override/assignment. */
export function buildManualAllocationExplanation({
  queueEntryId,
  doctorId,
  previousDoctorId = null,
  evaluatedAt = new Date(),
  counts = {},
  note = null,
}) {
  const normalizedCounts = normalizeCounts(counts);
  return {
    version: 1,
    method: 'MANUAL',
    queueEntryId,
    evaluatedAt: new Date(evaluatedAt).toISOString(),
    chosenDoctorId: doctorId,
    previousDoctorId: previousDoctorId || null,
    overrideReasonRecorded: true,
    weights: { ...ALLOCATION_WEIGHTS },
    doctorLoad: {
      counts: normalizedCounts,
      loadScore: computeDoctorLoad(normalizedCounts),
    },
    note: note || null,
  };
}
