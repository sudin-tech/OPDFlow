export class ApiError extends Error {
  constructor(status, code, message, requestId, details) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.details = details;
  }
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
    throw new ApiError(
      response.status,
      error?.code || 'REQUEST_FAILED',
      error?.message || 'The request could not be completed. Try again.',
      error?.requestId || response.headers.get('x-request-id') || undefined,
      error?.details,
    );
  }

  return payload;
}
