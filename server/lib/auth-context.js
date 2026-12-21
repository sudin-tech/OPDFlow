import { prisma } from './prisma.js';
import { forbidden } from './errors.js';

/**
 * Project the active auth context from a loaded user row.
 *
 * Active clinic selection is server-side: the user's saved preference when the
 * membership exists, otherwise the first active membership. A preference that
 * points to a suspended membership/clinic remains selected so authorization can
 * refuse it explicitly instead of silently switching clinics.
 */
export function resolveAuthState(userRow, session = null) {
  const memberships = userRow.memberships.map((membership) => {
    const doctorId =
      membership.role === 'DOCTOR' && membership.doctorProfile ? membership.doctorProfile.id : null;
    return {
      id: membership.id,
      clinicId: membership.clinic.id,
      clinicName: membership.clinic.name,
      clinicDisplayName: membership.clinic.displayName,
      clinicSlug: membership.clinic.slug,
      clinicStatus: membership.clinic.status,
      clinicTimezone: membership.clinic.timezone,
      clinicCurrency: membership.clinic.currency,
      role: membership.role,
      title: membership.title,
      displayName: membership.displayName,
      isPrimary: membership.isPrimary,
      status: membership.status,
      doctorId,
    };
  });

  const preferredClinicId = userRow.preferences?.activeClinicId?.toLowerCase() || null;
  let activeMembership = preferredClinicId
    ? memberships.find((membership) => membership.clinicId === preferredClinicId) || null
    : null;

  if (!activeMembership) {
    activeMembership =
      memberships.find(
        (membership) => membership.status === 'ACTIVE' && membership.clinicStatus === 'ACTIVE',
      ) ||
      memberships[0] ||
      null;
  }

  const activeClinic = activeMembership
    ? {
        id: activeMembership.clinicId,
        name: activeMembership.clinicName,
        displayName: activeMembership.clinicDisplayName,
        slug: activeMembership.clinicSlug,
        status: activeMembership.clinicStatus,
        timezone: activeMembership.clinicTimezone,
        currency: activeMembership.clinicCurrency,
        role: activeMembership.role,
        membershipStatus: activeMembership.status,
        membershipId: activeMembership.id,
        doctorId: activeMembership.doctorId,
      }
    : null;

  return {
    user: {
      id: userRow.id,
      name: userRow.name,
      email: userRow.email,
      platformRole: userRow.platformRole ?? null,
    },
    memberships,
    activeMembership,
    activeClinic,
    doctorId: activeMembership?.doctorId ?? null,
    session: session
      ? { id: session.id, expiresAt: session.expiresAt, token: session.token }
      : null,
  };
}

export async function loadUserAuthState(userId, session) {
  const userRow = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      name: true,
      email: true,
      platformRole: true,
      preferences: { select: { activeClinicId: true } },
      memberships: {
        orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
        select: {
          id: true,
          clinicId: true,
          role: true,
          title: true,
          displayName: true,
          isPrimary: true,
          status: true,
          doctorProfile: { select: { id: true } },
          clinic: {
            select: {
              id: true,
              name: true,
              displayName: true,
              slug: true,
              status: true,
              timezone: true,
              currency: true,
            },
          },
        },
      },
    },
  });
  if (!userRow) return null;
  return resolveAuthState(userRow, session);
}

/**
 * Ensure the active clinic context is usable by clinic-facing routes.
 * Returns a tenant context or throws a typed AppError.
 */
export function assertClinicContext(authState, allowedRoles = null) {
  const active = authState?.activeMembership;
  const clinic = authState?.activeClinic;
  if (!active || !clinic) {
    throw forbidden('CLINIC_CONTEXT_REQUIRED', 'Select a clinic to continue.');
  }
  if (active.status !== 'ACTIVE') {
    throw forbidden('MEMBERSHIP_INACTIVE', 'Your membership for this clinic is not active.');
  }
  if (clinic.status === 'SUSPENDED') {
    throw forbidden('CLINIC_SUSPENDED', 'This clinic is suspended. Contact the platform administrator.');
  }
  if (clinic.status !== 'ACTIVE') {
    throw forbidden('CLINIC_NOT_ACTIVE', 'This clinic is not active yet.');
  }
  if (allowedRoles && !allowedRoles.includes(active.role)) {
    throw forbidden('FORBIDDEN', 'Your role does not allow this action.');
  }
  return {
    userId: authState.user.id,
    clinicId: clinic.id,
    role: active.role,
    doctorId: active.role === 'DOCTOR' ? active.doctorId || null : null,
  };
}

export function assertPlatformAdmin(authState) {
  if (!authState?.user || authState.user.platformRole !== 'SUPER_ADMIN') {
    throw forbidden('FORBIDDEN', 'Platform administrator access is required.');
  }
  return { userId: authState.user.id, platform: true, role: 'SUPER_ADMIN' };
}
