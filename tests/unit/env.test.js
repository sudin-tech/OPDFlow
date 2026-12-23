import { describe, expect, it } from 'vitest';
import { parsePublicEnv, parseServerEnv } from '../../server/config/env.js';
import { getAllowedOrigins, isAllowedOrigin } from '../../server/lib/origins.js';

const validProductionEnv = {
  NODE_ENV: 'production',
  APP_ORIGIN: 'https://app.opdflow.example',
  API_PORT: '3001',
  APP_TIMEZONE: 'Asia/Kathmandu',
  BETTER_AUTH_SECRET: 'production-auth-secret-value-0123456789abcdef0123456789',
  BETTER_AUTH_URL: 'https://app.opdflow.example',
  DATABASE_URL: 'postgresql://postgres.ref:pass@aws-0-ap-south-1.pooler.supabase.com:6543/postgres?pgbouncer=true',
  DIRECT_URL: 'postgresql://postgres.ref:pass@db.ref.supabase.co:5432/postgres',
  SUPABASE_URL: 'https://project.supabase.co',
  SUPABASE_SECRET_KEY: 'sb_secret_production_value',
  SUPABASE_JWT_SECRET: 'production-realtime-jwt-secret-0123456789abcdef0123456789',
  REALTIME_TOKEN_TTL_SECONDS: '300',
  STORAGE_DRIVER: 'r2',
  R2_ACCOUNT_ID: 'production-account',
  R2_ACCESS_KEY_ID: 'production-access-key',
  R2_SECRET_ACCESS_KEY: 'production-secret-access-key',
  R2_BUCKET: 'opdflow-documents',
  EMAIL_DRIVER: 'outbox',
  OUTBOX_DIR: '.tmp/outbox',
  UPLOAD_MAX_BYTES: '10485760',
  UPLOAD_ALLOWED_MIME: 'application/pdf',
  ALLOW_DEMO_SEED: 'false',
};

