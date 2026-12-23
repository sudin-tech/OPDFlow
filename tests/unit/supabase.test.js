import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchRealtimeToken,
  getRealtimeIdentityEpoch,
  getSupabaseClient,
  resetRealtimeIdentity,
  resetSupabaseClientForTests,
} from '../../src/lib/supabase.js';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  resetSupabaseClientForTests();
});

describe('realtime browser client factory', () => {
  it('fetches a session token from the API with credentials', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({ token: 'short-lived-token', expiresAt: '2026-12-23T00:05:00.000Z' }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await fetchRealtimeToken();
    expect(result.token).toBe('short-lived-token');
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/realtime/token',
      expect.objectContaining({ credentials: 'include' }),
    );
  });

  it('creates one lazy Supabase client with no persisted Supabase session', () => {
    vi.stubEnv('VITE_SUPABASE_URL', 'http://127.0.0.1:54321');
    vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'test-publishable-key');

    const first = getSupabaseClient();
    const second = getSupabaseClient();
    expect(second).toBe(first);
    expect(typeof first.channel).toBe('function');
    expect(typeof first.removeChannel).toBe('function');
    // With custom accessToken, Supabase Auth methods are disabled: identity stays with Better Auth.
    expect(() => first.auth.signInWithPassword).toThrow(/accessToken/);
  });

  it('resets realtime identity by dropping channels and creating a fresh client', () => {
    vi.stubEnv('VITE_SUPABASE_URL', 'http://127.0.0.1:54321');
    vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'test-publishable-key');

    const first = getSupabaseClient();
    const removeAllChannels = vi.spyOn(first, 'removeAllChannels');
    const epochBefore = getRealtimeIdentityEpoch();

    resetRealtimeIdentity();
    expect(removeAllChannels).toHaveBeenCalledTimes(1);
    expect(getRealtimeIdentityEpoch()).toBe(epochBefore + 1);

    const second = getSupabaseClient();
    expect(second).not.toBe(first);
    expect(getSupabaseClient()).toBe(second);

    resetRealtimeIdentity();
    expect(getRealtimeIdentityEpoch()).toBe(epochBefore + 2);
    expect(getSupabaseClient()).not.toBe(second);
  });
});
