export class ApiError extends Error {
  constructor(status, code, message, requestId, details, retryAfterSeconds) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.details = details;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

function parseRetryAfter(response) {
  const raw = response.headers.get('retry-after');
  if (!raw) return undefined;
  const seconds = Number.parseInt(raw, 10);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
}

function notifyUnauthorized(path) {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  if (path === '/api/me' || path.startsWith('/api/auth/')) return;
  window.dispatchEvent(new CustomEvent('opdflow:unauthorized'));
}

/**
 * Fetch a JSON API endpoint with credentials. Parses the standard error envelope
 * and throws an ApiError with a safe message for the UI.
 */
export async function apiFetch(path, options = {}) {
  const { headers, ...rest } = options;
  let response;
  try {
    response = await fetch(path, {
      credentials: 'include',
      ...rest,
      headers: {
        Accept: 'application/json',
        ...(rest.body ? { 'Content-Type': 'application/json' } : {}),
        ...(headers || {}),
      },
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Unable to reach OPDFlow. Check your connection and try again.');
  }

  let payload = null;
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const error = payload?.error || payload;
    if (response.status === 401) notifyUnauthorized(path);
    throw new ApiError(
      response.status,
      error?.code || (response.status === 429 ? 'RATE_LIMITED' : 'REQUEST_FAILED'),
      error?.message || 'The request could not be completed. Try again.',
      error?.requestId || response.headers.get('x-request-id') || undefined,
      error?.details,
      parseRetryAfter(response),
    );
  }

  return payload;
}
