/**
 * Local-only E2E environment. The full E2E suite runs against a dedicated
 * local PostgreSQL database (never hosted Supabase) on isolated ports so it
 * cannot touch a developer server or remote project.
 */
export const E2E_WEB_PORT = 5174;
export const E2E_API_PORT = 3101;
export const E2E_WEB_URL = process.env.E2E_BASE_URL || `http://127.0.0.1:${E2E_WEB_PORT}`;
export const E2E_API_URL = process.env.E2E_API_URL || `http://127.0.0.1:${E2E_API_PORT}`;
export const E2E_DB_NAME = 'opdflow_e2e';
export const E2E_DATABASE_URL = `postgresql://postgres@127.0.0.1:55432/${E2E_DB_NAME}?schema=public`;
export const E2E_OUTBOX_DIR = '.tmp/outbox-e2e';
export const E2E_FIXTURES_PATH = '.tmp/e2e-fixtures.json';
export const E2E_PASSWORD = 'E2ePassword!2026';

export function assertLocalE2eDatabase() {
  const host = new URL(E2E_DATABASE_URL).hostname;
  if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host)) {
    throw new Error(`Refusing to run E2E against non-local database host: ${host}`);
  }
}

export function buildE2eServerEnv() {
  assertLocalE2eDatabase();
  return {
    NODE_ENV: 'test',
    API_PORT: String(E2E_API_PORT),
    DATABASE_URL: E2E_DATABASE_URL,
    DIRECT_URL: E2E_DATABASE_URL,
    APP_ORIGIN: E2E_WEB_URL,
    BETTER_AUTH_URL: E2E_WEB_URL,
    BETTER_AUTH_SECRET: 'e2e-only-better-auth-secret-0123456789abcdef0123456789',
    SUPABASE_SECRET_KEY: 'e2e-only-supabase-secret-key',
    SUPABASE_JWT_SECRET: 'e2e-only-realtime-jwt-secret-0123456789abcdef0123456789',
    SUPABASE_JWT_KID: 'e2e-only-jwt-kid',
    VITE_SUPABASE_URL: 'http://127.0.0.1:54321',
    VITE_SUPABASE_PUBLISHABLE_KEY: 'e2e-local-placeholder-not-a-real-key',
    STORAGE_DRIVER: 'local',
    LOCAL_STORAGE_DIR: '.tmp/e2e-storage',
    EMAIL_DRIVER: 'outbox',
    OUTBOX_DIR: E2E_OUTBOX_DIR,
    REALTIME_TOKEN_TTL_SECONDS: '300',
    ALLOW_DEMO_SEED: 'false',
    LOG_TESTS: 'false',
  };
}