describe('server environment config', () => {
  it('applies local development defaults for empty local env', () => {
    const env = parseServerEnv({});
    expect(env.NODE_ENV).toBe('development');
    expect(env.API_PORT).toBe(3001);
    expect(env.APP_ORIGIN).toBe('http://localhost:5173');
    expect(env.APP_TIMEZONE).toBe('Asia/Kathmandu');
    expect(env.STORAGE_DRIVER).toBe('local');
    expect(env.EMAIL_DRIVER).toBe('outbox');
    expect(env.REALTIME_TOKEN_TTL_SECONDS).toBe(300);
    expect(env.UPLOAD_MAX_BYTES).toBe(10485760);
    expect(env.ALLOW_DEMO_SEED).toBe(false);
    expect(env.DATABASE_URL).toMatch(/^postgresql:\/\//);
  });

  it('keeps NODE_ENV=test and merges local defaults for unset keys', () => {
    const env = parseServerEnv({ NODE_ENV: 'test' });
    expect(env.NODE_ENV).toBe('test');
    expect(env.API_PORT).toBe(3001);
  });

  it('honours explicit local overrides and converts ALLOW_DEMO_SEED', () => {
    const env = parseServerEnv({
      API_PORT: '4100',
      APP_ORIGIN: 'http://localhost:4173',
      BETTER_AUTH_SECRET: 'override-secret-value-0123456789abcdef0123456789',
      ALLOW_DEMO_SEED: 'true',
    });
    expect(env.API_PORT).toBe(4100);
    expect(env.APP_ORIGIN).toBe('http://localhost:4173');
    expect(env.BETTER_AUTH_SECRET).toBe('override-secret-value-0123456789abcdef0123456789');
    expect(env.ALLOW_DEMO_SEED).toBe(true);
  });

  it('fails fast in production when required values are missing', () => {
    expect(() => parseServerEnv({ NODE_ENV: 'production' })).toThrow(/Invalid server environment configuration/);
    expect(() =>
      parseServerEnv({ ...validProductionEnv, BETTER_AUTH_SECRET: undefined, SUPABASE_JWT_SECRET: '' }),
    ).toThrow(/BETTER_AUTH_SECRET|SUPABASE_JWT_SECRET|Invalid server environment/);
  });

  it('rejects local placeholder secrets in production', () => {
    expect(() =>
      parseServerEnv({
        ...validProductionEnv,
        BETTER_AUTH_SECRET: 'local-development-only-secret-change-me-0123456789abcdef',
      }),
    ).toThrow(/BETTER_AUTH_SECRET/);
    expect(() =>
      parseServerEnv({
        ...validProductionEnv,
        SUPABASE_JWT_SECRET: 'local-development-realtime-jwt-secret-0123456789abcdef',
      }),
    ).toThrow(/SUPABASE_JWT_SECRET/);
    expect(() =>
      parseServerEnv({
        ...validProductionEnv,
        SUPABASE_SECRET_KEY: 'local-placeholder-not-a-real-key',
      }),
    ).toThrow(/SUPABASE_SECRET_KEY/);
  });

  it('accepts a complete production configuration', () => {
    const env = parseServerEnv(validProductionEnv);
    expect(env.NODE_ENV).toBe('production');
    expect(env.DATABASE_URL).toContain('pooler.supabase.com:6543');
    expect(env.SUPABASE_URL).toBe('https://project.supabase.co');
  });

  it('refuses the local storage driver in production', () => {
    expect(() =>
      parseServerEnv({ ...validProductionEnv, STORAGE_DRIVER: 'local' }),
    ).toThrow(/STORAGE_DRIVER=local is not allowed in production/);
  });

  it('derives the server Broadcast URL from VITE_SUPABASE_URL when SUPABASE_URL is absent', () => {
    const withoutServerUrl = { ...validProductionEnv };
    delete withoutServerUrl.SUPABASE_URL;
    const env = parseServerEnv({ ...withoutServerUrl, VITE_SUPABASE_URL: 'https://project.supabase.co' });
    expect(env.SUPABASE_URL).toBe('https://project.supabase.co');
  });

  it('parses optional realtime JWT kid and treats blank as unset', () => {
    expect(
      parseServerEnv({ ...validProductionEnv, SUPABASE_JWT_KID: ' 7a7c96f0-e0ad-483c-b609-4d1b41bd7826 ' })
        .SUPABASE_JWT_KID,
    ).toBe('7a7c96f0-e0ad-483c-b609-4d1b41bd7826');
    expect(parseServerEnv({ ...validProductionEnv, SUPABASE_JWT_KID: '' }).SUPABASE_JWT_KID).toBeUndefined();
    expect(() =>
      parseServerEnv({ ...validProductionEnv, SUPABASE_JWT_KID: 'x'.repeat(129) }),
    ).toThrow(/SUPABASE_JWT_KID/);
  });

  it('validates URL schemes, TTL bounds, upload limits and R2 requirements', () => {
    expect(() => parseServerEnv({ DATABASE_URL: 'mysql://localhost/db' })).toThrow(/DATABASE_URL/);
    expect(() => parseServerEnv({ REALTIME_TOKEN_TTL_SECONDS: '10' })).toThrow(/Invalid server environment/);
    expect(() => parseServerEnv({ REALTIME_TOKEN_TTL_SECONDS: '301' })).toThrow(/Invalid server environment/);
    expect(() => parseServerEnv({ API_PORT: 'not-a-port' })).toThrow(/Invalid server environment/);
    expect(() => parseServerEnv({ STORAGE_DRIVER: 'r2' })).toThrow(/R2_ACCOUNT_ID|R2_ACCESS_KEY_ID|R2_BUCKET/);
    expect(
      parseServerEnv({
        STORAGE_DRIVER: 'r2',
        R2_ACCOUNT_ID: 'account',
        R2_ACCESS_KEY_ID: 'key',
        R2_SECRET_ACCESS_KEY: 'secret',
        R2_BUCKET: 'bucket',
      }).STORAGE_DRIVER,
    ).toBe('r2');
  });

  it('parses only the browser-safe Supabase variables', () => {
    const parsed = parsePublicEnv({
      VITE_SUPABASE_URL: 'https://project.supabase.co',
      VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_key',
      SUPABASE_SECRET_KEY: 'must-not-be-copied',
    });
    expect(parsed).toEqual({
      VITE_SUPABASE_URL: 'https://project.supabase.co',
      VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_key',
    });
    expect(parsed).not.toHaveProperty('SUPABASE_SECRET_KEY');
    expect(() => parsePublicEnv({ VITE_SUPABASE_URL: 'not-a-url', VITE_SUPABASE_PUBLISHABLE_KEY: 'x' })).toThrow();
    expect(() => parsePublicEnv({ VITE_SUPABASE_URL: 'https://project.supabase.co' })).toThrow();
  });
});

describe('allowed origins', () => {
  it('trusts only APP_ORIGIN in production', () => {
    const env = parseServerEnv(validProductionEnv);
    expect(getAllowedOrigins(env)).toEqual(['https://app.opdflow.example']);
    expect(isAllowedOrigin('https://app.opdflow.example', env)).toBe(true);
    expect(isAllowedOrigin('http://localhost:5173', env)).toBe(false);
    expect(isAllowedOrigin('https://evil.example', env)).toBe(false);
    expect(isAllowedOrigin(undefined, env)).toBe(false);
  });

  it('adds local Vite dev/preview origins outside production', () => {
    const env = parseServerEnv({ NODE_ENV: 'development' });
    const origins = getAllowedOrigins(env);
    expect(origins).toContain('http://localhost:5173');
    expect(origins).toContain('http://127.0.0.1:5173');
    expect(origins).toContain('http://localhost:4173');
    expect(origins).toContain('http://127.0.0.1:4173');
    expect(origins).not.toContain('https://evil.example');
    expect(isAllowedOrigin('http://localhost:5173', env)).toBe(true);
    expect(isAllowedOrigin('https://evil.example', env)).toBe(false);
  });
});
