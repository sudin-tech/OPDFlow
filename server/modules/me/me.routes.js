import { Router } from 'express';
import { requireAuth } from '../../middleware/authenticate.js';

export const meRouter = Router();

meRouter.get('/me', requireAuth, (req, res) => {
  const { user, memberships, activeClinic } = req.auth;
  res.json({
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
  });
});
