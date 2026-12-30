import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../server/app.js';
import { prisma } from '../../server/lib/prisma.js';
import { resetRateLimitsForTests } from '../../server/lib/rate-limit.js';
import { configureRealtimePublisherForTests } from '../../server/lib/realtime-publish.js';
import {
  addDaysToDateKey,
  clinicDateKey,
  clinicLocalDateTimeToUtc,
} from '../../server/lib/clinic-time.js';
import { withTenant } from '../../server/lib/with-tenant.js';
import { signInAgent } from '../helpers/auth.js';
import {
  createAppointment,
  createConsultation,
  createPatient,
  createQueueEntry,
  resetDatabase,
} from '../helpers/db.js';
import { buildPhase5Fixtures, PASSWORD } from '../helpers/phase5.js';

const app = createApp();

let fx;

function signIn(email) {
  return signInAgent(app, email, PASSWORD);
}

async function seedAppointment({
  clinicId = fx.clinicA.id,
  patientId,
  doctorId,
  createdById,
  scheduledStart,
  status = 'SCHEDULED',
  serviceId = fx.serviceA.id,
}) {
  const row = await createAppointment({
    clinicId,
    patientId,
    doctorId,
    createdById,
    scheduledStart,
    scheduledEnd: new Date(scheduledStart.getTime() + 15 * 60_000),
    status,
  });
  if (serviceId) {
    return prisma.appointment.update({ where: { id: row.id }, data: { serviceId } });
  }
  return row;
}

function localInstant(dateKey, time, timeZone = 'Asia/Kathmandu') {
  return clinicLocalDateTimeToUtc(dateKey, time, timeZone);
}

