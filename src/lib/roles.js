/**
 * Client-side mirrors of the server capability matrix for Phase 5 surfaces.
 * These shape navigation and controls only. The API always re-checks the
 * clinic membership and role on every request.
 */

const PATIENT_READ_ROLES = new Set(['CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST']);
const PATIENT_WRITE_ROLES = new Set(['CLINIC_ADMIN', 'NURSE', 'RECEPTIONIST']);
const PATIENT_CLINICAL_ROLES = new Set(['CLINIC_ADMIN', 'DOCTOR', 'NURSE']);
const APPOINTMENT_READ_ROLES = new Set(['CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST']);
const APPOINTMENT_MANAGE_ROLES = new Set(['CLINIC_ADMIN', 'NURSE', 'RECEPTIONIST']);

export function canReadPatients(role) {
  return PATIENT_READ_ROLES.has(role);
}

export function canManagePatients(role) {
  return PATIENT_WRITE_ROLES.has(role);
}

export function canSeePatientAllergies(role) {
  return PATIENT_CLINICAL_ROLES.has(role);
}

export function canEditPatientAllergies(role) {
  return PATIENT_CLINICAL_ROLES.has(role);
}

export function canViewPatientTimeline(role) {
  return PATIENT_CLINICAL_ROLES.has(role);
}

export function canReadAppointments(role) {
  return APPOINTMENT_READ_ROLES.has(role);
}

export function canManageAppointments(role) {
  return APPOINTMENT_MANAGE_ROLES.has(role);
}

export function isDoctorRole(role) {
  return role === 'DOCTOR';
}
