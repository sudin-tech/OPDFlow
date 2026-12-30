import { Router } from 'express';
import { z } from 'zod';
import {
  addDaysToDateKey,
  clinicDateKey,
  clinicLocalDateTimeToUtc,
  isValidDateKey,
} from '../../lib/clinic-time.js';
import { loadClinicReportContext, loadClinicTimezone } from '../../lib/clinic-context.js';
import { validationError } from '../../lib/errors.js';
import { forecastSeries, MAX_HORIZON_DAYS, MIN_OBSERVATIONS } from '../../lib/forecast.js';
import { loadDoctorDisplayNames } from '../../lib/directory.js';
import { parseWithSchema } from '../../lib/validation.js';
import { withTenant } from '../../lib/with-tenant.js';
import { requireAuth } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/authorize.js';

export const analyticsRouter = Router();

const MAX_RANGE_DAYS = 366;

const rangeQuerySchema = z
  .object({
    from: z.string().trim().optional(),
    to: z.string().trim().optional(),
  })
  .strict();

const forecastQuerySchema = z
  .object({
    metric: z.enum(['wait_time', 'volume']),
    days: z.coerce.number().int().min(1).max(MAX_HORIZON_DAYS).optional().default(7),
  })
  .strict();

function diffDays(fromKey, toKey) {
  return Math.round(
    (new Date(`${toKey}T00:00:00.000Z`).getTime() - new Date(`${fromKey}T00:00:00.000Z`).getTime()) /
      86_400_000,
  );
}

/** Resolve inclusive clinic-local date keys into an exclusive UTC boundary. */
function resolveRange(query, timezone, now = new Date()) {
  const toDefault = clinicDateKey(timezone, now);
  const fromDefault = addDaysToDateKey(toDefault, -6);
  const fromKey = query.from || fromDefault;
  const toKey = query.to || toDefault;
  if (!isValidDateKey(fromKey) || !isValidDateKey(toKey)) {
    throw validationError([{ field: 'from', message: 'Use YYYY-MM-DD clinic dates.' }], 'Invalid date range.');
  }
  if (fromKey > toKey) {
    throw validationError([{ field: 'from', message: 'The start date must be on or before the end date.' }]);
  }
  const span = diffDays(fromKey, toKey);
  if (span > MAX_RANGE_DAYS - 1) {
    throw validationError([{ field: 'from', message: `Choose a range of ${MAX_RANGE_DAYS} days or less.` }]);
  }
  const start = clinicLocalDateTimeToUtc(fromKey, '00:00', timezone);
  const end = clinicLocalDateTimeToUtc(addDaysToDateKey(toKey, 1), '00:00', timezone);
  return {
    fromKey,
    toKey,
    start,
    end,
    range: { from: fromKey, to: toKey, timezone },
  };
}

function basePayload(rangeInfo, now) {
  return {
    range: rangeInfo.range,
    generatedAt: now.toISOString(),
  };
}

function numberOrZero(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : 0;
}

function normalizeWait(wait) {
  const sampleSize = numberOrZero(wait?.sampleSize);
  const stat = (value) => (value === null || value === undefined ? null : Number(value));
  return {
    sampleSize,
    median: sampleSize === 0 ? null : stat(wait?.median),
    p90: sampleSize === 0 ? null : stat(wait?.p90),
    p95: sampleSize === 0 ? null : stat(wait?.p95),
  };
}

function normalizeOverview(raw) {
  const appointments = raw?.appointments || {};
  const queue = raw?.queue || {};
  const consultations = raw?.consultations || {};
  return {
    appointments: {
      total: numberOrZero(appointments.total),
      byStatus: appointments.byStatus || {},
      completionRate: appointments.completionRate === null ? null : Number(appointments.completionRate),
      noShowRate: appointments.noShowRate === null ? null : Number(appointments.noShowRate),
    },
    queue: {
      total: numberOrZero(queue.total),
      byStatus: queue.byStatus || {},
      waitSeconds: normalizeWait(queue.waitSeconds),
    },
    consultations: {
      total: numberOrZero(consultations.total),
      completed: numberOrZero(consultations.completed),
      inProgress: numberOrZero(consultations.inProgress),
      amended: numberOrZero(consultations.amended),
      patientsSeen: numberOrZero(consultations.patientsSeen),
    },
    daily: (raw?.daily || []).map((row) => ({
      date: row.date,
      appointments: numberOrZero(row.appointments),
      queueEntries: numberOrZero(row.queueEntries),
      consultations: numberOrZero(row.consultations),
    })),
    sampleSize: numberOrZero(raw?.sampleSize),
  };
}

