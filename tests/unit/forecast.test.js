import { describe, expect, it } from 'vitest';
import {
  forecastSeries,
  MIN_OBSERVATIONS,
  selectForecastMethod,
} from '../../server/lib/forecast.js';

function series(values, start = '2026-12-01') {
  const startDate = new Date(`${start}T00:00:00.000Z`);
  return values.map((value, index) => {
    const date = new Date(startDate);
    date.setUTCDate(date.getUTCDate() + index);
    return { date: date.toISOString().slice(0, 10), value };
  });
}

describe('forecast service (SES/Holt)', () => {
  it('reports insufficient observations below 14 daily points', () => {
    const result = forecastSeries({ points: series(Array(MIN_OBSERVATIONS - 1).fill(5)), horizon: 7 });
    expect(result.available).toBe(false);
    expect(result.reason).toBe('insufficient_observations');
    expect(result.requiredObservations).toBe(14);
    expect(result.sampleSize).toBe(13);
    expect(result.projection).toEqual([]);
  });

  it('uses SES for a flat series and returns a labelled deterministic projection', () => {
    const result = forecastSeries({ points: series(Array(14).fill(12)), horizon: 7 });
    expect(result.available).toBe(true);
    expect(result.method).toBe('ses');
    expect(result.reason).toBe('trend_below_threshold');
    expect(result.sampleSize).toBe(14);
    expect(result.projection).toHaveLength(7);
    for (const point of result.projection) {
      expect(point.kind).toBe('projection');
      expect(point.value).toBe(12);
    }
    expect(result.projection[0].date).toBe('2026-12-15');
    expect(result.projection[6].date).toBe('2026-12-21');
    expect(result.parameters).toMatchObject({ alpha: 0.3 });
  });

  it('uses Holt when the linear trend is material relative to the mean', () => {
    const values = Array.from({ length: 14 }, (_, index) => 10 + index * 2);
    const selection = selectForecastMethod(values);
    expect(selection.method).toBe('holt');
    expect(selection.reason).toBe('linear_trend_material');
    const result = forecastSeries({ points: series(values), horizon: 5 });
    expect(result.available).toBe(true);
    expect(result.method).toBe('holt');
    expect(result.parameters).toMatchObject({ alpha: 0.3, beta: 0.1, trendThresholdRatio: 0.1 });
    expect(result.projection).toHaveLength(5);
    expect(result.projection[0].value).toBeGreaterThan(values[13]);
    expect(result.projection[4].value).toBeGreaterThan(result.projection[0].value);
  });

  it('keeps the SES/Holt decision deterministic at the trend threshold boundary', () => {
    const flat = Array(14).fill(100);
    flat[13] = 111; // extent = 11 < 10% of mean ~100.8
    expect(selectForecastMethod(flat).method).toBe('ses');
    const trend = Array.from({ length: 14 }, (_, index) => 100 + index * 1.1);
    expect(selectForecastMethod(trend).method).toBe('holt');
  });

  it('never projects negative values from a declining Holt series', () => {
    const values = Array.from({ length: 14 }, (_, index) => 200 - index * 8);
    const result = forecastSeries({ points: series(values), horizon: 10 });
    expect(result.available).toBe(true);
    expect(result.method).toBe('holt');
    for (const point of result.projection) {
      expect(point.value).toBeGreaterThanOrEqual(0);
    }
  });

  it('ignores malformed or negative points', () => {
    const points = [
      ...series(Array(14).fill(4)),
      { date: 'bad', value: 10 },
      { date: '2026-12-20', value: -2 },
      { date: '2026-12-21', value: Number.NaN },
    ];
    const result = forecastSeries({ points, horizon: 3 });
    expect(result.sampleSize).toBe(14);
    expect(result.available).toBe(true);
  });
});
