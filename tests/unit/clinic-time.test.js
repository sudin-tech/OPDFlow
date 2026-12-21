import { describe, expect, it } from 'vitest';
import { clinicDateKey, clinicDateToUtcDate } from '../../server/lib/clinic-time.js';

describe('clinic time helpers', () => {
  it('uses the clinic timezone for the queue day boundary', () => {
    expect(clinicDateKey('Asia/Kathmandu', new Date('2026-12-20T18:14:59.000Z'))).toBe('2026-12-20');
    expect(clinicDateKey('Asia/Kathmandu', new Date('2026-12-20T18:15:00.000Z'))).toBe('2026-12-21');
    expect(clinicDateKey('UTC', new Date('2026-12-20T23:59:59.000Z'))).toBe('2026-12-20');
  });

  it('returns a UTC-midnight Date for Prisma @db.Date columns', () => {
    expect(clinicDateToUtcDate('2026-12-21').toISOString()).toBe('2026-12-21T00:00:00.000Z');
  });

  it('falls back to Asia/Kathmandu for an invalid stored timezone', () => {
    expect(clinicDateKey('Not/AZone', new Date('2026-12-20T18:15:00.000Z'))).toBe('2026-12-21');
  });
});
