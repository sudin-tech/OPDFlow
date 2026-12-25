import { notFound } from './errors.js';
import { prisma } from './prisma.js';

/**
 * Resolve the clinic timezone for scheduling boundaries. The clinic was
 * already authorised as the active membership clinic; only this non-sensitive
 * metadata is read. Falls back to Asia/Kathmandu if the stored value is empty.
 */
export async function loadClinicTimezone(clinicId) {
  const clinic = await prisma.clinic.findUnique({
    where: { id: clinicId },
    select: { timezone: true },
  });
  if (!clinic) throw notFound('Clinic not found.');
  return clinic.timezone || 'Asia/Kathmandu';
}