function normalizeQueue(raw) {
  const entries = raw?.entries || {};
  return {
    entries: {
      total: numberOrZero(entries.total),
      skipped: numberOrZero(entries.skipped),
      cancelled: numberOrZero(entries.cancelled),
      reentries: numberOrZero(entries.reentries),
      byPriority: entries.byPriority || {},
      byStatus: entries.byStatus || {},
    },
    waitSeconds: normalizeWait(raw?.waitSeconds),
    byDay: (raw?.byDay || []).map((row) => ({
      date: row.date,
      entries: numberOrZero(row.entries),
      called: numberOrZero(row.called),
      completed: numberOrZero(row.completed),
      skipped: numberOrZero(row.skipped),
      waitMedianSeconds:
        row.waitMedianSeconds === null || row.waitMedianSeconds === undefined
          ? null
          : Number(row.waitMedianSeconds),
    })),
    byHour: (raw?.byHour || []).map((row) => ({
      hour: numberOrZero(row.hour),
      entries: numberOrZero(row.entries),
    })),
    sampleSize: numberOrZero(raw?.sampleSize),
  };
}

function normalizeDoctors(raw) {
  return (raw || []).map((row) => ({
    doctorId: row.doctorId,
    name: row.name || 'Doctor',
    appointments: numberOrZero(row.appointments),
    appointmentsCompleted: numberOrZero(row.appointmentsCompleted),
    appointmentsNoShow: numberOrZero(row.appointmentsNoShow),
    appointmentsCancelled: numberOrZero(row.appointmentsCancelled),
    queueEntries: numberOrZero(row.queueEntries),
    queueCompleted: numberOrZero(row.queueCompleted),
    queueActive: numberOrZero(row.queueActive),
    consultations: numberOrZero(row.consultations),
    allocations: numberOrZero(row.allocations),
    allocationsAuto: numberOrZero(row.allocationsAuto),
    allocationsManual: numberOrZero(row.allocationsManual),
    unreleasedAllocations: numberOrZero(row.unreleasedAllocations),
  }));
}

function normalizeServices(raw, currency) {
  return (raw || []).map((row) => {
    const price = row.price === null || row.price === undefined ? null : Number(row.price);
    const completedVisits = numberOrZero(row.completedVisits);
    const pricedVisits = price === null ? 0 : completedVisits;
    return {
      serviceId: row.serviceId,
      name: row.name,
      code: row.code,
      departmentName: row.departmentName ?? null,
      defaultDurationMinutes: numberOrZero(row.defaultDurationMinutes),
      price,
      isActive: Boolean(row.isActive),
      appointments: numberOrZero(row.appointments),
      appointmentsCompleted: numberOrZero(row.appointmentsCompleted),
      queueEntries: numberOrZero(row.queueEntries),
      queueCompleted: numberOrZero(row.queueCompleted),
      completedVisits,
      revenueMetadata: {
        basis: 'current_list_price',
        currency,
        pricedVisits,
        estimatedListValue: price === null ? null : Math.round(price * pricedVisits * 100) / 100,
      },
    };
  });
}

function csvCell(value) {
  const text = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(text)) return `"${text.replaceAll('"', '""')}"`;
  return text;
}

async function fetchDailySeries(tenant, rangeInfo) {
  return withTenant(tenant, async (tx) => {
    const rows = await tx.$queryRaw`
      SELECT app.analytics_daily_series(
        ${rangeInfo.start}::timestamptz,
        ${rangeInfo.end}::timestamptz,
        ${rangeInfo.range.timezone}
      ) AS data
    `;
    return rows[0]?.data || [];
  });
}

analyticsRouter.get(
  '/analytics/overview',
  requireAuth,
  requirePermission('clinic.analytics.read'),
  async (req, res, next) => {
    try {
      const query = parseWithSchema(rangeQuerySchema, req.query, 'Invalid analytics filters.');
      const timezone = await loadClinicTimezone(req.tenant.clinicId);
      const now = new Date();
      const rangeInfo = resolveRange(query, timezone, now);
      const raw = await withTenant(req.tenant, async (tx) => {
        const rows = await tx.$queryRaw`
          SELECT app.analytics_overview(
            ${rangeInfo.start}::timestamptz,
            ${rangeInfo.end}::timestamptz,
            ${rangeInfo.range.timezone}
          ) AS data
        `;
        return rows[0]?.data || {};
      });
      const normalized = normalizeOverview(raw);
      res.json({
        ...basePayload(rangeInfo, now),
        sampleSize: normalized.sampleSize,
        ...normalized,
      });
    } catch (error) {
      next(error);
    }
  },
);

