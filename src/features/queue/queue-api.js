import { apiFetch } from '../../lib/api.js';

function queueSearch(params = {}) {
  const search = new URLSearchParams();
  if (params.date) search.set('date', params.date);
  if (params.doctorId) search.set('doctorId', params.doctorId);
  if (params.status) search.set('status', params.status);
  const text = search.toString();
  return text ? `?${text}` : '';
}

export function fetchQueue(params = {}) {
  return apiFetch(`/api/queue${queueSearch(params)}`);
}

export function fetchQueueCounters({ date } = {}) {
  const search = date ? `?date=${encodeURIComponent(date)}` : '';
  return apiFetch(`/api/queue/counters${search}`);
}

export function fetchQueueEntry(id) {
  return apiFetch(`/api/queue/entries/${encodeURIComponent(id)}`);
}

export function fetchQueueEstimate(entryId) {
  return apiFetch(`/api/queue/estimate?entryId=${encodeURIComponent(entryId)}`);
}

export function createQueueEntry(body, idempotencyKey) {
  return apiFetch('/api/queue/entries', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
  });
}

export function createQueueWalkIn(body, idempotencyKey) {
  return apiFetch('/api/queue/walk-ins', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
  });
}

export function callQueueEntry(id, body) {
  return apiFetch(`/api/queue/entries/${encodeURIComponent(id)}/call`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function startQueueEntry(id, body) {
  return apiFetch(`/api/queue/entries/${encodeURIComponent(id)}/start`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function completeQueueEntry(id, body) {
  return apiFetch(`/api/queue/entries/${encodeURIComponent(id)}/complete`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function skipQueueEntry(id, body) {
  return apiFetch(`/api/queue/entries/${encodeURIComponent(id)}/skip`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function cancelQueueEntry(id, body) {
  return apiFetch(`/api/queue/entries/${encodeURIComponent(id)}/cancel`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function changeQueuePriority(id, body) {
  return apiFetch(`/api/queue/entries/${encodeURIComponent(id)}/priority`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

export function allocateQueueEntry(id, body) {
  return apiFetch(`/api/queue/entries/${encodeURIComponent(id)}/allocate`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function reenterQueueEntry(id, body) {
  return apiFetch(`/api/queue/entries/${encodeURIComponent(id)}/reenter`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}
