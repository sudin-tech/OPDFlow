import { apiFetch } from '../../lib/api.js';

function labOrderQuery(params = {}) {
  const search = new URLSearchParams();
  if (params.status) search.set('status', params.status);
  if (params.date) search.set('date', params.date);
  if (params.patientId) search.set('patientId', params.patientId);
  if (params.limit) search.set('limit', String(params.limit));
  const text = search.toString();
  return text ? `?${text}` : '';
}

export function fetchLabTests(params = {}) {
  const search = new URLSearchParams();
  if (params.includeInactive) search.set('includeInactive', 'true');
  const text = search.toString();
  return apiFetch(`/api/lab/tests${text ? `?${text}` : ''}`);
}

export function createLabTest(body) {
  return apiFetch('/api/lab/tests', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function updateLabTest(id, body) {
  return apiFetch(`/api/lab/tests/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

export function fetchLabOrders(params = {}) {
  return apiFetch(`/api/lab/orders${labOrderQuery(params)}`);
}

export function fetchLabOrder(id) {
  return apiFetch(`/api/lab/orders/${encodeURIComponent(id)}`);
}

export function createLabOrder(body) {
  return apiFetch('/api/lab/orders', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function updateLabOrderStatus(id, body) {
  return apiFetch(`/api/lab/orders/${encodeURIComponent(id)}/status`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

export function saveLabResult(orderId, itemId, body) {
  return apiFetch(
    `/api/lab/orders/${encodeURIComponent(orderId)}/items/${encodeURIComponent(itemId)}/result`,
    {
      method: 'POST',
      body: JSON.stringify(body),
    },
  );
}
