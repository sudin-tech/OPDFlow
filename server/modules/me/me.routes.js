import { Router } from 'express';
import { z } from 'zod';
import { loadUserAuthState } from '../../lib/auth-context.js';
import { forbidden, unauthenticated } from '../../lib/errors.js';
import { prisma } from '../../lib/prisma.js';
import { parseWithSchema } from '../../lib/validation.js';
import { requireAuth } from '../../middleware/authenticate.js';

export const meRouter = Router();

function serializeMe(authState) {
  const { user, memberships, activeClinic } = authState;
  return {
    user,
    memberships: memberships.map((membership) => ({
      id: membership.id,
      clinicId: membership.clinicId,
      clinicName: membership.clinicName,
      clinicDisplayName: membership.clinicDisplayName,
      clinicSlug: membership.clinicSlug,
      clinicStatus: membership.clinicStatus,
      role: membership.role,
      title: membership.title,
      displayName: membership.displayName,
      isPrimary: membership.isPrimary,
      status: membership.status,
    })),
    activeClinic: activeClinic
      ? {
          id: activeClinic.id,
          name: activeClinic.name,
          displayName: activeClinic.displayName,
          slug: activeClinic.slug,
          status: activeClinic.status,
          timezone: activeClinic.timezone,
          currency: activeClinic.currency,
          role: activeClinic.role,
          membershipStatus: activeClinic.membershipStatus,
          doctorId: activeClinic.doctorId,
        }
      : null,
    realtime: {
      enabled: true,
      status: 'configured',
    },
  };
}

const activeClinicBodySchema = z
  .object({
    clinicId: z.string().uuid('Choose a clinic to continue.'),
  })
  .strict();

meRouter.get('/me', requireAuth, (req, res) => {
  res.json(serializeMe(req.auth));
});

/**
 * Persist the caller's active clinic server-side after verifying an ACTIVE
 * membership in an ACTIVE clinic. Client-supplied clinic IDs are never trusted
 * for Authorization; this only updates a preference and returns the resolved
 * context used by subsequent requests.
 */
meRouter.post('/me/active-clinic', requireAuth, async (req, res, next) => {
  try {
    const { clinicId } = parseWithSchema(
      activeClinicBodySchema,
      req.body,
      'Choose a clinic to continue.',
    );
    const normalizedClinicId = clinicId.toLowerCase();
    const membership = req.auth.memberships.find(
      (candidate) => candidate.clinicId.toLowerCase() === normalizedClinicId,
    );

    if (!membership) {
      throw forbidden('CLINIC_ACCESS_DENIED', 'You do not have access to that clinic.');
    }
    if (membership.status !== 'ACTIVE') {
      throw forbidden('MEMBERSHIP_INACTIVE', 'Your membership for this clinic is not active.');
    }
    if (membership.clinicStatus === 'SUSPENDED') {
      throw forbidden('CLINIC_SUSPENDED', 'This clinic is suspended. Contact the platform administrator.');
    }
    if (membership.clinicStatus !== 'ACTIVE') {
      throw forbidden('CLINIC_NOT_ACTIVE', 'This clinic is not active yet.');
    }

    await prisma.userPreference.upsert({
      where: { userId: req.auth.user.id },
      update: { activeClinicId: membership.clinicId },
      create: { userId: req.auth.user.id, activeClinicId: membership.clinicId },
    });

    const state = await loadUserAuthState(req.auth.user.id, req.auth.session);
    if (!state) throw unauthenticated();
    res.json(serializeMe(state));
  } catch (error) {
    next(error);
  }
});
