export const ONBOARDING_STEPS = ['PROFILE', 'HOURS', 'DEPARTMENTS', 'SERVICES', 'TEAM', 'COMPLETE'];

export const ONBOARDING_STEP_LABELS = {
  PROFILE: 'Profile',
  HOURS: 'Opening hours',
  DEPARTMENTS: 'Departments',
  SERVICES: 'Services',
  TEAM: 'Team',
  COMPLETE: 'Complete',
};

export const ONBOARDING_STEP_HINTS = {
  PROFILE: 'Clinic identity, contact details, timezone, and currency are recorded.',
  HOURS: 'Clinic admin confirms the weekly opening-hours template.',
  DEPARTMENTS: 'Clinic admin adds the departments that group services.',
  SERVICES: 'Clinic admin adds bookable services with durations and optional prices.',
  TEAM: 'Clinic admin invites staff and builds the team roster.',
  COMPLETE: 'Activate the clinic so staff can use the clinic workspace.',
};

export const STATUS_TONES = {
  ACTIVE: 'success',
  ONBOARDING: 'warning',
  SUSPENDED: 'danger',
};

export const INVITATION_STATUS_TONES = {
  PENDING: 'warning',
  ACCEPTED: 'success',
  REVOKED: 'neutral',
  EXPIRED: 'danger',
};

export const INVITATION_STATUS_LABELS = {
  PENDING: 'Pending',
  ACCEPTED: 'Accepted',
  REVOKED: 'Revoked',
  EXPIRED: 'Expired',
};

export const PLATFORM_AUDIT_ACTIONS = [
  'clinic.created',
  'clinic.updated',
  'clinic.activated',
  'clinic.suspended',
  'clinic.reactivated',
  'invitation.created',
  'invitation.resent',
  'invitation.revoked',
  'invitation.accepted',
  'platform.realtime.drained',
];

export const PLATFORM_AUDIT_LABELS = {
  'clinic.created': 'Clinic created',
  'clinic.updated': 'Clinic updated',
  'clinic.activated': 'Clinic activated',
  'clinic.suspended': 'Clinic suspended',
  'clinic.reactivated': 'Clinic reactivated',
  'invitation.created': 'Invitation created',
  'invitation.resent': 'Invitation resent',
  'invitation.revoked': 'Invitation revoked',
  'invitation.accepted': 'Invitation accepted',
  'platform.realtime.drained': 'Realtime queue drained',
};

export function platformAuditLabel(action) {
  return PLATFORM_AUDIT_LABELS[action] || action;
}

export function slugifyClinicName(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 60)
    .replace(/-+$/g, '');
}
