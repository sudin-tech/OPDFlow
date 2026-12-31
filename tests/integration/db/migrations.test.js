import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { describe, expect, it } from 'vitest';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const sourceUrl = new URL(process.env.DIRECT_URL || process.env.DATABASE_URL);
const isLocal = LOCAL_HOSTS.has(sourceUrl.hostname);

describe('migrations from a clean local database', () => {
  it('applies every migration and creates the security baseline', async () => {
    expect(isLocal, 'migration test only runs against local PostgreSQL').toBe(true);
    const databaseName = `opdflow_migration_test_${process.pid}_${crypto.randomBytes(3).toString('hex')}`;
    const adminUrl = new URL(sourceUrl.toString());
    adminUrl.pathname = '/postgres';
    const testUrl = new URL(sourceUrl.toString());
    testUrl.pathname = `/${databaseName}`;

    const admin = new pg.Client({ connectionString: adminUrl.toString() });
    await admin.connect();
    let client;
    try {
      await admin.query(`CREATE DATABASE "${databaseName}"`);

      const shimSql = readFileSync(path.resolve('scripts/local-supabase-shim.sql'), 'utf8');
      client = new pg.Client({ connectionString: testUrl.toString() });
      await client.connect();
      await client.query(shimSql);

      execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], {
        cwd: process.cwd(),
        env: { ...process.env, DIRECT_URL: testUrl.toString() },
        stdio: 'pipe',
      });

      const migrations = await client.query(
        'SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL ORDER BY migration_name',
      );
      expect(migrations.rows.map((row) => row.migration_name)).toEqual([
        '20261220090000_init',
        '20261220090100_security_baseline',
        '20261220090200_api_transaction_guard',
        '20261224090000_phase5_patients_appointments',
        '20261225090000_phase6_queue_engine',
        '20261226090000_phase8_documents_lab',
        '20261227090000_phase9_analytics',
        '20261231090000_phase10_display_state',
        '20261231093000_maintenance_cleanup_indexes',
      ]);

      const tables = await client.query(`
        SELECT c.relname
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname <> '_prisma_migrations' AND NOT c.relrowsecurity
      `);
      expect(tables.rows).toEqual([]);

      const fn = await client.query(
        "SELECT p.prosecdef FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'app' AND p.proname = 'can_access_topic'",
      );
      expect(fn.rows).toEqual([{ prosecdef: true }]);

      const analyticsFn = await client.query(
        "SELECT count(*)::int AS count FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'app' AND p.proname LIKE 'analytics_%' AND p.prosecdef",
      );
      expect(analyticsFn.rows[0].count).toBe(6);

      const publication = await client.query(
        "SELECT tablename FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' ORDER BY tablename",
      );
      expect(publication.rows.map((row) => row.tablename)).toEqual([
        'appointments',
        'doctor_availability',
        'queue_entries',
      ]);

      const messagesPolicy = await client.query(
        "SELECT count(*)::int AS count FROM pg_policies WHERE schemaname = 'realtime' AND tablename = 'messages'",
      );
      expect(messagesPolicy.rows[0].count).toBe(2);

      const guardPolicies = await client.query(
        "SELECT count(*)::int AS count FROM pg_policies WHERE schemaname = 'public' AND policyname LIKE '%_api_transaction_guard'",
      );
      expect(guardPolicies.rows[0].count).toBeGreaterThanOrEqual(20);
    } finally {
      if (client) await client.end().catch(() => {});
      await admin.query(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`).catch(() => {});
      await admin.end().catch(() => {});
    }
  }, 60000);
});
