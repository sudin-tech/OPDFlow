import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { getEnv } from '../../config/env.js';
import { AppError } from '../errors.js';
import { mimeForExtension } from './constants.js';

/**
 * Local filesystem adapter for development and tests (docs/STORAGE.md §9).
 *
 * Objects live under LOCAL_STORAGE_DIR. Signed URLs carry an encrypted,
 * expiring token (AES-256-GCM) so the raw object key is never placed in a URL.
 * Paths are confined to the storage root and symlinks are refused.
 */

export class LocalStorageAdapter {
  constructor({ rootDir, secret }) {
    this.driver = 'local';
    this.rootDir = path.resolve(rootDir);
    this.secret = secret;
    this.key = crypto.createHash('sha256').update(`opdflow-local-storage:${secret}`).digest();
  }

  refresh({ rootDir, secret }) {
    this.rootDir = path.resolve(rootDir);
    this.secret = secret;
    this.key = crypto.createHash('sha256').update(`opdflow-local-storage:${secret}`).digest();
  }

  assertKey(key) {
    if (typeof key !== 'string' || key.length === 0 || key.length > 512) {
      throw new AppError(400, 'INVALID_STORAGE_KEY', 'The storage key is not valid.');
    }
    if (key.startsWith('/') || key.includes('\\') || key.includes('\0')) {
      throw new AppError(400, 'INVALID_STORAGE_KEY', 'The storage key is not valid.');
    }
    const segments = key.split('/');
    if (segments.some((segment) => !segment || segment === '.' || segment === '..')) {
      throw new AppError(400, 'INVALID_STORAGE_KEY', 'The storage key is not valid.');
    }
    const resolved = path.resolve(this.rootDir, ...segments);
    if (resolved !== this.rootDir && !resolved.startsWith(`${this.rootDir}${path.sep}`)) {
      throw new AppError(400, 'INVALID_STORAGE_KEY', 'The storage key is not valid.');
    }
    return resolved;
  }

  async assertNoSymlinks(resolvedPath) {
    const relative = path.relative(this.rootDir, resolvedPath);
    const segments = relative ? relative.split(path.sep) : [];
    let current = this.rootDir;
    for (const segment of segments) {
      current = path.join(current, segment);
      try {
        const stat = await fs.lstat(current);
        if (stat.isSymbolicLink()) {
          throw new AppError(400, 'INVALID_STORAGE_KEY', 'The storage key is not valid.');
        }
      } catch (error) {
        if (error?.code === 'ENOENT') return;
        throw error;
      }
    }
  }

  async assertRealPathInsideRoot(filePath) {
    const rootReal = await fs.realpath(this.rootDir);
    const fileReal = await fs.realpath(filePath);
    if (fileReal !== rootReal && !fileReal.startsWith(`${rootReal}${path.sep}`)) {
      throw new AppError(400, 'INVALID_STORAGE_KEY', 'The storage key is not valid.');
    }
  }

