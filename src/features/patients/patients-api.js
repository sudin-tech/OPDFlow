import { apiFetch } from '../../lib/api.js';

function patientQuery(params) {
  const search = new URLSearchParams();
  if (params?.query) search.set('query', params.query);
  if (params?.cursor) search.set('cursor', params.cursor);
  if (params?.limit) search.set('limit', String(params.limit));
  const text = search.toString();
  return text ? `?${text}` : '';
}

export function fetchPatients(params = {}) {
  return apiFetch(`/api/patients${patientQuery(params)}`);
}

export function fetchPatient(id) {
  return apiFetch(`/api/patients/${encodeURIComponent(id)}`);
}

export function fetchPatientTimeline(id, limit = 25) {
  return apiFetch(`/api/patients/${encodeURIComponent(id)}/timeline?limit=${encodeURIComponent(limit)}`);
}

export function createPatient(body, idempotencyKey) {
  return apiFetch('/api/patients', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
  });
}

export function updatePatient(id, body) {
  return apiFetch(`/api/patients/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}
