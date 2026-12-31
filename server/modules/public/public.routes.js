import { Router } from 'express';
import { z } from 'zod';
import { loadDisplaySnapshot } from '../../lib/display-state.js';
import { notFound } from '../../lib/errors.js';
import { prisma } from '../../lib/prisma.js';
import { enforceRateLimit } from '../../lib/rate-limit.js';
import { parseWithSchema } from '../../lib/validation.js';

export const publicRouter = Router();

const DISPLAY_RATE_LIMIT = { limit: 120, windowMs: 60_000 };

const displaySlugSchema = z
  .string()
  .trim()
  .min(1, 'A clinic display address is required.')
  .max(80, 'The clinic display address is too long.')
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'The clinic display address is not valid.');

/**
 * Public, sanitized waiting-room data. It deliberately selects only display
 * fields and never loads patient relations, patient identifiers, or clinical data.
 */
publicRouter.get('/public/display/:slug', async (req, res) => {
  enforceRateLimit(`public-display:${req.ip || req.socket?.remoteAddress || 'unknown'}`, DISPLAY_RATE_LIMIT);

  const slug = parseWithSchema(displaySlugSchema, req.params.slug, 'The clinic display address is not valid.');
  const clinic = await prisma.clinic.findFirst({
    where: { slug, status: 'ACTIVE' },
    select: { id: true, slug: true, displayName: true, timezone: true },
  });
  if (!clinic) {
    throw notFound('This waiting-room display is not available.');
  }

  const snapshot = await loadDisplaySnapshot(prisma, {
    clinicId: clinic.id,
    timeZone: clinic.timezone,
    now: new Date(),
  });

  res.json({
    clinic: {
      slug: clinic.slug,
      displayName: clinic.displayName,
      timezone: clinic.timezone,
    },
    ...snapshot,
  });
});
