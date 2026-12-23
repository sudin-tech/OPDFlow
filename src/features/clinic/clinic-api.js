import { apiFetch } from '../../lib/api.js';

export function fetchClinicSettings() {
  return apiFetch('/api/clinic');
}

export function updateClinicProfile(body) {
  return apiFetch('/api/clinic', { method: 'PATCH', body: JSON.stringify(body) });
}

export function initiateLogoUpload(body) {
  return apiFetch('/api/clinic/logo', { method: 'POST', body: JSON.stringify(body) });
}

export async function uploadLogoFile(file, upload) {
  let response;
  try {
    response = await fetch(upload.uploadUrl, {
      method: upload.method || 'PUT',
      headers: upload.headers || { 'Content-Type': file.type },
      body: file,
      credentials: 'omit',
    });
  } catch {
    throw new Error('The logo file could not be uploaded. Check your connection and try again.');
  }
  if (!response.ok) {
    throw new Error('The logo file could not be uploaded. Try again.');
  }
  return response;
}

export function completeLogoUpload(body) {
  return apiFetch('/api/clinic/logo/complete', { method: 'POST', body: JSON.stringify(body) });
}

export function fetchClinicHours() {
  return apiFetch('/api/clinic/hours');
}

export function updateClinicHours(hours) {
  return apiFetch('/api/clinic/hours', { method: 'PUT', body: JSON.stringify({ hours }) });
}

export function fetchClinicDepartments() {
  return apiFetch('/api/clinic/departments');
}

export function createClinicDepartment(body) {
  return apiFetch('/api/clinic/departments', { method: 'POST', body: JSON.stringify(body) });
}

export function updateClinicDepartment(id, body) {
  return apiFetch(`/api/clinic/departments/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

export function deactivateClinicDepartment(id) {
  return apiFetch(`/api/clinic/departments/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function fetchClinicServices() {
  return apiFetch('/api/clinic/services');
}

export function createClinicService(body) {
  return apiFetch('/api/clinic/services', { method: 'POST', body: JSON.stringify(body) });
}

export function updateClinicService(id, body) {
  return apiFetch(`/api/clinic/services/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

export function fetchClinicAudit({ page = 1, limit = 25 } = {}) {
  return apiFetch(`/api/clinic/audit?page=${page}&limit=${limit}`);
}
