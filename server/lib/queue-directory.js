import { prisma } from './prisma.js';

/**
 * Queue allocation/estimate input queries.
 *
 * These use the service Prisma client (outside the tenant transaction) for
 * non-clinical directory data, availability times, and aggregate counts only:
 *   - clinic_memberships / auth users are not readable by all tenant roles;
 *   - DOCTOR RLS on queue_entries hides other doctors' rows, which would skew
 *     load counts;
 *   - consultation timing rows are needed for the clinic median even when the
 *     caller (CA/RC) cannot read clinical content.
 *
 * Callers always pass the server-authorised clinicId. These helpers never
 * select patient identifiers, clinical notes, diagnoses, or documents.
 */

export async function listAllocationDoctors(clinicId) {
  const memberships = await prisma.clinicMembership.findMany({
    where: {
      clinicId,
      role: 'DOCTOR',
      status: 'ACTIVE',
      doctorProfile: { isNot: null },
    },
    orderBy: [{ id: 'asc' }],
    select: {
      status: true,
      doctorProfile: {
        select: {
          id: true,
          departmentId: true,
          consultationMinutes: true,
          isAcceptingQueue: true,
        },
      },
    },
  });
  return memberships
    .filter((membership) => membership.doctorProfile)
    .map((membership) => ({
      doctorId: membership.doctorProfile.id,
      departmentId: membership.doctorProfile.departmentId ?? null,
      consultationMinutes: membership.doctorProfile.consultationMinutes,
      isAcceptingQueue: membership.doctorProfile.isAcceptingQueue,
      membershipStatus: membership.status,
    }));
}

export async function loadAvailabilityBlocks(clinicId, doctorIds, dayOfWeek) {
  const unique = [...new Set(doctorIds.filter(Boolean))];
  if (unique.length === 0) return [];
  return prisma.doctorAvailability.findMany({
    where: {
      clinicId,
      doctorId: { in: unique },
      dayOfWeek,
      isActive: true,
    },
    select: {
      doctorId: true,
      dayOfWeek: true,
      startTime: true,
      endTime: true,
      isActive: true,
    },
  });
}

export async function loadDoctorQueueCounts(clinicId, counterDate, doctorIds) {
  const unique = [...new Set(doctorIds.filter(Boolean))];
  const map = new Map(
    unique.map((doctorId) => [
      doctorId,
      { waitingCount: 0, inConsultationCount: 0, activeCount: 0 },
    ]),
  );
  if (unique.length === 0) return map;
  const groups = await prisma.queueEntry.groupBy({
    by: ['assignedDoctorId', 'status'],
    where: {
      clinicId,
      counterDate,
      assignedDoctorId: { in: unique },
      status: { in: ['WAITING', 'CALLED', 'IN_CONSULTATION'] },
    },
    _count: { _all: true },
  });
  for (const group of groups) {
    const counts = map.get(group.assignedDoctorId);
    if (!counts) continue;
    const count = Number(group._count?._all ?? 0);
    if (group.status === 'IN_CONSULTATION') {
      counts.inConsultationCount += count;
    } else {
      // WAITING and CALLED both count as waiting load for the assigned doctor.
      counts.waitingCount += count;
    }
    counts.activeCount += count;
  }
  return map;
}

export async function loadUpcomingAppointmentCounts(clinicId, doctorIds, from, to) {
  const unique = [...new Set(doctorIds.filter(Boolean))];
  const map = new Map(unique.map((doctorId) => [doctorId, 0]));
  if (unique.length === 0) return map;
  const groups = await prisma.appointment.groupBy({
    by: ['doctorId'],
    where: {
      clinicId,
      doctorId: { in: unique },
      status: { in: ['SCHEDULED', 'CONFIRMED'] },
      scheduledStart: { gte: from, lte: to },
    },
    _count: { _all: true },
  });
  for (const group of groups) {
    map.set(group.doctorId, Number(group._count?._all ?? 0));
  }
  return map;
}

export async function countActiveQueueDoctors(clinicId, departmentId = null) {
  return prisma.doctorProfile.count({
    where: {
      clinicId,
      isAcceptingQueue: true,
      membership: { role: 'DOCTOR', status: 'ACTIVE' },
      ...(departmentId
        ? { OR: [{ departmentId: null }, { departmentId }] }
        : {}),
    },
  });
}

export async function loadRecentCompletedConsultationTimes(clinicId, take = 30) {
  const rows = await prisma.consultation.findMany({
    where: {
      clinicId,
      status: 'COMPLETED',
      completedAt: { not: null },
    },
    orderBy: { completedAt: 'desc' },
    take,
    select: {
      doctorId: true,
      startedAt: true,
      completedAt: true,
      queueEntry: { select: { serviceId: true } },
    },
  });
  // Timing-only projection; no clinical content or patient identifiers.
  return rows.map((row) => ({
    doctorId: row.doctorId,
    serviceId: row.queueEntry?.serviceId ?? null,
    startedAt: row.startedAt,
    completedAt: row.completedAt,
  }));
}

/**
 * Minimal clinic-wide queue ordering snapshot used for estimate positions.
 * Doctor RLS hides other doctors' queue rows in tenant transactions, so this
 * service-level helper reads only non-identifying ordering fields scoped by
 * the server-authorised clinicId.
 */
export async function loadQueueOrderingSnapshot(clinicId, counterDate) {
  return prisma.queueEntry.findMany({
    where: { clinicId, counterDate },
    select: {
      id: true,
      tokenNumber: true,
      priority: true,
      status: true,
      waitingSince: true,
      carriedWaitSeconds: true,
      assignedDoctorId: true,
      departmentId: true,
      serviceId: true,
    },
  });
}

/** Per-doctor and clinic-wide remaining counts for the allocation explanation. */
export async function loadDoctorLoadContext(clinicId, counterDate, doctorIds) {
  const [queueCounts, appointments] = await Promise.all([
    loadDoctorQueueCounts(clinicId, counterDate, doctorIds),
    (async () => {
      const unique = [...new Set(doctorIds.filter(Boolean))];
      const map = new Map(unique.map((doctorId) => [doctorId, 0]));
      if (unique.length === 0) return map;
      const now = new Date();
      const groups = await prisma.appointment.groupBy({
        by: ['doctorId'],
        where: {
          clinicId,
          doctorId: { in: unique },
          status: { in: ['SCHEDULED', 'CONFIRMED'] },
          scheduledStart: { gte: now, lte: new Date(now.getTime() + 60 * 60 * 1000) },
        },
        _count: { _all: true },
      });
      for (const group of groups) {
        map.set(group.doctorId, Number(group._count?._all ?? 0));
      }
      return map;
    })(),
  ]);
  const result = new Map();
  for (const doctorId of new Set(doctorIds.filter(Boolean))) {
    const queue = queueCounts.get(doctorId) || {
      waitingCount: 0,
      inConsultationCount: 0,
      activeCount: 0,
    };
    result.set(doctorId, {
      ...queue,
      upcomingAppointmentsNextHour: appointments.get(doctorId) || 0,
    });
  }
  return result;
}
