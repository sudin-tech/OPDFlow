import crypto from 'node:crypto';

const REQUEST_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

export function requestIdMiddleware(req, res, next) {
  const incoming = req.headers['x-request-id'];
  const requestId =
    typeof incoming === 'string' && REQUEST_ID_RE.test(incoming)
      ? incoming
      : `req_${crypto.randomUUID()}`;
  req.requestId = requestId;
  res.setHeader('x-request-id', requestId);
  next();
}
