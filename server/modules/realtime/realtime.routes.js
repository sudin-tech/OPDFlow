import { Router } from 'express';
import { z } from 'zod';
import { getEnv } from '../../config/env.js';
import { assertClinicContext, assertPlatformAdmin } from '../../lib/auth-context.js';
import { forbidden } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import { enforceRateLimit } from '../../lib/rate-limit.js';
import { signRealtimeToken } from '../../lib/realtime-token.js';
import { parseWithSchema } from '../../lib/validation.js';
import { requireAuth } from '../../middleware/authenticate.js';

export const realtimeRouter = Router();

const tokenQuerySchema = z
  .object({
    context: z.enum(['platform']).optional(),
  })
  .strict();

const MINT_LIMIT_PER_MINUTE = 30;

realtimeRouter.get('/realtime/token', requireAuth, async (req, res) => {
  const query = parseWithSchema(tokenQuerySchema, req.query, 'Invalid realtime token request.');
  const env = getEnv();
  const authState = req.auth;

  enforceRateLimit(`realtime-token:${authState.user.id}`, {
    limit: MINT_LIMIT_PER_MINUTE,
    windowMs: 60_000,
  });

  let signed;
  let logContext;

  if (query.context === 'platform') {
    const platform = assertPlatformAdmin(authState);
    signed = await signRealtimeToken(
      { userId: platform.userId, appRole: 'SUPER_ADMIN', clinicId: null, doctorId: null },
      { secret: env.SUPABASE_JWT_SECRET, kid: env.SUPABASE_JWT_KID, ttlSeconds: env.REALTIME_TOKEN_TTL_SECONDS },
    );
    logContext = { clinicId: null, role: 'SUPER_ADMIN' };
  } else {
    if (authState.user.platformRole === 'SUPER_ADMIN' && !authState.activeClinic) {
      throw forbidden(
        'CLINIC_CONTEXT_REQUIRED',
        'Select a clinic or request a platform context token.',
      );
    }
    const tenant = assertClinicContext(authState);
    signed = await signRealtimeToken(
      {
        userId: tenant.userId,
        appRole: tenant.role,
        clinicId: tenant.clinicId,
        doctorId: tenant.role === 'DOCTOR' ? tenant.doctorId : null,
      },
      { secret: env.SUPABASE_JWT_SECRET, kid: env.SUPABASE_JWT_KID, ttlSeconds: env.REALTIME_TOKEN_TTL_SECONDS },
    );
    logContext = { clinicId: tenant.clinicId, role: tenant.role };
  }

  // Never log the token itself.
  logger.info(
    {
      requestId: req.requestId,
      event: 'realtime.token.issued',
      userId: authState.user.id,
      ...logContext,
      expiresAt: signed.expiresAt,
    },
    'Realtime token issued',
  );

  res.setHeader('Cache-Control', 'no-store');
  res.json(signed);
});
