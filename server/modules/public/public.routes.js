import { Router } from 'express';
import { z } from 'zod';
import { clinicDateKey, clinicDateToUtcDate } from '../../lib/clinic-time.js';
import { notFound } from '../../lib/errors.js';
import { prisma } from '../../lib/prisma.js';
import { enforceRateLimit } from '../../lib/rate-limit.js';
import { parseWithSchema } from '../../lib/validation.js';

export const publicRouter = Router();

const DISPLAY_RATE_LIMIT = { limit: 120, windowMs: 60_000 };
const DISPLAY_CURRENT_LIMIT = 3;
const DISPLAY_UPCOMING_LIMIT = 5;

const displaySlugSchema = z
  .string()
  .trim()
  .min(1, 'A clinic display address is required.')
  .max(80, 'The clinic display address is too long.')
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'The clinic display address is not valid.');

const PRIORITY_BASE = { EMERGENCY: 240, HIGH: 120, NORMAL: 0 };

function queueScore(entry, now) {
  const waitedSeconds =
    Math.max(0, Math.floor((now.getTime() - entry.waitingSince.getTime()) / 1000)) +
    (entry.carriedWaitSeconds || 0);
  return PRIORITY_BASE[entry.priority] + Math.min(waitedSeconds / 60, 120);
}

function displayDoctorLabel(assignedDoctor) {
  return assignedDoctor?.membership?.displayName || null;
}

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

  const now = new Date();
  const dateKey = clinicDateKey(clinic.timezone, now);
  const counterDate = clinicDateToUtcDate(dateKey);
  const displaySelect = {
    tokenNumber: true,
    status: true,
    priority: true,
    waitingSince: true,
    carriedWaitSeconds: true,
    calledAt: true,
    startedAt: true,
    department: { select: { name: true } },
    service: { select: { name: true } },
    assignedDoctor: { select: { membership: { select: { displayName: true } } } },
  };

  const [currentRows, waitingRows] = await Promise.all([
    prisma.queueEntry.findMany({
      where: {
        clinicId: clinic.id,
        counterDate,
        status: { in: ['CALLED', 'IN_CONSULTATION'] },
      },
      orderBy: [{ startedAt: 'desc' }, { calledAt: 'desc' }, { tokenNumber: 'asc' }],
      take: DISPLAY_CURRENT_LIMIT,
      select: displaySelect,
    }),
    prisma.queueEntry.findMany({
      where: { clinicId: clinic.id, counterDate, status: 'WAITING' },
      orderBy: [{ waitingSince: 'asc' }, { tokenNumber: 'asc' }],
      take: 200,
      select: displaySelect,
    }),
  ]);

  const upcomingRows = waitingRows
    .map((entry) => ({ entry, score: queueScore(entry, now) }))
    .sort(
      (left, right) =>
        right.score - left.score ||
        left.entry.waitingSince.getTime() - right.entry.waitingSince.getTime() ||
        left.entry.tokenNumber - right.entry.tokenNumber,
    )
    .slice(0, DISPLAY_UPCOMING_LIMIT)
    .map(({ entry }) => entry);

  res.json({
    clinic: {
      slug: clinic.slug,
      displayName: clinic.displayName,
      timezone: clinic.timezone,
    },
    day: dateKey,
    serverTime: now.toISOString(),
    current: currentRows.map((entry) => ({
      tokenNumber: entry.tokenNumber,
      status: entry.status,
      priority: entry.priority,
      roomLabel: entry.department?.name || entry.service?.name || null,
      doctorLabel: displayDoctorLabel(entry.assignedDoctor),
      calledAt: entry.calledAt?.toISOString() || null,
      startedAt: entry.startedAt?.toISOString() || null,
    })),
    upcoming: upcomingRows.map((entry) => ({
      tokenNumber: entry.tokenNumber,
      status: entry.status,
      priority: entry.priority,
    })),
  });
});
