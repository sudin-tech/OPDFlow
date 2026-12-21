import { createApp } from './app.js';
import { getEnv } from './config/env.js';
import { disconnectPrisma } from './lib/prisma.js';

const env = getEnv();
const app = createApp();
const server = app.listen(env.API_PORT, '127.0.0.1', () => {
  // Local development entry only. Vercel runs api/[...path].js.
  console.log(`OPDFlow API listening on http://127.0.0.1:${env.API_PORT}`);
});

let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  server.close(async () => {
    await disconnectPrisma();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
