import { describe, expect, it } from 'vitest';
import { clinicStatusLabel, formatClinicDate, formatClinicTime, roleLabel } from '../../src/lib/format.js';
import { cn } from '../../src/lib/cn.js';

describe('format helpers', () => {
  it('formats clinic date and time in the clinic timezone', () => {
    const instant = new Date('2026-12-20T05:12:00.000Z');
    expect(formatClinicDate(instant, 'Asia/Kathmandu')).toBe('20 Dec 2026');
    expect(formatClinicTime(instant, 'Asia/Kathmandu')).toBe('10:57 AM');

    const early = new Date('2026-12-20T03:15:00.000Z');
    expect(formatClinicTime(early, 'Asia/Kathmandu')).toBe('9:00 AM');
  });

  it('labels roles and clinic statuses for UI display', () => {
    expect(roleLabel('CLINIC_ADMIN')).toBe('Clinic admin');
    expect(roleLabel('LAB_TECHNICIAN')).toBe('Lab technician');
    expect(roleLabel('UNKNOWN_ROLE')).toBe('UNKNOWN_ROLE');
    expect(clinicStatusLabel('ONBOARDING')).toBe('Onboarding');
    expect(clinicStatusLabel('SUSPENDED')).toBe('Suspended');
  });

  it('joins conditional class names', () => {
    expect(cn('a', false, null, undefined, ['b', 'c'])).toBe('a b c');
  });
});
