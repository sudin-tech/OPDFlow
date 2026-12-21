import { logger } from '../lib/logger.js';

/** Log request completion without query strings, bodies, cookies, or tokens. */
export function requestLogger(req, res, next) {
  const startedAt = process.hrtime.bigint();
  const path = req.originalUrl.split('?')[0];
  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
    logger.info(
      {
        requestId: req.requestId,
        method: req.method,
        path,
        status: res.statusCode,
        durationMs: Math.round(durationMs * 10) / 10,
        userId: req.auth?.user?.id,
        clinicId: req.auth?.activeClinic?.id,
      },
      'request',
    );
  });
  next();
}
