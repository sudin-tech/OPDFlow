#!/usr/bin/env node
/**
 * Manual maintenance cleanup for stale PENDING document uploads and expired
 * idempotency keys. Run with `npm run maintenance:cleanup -- --dry-run` first.
 * No cron or HTTP route is added; operators invoke this script explicitly.
 */
import {
  maintenanceUsage,
  parseMaintenanceArgs,
  runMaintenanceCleanup,
} from '../server/lib/maintenance-cleanup.js';
import { disconnectPrisma } from '../server/lib/prisma.js';

const argv = process.argv.slice(2);
if (argv.includes('--help')) {
  console.log(maintenanceUsage());
  process.exit(0);
}

try {
  const options = parseMaintenanceArgs(argv);
  const summary = await runMaintenanceCleanup(options);
  console.log(JSON.stringify(summary, null, 2));
} catch (error) {
  console.error(`maintenance cleanup failed: ${error?.message || 'unknown error'}`);
  process.exitCode = 1;
} finally {
  await disconnectPrisma();
}
