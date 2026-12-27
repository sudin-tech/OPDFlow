import { describe, expect, it } from 'vitest';
import {
  ALLOCATION_WEIGHTS,
  DEFAULT_MAX_ACTIVE_QUEUE,
  NO_ELIGIBLE_DOCTOR_MESSAGE,
  availabilityInWindow,
  buildAutoAllocationExplanation,
  buildManualAllocationExplanation,
  computeDoctorLoad,
  evaluateAllocationCandidate,
  selectAllocationCandidate,
  summarizeNoEligibleReason,
} from '../../server/lib/queue-allocation.js';

const BLOCK = { dayOfWeek: 1, startTime: '09:00', endTime: '13:00', isActive: true };

function candidate(overrides = {}) {
  return evaluateAllocationCandidate({
    doctorId: overrides.doctorId || 'doctor-1',
    isAcceptingQueue: true,
    membershipStatus: 'ACTIVE',
    doctorDepartmentId: null,
    visitDepartmentId: null,
    blocks: [BLOCK],
    nowLocalMinutes: 9 * 60,
    dayOfWeek: 1,
    counts: {
      waitingCount: 0,
      inConsultationCount: 0,
      upcomingAppointmentsNextHour: 0,
    },
    ...overrides,
  });
}

describe('doctor load', () => {
  it('applies the documented weights', () => {
    expect(ALLOCATION_WEIGHTS).toEqual({
      waitingCount: 1,
      inConsultationCount: 1.5,
      upcomingAppointmentsNextHour: 0.5,
    });
    expect(
      computeDoctorLoad({
        waitingCount: 3,
        inConsultationCount: 2,
        upcomingAppointmentsNextHour: 4,
      }),
    ).toBe(8);
  });

  it('defaults missing counts to zero', () => {
    expect(computeDoctorLoad({})).toBe(0);
    expect(computeDoctorLoad({ waitingCount: -2, inConsultationCount: 1 })).toBe(1.5);
  });
});

describe('availability window', () => {
  it('returns the overlapping start within [now, now + window]', () => {
    expect(availabilityInWindow({ blocks: [BLOCK], nowLocalMinutes: 8 * 60 })).toBe(9 * 60);
    expect(availabilityInWindow({ blocks: [BLOCK], nowLocalMinutes: 9 * 60 + 15 })).toBe(9 * 60 + 15);
    expect(availabilityInWindow({ blocks: [BLOCK], nowLocalMinutes: 12 * 60 + 30 })).toBe(12 * 60 + 30);
  });

  it('returns null when no active block overlaps', () => {
    expect(availabilityInWindow({ blocks: [BLOCK], nowLocalMinutes: 13 * 60 })).toBeNull();
    expect(availabilityInWindow({ blocks: [BLOCK], nowLocalMinutes: 7 * 60 })).toBeNull();
    expect(
      availabilityInWindow({
        blocks: [{ ...BLOCK, isActive: false }],
        nowLocalMinutes: 10 * 60,
      }),
    ).toBeNull();
  });

  it('filters by weekday when supplied', () => {
    expect(
      availabilityInWindow({ blocks: [BLOCK], nowLocalMinutes: 10 * 60, dayOfWeek: 2 }),
    ).toBeNull();
    expect(
      availabilityInWindow({ blocks: [BLOCK], nowLocalMinutes: 10 * 60, dayOfWeek: 1 }),
    ).toBe(10 * 60);
  });

  it('handles multiple blocks and picks the earliest candidate start', () => {
    const blocks = [
      { dayOfWeek: 1, startTime: '14:00', endTime: '17:00', isActive: true },
      { dayOfWeek: 1, startTime: '10:00', endTime: '11:00', isActive: true },
    ];
    expect(availabilityInWindow({ blocks, nowLocalMinutes: 9 * 60 })).toBe(10 * 60);
  });
});

describe('eligibility evaluation', () => {
  it('accepts an eligible doctor with matching department or unassigned department', () => {
    const anyDepartment = candidate({ doctorDepartmentId: null, visitDepartmentId: 'dept-1' });
    expect(anyDepartment.eligible).toBe(true);
    expect(anyDepartment.reasons).toEqual([]);
    const matching = candidate({ doctorDepartmentId: 'dept-1', visitDepartmentId: 'dept-1' });
    expect(matching.eligible).toBe(true);
  });

  it('records every disqualifying reason without throwing', () => {
    const result = candidate({
      membershipStatus: 'SUSPENDED',
      isAcceptingQueue: false,
      doctorDepartmentId: 'dept-2',
      visitDepartmentId: 'dept-1',
      blocks: [],
      counts: { waitingCount: DEFAULT_MAX_ACTIVE_QUEUE },
    });
    expect(result.eligible).toBe(false);
    expect(result.reasons).toEqual(
      expect.arrayContaining([
        'MEMBERSHIP_NOT_ACTIVE',
        'NOT_ACCEPTING_QUEUE',
        'DEPARTMENT_MISMATCH',
        'CAPACITY_FULL',
        'AVAILABILITY_UNAVAILABLE',
      ]),
    );
  });

  it('treats missing nowLocalMinutes as unavailable', () => {
    const result = candidate({ nowLocalMinutes: null });
    expect(result.eligible).toBe(false);
    expect(result.reasons).toContain('AVAILABILITY_UNAVAILABLE');
  });

  it('enforces active capacity from waiting plus in-consultation entries', () => {
    const full = candidate({
      counts: {
        waitingCount: DEFAULT_MAX_ACTIVE_QUEUE - 1,
        inConsultationCount: 1,
        upcomingAppointmentsNextHour: 5,
      },
    });
    expect(full.eligible).toBe(false);
    expect(full.reasons).toContain('CAPACITY_FULL');
  });
});

