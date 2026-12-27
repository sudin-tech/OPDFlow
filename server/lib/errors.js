export class AppError extends Error {
  /**
   * @param {number} status HTTP status
   * @param {string} code Stable machine-readable error code
   * @param {string} message Safe, user-facing message
   * @param {unknown[]} [details] Optional field details
   */
  constructor(status, code, message, details) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.expose = true;
  }
}

export function badRequest(message = 'The request could not be processed.', details) {
  return new AppError(400, 'BAD_REQUEST', message, details);
}

export function validationError(details, message = 'Please check the highlighted fields.') {
  return new AppError(400, 'VALIDATION_ERROR', message, details);
}

export function unauthenticated(message = 'Sign in to continue.') {
  return new AppError(401, 'UNAUTHENTICATED', message);
}

export function forbidden(code = 'FORBIDDEN', message = 'You do not have permission to do that.') {
  return new AppError(403, code, message);
}

export function notFound(message = 'Not found.') {
  return new AppError(404, 'NOT_FOUND', message);
}

export function conflict(code = 'CONFLICT', message = 'The request conflicts with the current state.', details) {
  return new AppError(409, code, message, details);
}

export function gone(code = 'GONE', message = 'This resource is no longer available.') {
  return new AppError(410, code, message);
}

/** Domain rule violation where the request is well-formed but not allowed in the current state. */
export function unprocessable(code = 'UNPROCESSABLE', message = 'The request cannot be completed in the current state.', details) {
  return new AppError(422, code, message, details);
}

export function rateLimited(retryAfterSeconds) {
  const error = new AppError(429, 'RATE_LIMITED', 'Too many requests. Please wait and try again.');
  error.retryAfterSeconds = retryAfterSeconds;
  return error;
}
