import { apiFetch } from '../../lib/api.js';

function doctorQuery(doctorId) {
  return doctorId ? `?doctorId=${encodeURIComponent(doctorId)}` : '';
}

export function fetchDoctorProfile(doctorId) {
  return apiFetch(`/api/doctor/profile${doctorQuery(doctorId)}`);
}

export function updateDoctorProfile(body) {
  return apiFetch('/api/doctor/profile', { method: 'PUT', body: JSON.stringify(body) });
}

export function fetchDoctorAvailability(doctorId) {
  return apiFetch(`/api/doctor/availability${doctorQuery(doctorId)}`);
}

export function createDoctorAvailability(body) {
  return apiFetch('/api/doctor/availability', { method: 'POST', body: JSON.stringify(body) });
}

export function updateDoctorAvailability(id, body) {
  return apiFetch(`/api/doctor/availability/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

export function deleteDoctorAvailability(id) {
  return apiFetch(`/api/doctor/availability/${encodeURIComponent(id)}`, { method: 'DELETE' });
}
