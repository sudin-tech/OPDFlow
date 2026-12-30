/**
 * Role-based access control matrix (docs/SECURITY.md §4).
 *
 * A capability lists the roles allowed to attempt the action. Scope qualifiers
 * such as "own/assigned" or "own patients" are enforced in the route query and
 * mutation logic (for example doctor_id filters), not by this table alone.
 * Platform capabilities are separate: a SUPER_ADMIN platform role never grants
 * clinic data access; a clinic membership is required for clinic capabilities.
 */
export const CLINIC_ROLES = Object.freeze([
  'CLINIC_ADMIN',
  'DOCTOR',
  'NURSE',
  'RECEPTIONIST',
  'LAB_TECHNICIAN',
]);

export const PLATFORM_ROLE = 'SUPER_ADMIN';

const CA = 'CLINIC_ADMIN';
const DR = 'DOCTOR';
const RN = 'NURSE';
const RC = 'RECEPTIONIST';
const LT = 'LAB_TECHNICIAN';
const SA = PLATFORM_ROLE;

/** Capability -> allowed roles. Keys are stable identifiers used by routes. */
export const CAPABILITY_ROLES = Object.freeze({
  // Platform console capabilities (SUPER_ADMIN only, never clinic data).
  'platform.clinics.manage': Object.freeze([SA]),
  'platform.metrics.read': Object.freeze([SA]),
  'platform.audit.read': Object.freeze([SA]),
  'platform.realtime.manage': Object.freeze([SA]),

  // Clinic settings: read for all clinic staff; manage for clinic admins.
  'clinic.settings.read': Object.freeze([CA, DR, RN, RC, LT]),
  'clinic.settings.manage': Object.freeze([CA]),

  // Staff and invitations.
  'staff.read': Object.freeze([CA]),
  'staff.manage': Object.freeze([CA]),

  // Doctor availability: admin manages clinic-wide; doctors manage their own.
  'doctor.availability.read': Object.freeze([CA, DR, RN, RC, LT]),
  'doctor.availability.manage': Object.freeze([CA]),
  'doctor.availability.own': Object.freeze([DR]),

  // Patients.
  'patients.read': Object.freeze([CA, DR, RN, RC]),
  'patients.write': Object.freeze([CA, RN, RC]),
  'patients.timeline': Object.freeze([CA, DR, RN]),

  // Clinical records: doctors and nurses only (nurse writes are vitals/triage).
  'clinical.read': Object.freeze([DR, RN]),
  'clinical.write': Object.freeze([DR, RN]),

  // Appointments.
  'appointments.read': Object.freeze([CA, DR, RN, RC]),
  'appointments.manage': Object.freeze([CA, RN, RC]),
  'appointments.doctorUpdate': Object.freeze([DR]),
  'doctor.directory.read': Object.freeze([CA, DR, RN, RC]),

  // Queue and allocation.
  'queue.read': Object.freeze([CA, DR, RN, RC]),
  'queue.manage': Object.freeze([CA, RN, RC]),
  'queue.doctorActions': Object.freeze([DR]),
  'queue.call': Object.freeze([CA, DR, RN, RC]),
  'queue.start': Object.freeze([CA, DR, RN]),
  'queue.complete': Object.freeze([CA, DR, RN]),
  'queue.priority': Object.freeze([CA, DR, RN, RC]),
  'queue.allocate': Object.freeze([CA, DR, RC]),

  // Lab orders.
  'lab.tests.manage': Object.freeze([CA, LT]),
  'lab.orders.create': Object.freeze([DR]),
  'lab.orders.read': Object.freeze([CA, DR, RN, LT]),
  'lab.orders.status': Object.freeze([DR, RN, LT]),

  // Documents (route-level scope shapes which documents each role may access).
  'documents.view': Object.freeze([CA, DR, RN, RC, LT]),
  'documents.upload': Object.freeze([CA, DR, RN, RC, LT]),
  'documents.share': Object.freeze([CA, DR]),

  // Analytics and audit.
  'clinic.analytics.read': Object.freeze([CA, DR]),
  'clinic.analytics.export': Object.freeze([CA]),
  'clinic.audit.read': Object.freeze([CA]),

  // Personal scope available to every authenticated account.
  'profile.own': Object.freeze([SA, CA, DR, RN, RC, LT]),
  'notifications.own': Object.freeze([SA, CA, DR, RN, RC, LT]),
});

/** Roles allowed for a capability, or null when the capability is unknown. */
export function allowedRolesFor(capability) {
  const roles = CAPABILITY_ROLES[capability];
  return roles ? [...roles] : null;
}

/** True when a clinic role (or platform role for platform.* / personal scopes) allows it. */
export function can(role, capability) {
  if (!role) return false;
  const roles = CAPABILITY_ROLES[capability];
  if (!roles) return false;
  if (capability.startsWith('platform.')) return role === PLATFORM_ROLE;
  return roles.includes(role);
}

/** List capabilities allowed for a single role. */
export function capabilitiesForRole(role) {
  if (!role) return [];
  return Object.entries(CAPABILITY_ROLES)
    .filter(([capability, roles]) => {
      if (capability.startsWith('platform.')) return role === PLATFORM_ROLE;
      return roles.includes(role);
    })
    .map(([capability]) => capability);
}

export function isPlatformCapability(capability) {
  return typeof capability === 'string' && capability.startsWith('platform.');
}
