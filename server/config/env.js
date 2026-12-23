import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config({ path: process.env.DOTENV_CONFIG_PATH || '.env', quiet: true });

const booleanString = z
  .enum(['true', 'false'])
  .transform((value) => value === 'true');

const nodeEnvSchema = z.enum(['development', 'test', 'production']);

const developmentDefaults = {
  NODE_ENV: 'development',
  APP_ORIGIN: 'http://localhost:5173',
  API_PORT: '3001',
  APP_TIMEZONE: 'Asia/Kathmandu',
  BETTER_AUTH_SECRET: 'local-development-only-secret-change-me-0123456789abcdef',
  BETTER_AUTH_URL: 'http://localhost:5173',
  DATABASE_URL: 'postgresql://postgres@127.0.0.1:55432/opdflow_dev?schema=public',
  DIRECT_URL: 'postgresql://postgres@127.0.0.1:55432/opdflow_dev?schema=public',
  VITE_SUPABASE_URL: 'http://127.0.0.1:54321',
  VITE_SUPABASE_PUBLISHABLE_KEY: 'local-placeholder-not-a-real-key',
  SUPABASE_URL: 'http://127.0.0.1:54321',
  SUPABASE_SECRET_KEY: 'local-placeholder-not-a-real-key',
  SUPABASE_JWT_SECRET: 'local-development-realtime-jwt-secret-0123456789abcdef',
  REALTIME_TOKEN_TTL_SECONDS: '300',
  STORAGE_DRIVER: 'local',
  LOCAL_STORAGE_DIR: '.dev-storage',
  EMAIL_DRIVER: 'outbox',
  OUTBOX_DIR: '.tmp/outbox',
  UPLOAD_MAX_BYTES: '10485760',
  UPLOAD_ALLOWED_MIME: 'application/pdf,image/jpeg,image/png,image/webp',
  ALLOW_DEMO_SEED: 'false',
};

