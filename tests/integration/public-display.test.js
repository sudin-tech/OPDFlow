import crypto from 'node:crypto';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../server/app.js';
import { clinicDateKey, clinicDateToUtcDate } from '../../server/lib/clinic-time.js';
import { prisma } from '../../server/lib/prisma.js';
import { resetRateLimitsForTests } from '../../server/lib/rate-limit.js';
import {
  addMembership,
  createClinic,
  createDoctorProfile,
  createPatient,
  createQueueEntry,
  createUser,
  resetDatabase,
} from '../helpers/db.js';

const app = createApp();

let fixtures;

beforeAll(async () => {
  await resetDatabase();
  resetRateLimitsForTests();

  const clinic = await createClinic({ slug: 'display-active', name: 'Display Active Clinic' });
  const suspended = await createClinic({
    slug: 'display-suspended',
    name: 'Display Suspended Clinic',
    status: 'SUSPENDED',
  });
  const emptyClinic = await createClinic({ slug: 'display-empty', name: 'Display Empty Clinic' });

  const admin = await createUser({ email: 'display-admin@test.opdflow.local' });
  await addMembership({ userId: admin.id, clinicId: clinic.id, role: 'CLINIC_ADMIN' });

  const doctorUser = await createUser({ email: 'display-doctor@test.opdflow.local' });
  const doctorMembership = await addMembership({
    userId: doctorUser.id,
    clinicId: clinic.id,
    role: 'DOCTOR',
    displayName: 'Dr. Display Test',
  });
  const doctor = await createDoctorProfile({ clinicId: clinic.id, membershipId: doctorMembership.id });

  const department = await prisma.department.create({
    data: {
      id: crypto.randomUUID(),
      clinicId: clinic.id,
      name: 'General Medicine',
      code: 'GENMED',
    },
  });
  const service = await prisma.service.create({
    data: {
      id: crypto.randomUUID(),
      clinicId: clinic.id,
      departmentId: department.id,
      name: 'General Consultation',
      code: 'GENCONS',
    },
  });

  const patient = await createPatient({
    clinicId: clinic.id,
    createdById: admin.id,
    patientCode: 'P-0001',
    fullName: 'Sensitive Patient Name',
    phone: '9812345678',
  });
  const otherPatients = [];
  for (let index = 2; index <= 5; index += 1) {
    otherPatients.push(
      await createPatient({
        clinicId: clinic.id,
        createdById: admin.id,
        patientCode: `P-000${index}`,
        fullName: `Sensitive Patient ${index}`,
        phone: `98123456${String(index).padStart(2, '0')}`,
      }),
    );
  }

  const counterDate = clinicDateToUtcDate(clinicDateKey(clinic.timezone));
  const now = Date.now();

  await prisma.queueEntry.create({
    data: {
      id: crypto.randomUUID(),
      clinicId: clinic.id,
      counterDate,
      tokenNumber: 1,
      patientId: patient.id,
      departmentId: department.id,
      serviceId: service.id,
      priority: 'NORMAL',
      status: 'IN_CONSULTATION',
      waitingSince: new Date(now - 20 * 60_000),
      assignedDoctorId: doctor.id,
      calledAt: new Date(now - 3 * 60_000),
      startedAt: new Date(now - 2 * 60_000),
      createdById: admin.id,
      version: 2,
    },
  });

  await createQueueEntry({
    clinicId: clinic.id,
    patientId: otherPatients[0].id,
    createdById: admin.id,
    tokenNumber: 2,
    status: 'WAITING',
    priority: 'HIGH',
    counterDate,
    waitingSince: new Date(now - 5 * 60_000),
  });
  await createQueueEntry({
    clinicId: clinic.id,
    patientId: otherPatients[1].id,
    createdById: admin.id,
    tokenNumber: 3,
    status: 'WAITING',
    priority: 'EMERGENCY',
    counterDate,
    waitingSince: new Date(now - 1 * 60_000),
  });
  await createQueueEntry({
    clinicId: clinic.id,
    patientId: otherPatients[2].id,
    createdById: admin.id,
    tokenNumber: 4,
    status: 'WAITING',
    priority: 'NORMAL',
    counterDate,
    waitingSince: new Date(now - 30 * 60_000),
  });
  await createQueueEntry({
    clinicId: clinic.id,
    patientId: otherPatients[3].id,
    createdById: admin.id,
    tokenNumber: 5,
    status: 'COMPLETED',
    priority: 'NORMAL',
    counterDate,
    waitingSince: new Date(now - 60 * 60_000),
  });

  fixtures = { clinic, suspended, emptyClinic, patient, otherPatients };
});

describe('GET /api/public/display/:slug', () => {
  it('returns sanitized current and upcoming tokens without patient identifiers', async () => {
    const response = await request(app).get(`/api/public/display/${fixtures.clinic.slug}`);

    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body.clinic).toEqual({
      slug: fixtures.clinic.slug,
      displayName: fixtures.clinic.displayName,
      timezone: fixtures.clinic.timezone,
    });
    expect(response.body.day).toBe(clinicDateKey(fixtures.clinic.timezone));
    expect(new Date(response.body.serverTime).toString()).not.toBe('Invalid Date');

    expect(response.body.current).toHaveLength(1);
    expect(response.body.current[0]).toMatchObject({
      tokenNumber: 1,
      status: 'IN_CONSULTATION',
      priority: 'NORMAL',
      roomLabel: 'General Medicine',
      doctorLabel: 'Dr. Display Test',
    });
    expect(Object.keys(response.body.current[0]).sort()).toEqual(
      ['calledAt', 'doctorLabel', 'priority', 'roomLabel', 'startedAt', 'status', 'tokenNumber'].sort(),
    );

    expect(response.body.upcoming.map((entry) => entry.tokenNumber)).toEqual([3, 2, 4]);
    for (const entry of response.body.upcoming) {
      expect(Object.keys(entry).sort()).toEqual(['priority', 'status', 'tokenNumber']);
    }

    const serialized = JSON.stringify(response.body);
    expect(serialized).not.toContain(fixtures.patient.id);
    expect(serialized).not.toContain(fixtures.patient.fullName);
    expect(serialized).not.toContain(fixtures.patient.phone);
    expect(serialized).not.toMatch(/patient|fullName|phone|dateOfBirth|diagnosis/i);
  });

  it('returns real empty lists when no tokens exist for the clinic day', async () => {
    const response = await request(app).get(`/api/public/display/${fixtures.emptyClinic.slug}`);
    expect(response.status).toBe(200);
    expect(response.body.clinic.displayName).toBe('Display Empty Clinic');
    expect(response.body.current).toEqual([]);
    expect(response.body.upcoming).toEqual([]);
  });

  it('does not expose suspended or unknown clinics', async () => {
    const suspended = await request(app).get(`/api/public/display/${fixtures.suspended.slug}`);
    expect(suspended.status).toBe(404);
    expect(suspended.body.error.code).toBe('NOT_FOUND');

    const unknown = await request(app).get('/api/public/display/not-a-clinic');
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe('NOT_FOUND');
  });

  it('rejects malformed display addresses', async () => {
    const response = await request(app).get('/api/public/display/Not%20A%20Slug');
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rate limits repeated public display polls', async () => {
    resetRateLimitsForTests();
    const path = `/api/public/display/${fixtures.emptyClinic.slug}`;
    for (let attempt = 0; attempt < 120; attempt += 1) {
      const response = await request(app).get(path);
      expect(response.status).toBe(200);
    }
    const limited = await request(app).get(path);
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');
    resetRateLimitsForTests();
  });
});
