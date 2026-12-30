import { ApiError, apiFetch } from '../../lib/api.js';

function rangeSearch({ from, to } = {}) {
  const search = new URLSearchParams();
  if (from) search.set('from', from);
  if (to) search.set('to', to);
  const text = search.toString();
  return text ? `?${text}` : '';
}

export function fetchAnalyticsOverview(range) {
  return apiFetch(`/api/analytics/overview${rangeSearch(range)}`);
}

export function fetchAnalyticsQueue(range) {
  return apiFetch(`/api/analytics/queue${rangeSearch(range)}`);
}

export function fetchAnalyticsDoctors(range) {
  return apiFetch(`/api/analytics/doctors${rangeSearch(range)}`);
}

export function fetchAnalyticsServices(range) {
  return apiFetch(`/api/analytics/services${rangeSearch(range)}`);
}

export function fetchAnalyticsForecast({ metric, days } = {}) {
  const search = new URLSearchParams();
  if (metric) search.set('metric', metric);
  if (days) search.set('days', String(days));
  return apiFetch(`/api/analytics/forecast?${search.toString()}`);
}

function filenameFromDisposition(header, fallback) {
  if (!header) return fallback;
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (utf8?.[1]) {
    try {
      return decodeURIComponent(utf8[1]);
    } catch {
      return fallback;
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(header);
  return plain?.[1] || fallback;
}

/**
 * Download the CA-only aggregate CSV. Uses fetch so API errors surface as
 * ApiError instead of navigating the tab to a JSON error page.
 */
export async function downloadAnalyticsCsv(range, fallbackName) {
  const path = `/api/analytics/export${rangeSearch(range)}`;
  let response;
  try {
    response = await fetch(path, { credentials: 'include', headers: { Accept: 'text/csv' } });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Unable to reach OPDFlow. Check your connection and try again.');
  }

  if (!response.ok) {
    let payload = null;
    if ((response.headers.get('content-type') || '').includes('application/json')) {
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
    }
    if (response.status === 401 && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('opdflow:unauthorized'));
    }
    const error = payload?.error || payload;
    throw new ApiError(
      response.status,
      error?.code || 'REQUEST_FAILED',
      error?.message || 'The analytics export could not be prepared. Try again.',
      error?.requestId || response.headers.get('x-request-id') || undefined,
      error?.details,
    );
  }

  const blob = await response.blob();
  const filename = filenameFromDisposition(
    response.headers.get('content-disposition'),
    fallbackName || 'opdflow-analytics.csv',
  );
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.rel = 'noopener';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
  return { filename, byteLength: blob.size };
}
