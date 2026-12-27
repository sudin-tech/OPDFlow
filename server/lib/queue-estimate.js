/**
 * Waiting-time estimate helpers (docs/PROJECT_SPEC.md 6.4).
 *
 * The estimate uses observed completed consultation durations only. When there
 * is no history the response is an explicit insufficient-data state; no range
 * is invented.
 */

export const ESTIMATE_WINDOW_SIZE = 30;
export const MIN_SPECIFIC_SAMPLES = 5;
export const INSUFFICIENT_HISTORY_MESSAGE = 'Not enough consultation history to estimate';
const MAX_DURATION_MS = 24 * 60 * 60 * 1000;

function roundToMinutes(value) {
  return Math.round(Number(value) * 10) / 10;
}

export function median(values) {
  const numbers = values
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value));
  if (numbers.length === 0) return null;
  const sorted = [...numbers].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle];
  return (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * Normalize completed consultation timing rows into recent positive durations.
 * Rows without usable timestamps or with impossible durations are skipped.
 */
export function normalizeDurations(completions = [], windowSize = ESTIMATE_WINDOW_SIZE) {
  const valid = [];
  for (const row of completions) {
    if (!row?.startedAt || !row?.completedAt) continue;
    const start = new Date(row.startedAt);
    const end = new Date(row.completedAt);
    const durationMs = end.getTime() - start.getTime();
    if (!Number.isFinite(durationMs) || durationMs <= 0 || durationMs > MAX_DURATION_MS) continue;
    valid.push({
      doctorId: row.doctorId || null,
      serviceId: row.serviceId || null,
      startedAt: start,
      completedAt: end,
      durationMinutes: durationMs / 60000,
    });
  }
  valid.sort((left, right) => right.completedAt.getTime() - left.completedAt.getTime());
  return valid.slice(0, windowSize);
}

function buildMessage(lowMinutes, highMinutes, basis, medianMinutes, sampleSize) {
  const basisLabel =
    basis === 'service'
      ? 'this service'
      : basis === 'doctor'
        ? 'this doctor'
        : 'clinic consultations';
  return `Estimate: about ${lowMinutes}–${highMinutes} min before being seen, based on a median of ${roundToMinutes(medianMinutes)} min across ${sampleSize} recent ${basisLabel}.`;
}

/**
 * Build the labelled waiting-time range for an entry.
 *
 * @param {object} input
 * @param {{ serviceId?: string|null, assignedDoctorId?: string|null }} input.entry
 * @param {number} input.waitingAhead Number of active queue entries ordered before this one
 * @param {number} input.activeDoctors Active, queue-accepting doctors in scope
 * @param {Array<object>} input.completions Completed consultation timing rows
 * @param {Date} [input.now]
 */
export function buildWaitEstimate({
  entry,
  waitingAhead,
  activeDoctors,
  completions = [],
  now = new Date(),
  windowSize = ESTIMATE_WINDOW_SIZE,
  minSpecificSamples = MIN_SPECIFIC_SAMPLES,
}) {
  const generatedAt = new Date(now).toISOString();
  const recent = normalizeDurations(completions, windowSize);
  if (recent.length === 0) {
    return {
      available: false,
      estimate: true,
      label: 'Estimate',
      reason: 'INSUFFICIENT_HISTORY',
      message: INSUFFICIENT_HISTORY_MESSAGE,
      sampleSize: 0,
      completedConsidered: 0,
      windowSize,
      generatedAt,
    };
  }

  const serviceSamples = entry?.serviceId
    ? recent.filter((row) => row.serviceId === entry.serviceId)
    : [];
  const doctorSamples = entry?.assignedDoctorId
    ? recent.filter((row) => row.doctorId === entry.assignedDoctorId)
    : [];

  let basis = 'clinic';
  let selected = recent;
  if (serviceSamples.length >= minSpecificSamples) {
    basis = 'service';
    selected = serviceSamples;
  } else if (doctorSamples.length >= minSpecificSamples) {
    basis = 'doctor';
    selected = doctorSamples;
  }

  const medianMinutes = roundToMinutes(
    median(selected.map((row) => row.durationMinutes)),
  );
  const doctorCount = Math.max(0, Math.floor(Number(activeDoctors) || 0));
  const effectiveDoctors = Math.max(1, doctorCount);
  const ahead = Math.max(0, Math.floor(Number(waitingAhead) || 0));
  const cycles = Math.floor(ahead / effectiveDoctors);
  const lowMinutes = Math.round(cycles * medianMinutes);
  const highMinutes = Math.round((cycles + 1) * medianMinutes);

  return {
    available: true,
    estimate: true,
    label: 'Estimate',
    basis,
    sampleSize: selected.length,
    completedConsidered: recent.length,
    windowSize,
    medianConsultationMinutes: medianMinutes,
    activeDoctors: doctorCount,
    waitingAhead: ahead,
    queuePosition: ahead + 1,
    lowMinutes,
    highMinutes,
    message: buildMessage(lowMinutes, highMinutes, basis, medianMinutes, selected.length),
    generatedAt,
  };
}
