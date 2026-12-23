import { describe, expect, it } from 'vitest';
import { generateOpaqueToken, hashOpaqueToken } from '../../server/lib/tokens.js';

describe('opaque invitation/reset tokens', () => {
  it('generates unique 256-bit URL-safe tokens', () => {
    const tokens = new Set(Array.from({ length: 20 }, () => generateOpaqueToken()));
    expect(tokens.size).toBe(20);
    for (const token of tokens) {
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    }
  });

  it('hashes tokens deterministically as SHA-256 hex without containing the raw token', () => {
    const token = 'a-fixed-test-token-value-0123456789abcdef';
    const hash = hashOpaqueToken(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(hashOpaqueToken(token));
    expect(hash).not.toContain(token);
    expect(hashOpaqueToken(`${token}x`)).not.toBe(hash);
  });

  it('rejects weak or invalid token inputs', () => {
    expect(() => generateOpaqueToken(8)).toThrow();
    expect(() => generateOpaqueToken(256)).toThrow();
    expect(() => generateOpaqueToken(1.5)).toThrow();
    expect(() => hashOpaqueToken('')).toThrow();
    expect(() => hashOpaqueToken(null)).toThrow();
  });
});
