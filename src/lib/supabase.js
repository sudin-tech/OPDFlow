import { createClient } from '@supabase/supabase-js';
import { apiFetch } from './api.js';
import { getPublicEnv } from './public-env.js';

const REFRESH_SKEW_MS = 60_000;
const FALLBACK_TTL_MS = 240_000;

/**
 * Cached Realtime token source. Tokens are short-lived (5 minutes) and are
 * cached until 60 seconds before `expiresAt`. Concurrent callers share one
 * in-flight request, and a 401/403 from the token endpoint is retried once
 * before clearing the cache so a stale cookie/session can recover or fail
 * loudly instead of reusing an expired token.
 */
export function createRealtimeTokenClient({
  request = () => apiFetch('/api/realtime/token'),
  now = () => Date.now(),
  refreshSkewMs = REFRESH_SKEW_MS,
} = {}) {
  let cached = null;
  let inFlight = null;

  function isFresh(entry) {
    return Boolean(entry && entry.token && entry.expiresAtMs - refreshSkewMs > now());
  }

  function cacheFromPayload(payload) {
    const token = typeof payload?.token === 'string' ? payload.token : null;
    if (!token) return null;
    const parsedExpiry = payload?.expiresAt ? Date.parse(payload.expiresAt) : NaN;
    const expiresAtMs = Number.isFinite(parsedExpiry) ? parsedExpiry : now() + FALLBACK_TTL_MS;
    cached = { payload, token, expiresAtMs };
    return cached;
  }

  async function fetchPayload() {
    let attempts = 0;
    // Retry a 401/403 once; anything else surfaces immediately.
    while (attempts < 2) {
      attempts += 1;
      try {
        const payload = await request();
        return payload;
      } catch (error) {
        const status = error?.status;
        if ((status === 401 || status === 403) && attempts < 2) {
          continue;
        }
        if (status === 401 || status === 403) {
          cached = null;
        }
        throw error;
      }
    }
    return null;
  }

  async function getTokenPayload({ forceRefresh = false } = {}) {
    if (!forceRefresh && isFresh(cached)) return cached.payload;
    if (inFlight) return inFlight;

    inFlight = (async () => {
      try {
        const payload = await fetchPayload();
        const entry = cacheFromPayload(payload);
        return entry ? entry.payload : payload;
      } catch (error) {
        cached = null;
        throw error;
      } finally {
        inFlight = null;
      }
    })();

    return inFlight;
  }

  return {
    getTokenPayload,
    clear() {
      cached = null;
      inFlight = null;
    },
    peek() {
      return isFresh(cached) ? cached.payload : null;
    },
  };
}

const realtimeTokenClient = createRealtimeTokenClient();

/** Fetch (or reuse) a short-lived Realtime JWT for the current session and active clinic. */
export async function fetchRealtimeToken(options = {}) {
  return realtimeTokenClient.getTokenPayload(options);
}

let cachedClient = null;
let realtimeIdentityEpoch = 0;

/** Current realtime identity generation, bumped whenever the active clinic or session changes. */
export function getRealtimeIdentityEpoch() {
  return realtimeIdentityEpoch;
}

/**
 * Tear down the Realtime client, its token cache, and every channel it owns.
 * The next call to getSupabaseClient() creates a fresh client whose accessToken
 * callback asks /api/realtime/token for the server-resolved active clinic, so
 * no channel or token from the previous clinic survives a switch or sign-out.
 */
export function resetRealtimeIdentity() {
  realtimeIdentityEpoch += 1;
  realtimeTokenClient.clear();
  if (cachedClient) {
    try {
      const result = cachedClient.removeAllChannels();
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch {
      // A partially initialised client still gets dropped below.
    }
  }
  cachedClient = null;
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(
      new CustomEvent('opdflow:realtime-identity-reset', { detail: { epoch: realtimeIdentityEpoch } }),
    );
  }
}

/**
 * Single browser Supabase client used only for Realtime. Identity stays with
 * Better Auth; the accessToken callback asks the API for a fresh 5-minute JWT
 * whenever Supabase needs one, and the client never creates Supabase Auth
 * sessions or stores auth tokens in the browser.
 */
export function getSupabaseClient() {
  if (cachedClient) return cachedClient;
  const env = getPublicEnv();
  cachedClient = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    accessToken: async () => {
      try {
        const token = await fetchRealtimeToken();
        return token?.token || null;
      } catch {
        return null;
      }
    },
  });
  return cachedClient;
}

/** Test-only reset for the lazy client singleton. */
export function resetSupabaseClientForTests() {
  resetRealtimeIdentity();
}
