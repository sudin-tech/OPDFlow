import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import pg from 'pg';

// Local development helper only. Creates a local PostgreSQL database, applies
// the test-only Supabase shim (auth helper, realtime.messages, publication),
// then applies committed Prisma migrations. Refuses non-local hosts.
dotenv.config({ path: process.env.DOTENV_CONFIG_PATH || '.env', quiet: true });

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const requestedName = process.argv[2];

const directUrl = process.env.DIRECT_URL;
if (!directUrl) {
  console.error('DIRECT_URL is required (set it in .env or the environment).');
  process.exit(1);
}

const target = new URL(directUrl);
if (!LOCAL_HOSTS.has(target.hostname)) {
  console.error(`Refusing to run local setup against non-local host: ${target.hostname}`);
  process.exit(1);
}

const databaseName = requestedName || decodeURIComponent(target.pathname.replace(/^\//, ''));
if (!/^[a-z_][a-z0-9_]*$/.test(databaseName)) {
  console.error(`Invalid local database name: ${databaseName}`);
  process.exit(1);
}

target.pathname = `/${databaseName}`;
const databaseUrl = target.toString();

const adminUrl = new URL(target.toString());
adminUrl.pathname = '/postgres';

const admin = new pg.Client({ connectionString: adminUrl.toString() });
await admin.connect();
try {
  const existing = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [databaseName]);
  if (existing.rowCount === 0) {
    await admin.query(`CREATE DATABASE "${databaseName}"`);
    console.log(`Created local database ${databaseName}`);
  } else {
    console.log(`Local database ${databaseName} already exists`);
  }
} finally {
  await admin.end();
}

const shimPath = path.resolve('scripts/local-supabase-shim.sql');
const shimSql = readFileSync(shimPath, 'utf8');
const client = new pg.Client({ connectionString: databaseUrl });
await client.connect();
try {
  await client.query(shimSql);
  console.log('Applied local Supabase shim');
} finally {
  await client.end();
}

console.log('Applying Prisma migrations...');
execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], {
  stdio: 'inherit',
  env: { ...process.env, DIRECT_URL: databaseUrl },
});
console.log(`Local database ready: ${databaseUrl}`);
