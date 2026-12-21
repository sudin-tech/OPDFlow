import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import pg from 'pg';

// Local development reset: drops, recreates, migrates and reseeds the target
// database. Refuses production, non-local hosts, and requires explicit consent.
dotenv.config({ path: process.env.DOTENV_CONFIG_PATH || '.env', quiet: true });

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const confirmed =
  process.argv.includes('--yes') || process.env.CONFIRM_DB_RESET === 'true';

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to reset: NODE_ENV=production.');
  process.exit(1);
}

if (!confirmed) {
  console.error(
    'Refusing to reset without explicit confirmation. Re-run with --yes or CONFIRM_DB_RESET=true against a local database.',
  );
  process.exit(1);
}

const sourceUrl = process.env.DIRECT_URL || process.env.DATABASE_URL;
if (!sourceUrl) {
  console.error('DIRECT_URL or DATABASE_URL is required.');
  process.exit(1);
}

let target;
try {
  target = new URL(sourceUrl);
} catch {
  console.error('DIRECT_URL/DATABASE_URL is not a valid URL.');
  process.exit(1);
}

if (target.protocol !== 'postgres:' && target.protocol !== 'postgresql:') {
  console.error('Only PostgreSQL URLs are supported.');
  process.exit(1);
}
if (!LOCAL_HOSTS.has(target.hostname)) {
  console.error(`Refusing to reset a non-local database host: ${target.hostname}`);
  process.exit(1);
}

const databaseName = decodeURIComponent(target.pathname.replace(/^\//, ''));
if (!/^[a-z_][a-z0-9_]*$/.test(databaseName)) {
  console.error(`Invalid database name: ${databaseName}`);
  process.exit(1);
}
if (['postgres', 'template0', 'template1'].includes(databaseName)) {
  console.error(`Refusing to reset system database: ${databaseName}`);
  process.exit(1);
}

const targetUrl = new URL(target.toString());
const adminUrl = new URL(target.toString());
adminUrl.pathname = '/postgres';

const admin = new pg.Client({ connectionString: adminUrl.toString() });
await admin.connect();
try {
  await admin.query(
    'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()',
    [databaseName],
  );
  await admin.query(`DROP DATABASE IF EXISTS "${databaseName}"`);
  await admin.query(`CREATE DATABASE "${databaseName}"`);
  console.log(`Recreated local database ${databaseName} at ${targetUrl.host}`);
} finally {
  await admin.end();
}

const shimSql = readFileSync(path.resolve('scripts/local-supabase-shim.sql'), 'utf8');
const client = new pg.Client({ connectionString: targetUrl.toString() });
await client.connect();
try {
  await client.query(shimSql);
  console.log('Applied local Supabase shim (roles, auth helpers, realtime.messages, publication)');
} finally {
  await client.end();
}

const localEnv = {
  ...process.env,
  DIRECT_URL: targetUrl.toString(),
  DATABASE_URL: targetUrl.toString(),
};
console.log('Applying Prisma migrations...');
execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], {
  cwd: process.cwd(),
  env: localEnv,
  stdio: 'inherit',
});
console.log('Seeding labelled synthetic demo data...');
execFileSync(process.execPath, ['prisma/seed.js'], {
  cwd: process.cwd(),
  env: localEnv,
  stdio: 'inherit',
});
console.log('Local database reset complete.');
