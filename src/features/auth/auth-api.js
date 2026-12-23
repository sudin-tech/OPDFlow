import { apiFetch } from '../../lib/api.js';

export function signInWithEmail({ email, password }) {
  return apiFetch('/api/auth/sign-in/email', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
}

export function signOut() {
  return apiFetch('/api/auth/sign-out', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function requestPasswordReset({ email }) {
  return apiFetch('/api/auth/request-password-reset', {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
}

export function resetPassword({ token, newPassword }) {
  return apiFetch('/api/auth/reset-password', {
    method: 'POST',
    body: JSON.stringify({ token, newPassword }),
  });
}

export function fetchInvitationPreview(token) {
  return apiFetch(`/api/invitations/${encodeURIComponent(token)}`);
}

export function acceptInvitation({ token, name, password }) {
  return apiFetch('/api/invitations/accept', {
    method: 'POST',
    body: JSON.stringify({
      token,
      ...(name ? { name } : {}),
      ...(password ? { password } : {}),
    }),
  });
}

export function setActiveClinic(clinicId) {
  return apiFetch('/api/me/active-clinic', {
    method: 'POST',
    body: JSON.stringify({ clinicId }),
  });
}