analyticsRouter.get(
  '/analytics/queue',
  requireAuth,
  requirePermission('clinic.analytics.read'),
  async (req, res, next) => {
    try {
      const query = parseWithSchema(rangeQuerySchema, req.query, 'Invalid analytics filters.');
      const timezone = await loadClinicTimezone(req.tenant.clinicId);
      const now = new Date();
      const rangeInfo = resolveRange(query, timezone, now);
      const raw = await withTenant(req.tenant, async (tx) => {
        const rows = await tx.$queryRaw`
          SELECT app.analytics_queue(
            ${rangeInfo.start}::timestamptz,
            ${rangeInfo.end}::timestamptz,
            ${rangeInfo.range.timezone}
          ) AS data
        `;
        return rows[0]?.data || {};
      });
      const normalized = normalizeQueue(raw);
      res.json({
        ...basePayload(rangeInfo, now),
        sampleSize: normalized.sampleSize,
        ...normalized,
      });
    } catch (error) {
      next(error);
    }
  },
);

analyticsRouter.get(
  '/analytics/doctors',
  requireAuth,
  requirePermission('clinic.analytics.read'),
  async (req, res, next) => {
    try {
      const query = parseWithSchema(rangeQuerySchema, req.query, 'Invalid analytics filters.');
      const timezone = await loadClinicTimezone(req.tenant.clinicId);
      const now = new Date();
      const rangeInfo = resolveRange(query, timezone, now);
      const raw = await withTenant(req.tenant, async (tx) => {
        const rows = await tx.$queryRaw`
          SELECT app.analytics_doctors(
            ${rangeInfo.start}::timestamptz,
            ${rangeInfo.end}::timestamptz
          ) AS data
        `;
        return rows[0]?.data || [];
      });
      const names = await loadDoctorDisplayNames(
        req.tenant.clinicId,
        (raw || []).map((row) => row.doctorId),
      );
      const doctors = normalizeDoctors(
        (raw || []).map((row) => ({ ...row, name: names.get(row.doctorId)?.name })),
      );
      const sampleSize = doctors.reduce(
        (sum, row) =>
          sum +
          row.appointments +
          row.queueEntries +
          row.consultations +
          row.allocations,
        0,
      );
      res.json({
        ...basePayload(rangeInfo, now),
        sampleSize,
        doctors,
      });
    } catch (error) {
      next(error);
    }
  },
);

analyticsRouter.get(
  '/analytics/services',
  requireAuth,
  requirePermission('clinic.analytics.read'),
  async (req, res, next) => {
    try {
      const query = parseWithSchema(rangeQuerySchema, req.query, 'Invalid analytics filters.');
      const context = await loadClinicReportContext(req.tenant.clinicId);
      const now = new Date();
      const rangeInfo = resolveRange(query, context.timezone, now);
      const raw = await withTenant(req.tenant, async (tx) => {
        const rows = await tx.$queryRaw`
          SELECT app.analytics_services(
            ${rangeInfo.start}::timestamptz,
            ${rangeInfo.end}::timestamptz
          ) AS data
        `;
        return rows[0]?.data || [];
      });
      const services = normalizeServices(raw, context.currency);
      const sampleSize = services.reduce(
        (sum, row) => sum + row.appointments + row.queueEntries,
        0,
      );
      res.json({
        ...basePayload(rangeInfo, now),
        currency: context.currency,
        sampleSize,
        services,
      });
    } catch (error) {
      next(error);
    }
  },
);