describe('analytics API', () => {
  beforeEach(async () => {
    await resetDatabase();
    fx = await buildPhase5Fixtures();
    resetRateLimitsForTests();
    configureRealtimePublisherForTests({
      fetchImpl: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
      retryDelaysMs: [],
    });
  });

  afterEach(() => {
    configureRealtimePublisherForTests({
      fetchImpl: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
      retryDelaysMs: [],
    });
  });

  it('enforces CA/DR read access and CA-only CSV export', async () => {
    const unauth = await request(app).get('/api/analytics/overview');
    expect(unauth.status).toBe(401);

    const admin = await signIn(fx.adminA.email);
    const doctor = await signIn(fx.doctorA1.email);
    const nurse = await signIn(fx.nurseA.email);
    const reception = await signIn(fx.receptionA.email);
    const lab = await signIn(fx.labA.email);

    const endpoints = [
      '/api/analytics/overview?from=2026-12-20&to=2026-12-20',
      '/api/analytics/queue?from=2026-12-20&to=2026-12-20',
      '/api/analytics/doctors?from=2026-12-20&to=2026-12-20',
      '/api/analytics/services?from=2026-12-20&to=2026-12-20',
      '/api/analytics/forecast?metric=volume&days=7',
    ];
    for (const url of endpoints) {
      for (const agent of [admin, doctor]) {
        const response = await agent.get(url);
        expect(response.status, `${url}`).toBe(200);
        expect(response.headers['content-type']).toContain('application/json');
      }
      for (const agent of [nurse, reception, lab]) {
        const response = await agent.get(url);
        expect(response.status, `${url} forbidden`).toBe(403);
        expect(response.body.error.code).toBe('FORBIDDEN');
      }
    }

    const adminExport = await admin.get('/api/analytics/export?from=2026-12-20&to=2026-12-20');
    expect(adminExport.status).toBe(200);
    expect(adminExport.headers['content-type']).toContain('text/csv');
    expect(adminExport.text).toContain('section,key,value');
    const doctorExport = await doctor.get('/api/analytics/export');
    expect(doctorExport.status).toBe(403);
    expect(doctorExport.body.error.code).toBe('FORBIDDEN');
  });

  it('validates date ranges and rejects ranges over 366 days', async () => {
    const admin = await signIn(fx.adminA.email);
    const reversed = await admin.get('/api/analytics/overview?from=2026-12-21&to=2026-12-20');
    expect(reversed.status).toBe(400);
    expect(reversed.body.error.code).toBe('VALIDATION_ERROR');
    const badFormat = await admin.get('/api/analytics/overview?from=20-12-2026&to=2026-12-20');
    expect(badFormat.status).toBe(400);
    const tooWide = await admin.get('/api/analytics/overview?from=2025-01-01&to=2026-12-31');
    expect(tooWide.status).toBe(400);
    const badMetric = await admin.get('/api/analytics/forecast?metric=revenue');
    expect(badMetric.status).toBe(400);
  });

  it('aggregates real clinic data with clinic timezone day boundaries and no patient identifiers', async () => {
    const admin = await signIn(fx.adminA.email);
    const patient = await createPatient({
      clinicId: fx.clinicA.id,
      createdById: fx.receptionA.user.id,
      patientCode: 'AN-000001',
      fullName: 'Sensitive Patient Name',
      phone: '9807778888',
    });
    const secondPatient = await createPatient({
      clinicId: fx.clinicA.id,
      createdById: fx.receptionA.user.id,
      patientCode: 'AN-000002',
      fullName: 'Another Private Patient',
      phone: '9807779999',
    });

    // 2026-12-20 clinic-local day in Asia/Kathmandu (+05:45):
    // 00:15 local is 2026-12-19T18:30Z (previous UTC day) and must count in
    // 2026-12-20. 2026-12-22 00:05 local is 2026-12-21T18:20Z and is excluded.
    await seedAppointment({
      patientId: patient.id,
      doctorId: fx.doctorA1.profile.id,
      createdById: fx.receptionA.user.id,
      scheduledStart: localInstant('2026-12-20', '00:15'),
      status: 'COMPLETED',
    });
    await seedAppointment({
      patientId: secondPatient.id,
      doctorId: fx.doctorA1.profile.id,
      createdById: fx.receptionA.user.id,
      scheduledStart: localInstant('2026-12-21', '00:05'),
      status: 'NO_SHOW',
    });
    await seedAppointment({
      patientId: secondPatient.id,
      doctorId: fx.doctorA1.profile.id,
      createdById: fx.receptionA.user.id,
      scheduledStart: localInstant('2026-12-22', '00:05'),
      status: 'COMPLETED',
    });

    const day = new Date('2026-12-20T00:00:00.000Z');
    const calledOne = localInstant('2026-12-20', '07:55');
    const calledTwo = localInstant('2026-12-20', '08:05');
    const first = await createQueueEntry({
      clinicId: fx.clinicA.id,
      patientId: patient.id,
      createdById: fx.receptionA.user.id,
      tokenNumber: 1,
      counterDate: day,
      waitingSince: localInstant('2026-12-20', '07:45'),
      assignedDoctorId: fx.doctorA1.profile.id,
    });
    await prisma.queueEntry.update({
      where: { id: first.id },
      data: {
        status: 'COMPLETED',
        calledAt: calledOne,
        completedAt: new Date(calledOne.getTime() + 600_000),
        carriedWaitSeconds: 120,
        serviceId: fx.serviceA.id,
      },
    });
    const second = await createQueueEntry({
      clinicId: fx.clinicA.id,
      patientId: secondPatient.id,
      createdById: fx.receptionA.user.id,
      tokenNumber: 2,
      counterDate: day,
      waitingSince: localInstant('2026-12-20', '08:00'),
      assignedDoctorId: fx.doctorA1.profile.id,
    });
    await prisma.queueEntry.update({
      where: { id: second.id },
      data: {
        status: 'CALLED',
        calledAt: calledTwo,
        serviceId: fx.serviceA.id,
      },
    });
    await createQueueEntry({
      clinicId: fx.clinicA.id,
      patientId: secondPatient.id,
      createdById: fx.receptionA.user.id,
      tokenNumber: 3,
      counterDate: day,
      waitingSince: localInstant('2026-12-20', '09:00'),
      status: 'SKIPPED',
      assignedDoctorId: fx.doctorA1.profile.id,
      reentryOfId: first.id,
    });
    await createQueueEntry({
      clinicId: fx.clinicA.id,
      patientId: patient.id,
      createdById: fx.receptionA.user.id,
      tokenNumber: 4,
      counterDate: day,
      waitingSince: localInstant('2026-12-21', '00:10'),
      serviceId: fx.serviceA.id,
    });

    // Same patient twice -> patientsSeen is distinct, consultations total 2.
    await createConsultation({
      clinicId: fx.clinicA.id,
      patientId: patient.id,
      doctorId: fx.doctorA1.profile.id,
      createdById: fx.doctorA1.user.id,
      status: 'COMPLETED',
    });
    await prisma.consultation.updateMany({
      where: { clinicId: fx.clinicA.id },
      data: { startedAt: localInstant('2026-12-20', '10:00') },
    });
    const secondConsultation = await createConsultation({
      clinicId: fx.clinicA.id,
      patientId: patient.id,
      doctorId: fx.doctorA1.profile.id,
      createdById: fx.doctorA1.user.id,
      status: 'IN_PROGRESS',
    });
    await prisma.consultation.update({
      where: { id: secondConsultation.id },
      data: { startedAt: localInstant('2026-12-21', '10:00') },
    });

    await prisma.doctorAllocation.createMany({
      data: [
        {
          clinicId: fx.clinicA.id,
          queueEntryId: first.id,
          doctorId: fx.doctorA1.profile.id,
          method: 'AUTO',
          explanation: { note: 'auto' },
          allocatedAt: localInstant('2026-12-20', '07:40'),
        },
        {
          clinicId: fx.clinicA.id,
          queueEntryId: second.id,
          doctorId: fx.doctorA1.profile.id,
          method: 'MANUAL',
          overrideReason: 'Patient requested doctor',
          explanation: { note: 'manual' },
          allocatedAt: localInstant('2026-12-20', '07:50'),
        },
      ],
    });

    // Clinic B data must never appear in clinic A analytics.
    await createQueueEntry({
      clinicId: fx.clinicB.id,
      patientId: (
        await createPatient({
          clinicId: fx.clinicB.id,
          createdById: fx.receptionB.user.id,
          patientCode: 'B-000001',
          fullName: 'Clinic B Patient',
        })
      ).id,
      createdById: fx.receptionB.user.id,
      tokenNumber: 1,
      counterDate: day,
      waitingSince: localInstant('2026-12-20', '08:00'),
    });

    const overview = await admin
      .get('/api/analytics/overview?from=2026-12-20&to=2026-12-21')
      .expect(200);
    expect(overview.body.range).toEqual({
      from: '2026-12-20',
      to: '2026-12-21',
      timezone: 'Asia/Kathmandu',
    });
    expect(Date.parse(overview.body.generatedAt)).not.toBeNaN();
    expect(overview.body.sampleSize).toBe(8);
    expect(overview.body.appointments).toMatchObject({
      total: 2,
      completionRate: 0.5,
      noShowRate: 0.5,
    });
    expect(overview.body.appointments.byStatus.COMPLETED).toBe(1);
    expect(overview.body.appointments.byStatus.NO_SHOW).toBe(1);
    expect(overview.body.queue.total).toBe(4);
    expect(overview.body.queue.byStatus).toMatchObject({
      COMPLETED: 1,
      CALLED: 1,
      WAITING: 1,
      SKIPPED: 1,
      CANCELLED: 0,
    });
    expect(overview.body.queue.waitSeconds).toEqual({
      sampleSize: 2,
      median: 510,
      p90: 678,
      p95: 699,
    });
    expect(overview.body.consultations).toEqual({
      total: 2,
      completed: 1,
      inProgress: 1,
      amended: 0,
      patientsSeen: 1,
    });
    expect(overview.body.daily).toEqual([
      { date: '2026-12-20', appointments: 1, queueEntries: 3, consultations: 1 },
      { date: '2026-12-21', appointments: 1, queueEntries: 1, consultations: 1 },
    ]);

    const queue = await admin
      .get('/api/analytics/queue?from=2026-12-20&to=2026-12-20')
      .expect(200);
    expect(queue.body.sampleSize).toBe(3);
    expect(queue.body.entries).toMatchObject({
      total: 3,
      skipped: 1,
      cancelled: 0,
      reentries: 1,
    });
    expect(queue.body.entries.byPriority.NORMAL).toBe(3);
    expect(queue.body.waitSeconds).toMatchObject({ sampleSize: 2, median: 510 });
    const byDay = queue.body.byDay.find((row) => row.date === '2026-12-20');
    expect(byDay).toMatchObject({
      entries: 3,
      called: 2,
      completed: 1,
      skipped: 1,
      waitMedianSeconds: 510,
    });
    expect(queue.body.byHour).toHaveLength(24);
    expect(queue.body.byHour.find((row) => row.hour === 7).entries).toBe(1);
    expect(queue.body.byHour.find((row) => row.hour === 8).entries).toBe(1);
    expect(queue.body.byHour.find((row) => row.hour === 9).entries).toBe(1);
    expect(queue.body.byHour.reduce((sum, row) => sum + row.entries, 0)).toBe(3);

    const doctors = await admin
      .get('/api/analytics/doctors?from=2026-12-20&to=2026-12-21')
      .expect(200);
    const doctorRow = doctors.body.doctors.find(
      (row) => row.doctorId === fx.doctorA1.profile.id,
    );
    expect(doctorRow).toMatchObject({
      name: 'Dr Aayush Sharma',
      appointments: 2,
      appointmentsCompleted: 1,
      appointmentsNoShow: 1,
      queueEntries: 3,
      queueActive: 1,
      queueCompleted: 1,
      consultations: 2,
      allocations: 2,
      allocationsAuto: 1,
      allocationsManual: 1,
      unreleasedAllocations: 2,
    });
    const otherDoctor = doctors.body.doctors.find(
      (row) => row.doctorId === fx.doctorA2.profile.id,
    );
    expect(otherDoctor).toMatchObject({ appointments: 0, queueEntries: 0, consultations: 0 });
    expect(doctors.body.sampleSize).toBe(2 + 3 + 2 + 2);

    const services = await admin
      .get('/api/analytics/services?from=2026-12-20&to=2026-12-21')
      .expect(200);
    expect(services.body.currency).toBe('NPR');
    const serviceRow = services.body.services.find((row) => row.serviceId === fx.serviceA.id);
    expect(serviceRow).toMatchObject({
      name: 'General Consultation',
      price: 500,
      appointments: 2,
      appointmentsCompleted: 1,
      queueEntries: 3,
      queueCompleted: 1,
      completedVisits: 2,
    });
    expect(serviceRow.revenueMetadata).toEqual({
      basis: 'current_list_price',
      currency: 'NPR',
      pricedVisits: 2,
      estimatedListValue: 1000,
    });

    for (const body of [overview.body, queue.body, doctors.body, services.body]) {
      const serialized = JSON.stringify(body);
      expect(serialized).not.toContain('Sensitive Patient Name');
      expect(serialized).not.toContain('Another Private Patient');
      expect(serialized).not.toContain('9807778888');
      expect(serialized).not.toContain('Clinic B Patient');
    }

    const csv = await admin
      .get('/api/analytics/export?from=2026-12-20&to=2026-12-21')
      .expect(200);
    expect(csv.text).toContain('range,timezone,Asia/Kathmandu');
    expect(csv.text).toContain('totals,sample_size,8');
    expect(csv.text).toContain('daily,2026-12-20:appointments,1');
    expect(csv.text).not.toContain('Sensitive Patient Name');
    expect(csv.text).not.toContain('9807778888');
    expect(csv.text).not.toContain('AN-000001');
  });

  it('returns zeros and empty structures for an empty range and a fresh clinic', async () => {
    const admin = await signIn(fx.adminA.email);
    const overview = await admin
      .get('/api/analytics/overview?from=2020-01-01&to=2020-01-02')
      .expect(200);
    expect(overview.body.sampleSize).toBe(0);
    expect(overview.body.appointments).toMatchObject({
      total: 0,
      completionRate: null,
      noShowRate: null,
    });
    expect(overview.body.appointments.byStatus.COMPLETED).toBe(0);
    expect(overview.body.queue.total).toBe(0);
    expect(overview.body.queue.waitSeconds).toEqual({
      sampleSize: 0,
      median: null,
      p90: null,
      p95: null,
    });
    expect(overview.body.consultations).toMatchObject({ total: 0, patientsSeen: 0 });
    expect(overview.body.daily).toHaveLength(2);

    const queue = await admin
      .get('/api/analytics/queue?from=2020-01-01&to=2020-01-02')
      .expect(200);
    expect(queue.body.sampleSize).toBe(0);
    expect(queue.body.entries.total).toBe(0);
    expect(queue.body.byDay).toEqual([]);
    expect(queue.body.byHour).toHaveLength(24);
    expect(queue.body.byHour.every((row) => row.entries === 0)).toBe(true);

    const doctors = await admin
      .get('/api/analytics/doctors?from=2020-01-01&to=2020-01-02')
      .expect(200);
    expect(doctors.body.sampleSize).toBe(0);
    expect(doctors.body.doctors.length).toBeGreaterThan(0);
    expect(doctors.body.doctors.every((row) => row.appointments === 0 && row.queueEntries === 0)).toBe(true);

    const services = await admin
      .get('/api/analytics/services?from=2020-01-01&to=2020-01-02')
      .expect(200);
    expect(services.body.sampleSize).toBe(0);
    expect(services.body.services.every((row) => row.appointments === 0)).toBe(true);

    const forecast = await admin.get('/api/analytics/forecast?metric=volume&days=7').expect(200);
    expect(forecast.body.available).toBe(false);
    expect(forecast.body.reason).toBe('insufficient_observations');
    expect(forecast.body.projection).toEqual([]);
    expect(forecast.body.sampleSize).toBe(0);
  });

  it('respects DST clinic day boundaries', async () => {
    const clinic = await prisma.clinic.update({
      where: { id: fx.clinicB.id },
      data: { timezone: 'America/New_York', currency: 'USD' },
    });
    const patient = await createPatient({
      clinicId: clinic.id,
      createdById: fx.receptionB.user.id,
      patientCode: 'DST-000001',
      fullName: 'DST Patient',
    });
    // 2026-03-08 is the US spring-forward day (23 hours long).
    // 04:30Z is Mar 7 23:30 EST (excluded), 05:30Z is Mar 8 00:30 EST (included),
    // 2026-03-09T03:30Z is Mar 8 23:30 EDT (included), 04:30Z is Mar 9 00:30 EDT (excluded).
    for (const instant of [
      '2026-03-08T04:30:00.000Z',
      '2026-03-08T05:30:00.000Z',
      '2026-03-09T03:30:00.000Z',
      '2026-03-09T04:30:00.000Z',
    ]) {
      await seedAppointment({
        clinicId: clinic.id,
        patientId: patient.id,
        doctorId: fx.doctorB1.profile.id,
        createdById: fx.receptionB.user.id,
        scheduledStart: new Date(instant),
        serviceId: fx.serviceB.id,
      });
    }
    const admin = await signIn(fx.adminB.email);
    const overview = await admin
      .get('/api/analytics/overview?from=2026-03-08&to=2026-03-08')
      .expect(200);
    expect(overview.body.range.timezone).toBe('America/New_York');
    expect(overview.body.appointments.total).toBe(2);
    expect(overview.body.daily).toEqual([
      { date: '2026-03-08', appointments: 2, queueEntries: 0, consultations: 0 },
    ]);
  });

  it('forecasts volume with SES and wait time with Holt once 14 daily observations exist', async () => {
    const clinic = fx.clinicA;
    const admin = await signIn(fx.adminA.email);
    const today = clinicDateKey('Asia/Kathmandu');
    const patient = await createPatient({
      clinicId: clinic.id,
      createdById: fx.receptionA.user.id,
      patientCode: 'FC-000001',
      fullName: 'Forecast Patient',
    });

    for (let offset = 13; offset >= 0; offset -= 1) {
      const dateKey = addDaysToDateKey(today, -offset);
      const waitingSince = localInstant(dateKey, '09:00');
      const entry = await createQueueEntry({
        clinicId: clinic.id,
        patientId: patient.id,
        createdById: fx.receptionA.user.id,
        tokenNumber: 1,
        counterDate: new Date(`${dateKey}T00:00:00.000Z`),
        waitingSince,
      });
      const waitSeconds = 300 + (13 - offset) * 120;
      await prisma.queueEntry.update({
        where: { id: entry.id },
        data: {
          status: 'COMPLETED',
          calledAt: new Date(waitingSince.getTime() + waitSeconds * 1000),
          completedAt: new Date(waitingSince.getTime() + (waitSeconds + 600) * 1000),
        },
      });
    }

    const volume = await admin.get('/api/analytics/forecast?metric=volume&days=5').expect(200);
    expect(volume.body.available).toBe(true);
    expect(volume.body.metric).toBe('volume');
    expect(volume.body.unit).toBe('visits');
    expect(volume.body.method).toBe('ses');
    expect(volume.body.sampleSize).toBe(14);
    expect(volume.body.window.observations).toBe(14);
    expect(volume.body.projection).toHaveLength(5);
    expect(volume.body.projection[0]).toMatchObject({
      date: addDaysToDateKey(today, 1),
      value: 1,
      kind: 'projection',
    });
    expect(volume.body.observed).toHaveLength(14);

    const wait = await admin.get('/api/analytics/forecast?metric=wait_time&days=5').expect(200);
    expect(wait.body.available).toBe(true);
    expect(wait.body.metric).toBe('wait_time');
    expect(wait.body.unit).toBe('seconds');
    expect(wait.body.method).toBe('holt');
    expect(wait.body.sampleSize).toBe(14);
    expect(wait.body.projection).toHaveLength(5);
    expect(wait.body.projection[0].value).toBeGreaterThan(300);
    expect(wait.body.projection[4].value).toBeGreaterThan(wait.body.projection[0].value);

    // One observation short of the threshold -> honest unavailable state.
    const oldestDate = addDaysToDateKey(today, -13);
    const oldestEntry = await prisma.queueEntry.findFirst({
      where: {
        clinicId: clinic.id,
        counterDate: new Date(`${oldestDate}T00:00:00.000Z`),
      },
    });
    await prisma.queueEntry.delete({ where: { id: oldestEntry.id } });
    const insufficient = await admin.get('/api/analytics/forecast?metric=volume').expect(200);
    expect(insufficient.body.available).toBe(false);
    expect(insufficient.body.reason).toBe('insufficient_observations');
    expect(insufficient.body.sampleSize).toBe(13);
    expect(insufficient.body.projection).toEqual([]);
  });

  it('allows the underlying aggregate functions only inside a valid CA/DR API transaction', async () => {
    const membership = await prisma.clinicMembership.findUnique({
      where: { id: fx.doctorA1.membership.id },
    });
    const now = new Date();
    expect(membership.role).toBe('DOCTOR');
    // Direct function call through withTenant works, but a mismatched clinic
    // claim cannot reach another clinic's rows.
    const rowsForOwn = await withTenant(
      {
        userId: fx.doctorA1.user.id,
        clinicId: fx.clinicA.id,
        role: 'DOCTOR',
        doctorId: fx.doctorA1.profile.id,
      },
      async (tx) => tx.$queryRaw`
        SELECT app.analytics_overview(
          ${new Date(now.getTime() - 30 * 86_400_000)}::timestamptz,
          ${new Date(now.getTime() + 86_400_000)}::timestamptz,
          'Asia/Kathmandu'
        ) AS data
      `,
    );
    expect(rowsForOwn[0].data).toBeTruthy();

    await expect(
      withTenant(
        {
          userId: fx.doctorA1.user.id,
          clinicId: fx.clinicA.id,
          role: 'NURSE',
        },
        async (tx) => tx.$queryRaw`
          SELECT app.analytics_overview(
            ${new Date(now.getTime() - 86_400_000)}::timestamptz,
            ${new Date(now.getTime() + 86_400_000)}::timestamptz,
            'Asia/Kathmandu'
          ) AS data
        `,
      ),
    ).rejects.toThrow();
  });
});
