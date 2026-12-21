import dotenv from 'dotenv';
import { defineConfig } from 'prisma/config';

// The Prisma CLI uses the direct/session connection. Runtime Prisma uses
// DATABASE_URL through the transaction pooler (see docs/DATABASE_MIGRATIONS.md).
dotenv.config({ path: process.env.DOTENV_CONFIG_PATH || '.env' });

// `prisma generate` does not connect; keep a local default so postinstall and
// CI code generation work without a database. Migrations still require a real
// DIRECT_URL to be configured.
const directUrl =
  process.env.DIRECT_URL ||
  process.env.DATABASE_URL ||
  'postgresql://postgres@127.0.0.1:55432/opdflow_local?schema=public';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'node prisma/seed.js',
  },
  datasource: {
    url: directUrl,
  },
});
