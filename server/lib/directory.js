import { prisma } from './prisma.js';

/**
 * Staff directory projections used by scheduling and patient screens.
 *
 * Tenant transactions run as `authenticated`, which cannot read
 * `clinic_memberships` or `auth_users` unless the caller is a clinic admin.
 * These explicit, non-clinical selects resolve doctor display names after the
 * tenant transaction and power the active-doctor picker. They never touch
 * patient, consultation, document, or clinical rows.
 */
export async function loadDoctorDisplayNames(clinicId, doctorIds) {
  const unique = [...new Set(doctorIds.filter(Boolean))];
  if (unique.length === 0) return new Map();
  const profiles = await prisma.doctorProfile.findMany({
    where: { clinicId, id: { in: unique } },
    select: { id: true, membershipId: true },
  });
  if (profiles.length === 0) return new Map();
  const membershipIds = [...new Set(profiles.map((profile) => profile.membershipId))];
  const memberships = await prisma.clinicMembership.findMany({
    where: { clinicId, id: { in: membershipIds } },
    select: {
      id: true,
      displayName: true,
      status: true,
      user: { select: { name: true } },
    },
  });
  const byMembership = new Map(
    memberships.map((membership) => [
      membership.id,
      {
        name: membership.user?.name || membership.displayName || 'Doctor',
        displayName: membership.displayName || 'Doctor',
        membershipStatus: membership.status,
      },
    ]),
  );
  return new Map(
    profiles.map((profile) => [
      profile.id,
      byMembership.get(profile.membershipId) || {
        name: 'Doctor',
        displayName: 'Doctor',
        membershipStatus: 'UNKNOWN',
      },
    ]),
  );
}

/** Active doctors in a clinic for appointment booking and calendar filters. */
export async function listActiveDoctors(clinicId) {
  const memberships = await prisma.clinicMembership.findMany({
    where: {
      clinicId,
      role: 'DOCTOR',
      status: 'ACTIVE',
      doctorProfile: { isNot: null },
    },
    orderBy: [{ displayName: 'asc' }],
    select: {
      id: true,
      displayName: true,
      title: true,
      user: { select: { name: true } },
      doctorProfile: {
        select: {
          id: true,
          specialty: true,
          registrationNumber: true,
          consultationMinutes: true,
          isAcceptingQueue: true,
        },
      },
    },
  });
  return memberships
    .filter((membership) => membership.doctorProfile)
    .map((membership) => ({
      id: membership.doctorProfile.id,
      name: membership.user?.name || membership.displayName || 'Doctor',
      title: membership.title ?? null,
      specialty: membership.doctorProfile.specialty ?? null,
      registrationNumber: membership.doctorProfile.registrationNumber ?? null,
      consultationMinutes: membership.doctorProfile.consultationMinutes,
      isAcceptingQueue: membership.doctorProfile.isAcceptingQueue,
    }));
}

/** Resolve one active doctor in a clinic, or null when unavailable. */
export async function findActiveDoctor(clinicId, doctorId) {
  const membership = await prisma.clinicMembership.findFirst({
    where: {
      clinicId,
      role: 'DOCTOR',
      status: 'ACTIVE',
      doctorProfile: { id: doctorId },
    },
    select: {
      id: true,
      displayName: true,
      user: { select: { name: true } },
      doctorProfile: {
        select: {
          id: true,
          specialty: true,
          consultationMinutes: true,
          isAcceptingQueue: true,
        },
      },
    },
  });
  if (!membership?.doctorProfile) return null;
  return {
    id: membership.doctorProfile.id,
    name: membership.user?.name || membership.displayName || 'Doctor',
    specialty: membership.doctorProfile.specialty ?? null,
    consultationMinutes: membership.doctorProfile.consultationMinutes,
    isAcceptingQueue: membership.doctorProfile.isAcceptingQueue,
  };
}
