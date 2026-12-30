import { notFound } from './errors.js';
import { prisma } from './prisma.js';

/**
 * Resolve the clinic timezone for scheduling boundaries. The clinic was
 * already authorised as the active membership clinic; only this non-sensitive
 * metadata is read. Falls back to Asia/Kathmandu if the stored value is empty.
 */
export async function loadClinicTimezone(clinicId) {
  const context = await loadClinicReportContext(clinicId);
  return context.timezone;
}

/** Non-clinical reporting metadata (timezone and currency) for the clinic. */
export async function loadClinicReportContext(clinicId) {
  const clinic = await prisma.clinic.findUnique({
    where: { id: clinicId },
    select: { timezone: true, currency: true },
  });
  if (!clinic) throw notFound('Clinic not found.');
  return {
    timezone: clinic.timezone || 'Asia/Kathmandu',
    currency: clinic.currency || 'NPR',
  };
}
