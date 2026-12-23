import { apiFetch } from '../../lib/api.js';

export function fetchStaff() {
  return apiFetch('/api/staff');
}

export function fetchStaffInvitations(params = {}) {
  const search = new URLSearchParams();
  if (params.status) search.set('status', params.status);
  if (params.limit) search.set('limit', String(params.limit));
  const query = search.toString();
  return apiFetch(`/api/staff/invitations${query ? `?${query}` : ''}`);
}

export function createStaffInvitation(body) {
  return apiFetch('/api/staff/invitations', { method: 'POST', body: JSON.stringify(body) });
}

export function resendStaffInvitation(id) {
  return apiFetch(`/api/staff/invitations/${encodeURIComponent(id)}/resend`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function revokeStaffInvitation(id) {
  return apiFetch(`/api/staff/invitations/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function updateStaffMember(membershipId, body) {
  return apiFetch(`/api/staff/${encodeURIComponent(membershipId)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

export function revokeStaffMember(membershipId) {
  return apiFetch(`/api/staff/${encodeURIComponent(membershipId)}`, { method: 'DELETE' });
}
