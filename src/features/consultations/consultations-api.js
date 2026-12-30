import { apiFetch } from '../../lib/api.js';

function consultationSearch(params = {}) {
  const search = new URLSearchParams();
  if (params.date) search.set('date', params.date);
  if (params.doctorId) search.set('doctorId', params.doctorId);
  if (params.status) search.set('status', params.status);
  if (params.patientId) search.set('patientId', params.patientId);
  if (params.limit) search.set('limit', String(params.limit));
  const text = search.toString();
  return text ? `?${text}` : '';
}

export function fetchConsultations(params = {}) {
  return apiFetch(`/api/consultations${consultationSearch(params)}`);
}

export function fetchConsultation(id) {
  return apiFetch(`/api/consultations/${encodeURIComponent(id)}`);
}

export function createConsultation(body) {
  return apiFetch('/api/consultations', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function updateConsultation(id, body) {
  return apiFetch(`/api/consultations/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

export function completeConsultation(id, body) {
  return apiFetch(`/api/consultations/${encodeURIComponent(id)}/complete`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function fetchPrescription(consultationId) {
  return apiFetch(`/api/consultations/${encodeURIComponent(consultationId)}/prescription`);
}

export function savePrescription(consultationId, body) {
  return apiFetch(`/api/consultations/${encodeURIComponent(consultationId)}/prescription`, {
    method: 'PUT',
    body: JSON.stringify(body),
  });
}

export function createLabOrder(consultationId, body) {
  return apiFetch(`/api/consultations/${encodeURIComponent(consultationId)}/lab-orders`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function cancelLabOrder(consultationId, labOrderId, body = {}) {
  return apiFetch(
    `/api/consultations/${encodeURIComponent(consultationId)}/lab-orders/${encodeURIComponent(labOrderId)}/cancel`,
    {
      method: 'PATCH',
      body: JSON.stringify(body),
    },
  );
}
