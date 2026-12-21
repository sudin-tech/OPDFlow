import { Router } from 'express';
import { prisma } from '../../lib/prisma.js';
import { logger } from '../../lib/logger.js';

export const healthRouter = Router();

healthRouter.get('/health', async (req, res) => {
  let dbUp = false;
  try {
    await prisma.$queryRaw`SELECT 1`;
    dbUp = true;
  } catch (error) {
    logger.error(
      { requestId: req.requestId, event: 'health.db_check_failed', errorName: error?.name || 'Error' },
      'Health database check failed',
    );
  }
  res.status(dbUp ? 200 : 503).json({
    status: dbUp ? 'ok' : 'degraded',
    db: dbUp ? 'up' : 'down',
  });
});