describe('candidate selection', () => {
  it('chooses the lowest load, then earliest availability, then doctor id', () => {
    const heavier = candidate({
      doctorId: 'doctor-a',
      counts: { waitingCount: 2 },
    });
    const lighterLater = candidate({
      doctorId: 'doctor-b',
      nowLocalMinutes: 10 * 60,
      counts: { waitingCount: 1 },
    });
    const lighterEarlierZ = candidate({
      doctorId: 'doctor-z',
      nowLocalMinutes: 9 * 60,
      counts: { waitingCount: 1 },
    });
    const lighterEarlierA = candidate({
      doctorId: 'doctor-a',
      nowLocalMinutes: 9 * 60,
      counts: { waitingCount: 1 },
    });
    expect(selectAllocationCandidate([heavier, lighterLater, lighterEarlierZ, lighterEarlierA]).doctorId)
      .toBe('doctor-a');
    const tieId = selectAllocationCandidate([
      { ...lighterEarlierZ, doctorId: 'doctor-z' },
      { ...lighterEarlierZ, doctorId: 'doctor-c' },
    ]);
    expect(tieId.doctorId).toBe('doctor-c');
  });

  it('returns null when no candidate is eligible', () => {
    const ineligible = candidate({ isAcceptingQueue: false });
    expect(selectAllocationCandidate([ineligible])).toBeNull();
    expect(selectAllocationCandidate([])).toBeNull();
  });

  it('summarises the rejection reasons for the explanation', () => {
    const a = candidate({ doctorId: 'a', isAcceptingQueue: false });
    const b = candidate({ doctorId: 'b', isAcceptingQueue: false, blocks: [] });
    expect(summarizeNoEligibleReason([a, b])).toBe('NOT_ACCEPTING_QUEUE,AVAILABILITY_UNAVAILABLE');
    expect(summarizeNoEligibleReason([])).toBe('NO_ACTIVE_DOCTORS');
  });
});

describe('allocation explanations', () => {
  it('persists inputs, weights, candidates, chosen doctor, and decision for AUTO', () => {
    const good = candidate({ doctorId: 'doctor-good', counts: { waitingCount: 2 } });
    const bad = candidate({ doctorId: 'doctor-bad', blocks: [] });
    const explanation = buildAutoAllocationExplanation({
      queueEntryId: 'entry-1',
      evaluatedAt: new Date('2026-12-25T06:00:00.000Z'),
      candidates: [bad, good],
      chosenDoctorId: 'doctor-good',
    });
    expect(explanation).toMatchObject({
      version: 1,
      method: 'AUTO',
      queueEntryId: 'entry-1',
      decision: 'ALLOCATED',
      chosenDoctorId: 'doctor-good',
      weights: ALLOCATION_WEIGHTS,
      capacity: { maxActiveQueuePerDoctor: DEFAULT_MAX_ACTIVE_QUEUE },
      evaluatedAt: '2026-12-25T06:00:00.000Z',
    });
    expect(explanation.candidates).toHaveLength(2);
    expect(explanation.candidates[0]).toMatchObject({
      doctorId: 'doctor-bad',
      eligible: false,
      reasons: ['AVAILABILITY_UNAVAILABLE'],
    });
  });

  it('keeps no-eligible allocations unassigned with an explanatory reason', () => {
    const rejected = candidate({ doctorId: 'doctor-bad', isAcceptingQueue: false });
    const explanation = buildAutoAllocationExplanation({
      queueEntryId: 'entry-1',
      candidates: [rejected],
      chosenDoctorId: null,
    });
    expect(explanation.decision).toBe('NO_ELIGIBLE_DOCTOR');
    expect(explanation.chosenDoctorId).toBeNull();
    expect(explanation.reason).toBe('NOT_ACCEPTING_QUEUE');
    expect(explanation.message).toBe(NO_ELIGIBLE_DOCTOR_MESSAGE);
  });

  it('records the manual override reason context and doctor load', () => {
    const explanation = buildManualAllocationExplanation({
      queueEntryId: 'entry-1',
      doctorId: 'doctor-1',
      previousDoctorId: 'doctor-0',
      counts: { waitingCount: 1, inConsultationCount: 2, upcomingAppointmentsNextHour: 2 },
    });
    expect(explanation).toMatchObject({
      version: 1,
      method: 'MANUAL',
      queueEntryId: 'entry-1',
      chosenDoctorId: 'doctor-1',
      previousDoctorId: 'doctor-0',
      overrideReasonRecorded: true,
    });
    expect(explanation.doctorLoad.loadScore).toBe(5);
  });
});