  seal(payload) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();
    return Buffer.concat([iv, tag, ciphertext]).toString('base64url');
  }

  open(token) {
    try {
      const raw = Buffer.from(String(token || ''), 'base64url');
      if (raw.length < 12 + 16 + 2 || raw.length > 4096) throw new Error('token size');
      const iv = raw.subarray(0, 12);
      const tag = raw.subarray(12, 28);
      const ciphertext = raw.subarray(28);
      const decipher = crypto.createDecipheriv('aes-256-gcm', this.key, iv);
      decipher.setAuthTag(tag);
      const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
      const payload = JSON.parse(plaintext);
      if (!payload || typeof payload !== 'object') throw new Error('token payload');
      if (typeof payload.expiresAt !== 'number' || payload.expiresAt <= Date.now()) {
        throw new AppError(410, 'SIGNED_URL_EXPIRED', 'This signed storage URL has expired.');
      }
      return payload;
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(403, 'SIGNED_URL_INVALID', 'This signed storage URL is not valid.');
    }
  }

  createUploadContract({ key, mimeType, sizeBytes, expiresInSeconds }) {
    this.assertKey(key);
    const expiresAtMs = Date.now() + expiresInSeconds * 1000;
    const token = this.seal({ kind: 'upload', key, mimeType, sizeBytes, expiresAt: expiresAtMs });
    return {
      url: `/api/storage/local/upload?token=${encodeURIComponent(token)}`,
      method: 'PUT',
      headers: { 'Content-Type': mimeType },
      expiresAt: new Date(expiresAtMs).toISOString(),
    };
  }

  async createUploadUrl({ key, mimeType, sizeBytes, expiresInSeconds }) {
    return this.createUploadContract({ key, mimeType, sizeBytes, expiresInSeconds });
  }

  async createDownloadUrl({ key, expiresInSeconds, downloadName, mimeType }) {
    this.assertKey(key);
    const expiresAtMs = Date.now() + expiresInSeconds * 1000;
    const token = this.seal({
      kind: 'download',
      key,
      downloadName: downloadName || 'download',
      mimeType: mimeType || mimeForExtension(key.split('.').pop()) || 'application/octet-stream',
      expiresAt: expiresAtMs,
    });
    return {
      url: `/api/storage/local/file?token=${encodeURIComponent(token)}`,
      expiresAt: new Date(expiresAtMs).toISOString(),
    };
  }

  async headObject({ key }) {
    const filePath = this.assertKey(key);
    await this.assertNoSymlinks(filePath);
    try {
      const stat = await fs.lstat(filePath);
      if (!stat.isFile() || stat.isSymbolicLink()) return null;
      await this.assertRealPathInsideRoot(filePath);
      const ext = key.split('.').pop();
      return {
        size: stat.size,
        contentType: mimeForExtension(ext) || 'application/octet-stream',
        etag: `"${stat.size.toString(16)}-${Math.trunc(stat.mtimeMs).toString(16)}"`,
      };
    } catch (error) {
      if (error?.code === 'ENOENT') return null;
      throw error;
    }
  }

  async getObjectBytes({ key, maxBytes = 1024 * 1024 }) {
    const filePath = this.assertKey(key);
    await this.assertNoSymlinks(filePath);
    let stat;
    try {
      stat = await fs.lstat(filePath);
    } catch (error) {
      if (error?.code === 'ENOENT') {
        throw new AppError(404, 'OBJECT_NOT_FOUND', 'The stored file was not found.');
      }
      throw error;
    }
    if (!stat.isFile() || stat.isSymbolicLink()) {
      throw new AppError(404, 'OBJECT_NOT_FOUND', 'The stored file was not found.');
    }
    await this.assertRealPathInsideRoot(filePath);
    if (stat.size > maxBytes) {
      throw new AppError(413, 'FILE_TOO_LARGE', 'The stored file exceeds the allowed size.');
    }
    return fs.readFile(filePath);
  }

  async putObjectBytes({ key, bytes }) {
    const filePath = this.assertKey(key);
    await this.assertNoSymlinks(filePath);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await this.assertNoSymlinks(filePath);
    await fs.writeFile(filePath, bytes, { mode: 0o600 });
  }

  async deleteObject({ key }) {
    const filePath = this.assertKey(key);
    await this.assertNoSymlinks(filePath);
    try {
      await fs.unlink(filePath);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
    try {
      await fs.rmdir(path.dirname(filePath));
    } catch {
      // Parent directory is shared or not empty; leave it in place.
    }
  }
}

let cached = null;
let cachedSignature = null;

export function getLocalStorageAdapter() {
  const env = getEnv();
  if (env.NODE_ENV === 'production' || env.STORAGE_DRIVER !== 'local') {
    throw new AppError(404, 'NOT_FOUND', 'Local storage is not available.');
  }
  const signature = `${env.LOCAL_STORAGE_DIR}|${env.BETTER_AUTH_SECRET}`;
  if (!cached) {
    cached = new LocalStorageAdapter({
      rootDir: path.resolve(process.cwd(), env.LOCAL_STORAGE_DIR),
      secret: env.BETTER_AUTH_SECRET,
    });
    cachedSignature = signature;
  } else if (cachedSignature !== signature) {
    cached.refresh({
      rootDir: path.resolve(process.cwd(), env.LOCAL_STORAGE_DIR),
      secret: env.BETTER_AUTH_SECRET,
    });
    cachedSignature = signature;
  }
  return cached;
}

export function resetLocalStorageAdapterForTests() {
  cached = null;
  cachedSignature = null;
}
