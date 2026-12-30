/**
 * Client-side mirrors of the server capability matrix for clinic surfaces.
 * These shape navigation and controls only. The API always re-checks the
 * clinic membership and role on every request.
 */

const PATIENT_READ_ROLES = new Set(['CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST']);
const PATIENT_WRITE_ROLES = new Set(['CLINIC_ADMIN', 'NURSE', 'RECEPTIONIST']);
const PATIENT_CLINICAL_ROLES = new Set(['CLINIC_ADMIN', 'DOCTOR', 'NURSE']);
const APPOINTMENT_READ_ROLES = new Set(['CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST']);
const APPOINTMENT_MANAGE_ROLES = new Set(['CLINIC_ADMIN', 'NURSE', 'RECEPTIONIST']);
const QUEUE_READ_ROLES = new Set(['CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST']);
const QUEUE_MANAGE_ROLES = new Set(['CLINIC_ADMIN', 'NURSE', 'RECEPTIONIST']);
const QUEUE_CALL_ROLES = new Set(['CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST']);
const QUEUE_START_ROLES = new Set(['CLINIC_ADMIN', 'DOCTOR', 'NURSE']);
const QUEUE_COMPLETE_ROLES = new Set(['CLINIC_ADMIN', 'DOCTOR', 'NURSE']);
const QUEUE_PRIORITY_ROLES = new Set(['CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST']);
const QUEUE_ALLOCATE_ROLES = new Set(['CLINIC_ADMIN', 'DOCTOR', 'RECEPTIONIST']);
const CLINICAL_READ_ROLES = new Set(['DOCTOR', 'NURSE']);
const CLINICAL_WRITE_ROLES = new Set(['DOCTOR']);
const LAB_ORDER_CREATE_ROLES = new Set(['DOCTOR']);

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

export function canReadQueue(role) {
  return QUEUE_READ_ROLES.has(role);
}

export function canManageQueue(role) {
  return QUEUE_MANAGE_ROLES.has(role);
}

export function canCallQueue(role) {
  return QUEUE_CALL_ROLES.has(role);
}

export function canStartQueue(role) {
  return QUEUE_START_ROLES.has(role);
}

export function canCompleteQueue(role) {
  return QUEUE_COMPLETE_ROLES.has(role);
}

export function canChangeQueuePriority(role) {
  return QUEUE_PRIORITY_ROLES.has(role);
}

export function canAllocateQueue(role) {
  return QUEUE_ALLOCATE_ROLES.has(role);
}

export function canReadClinical(role) {
  return CLINICAL_READ_ROLES.has(role);
}

/** Consultation edits, completion, and prescriptions are doctor-owned. */
export function canWriteClinical(role) {
  return CLINICAL_WRITE_ROLES.has(role);
}

export function canCreateLabOrders(role) {
  return LAB_ORDER_CREATE_ROLES.has(role);
}

export function isDoctorRole(role) {
  return role === 'DOCTOR';
}