analyticsRouter.get(
  '/analytics/forecast',
  requireAuth,
  requirePermission('clinic.analytics.read'),
  async (req, res, next) => {
    try {
      const query = parseWithSchema(forecastQuerySchema, req.query, 'Invalid forecast filters.');
      const timezone = await loadClinicTimezone(req.tenant.clinicId);
      const now = new Date();
      const toKey = clinicDateKey(timezone, now);
      const fromKey = addDaysToDateKey(toKey, -27);
      const rangeInfo = resolveRange({ from: fromKey, to: toKey }, timezone, now);
      const series = await fetchDailySeries(req.tenant, rangeInfo);

      // Only days with real activity count as observations; empty days are not
      // treated as zero-volume or zero-wait data points.
      const points = (series || [])
        .map((row) => {
          if (query.metric === 'volume') {
            const entries = numberOrZero(row.entries);
            return entries > 0 ? { date: row.date, value: entries } : null;
          }
          return numberOrZero(row.waitSampleSize) > 0 && row.waitMedianSeconds !== null
            ? { date: row.date, value: Number(row.waitMedianSeconds) }
            : null;
        })
        .filter(Boolean);

      const result = forecastSeries({
        points,
        horizon: query.days,
        projectionStart: addDaysToDateKey(toKey, 1),
      });
      const payload = {
        ...basePayload(rangeInfo, now),
        metric: query.metric,
        days: query.days,
        unit: query.metric === 'wait_time' ? 'seconds' : 'visits',
        sampleSize: result.sampleSize,
        available: result.available,
        method: result.available ? result.method : null,
        window: {
          from: points[0]?.date ?? null,
          to: points[points.length - 1]?.date ?? null,
          observations: result.sampleSize,
        },
        observed: points.map((point) => ({ ...point, kind: 'observed' })),
        projection: result.projection,
      };
      if (!result.available) {
        payload.reason = result.reason;
        payload.requiredObservations = result.requiredObservations ?? MIN_OBSERVATIONS;
      } else {
        payload.parameters = result.parameters;
      }
      res.json(payload);
    } catch (error) {
      next(error);
    }
  },
);

analyticsRouter.get(
  '/analytics/export',
  requireAuth,
  requirePermission('clinic.analytics.export'),
  async (req, res, next) => {
    try {
      const query = parseWithSchema(rangeQuerySchema, req.query, 'Invalid analytics filters.');
      const context = await loadClinicReportContext(req.tenant.clinicId);
      const now = new Date();
      const rangeInfo = resolveRange(query, context.timezone, now);
      const [overviewRaw, queueRaw] = await withTenant(req.tenant, async (tx) => {
        const overviewRows = await tx.$queryRaw`
          SELECT app.analytics_overview(
            ${rangeInfo.start}::timestamptz,
            ${rangeInfo.end}::timestamptz,
            ${rangeInfo.range.timezone}
          ) AS data
        `;
        const queueRows = await tx.$queryRaw`
          SELECT app.analytics_queue(
            ${rangeInfo.start}::timestamptz,
            ${rangeInfo.end}::timestamptz,
            ${rangeInfo.range.timezone}
          ) AS data
        `;
        return [overviewRows[0]?.data || {}, queueRows[0]?.data || {}];
      });
      const overview = normalizeOverview(overviewRaw);
      const queue = normalizeQueue(queueRaw);
      const lines = [['section', 'key', 'value'].join(',')];
      const aggregate = (section, key, value) => {
        lines.push([section, key, value].map(csvCell).join(','));
      };
      aggregate('range', 'from', rangeInfo.fromKey);
      aggregate('range', 'to', rangeInfo.toKey);
      aggregate('range', 'timezone', rangeInfo.range.timezone);
      aggregate('range', 'generated_at', now.toISOString());
      aggregate('totals', 'sample_size', overview.sampleSize);
      aggregate('appointments', 'total', overview.appointments.total);
      for (const [status, count] of Object.entries(overview.appointments.byStatus)) {
        aggregate('appointments', status, count);
      }
      aggregate('queue', 'total', overview.queue.total);
      aggregate('queue', 'skipped', queue.entries.skipped);
      aggregate('queue', 'cancelled', queue.entries.cancelled);
      aggregate('queue', 'reentries', queue.entries.reentries);
      aggregate('queue_wait', 'sample_size', overview.queue.waitSeconds.sampleSize);
      aggregate('queue_wait', 'median_seconds', overview.queue.waitSeconds.median ?? '');
      aggregate('queue_wait', 'p90_seconds', overview.queue.waitSeconds.p90 ?? '');
      aggregate('queue_wait', 'p95_seconds', overview.queue.waitSeconds.p95 ?? '');
      aggregate('consultations', 'total', overview.consultations.total);
      aggregate('consultations', 'completed', overview.consultations.completed);
      aggregate('consultations', 'patients_seen', overview.consultations.patientsSeen);
      for (const row of overview.daily) {
        aggregate('daily', `${row.date}:appointments`, row.appointments);
        aggregate('daily', `${row.date}:queue_entries`, row.queueEntries);
        aggregate('daily', `${row.date}:consultations`, row.consultations);
      }

      const filename = `opdflow-analytics-${rangeInfo.fromKey}-to-${rangeInfo.toKey}.csv`;
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(`${lines.join('\r\n')}\r\n`);
    } catch (error) {
      next(error);
    }
  },
);
