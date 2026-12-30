import express from 'express';
import { Router } from 'express';
import { toNodeHandler } from 'better-auth/node';
import { getEnv } from './config/env.js';
import { auth } from './lib/auth.js';
import { requestIdMiddleware } from './middleware/request-id.js';
import { securityHeaders } from './middleware/security-headers.js';
import { corsMiddleware } from './middleware/cors.js';
import { originGuard } from './middleware/origin-guard.js';
import { requestLogger } from './middleware/request-logger.js';
import { notFoundHandler, errorHandler } from './middleware/error-handler.js';
import { healthRouter } from './modules/health/health.routes.js';
import { invitationsRouter } from './modules/invitations/invitations.routes.js';
import { meRouter } from './modules/me/me.routes.js';
import { publicRouter } from './modules/public/public.routes.js';
import { realtimeRouter } from './modules/realtime/realtime.routes.js';
import { localStorageRouter } from './modules/storage/local.routes.js';
import { platformRouter } from './modules/platform/platform.routes.js';
import { clinicRouter } from './modules/clinic/clinic.routes.js';
import { staffRouter } from './modules/staff/staff.routes.js';
import { doctorRouter } from './modules/doctor/doctor.routes.js';
import { patientsRouter } from './modules/patients/patients.routes.js';
import { appointmentsRouter } from './modules/appointments/appointments.routes.js';
import { queueRouter } from './modules/queue/queue.routes.js';
import { consultationsRouter } from './modules/consultations/consultations.routes.js';
import { labRouter } from './modules/lab/lab.routes.js';
import { documentsRouter, publicDocumentsRouter } from './modules/documents/documents.routes.js';
import { analyticsRouter } from './modules/analytics/analytics.routes.js';
import { getStorage } from './lib/storage/index.js';

export function createApp() {
  const env = getEnv();
  // Validate the storage driver at app startup; local storage is refused in production.
  getStorage();
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(requestIdMiddleware);
  app.use(securityHeaders(env));
  app.use(corsMiddleware(env));
  app.use(requestLogger);

  // Origin/referer checks apply to every unsafe API request, including Better
  // Auth routes (which also run their own CSRF protections). Better Auth
  // consumes its own raw request stream, so it is mounted before express.json.
  app.use('/api', originGuard(env));
  app.all('/api/auth/{*splat}', toNodeHandler(auth));

  // Local storage routes consume a raw file body and must be mounted before the
  // JSON parser. They are development-only and disabled in production.
  if (env.NODE_ENV !== 'production' && env.STORAGE_DRIVER === 'local') {
    app.use('/api', localStorageRouter);
  }

  app.use(express.json({ limit: '1mb', strict: true }));

  const apiRouter = Router();
  apiRouter.use(healthRouter);
  apiRouter.use(publicRouter);
  apiRouter.use(publicDocumentsRouter);
  apiRouter.use(invitationsRouter);
  apiRouter.use(meRouter);
  apiRouter.use(realtimeRouter);
  apiRouter.use(platformRouter);
  apiRouter.use(clinicRouter);
  apiRouter.use(staffRouter);
  apiRouter.use(doctorRouter);
  apiRouter.use(patientsRouter);
  apiRouter.use(appointmentsRouter);
  apiRouter.use(queueRouter);
  apiRouter.use(consultationsRouter);
  apiRouter.use(labRouter);
  apiRouter.use(documentsRouter);
  apiRouter.use(analyticsRouter);
  app.use('/api', apiRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
