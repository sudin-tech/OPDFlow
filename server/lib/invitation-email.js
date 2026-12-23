import { getEnv } from '../config/env.js';
import { writeOutboxEmail } from './outbox.js';

const ROLE_LABELS = {
  CLINIC_ADMIN: 'Clinic Admin',
  DOCTOR: 'Doctor',
  NURSE: 'Nurse',
  RECEPTIONIST: 'Receptionist',
  LAB_TECHNICIAN: 'Lab Technician',
};

export function buildInvitationLink(token) {
  const origin = getEnv().APP_ORIGIN.replace(/\/+$/, '');
  return `${origin}/accept-invitation?token=${encodeURIComponent(token)}`;
}

export function invitationRoleLabel(role) {
  return ROLE_LABELS[role] || String(role);
}

/**
 * Send (write to the development outbox) a clinic invitation email. The raw
 * token exists only in the link and is never logged in production or stored.
 */
export async function sendClinicInvitationEmail({
  to,
  recipientName = null,
  clinicDisplayName,
  role,
  title = null,
  token,
  invitedByName = null,
  expiresAt,
}) {
  const link = buildInvitationLink(token);
  const greeting = recipientName && recipientName.trim() ? recipientName.trim() : 'there';
  const roleText = [invitationRoleLabel(role), title].filter(Boolean).join(' - ');
  const inviterText = invitedByName ? ` by ${invitedByName}` : '';
  const expiry = expiresAt instanceof Date ? expiresAt : new Date(expiresAt);
  const expiryText = Number.isNaN(expiry.getTime()) ? '' : expiry.toISOString().slice(0, 10);
  const text = [
    `Hello ${greeting},`,
    '',
    `You have been invited${inviterText} to join ${clinicDisplayName} on OPDFlow as ${roleText}.`,
    'Open this link to review the invitation and set up your account:',
    link,
    expiryText ? `This invitation expires on ${expiryText}.` : '',
    '',
    'If you were not expecting this invitation, you can ignore this email.',
    '',
    'OPDFlow',
  ]
    .filter((line) => line !== '')
    .join('\n');

  return writeOutboxEmail({
    kind: 'clinic_invitation',
    to,
    subject: `Invitation to join ${clinicDisplayName} on OPDFlow`,
    text,
    link,
  });
}
