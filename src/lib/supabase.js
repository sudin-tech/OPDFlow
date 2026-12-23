import { createClient } from '@supabase/supabase-js';
import { apiFetch } from './api.js';
import { getPublicEnv } from './public-env.js';

/** Fetch a short-lived Realtime JWT for the current session and active clinic. */
export async function fetchRealtimeToken() {
  return apiFetch('/api/realtime/token');
}

let cachedClient = null;
let realtimeIdentityEpoch = 0;

/** Current realtime identity generation, bumped whenever the active clinic or session changes. */
export function getRealtimeIdentityEpoch() {
  return realtimeIdentityEpoch;
}

/**
 * Tear down the Realtime client and every channel it owns. The next call to
 * getSupabaseClient() creates a fresh client whose accessToken callback asks
 * /api/realtime/token for the server-resolved active clinic, so no channel or
 * token from the previous clinic survives a switch or sign-out.
 */
export function resetRealtimeIdentity() {
  realtimeIdentityEpoch += 1;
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
