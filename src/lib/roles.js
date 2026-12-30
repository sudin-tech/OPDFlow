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
const LAB_READ_ROLES = new Set(['CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'LAB_TECHNICIAN']);
const LAB_CATALOG_MANAGE_ROLES = new Set(['CLINIC_ADMIN', 'LAB_TECHNICIAN']);
const LAB_STATUS_ROLES = new Set(['DOCTOR', 'NURSE', 'LAB_TECHNICIAN']);
const LAB_RESULT_ROLES = new Set(['DOCTOR', 'NURSE', 'LAB_TECHNICIAN']);
const DOCUMENT_VIEW_ROLES = new Set(['CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST', 'LAB_TECHNICIAN']);
const DOCUMENT_UPLOAD_ROLES = new Set(['CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST', 'LAB_TECHNICIAN']);
const DOCUMENT_SHARE_ROLES = new Set(['CLINIC_ADMIN', 'DOCTOR']);
const DOCUMENT_DELETE_ANY_ROLES = new Set(['CLINIC_ADMIN', 'DOCTOR']);
const ANALYTICS_READ_ROLES = new Set(['CLINIC_ADMIN', 'DOCTOR']);
const ANALYTICS_EXPORT_ROLES = new Set(['CLINIC_ADMIN']);
const CLINIC_AUDIT_READ_ROLES = new Set(['CLINIC_ADMIN']);

export const DOCUMENT_KINDS = Object.freeze([
  'LAB_REPORT',
  'REFERRAL',
  'PRESCRIPTION_SCAN',
  'CONSENT',
  'IDENTITY',
  'OTHER',
]);

const RECEPTION_DOCUMENT_KINDS = Object.freeze(['CONSENT', 'IDENTITY']);
const LAB_DOCUMENT_KINDS = Object.freeze(['LAB_REPORT']);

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

export function canReadLab(role) {
  return LAB_READ_ROLES.has(role);
}

export function canManageLabCatalog(role) {
  return LAB_CATALOG_MANAGE_ROLES.has(role);
}

export function canChangeLabStatus(role) {
  return LAB_STATUS_ROLES.has(role);
}

export function canRecordLabResults(role) {
  return LAB_RESULT_ROLES.has(role);
}

export function canViewDocuments(role) {
  return DOCUMENT_VIEW_ROLES.has(role);
}

export function canUploadDocuments(role) {
  return DOCUMENT_UPLOAD_ROLES.has(role);
}

export function canShareDocuments(role) {
  return DOCUMENT_SHARE_ROLES.has(role);
}

export function canReadAnalytics(role) {
  return ANALYTICS_READ_ROLES.has(role);
}

export function canExportAnalytics(role) {
  return ANALYTICS_EXPORT_ROLES.has(role);
}

export function canReadClinicAudit(role) {
  return CLINIC_AUDIT_READ_ROLES.has(role);
}

export function canDeleteDocument(role, document, userId) {
  if (DOCUMENT_DELETE_ANY_ROLES.has(role)) return true;
  if (!document || !userId) return false;
  return String(document.uploadedById || '').toLowerCase() === String(userId).toLowerCase();
}

/**
 * Document kinds the role may upload. The API performs the final check; this
 * mirrors the same rules so the picker never offers a rejected choice.
 */
export function documentUploadKinds(role, { labOrderAttached = false } = {}) {
  if (role === 'RECEPTIONIST') return [...RECEPTION_DOCUMENT_KINDS];
  if (role === 'LAB_TECHNICIAN') {
    return labOrderAttached ? [...DOCUMENT_KINDS] : [...LAB_DOCUMENT_KINDS];
  }
  if (DOCUMENT_UPLOAD_ROLES.has(role)) return [...DOCUMENT_KINDS];
  return [];
}
