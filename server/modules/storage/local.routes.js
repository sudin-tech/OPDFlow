import express, { Router } from 'express';
import { getEnv } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';
import { contentTypeMatches } from '../../lib/storage/constants.js';
import { getLocalStorageAdapter } from '../../lib/storage/local.js';

/**
 * Development-only signed storage routes. They simulate presigned R2 PUT/GET
 * URLs so the browser follows the same upload -> complete -> download flow.
 * Never mounted in production (docs/STORAGE.md §9).
 */
export const localStorageRouter = Router();

localStorageRouter.put(
  '/storage/local/upload',
  express.raw({ type: () => true, limit: getEnv().UPLOAD_MAX_BYTES }),
  async (req, res, next) => {
    try {
      const env = getEnv();
      if (env.NODE_ENV === 'production' || env.STORAGE_DRIVER !== 'local') {
        throw new AppError(404, 'NOT_FOUND', 'The requested resource was not found.');
      }
      const adapter = getLocalStorageAdapter();
      const token = typeof req.query.token === 'string' ? req.query.token : '';
      const payload = adapter.open(token);
      if (payload.kind !== 'upload') {
        throw new AppError(403, 'SIGNED_URL_INVALID', 'This signed storage URL is not valid.');
      }
      const actualType = req.headers['content-type'];
      if (!contentTypeMatches(actualType, payload.mimeType)) {
        throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'The upload content type does not match the signed request.');
      }
      if (!Buffer.isBuffer(req.body)) {
        throw new AppError(400, 'BAD_REQUEST', 'Upload the file bytes in the request body.');
      }
      if (req.body.length !== payload.sizeBytes) {
        throw new AppError(400, 'UPLOAD_SIZE_MISMATCH', 'The uploaded file size does not match the signed request.');
      }
      await adapter.putObjectBytes({ key: payload.key, bytes: req.body });
      res.status(200).json({ uploaded: true });
    } catch (error) {
      next(error);
    }
  },
);

localStorageRouter.get('/storage/local/file', async (req, res, next) => {
  try {
    const env = getEnv();
    if (env.NODE_ENV === 'production' || env.STORAGE_DRIVER !== 'local') {
      throw new AppError(404, 'NOT_FOUND', 'The requested resource was not found.');
    }
    const adapter = getLocalStorageAdapter();
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    const payload = adapter.open(token);
    if (payload.kind !== 'download') {
      throw new AppError(403, 'SIGNED_URL_INVALID', 'This signed storage URL is not valid.');
    }
    const bytes = await adapter.getObjectBytes({ key: payload.key, maxBytes: env.UPLOAD_MAX_BYTES });
    const filename = String(payload.downloadName || 'download')
      .replace(/[\r\n"\\]/g, '_')
      .slice(0, 120);
    res.setHeader('Content-Type', payload.mimeType || 'application/octet-stream');
    res.setHeader('Content-Length', String(bytes.length));
    res.setHeader('Content-Disposition', `attachment; filename="${filename || 'download'}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).send(bytes);
  } catch (error) {
    next(error);
  }
});
