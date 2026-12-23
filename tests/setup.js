import dotenv from 'dotenv';
import { afterAll } from 'vitest';

dotenv.config({ path: process.env.DOTENV_CONFIG_PATH || '.env', quiet: true });

const testDatabaseUrl =
  process.env.TEST_DATABASE_URL ||
  'postgresql://postgres@127.0.0.1:55432/opdflow_test?schema=public';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = testDatabaseUrl;
process.env.DIRECT_URL = testDatabaseUrl;
process.env.APP_ORIGIN = 'http://localhost:5173';
process.env.BETTER_AUTH_URL = 'http://localhost:5173';
process.env.BETTER_AUTH_SECRET ||=
  'test-only-better-auth-secret-0123456789abcdef0123456789abcdef';
process.env.SUPABASE_JWT_SECRET ||=
  'test-only-realtime-jwt-secret-0123456789abcdef0123456789abcdef';
process.env.SUPABASE_JWT_KID = 'test-only-jwt-kid';
process.env.SUPABASE_SECRET_KEY ||= 'test-only-supabase-secret-key';
process.env.REALTIME_TOKEN_TTL_SECONDS = '300';
process.env.STORAGE_DRIVER = 'local';
process.env.LOCAL_STORAGE_DIR = process.env.LOCAL_STORAGE_DIR || '.tmp/storage-test';
process.env.EMAIL_DRIVER = 'outbox';
process.env.OUTBOX_DIR = '.tmp/outbox-test';
process.env.ALLOW_DEMO_SEED = 'false';
process.env.LOG_TESTS = process.env.LOG_TESTS || 'false';

// Keep default integration requests fast and deterministic: publish calls are
// stubbed as successful unless a test explicitly overrides the publisher.
const { configureRealtimePublisherForTests } = await import('../server/lib/realtime-publish.js');
configureRealtimePublisherForTests({
  fetchImpl: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
  retryDelaysMs: [],
});

afterAll(async () => {
  const { disconnectPrisma } = await import('../server/lib/prisma.js');
  await disconnectPrisma();
});
