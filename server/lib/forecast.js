import { addDaysToDateKey, isValidDateKey } from './clinic-time.js';

/**
 * Deterministic SES/Holt forecasting (ADR-014).
 *
 * Only daily observations with real activity are passed in. A series needs at
 * least MIN_OBSERVATIONS daily points; below that the service reports
 * `available: false` and the API/UI show an insufficient-data state instead of
 * inventing a projection. Selection is deterministic: Holt is used only when
 * the ordinary least-squares trend over the observation window is material
 * relative to the mean (|slope| * (n - 1) >= TREND_THRESHOLD_RATIO * mean).
 */
export const MIN_OBSERVATIONS = 14;
export const SES_ALPHA = 0.3;
export const HOLT_ALPHA = 0.3;
export const HOLT_BETA = 0.1;
export const TREND_THRESHOLD_RATIO = 0.1;
export const MAX_HORIZON_DAYS = 30;

function round1(value) {
  return Math.round(value * 10) / 10;
}

function clampNonNegative(value) {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function linearSlope(values) {
  const n = values.length;
  if (n < 2) return 0;
  const meanX = (n - 1) / 2;
  const meanY = values.reduce((sum, value) => sum + value, 0) / n;
  let numerator = 0;
  let denominator = 0;
  for (let index = 0; index < n; index += 1) {
    numerator += (index - meanX) * (values[index] - meanY);
    denominator += (index - meanX) ** 2;
  }
  return denominator === 0 ? 0 : numerator / denominator;
}

export function selectForecastMethod(values) {
  const mean = values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
  const slope = linearSlope(values);
  const extent = Math.abs(slope) * Math.max(0, values.length - 1);
  const useHolt = mean > 0 && extent >= TREND_THRESHOLD_RATIO * mean;
  return {
    method: useHolt ? 'holt' : 'ses',
    mean,
    slope,
    reason: useHolt
      ? 'linear_trend_material'
      : mean <= 0
        ? 'zero_mean'
        : 'trend_below_threshold',
  };
}

/**
 * Pure forecast over ordered daily `points` [{ date: 'YYYY-MM-DD', value }].
 * `horizon` is the number of future clinic-local days to project.
 */
export function forecastSeries({ points, horizon = 7, projectionStart = null }) {
  const clean = [];
  for (const point of points || []) {
    const value = Number(point?.value);
    if (isValidDateKey(point?.date) && Number.isFinite(value) && value >= 0) {
      clean.push({ date: point.date, value });
    }
  }
  const sampleSize = clean.length;
  if (sampleSize < MIN_OBSERVATIONS) {
    return {
      available: false,
      reason: 'insufficient_observations',
      requiredObservations: MIN_OBSERVATIONS,
      sampleSize,
      projection: [],
    };
  }

  const values = clean.map((point) => point.value);
  const selection = selectForecastMethod(values);
  let level;
  let trend = 0;
  let projection;

  if (selection.method === 'holt') {
    level = values[0];
    trend = values[1] - values[0];
    for (let index = 1; index < values.length; index += 1) {
      const previousLevel = level;
      level = HOLT_ALPHA * values[index] + (1 - HOLT_ALPHA) * (previousLevel + trend);
      trend = HOLT_BETA * (level - previousLevel) + (1 - HOLT_BETA) * trend;
    }
    projection = Array.from({ length: horizon }, (_, offset) => clampNonNegative(level + (offset + 1) * trend));
  } else {
    level = values[0];
    for (let index = 1; index < values.length; index += 1) {
      level = SES_ALPHA * values[index] + (1 - SES_ALPHA) * level;
    }
    projection = Array.from({ length: horizon }, () => clampNonNegative(level));
  }

  const anchorDate = isValidDateKey(projectionStart)
    ? projectionStart
    : addDaysToDateKey(clean[clean.length - 1].date, 1);
  return {
    available: true,
    method: selection.method,
    reason: selection.reason,
    sampleSize,
    parameters:
      selection.method === 'holt'
        ? { alpha: HOLT_ALPHA, beta: HOLT_BETA, trendThresholdRatio: TREND_THRESHOLD_RATIO }
        : { alpha: SES_ALPHA, trendThresholdRatio: TREND_THRESHOLD_RATIO },
    projection: projection.map((value, offset) => ({
      date: addDaysToDateKey(anchorDate, offset),
      value: round1(value),
      kind: 'projection',
    })),
  };
}
