/**
 * Browser origins allowed to call the API with credentials.
 * Production trusts APP_ORIGIN only. Local development additionally accepts the
 * Vite dev/preview ports on localhost and 127.0.0.1.
 */
export function getAllowedOrigins(env) {
  const origins = new Set([env.APP_ORIGIN]);
  if (env.NODE_ENV !== 'production') {
    for (const origin of [
      'http://localhost:5173',
      'http://127.0.0.1:5173',
      'http://localhost:4173',
      'http://127.0.0.1:4173',
    ]) {
      origins.add(origin);
    }
  }
  return [...origins];
}

export function isAllowedOrigin(origin, env) {
  if (!origin) return false;
  return getAllowedOrigins(env).includes(origin);
}
