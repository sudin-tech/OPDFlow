import { apiFetch } from '../../lib/api.js';

export function fetchAppointmentDoctors() {
  return apiFetch('/api/appointments/doctors');
}

export function fetchAppointmentSlots({ doctorId, date, serviceId }) {
  const search = new URLSearchParams({ doctorId, date });
  if (serviceId) search.set('serviceId', serviceId);
  return apiFetch(`/api/appointments/slots?${search.toString()}`);
}

export function fetchAppointments({ from, to, doctorId, status, limit = 200 }) {
  const search = new URLSearchParams({ from, to, limit: String(limit) });
  if (doctorId) search.set('doctorId', doctorId);
  if (status) search.set('status', status);
  return apiFetch(`/api/appointments?${search.toString()}`);
}

export function fetchAppointment(id) {
  return apiFetch(`/api/appointments/${encodeURIComponent(id)}`);
}

export function createAppointment(body, idempotencyKey) {
  return apiFetch('/api/appointments', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
  });
}

export function updateAppointment(id, body) {
  return apiFetch(`/api/appointments/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

export function cancelAppointment(id, body) {
  return apiFetch(`/api/appointments/${encodeURIComponent(id)}/cancel`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function checkInAppointment(id, body, idempotencyKey) {
  return apiFetch(`/api/appointments/${encodeURIComponent(id)}/check-in`, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
  });
}