const serverEnvSchema = z
  .object({
    NODE_ENV: nodeEnvSchema.default('development'),
    APP_ORIGIN: z.string().url(),
    API_PORT: z.coerce.number().int().min(1).max(65535),
    APP_TIMEZONE: z.string().min(1).default('Asia/Kathmandu'),

    BETTER_AUTH_SECRET: z.string().min(32, 'BETTER_AUTH_SECRET must be at least 32 characters'),
    BETTER_AUTH_URL: z.string().url(),

    DATABASE_URL: z
      .string()
      .min(1)
      .refine((value) => /^postgres(ql)?:\/\//.test(value), 'DATABASE_URL must be a PostgreSQL URL'),
    DIRECT_URL: z
      .string()
      .min(1)
      .refine((value) => /^postgres(ql)?:\/\//.test(value), 'DIRECT_URL must be a PostgreSQL URL'),

    SUPABASE_URL: z.string().url(),
    SUPABASE_SECRET_KEY: z.string().min(1),
    SUPABASE_JWT_SECRET: z.string().min(32, 'SUPABASE_JWT_SECRET must be at least 32 characters'),
    SUPABASE_JWT_KID: z
      .string()
      .trim()
      .max(128, 'SUPABASE_JWT_KID must be at most 128 characters')
      .optional()
      .transform((value) => (value ? value : undefined)),
    REALTIME_TOKEN_TTL_SECONDS: z.coerce.number().int().min(30).max(300).default(300),

    STORAGE_DRIVER: z.enum(['local', 'r2']).default('local'),
    LOCAL_STORAGE_DIR: z.string().min(1).default('.dev-storage'),
    R2_ACCOUNT_ID: z.string().optional(),
    R2_ACCESS_KEY_ID: z.string().optional(),
    R2_SECRET_ACCESS_KEY: z.string().optional(),
    R2_BUCKET: z.string().optional(),
    R2_ENDPOINT: z.string().optional(),
    R2_PUBLIC_ENDPOINT: z.string().optional(),

    EMAIL_DRIVER: z.enum(['outbox']).default('outbox'),
    OUTBOX_DIR: z.string().min(1).default('.tmp/outbox'),

    UPLOAD_MAX_BYTES: z.coerce.number().int().min(1024).max(104857600).default(10485760),
    UPLOAD_ALLOWED_MIME: z.string().min(1).default('application/pdf,image/jpeg,image/png,image/webp'),
    ALLOW_DEMO_SEED: booleanString.default('false'),
  })
  .superRefine((value, ctx) => {
    if (value.NODE_ENV === 'production') {
      const required = [
        'BETTER_AUTH_SECRET',
        'BETTER_AUTH_URL',
        'DATABASE_URL',
        'SUPABASE_URL',
        'SUPABASE_SECRET_KEY',
        'SUPABASE_JWT_SECRET',
        'APP_ORIGIN',
      ];
      for (const key of required) {
        if (!value[key]) {
          ctx.addIssue({ code: 'custom', path: [key], message: `${key} is required in production` });
        }
      }
      if (value.STORAGE_DRIVER === 'local') {
        ctx.addIssue({
          code: 'custom',
          path: ['STORAGE_DRIVER'],
          message: 'STORAGE_DRIVER=local is not allowed in production',
        });
      }
      if (value.BETTER_AUTH_SECRET.startsWith('local-development')) {
        ctx.addIssue({
          code: 'custom',
          path: ['BETTER_AUTH_SECRET'],
          message: 'BETTER_AUTH_SECRET must not use the local development default in production',
        });
      }
      if (value.SUPABASE_JWT_SECRET.startsWith('local-development')) {
        ctx.addIssue({
          code: 'custom',
          path: ['SUPABASE_JWT_SECRET'],
          message: 'SUPABASE_JWT_SECRET must not use the local development default in production',
        });
      }
      if (value.SUPABASE_SECRET_KEY.startsWith('local-placeholder')) {
        ctx.addIssue({
          code: 'custom',
          path: ['SUPABASE_SECRET_KEY'],
          message: 'SUPABASE_SECRET_KEY must not use the local placeholder in production',
        });
      }
    }
    if (value.STORAGE_DRIVER === 'r2') {
      for (const key of ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET']) {
        if (!value[key]) {
          ctx.addIssue({ code: 'custom', path: [key], message: `${key} is required when STORAGE_DRIVER=r2` });
        }
      }
    }
  });

const publicEnvSchema = z.object({
  VITE_SUPABASE_URL: z.string().url(),
  VITE_SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
});

/**
 * Parse and validate server environment values.
 * In production, missing or placeholder secrets fail fast.
 * In development/test, local defaults are applied so a fresh clone can boot.
 */
export function parseServerEnv(raw = process.env) {
  const merged = { ...raw };
  if (merged.NODE_ENV !== 'production') {
    const isTest = merged.NODE_ENV === 'test';
    Object.assign(merged, isTest ? { ...developmentDefaults, NODE_ENV: 'test' } : developmentDefaults, raw);
    // An explicitly provided empty string must not silently fall back to a dev default
    // in production; in local modes, treat empty strings as unset.
    for (const [key, value] of Object.entries(merged)) {
      if (value === '' || value === undefined || value === null) {
        if (key in developmentDefaults) merged[key] = developmentDefaults[key];
      }
    }
  }
  // The server-side Broadcast URL uses the same project URL as the browser.
  if (!merged.SUPABASE_URL) {
    merged.SUPABASE_URL = raw.SUPABASE_URL || raw.VITE_SUPABASE_URL;
  }
  const result = serverEnvSchema.safeParse(merged);
  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid server environment configuration: ${issues}`);
  }
  return result.data;
}

/** Validate only the browser-exposed Supabase variables. */
export function parsePublicEnv(raw = {}) {
  return publicEnvSchema.parse({
    VITE_SUPABASE_URL: raw.VITE_SUPABASE_URL,
    VITE_SUPABASE_PUBLISHABLE_KEY: raw.VITE_SUPABASE_PUBLISHABLE_KEY,
  });
}

let cachedEnv = null;

export function getEnv() {
  if (!cachedEnv) {
    cachedEnv = parseServerEnv(process.env);
  }
  return cachedEnv;
}

/** Test-only reset for cached env when tests change process.env. */
export function resetEnvCacheForTests() {
  cachedEnv = null;
}

export const envSchemas = { serverEnvSchema, publicEnvSchema };
