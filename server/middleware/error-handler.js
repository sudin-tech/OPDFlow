import { AppError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';

export function notFoundHandler(req, res) {
  res.status(404).json({
    error: {
      code: 'NOT_FOUND',
      message: 'The requested resource was not found.',
      requestId: req.requestId,
    },
  });
}

export function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);

  let status = 500;
  let code = 'INTERNAL_ERROR';
  let message = 'Something went wrong. Please try again.';
  let details;

  if (err instanceof AppError) {
    status = err.status;
    code = err.code;
    message = err.message;
    details = err.details;
    if (err.retryAfterSeconds) {
      res.setHeader('Retry-After', String(err.retryAfterSeconds));
    }
  } else if (err?.type === 'entity.too.large') {
    status = 413;
    code = 'PAYLOAD_TOO_LARGE';
    message = 'The request body is too large.';
  } else if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    status = 400;
    code = 'BAD_REQUEST';
    message = 'The request body is not valid JSON.';
  } else if (err?.type === 'entity.parse.failed') {
    status = 400;
    code = 'BAD_REQUEST';
    message = 'The request body is not valid JSON.';
  } else {
    logger.error(
      {
        requestId: req.requestId,
        method: req.method,
        path: req.path,
        errorName: err?.name || 'Error',
        errorCode: typeof err?.code === 'string' ? err.code : undefined,
        errorMessage: typeof err?.message === 'string' ? err.message.slice(0, 300) : undefined,
      },
      'Unhandled request error',
    );
  }

  const payload = { error: { code, message, requestId: req.requestId } };
  if (Array.isArray(details) && details.length > 0) payload.error.details = details;
  res.status(status).json(payload);
}
