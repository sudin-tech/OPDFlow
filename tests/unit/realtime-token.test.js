import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createRealtimeTokenClient,
  fetchRealtimeToken,
  resetSupabaseClientForTests,
} from '../../src/lib/supabase.js';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetSupabaseClientForTests();
});

describe('realtime token cache', () => {
  it('reuses a cached token until 60 seconds before expiry', async () => {
    let clock = Date.parse('2026-12-27T10:00:00.000Z');
    const request = vi.fn(async () => ({
      token: 'token-1',
      expiresAt: new Date(clock + 300_000).toISOString(),
    }));
    const client = createRealtimeTokenClient({ request, now: () => clock });

    const first = await client.getTokenPayload();
    const second = await client.getTokenPayload();
    expect(first.token).toBe('token-1');
    expect(second).toBe(first);
    expect(request).toHaveBeenCalledTimes(1);

    clock += 239_000;
    await client.getTokenPayload();
    expect(request).toHaveBeenCalledTimes(1);

    // At 240 seconds only 60 seconds remain, so the cache refreshes.
    clock += 1_000;
    await client.getTokenPayload();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('dedupes concurrent in-flight token requests', async () => {
    let resolveRequest;
    const request = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveRequest = resolve;
        }),
    );
    const client = createRealtimeTokenClient({ request });

    const first = client.getTokenPayload();
    const second = client.getTokenPayload();
    expect(request).toHaveBeenCalledTimes(1);
    resolveRequest({ token: 'shared-token', expiresAt: new Date(Date.now() + 300_000).toISOString() });
    const [a, b] = await Promise.all([first, second]);
    expect(a.token).toBe('shared-token');
    expect(b).toBe(a);
  });

  it('retries once on 401/403 and clears the cache when auth still fails', async () => {
    const authError = Object.assign(new Error('Unauthorized'), { status: 401 });
    const request = vi
      .fn()
      .mockRejectedValueOnce(authError)
      .mockResolvedValueOnce({
        token: 'recovered-token',
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
      });
    const client = createRealtimeTokenClient({ request });

    const payload = await client.getTokenPayload();
    expect(payload.token).toBe('recovered-token');
    expect(request).toHaveBeenCalledTimes(2);

    const alwaysFails = vi.fn().mockRejectedValue(Object.assign(new Error('Forbidden'), { status: 403 }));
    const failing = createRealtimeTokenClient({ request: alwaysFails });
    await expect(failing.getTokenPayload()).rejects.toMatchObject({ status: 403 });
    expect(alwaysFails).toHaveBeenCalledTimes(2);
    expect(failing.peek()).toBeNull();
  });

  it('supports forced refresh and clear()', async () => {
    let counter = 0;
    const request = vi.fn(async () => {
      counter += 1;
      return { token: `token-${counter}`, expiresAt: new Date(Date.now() + 300_000).toISOString() };
    });
    const client = createRealtimeTokenClient({ request });

    expect((await client.getTokenPayload()).token).toBe('token-1');
    expect((await client.getTokenPayload({ forceRefresh: true })).token).toBe('token-2');
    client.clear();
    expect((await client.getTokenPayload()).token).toBe('token-3');
    expect(request).toHaveBeenCalledTimes(3);
  });

  it('fetchRealtimeToken uses the shared cache until identity reset', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({
        token: 'session-token',
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
      }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    const first = await fetchRealtimeToken();
    const second = await fetchRealtimeToken();
    expect(first.token).toBe('session-token');
    expect(second).toBe(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    resetSupabaseClientForTests();
    await fetchRealtimeToken();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
