import { getEnv } from '../../config/env.js';
import { getLocalStorageAdapter } from './local.js';
import { R2StorageAdapter } from './r2.js';

let cachedR2 = null;
let cachedR2Signature = null;

/**
 * Return the configured storage adapter. `STORAGE_DRIVER=local` is rejected in
 * production by env validation and is also enforced here.
 */
export function getStorage() {
  const env = getEnv();
  if (env.STORAGE_DRIVER === 'local') {
    if (env.NODE_ENV === 'production') {
      throw new Error('Local storage is disabled in production.');
    }
    return getLocalStorageAdapter();
  }
  const signature = [
    env.R2_ACCOUNT_ID,
    env.R2_ACCESS_KEY_ID,
    env.R2_SECRET_ACCESS_KEY,
    env.R2_BUCKET,
    env.R2_ENDPOINT || '',
    env.R2_PUBLIC_ENDPOINT || '',
  ].join('|');
  if (!cachedR2 || cachedR2Signature !== signature) {
    cachedR2 = new R2StorageAdapter(env);
    cachedR2Signature = signature;
  }
  return cachedR2;
}

export function resetStorageForTests() {
  cachedR2 = null;
  cachedR2Signature = null;
}
