import { describe, expect, it } from 'vitest';
import {
  ESTIMATE_WINDOW_SIZE,
  INSUFFICIENT_HISTORY_MESSAGE,
  buildWaitEstimate,
  median,
  normalizeDurations,
} from '../../server/lib/queue-estimate.js';

const NOW = new Date('2026-12-25T06:00:00.000Z');

function completion(minutes, { offsetMinutes = 0, doctorId = 'doc-1', serviceId = 'svc-1' } = {}) {
  const completedAt = new Date(NOW.getTime() - offsetMinutes * 60_000);
  return {
    doctorId,
    serviceId,
    startedAt: new Date(completedAt.getTime() - minutes * 60_000),
    completedAt,
  };
}

describe('duration normalisation', () => {
  it('computes the median for odd and even samples', () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([10, 2, 8, 4])).toBe(6);
    expect(median([])).toBeNull();
  });

  it('filters invalid timings, orders newest first, and applies the window', () => {
    const rows = [
      { startedAt: NOW, completedAt: null },
      { startedAt: NOW, completedAt: new Date(NOW.getTime() - 60_000) },
      { startedAt: 'bad', completedAt: NOW },
      completion(10, { offsetMinutes: 20 }),
      completion(20, { offsetMinutes: 5 }),
      completion(30, { offsetMinutes: 10 }),
    ];
    const normalised = normalizeDurations(rows, 2);
    expect(normalised).toHaveLength(2);
    expect(normalised.map((row) => row.durationMinutes)).toEqual([20, 30]);
    expect(ESTIMATE_WINDOW_SIZE).toBe(30);
  });
});

describe('waiting-time range', () => {
  it('returns an explicit insufficient-history response when there are no completed consultations', () => {
    const estimate = buildWaitEstimate({
      entry: { serviceId: 'svc-1', assignedDoctorId: 'doc-1' },
      waitingAhead: 2,
      activeDoctors: 1,
      completions: [],
      now: NOW,
    });
    expect(estimate.available).toBe(false);
    expect(estimate.reason).toBe('INSUFFICIENT_HISTORY');
    expect(estimate.message).toBe(INSUFFICIENT_HISTORY_MESSAGE);
    expect(estimate.lowMinutes).toBeUndefined();
    expect(estimate.highMinutes).toBeUndefined();
    expect(estimate.sampleSize).toBe(0);
  });

  it('falls back to the clinic median when no specific group has enough samples', () => {
    const completions = [
      completion(10, { offsetMinutes: 10, serviceId: 'other', doctorId: 'other' }),
      completion(20, { offsetMinutes: 20, serviceId: 'other', doctorId: 'other' }),
      completion(60, { offsetMinutes: 30, serviceId: 'other', doctorId: 'other' }),
      completion(10, { offsetMinutes: 40, serviceId: 'svc-1', doctorId: 'doc-1' }),
      completion(10, { offsetMinutes: 50, serviceId: 'svc-1', doctorId: 'doc-1' }),
    ];
    const estimate = buildWaitEstimate({
      entry: { serviceId: 'svc-1', assignedDoctorId: 'doc-1' },
      waitingAhead: 0,
      activeDoctors: 2,
      completions,
      now: NOW,
    });
    expect(estimate.available).toBe(true);
    expect(estimate.basis).toBe('clinic');
    expect(estimate.medianConsultationMinutes).toBe(10);
    expect(estimate.sampleSize).toBe(5);
    expect(estimate.completedConsidered).toBe(5);
    expect(estimate.lowMinutes).toBe(0);
    expect(estimate.highMinutes).toBe(10);
    expect(estimate.message).toContain('Estimate');
    expect(estimate.message).toContain('clinic consultations');
  });

  it('uses a service-specific median once enough samples exist', () => {
    const completions = [
      completion(40, { offsetMinutes: 1, serviceId: 'other', doctorId: 'other' }),
      completion(40, { offsetMinutes: 2, serviceId: 'other', doctorId: 'other' }),
      completion(15, { offsetMinutes: 3, serviceId: 'svc-1' }),
      completion(20, { offsetMinutes: 4, serviceId: 'svc-1' }),
      completion(20, { offsetMinutes: 5, serviceId: 'svc-1' }),
      completion(25, { offsetMinutes: 6, serviceId: 'svc-1' }),
      completion(30, { offsetMinutes: 7, serviceId: 'svc-1' }),
      completion(30, { offsetMinutes: 8, serviceId: 'svc-1' }),
    ];
    const estimate = buildWaitEstimate({
      entry: { serviceId: 'svc-1', assignedDoctorId: 'doc-1' },
      waitingAhead: 2,
      activeDoctors: 2,
      completions,
      now: NOW,
    });
    expect(estimate.basis).toBe('service');
    expect(estimate.sampleSize).toBe(6);
    expect(estimate.medianConsultationMinutes).toBe(22.5);
    expect(estimate.waitingAhead).toBe(2);
    expect(estimate.queuePosition).toBe(3);
    expect(estimate.lowMinutes).toBe(23);
    expect(estimate.highMinutes).toBe(45);
    expect(estimate.message).toContain('this service');
  });

  it('uses a doctor-specific median when the service has too few samples', () => {
    const completions = [
      completion(5, { offsetMinutes: 1, serviceId: 'other', doctorId: 'other' }),
      completion(5, { offsetMinutes: 2, serviceId: 'other', doctorId: 'other' }),
      completion(10, { offsetMinutes: 3, serviceId: 'svc-1', doctorId: 'doc-1' }),
      completion(20, { offsetMinutes: 4, serviceId: 'svc-2', doctorId: 'doc-1' }),
      completion(30, { offsetMinutes: 5, serviceId: 'svc-2', doctorId: 'doc-1' }),
      completion(40, { offsetMinutes: 6, serviceId: 'svc-3', doctorId: 'doc-1' }),
      completion(50, { offsetMinutes: 7, serviceId: 'svc-3', doctorId: 'doc-1' }),
    ];
    const estimate = buildWaitEstimate({
      entry: { serviceId: 'svc-1', assignedDoctorId: 'doc-1' },
      waitingAhead: 1,
      activeDoctors: 1,
      completions,
      now: NOW,
    });
    expect(estimate.basis).toBe('doctor');
    expect(estimate.sampleSize).toBe(5);
    expect(estimate.medianConsultationMinutes).toBe(30);
    expect(estimate.lowMinutes).toBe(30);
    expect(estimate.highMinutes).toBe(60);
    expect(estimate.message).toContain('this doctor');
  });

  it('treats zero active doctors as one active doctor for the range calculation', () => {
    const estimate = buildWaitEstimate({
      entry: { serviceId: 'svc-1' },
      waitingAhead: 1,
      activeDoctors: 0,
      completions: [completion(15), completion(15), completion(15)],
      now: NOW,
    });
    expect(estimate.available).toBe(true);
    expect(estimate.activeDoctors).toBe(0);
    expect(estimate.lowMinutes).toBe(15);
    expect(estimate.highMinutes).toBe(30);
  });
});
