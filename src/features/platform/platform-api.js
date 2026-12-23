import { apiFetch } from '../../lib/api.js';

function queryString(params = {}) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') search.set(key, String(value));
  }
  const result = search.toString();
  return result ? `?${result}` : '';
}

export function fetchPlatformClinics(params = {}) {
  return apiFetch(`/api/platform/clinics${queryString(params)}`);
}

export function createPlatformClinic(body) {
  return apiFetch('/api/platform/clinics', { method: 'POST', body: JSON.stringify(body) });
}

export function fetchPlatformClinic(id) {
  return apiFetch(`/api/platform/clinics/${encodeURIComponent(id)}`);
}

export function updatePlatformClinic(id, body) {
  return apiFetch(`/api/platform/clinics/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

export function inviteClinicAdmin(id, body) {
  return apiFetch(`/api/platform/clinics/${encodeURIComponent(id)}/invite-admin`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function resendPlatformInvitation(id) {
  return apiFetch(`/api/platform/invitations/${encodeURIComponent(id)}/resend`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function revokePlatformInvitation(id) {
  return apiFetch(`/api/platform/invitations/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function suspendPlatformClinic(id, body) {
  return apiFetch(`/api/platform/clinics/${encodeURIComponent(id)}/suspend`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function reactivatePlatformClinic(id) {
  return apiFetch(`/api/platform/clinics/${encodeURIComponent(id)}/reactivate`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function fetchPlatformMetrics(params = {}) {
  return apiFetch(`/api/platform/metrics${queryString(params)}`);
}

export function fetchPlatformAudit(params = {}) {
  return apiFetch(`/api/platform/audit${queryString(params)}`);
}

export function fetchPlatformRealtimeStatus() {
  return apiFetch('/api/platform/realtime/status');
}

export function drainPlatformRealtime() {
  return apiFetch('/api/platform/realtime/drain', { method: 'POST', body: JSON.stringify({}) });
}
