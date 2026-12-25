import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../server/app.js';
import { prisma } from '../../server/lib/prisma.js';
import { resetRateLimitsForTests } from '../../server/lib/rate-limit.js';
import { configureRealtimePublisherForTests } from '../../server/lib/realtime-publish.js';
import { APP_ORIGIN, signInAgent } from '../helpers/auth.js';
import {
  createAppointment,
  createConsultation,
  resetDatabase,
} from '../helpers/db.js';
import { buildPhase5Fixtures, PASSWORD } from '../helpers/phase5.js';

const app = createApp();

let fx;

function signIn(email) {
  return signInAgent(app, email, PASSWORD);
}

async function createPatientVia(agent, overrides = {}, headers = {}) {
  return agent.post('/api/patients').set('Origin', APP_ORIGIN).set({ Origin: APP_ORIGIN, ...headers }).send({
    fullName: 'Sita Gurung',
    phone: '9801234567',
    dateOfBirth: '1992-04-18',
    gender: 'FEMALE',
    address: 'Lakeside, Pokhara',
    ...overrides,
  });
}

describe('patients module', () => {
  beforeEach(async () => {
    await resetDatabase();
    fx = await buildPhase5Fixtures();
    resetRateLimitsForTests();
  });

  afterEach(() => {
    configureRealtimePublisherForTests({
      fetchImpl: async () => new Response('{}', { status: 200 }),
      retryDelaysMs: [],
    });
  });

  it('creates patients with atomic per-clinic codes, searches, and paginates', async () => {
    const reception = await signIn(fx.receptionA.email);
    const admin = await signIn(fx.adminA.email);
    const adminB = await signIn(fx.adminB.email);

    const first = await createPatientVia(reception);
    expect(first.status).toBe(201);
    expect(first.body.patient).toMatchObject({
      clinicId: fx.clinicA.id,
      patientCode: 'CLN-000001',
      fullName: 'Sita Gurung',
      phone: '9801234567',
      dateOfBirth: '1992-04-18',
      gender: 'FEMALE',
      version: 1,
    });
    expect(first.body.patient).not.toHaveProperty('allergiesSummary');

    const second = await createPatientVia(reception, {
      fullName: 'Ram Bahadur Thapa',
      phone: '9812345678',
      allergiesSummary: null,
    });
    expect(second.status).toBe(201);
    expect(second.body.patient.patientCode).toBe('CLN-000002');

    const receptionCreateAllergy = await createPatientVia(reception, {
      fullName: 'Reception Allergy Attempt',
      phone: '9809999999',
      allergiesSummary: 'Penicillin',
    });
    expect(receptionCreateAllergy.status).toBe(403);
    expect(receptionCreateAllergy.body.error.code).toBe('FORBIDDEN');

    const otherClinic = await createPatientVia(adminB, {
      fullName: 'Clinic B Patient',
      phone: '9856789012',
    });
    expect(otherClinic.status).toBe(201);
    expect(otherClinic.body.patient.patientCode).toBe('CLN-000001');

    const byName = await admin.get('/api/patients').query({ query: 'sita' });
    expect(byName.status).toBe(200);
    expect(byName.body.patients.map((row) => row.id)).toEqual([first.body.patient.id]);
    expect(byName.body.patients[0].patientCode).toBe('CLN-000001');

    const byPhone = await admin.get('/api/patients').query({ query: '9812' });
    expect(byPhone.body.patients.map((row) => row.id)).toEqual([second.body.patient.id]);

    const byCode = await admin.get('/api/patients').query({ query: 'cln-000002' });
    expect(byCode.body.patients.map((row) => row.id)).toEqual([second.body.patient.id]);

    const page1 = await admin.get('/api/patients').query({ limit: 1 });
    expect(page1.status).toBe(200);
    expect(page1.body.patients).toHaveLength(1);
    expect(page1.body.pageInfo.nextCursor).toBeTruthy();
    const cursor = page1.body.pageInfo.nextCursor;
    const page2 = await admin.get('/api/patients').query({ limit: 1, cursor });
    expect(page2.status).toBe(200);
    expect(page2.body.patients).toHaveLength(1);
    expect(page2.body.patients[0].id).not.toBe(page1.body.patients[0].id);
    expect(page2.body.pageInfo.nextCursor).toBeNull();

    const badCursor = await admin.get('/api/patients').query({ cursor: 'not-a-cursor' });
    expect(badCursor.status).toBe(400);
    expect(badCursor.body.error.code).toBe('VALIDATION_ERROR');

    const parallel = await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        createPatientVia(admin, {
          fullName: `Concurrent Patient ${index + 1}`,
          phone: `98410000${index + 1}`,
          allergiesSummary: null,
        }),
      ),
    );
    for (const response of parallel) {
      expect(response.status).toBe(201);
    }
    const codes = parallel.map((response) => response.body.patient.patientCode);
    expect(new Set(codes).size).toBe(6);
    expect([...codes].sort()).toEqual([
      'CLN-000003',
      'CLN-000004',
      'CLN-000005',
      'CLN-000006',
      'CLN-000007',
      'CLN-000008',
    ]);

    const listB = await adminB.get('/api/patients');
    expect(listB.body.patients).toHaveLength(1);
    expect(listB.body.patients[0].fullName).toBe('Clinic B Patient');
  });

  it('handles Idempotency-Key replay, mismatch, and validation for patient creation', async () => {
    const admin = await signIn(fx.adminA.email);
    const headers = { 'Idempotency-Key': 'patient-create-0001' };
    const body = {
      fullName: 'Idempotent Patient',
      phone: '9805555555',
      allergiesSummary: 'Dust',
    };

    const first = await admin.post('/api/patients').set('Origin', APP_ORIGIN).set({ Origin: APP_ORIGIN, ...headers }).send(body);
    expect(first.status).toBe(201);
    expect(first.headers['idempotent-replayed']).toBeUndefined();

    const retry = await admin.post('/api/patients').set('Origin', APP_ORIGIN).set({ Origin: APP_ORIGIN, ...headers }).send(body);
    expect(retry.status).toBe(201);
    expect(retry.headers['idempotent-replayed']).toBe('true');
    expect(retry.body.patient.id).toBe(first.body.patient.id);

    const count = await prisma.patientProfile.count({
      where: { clinicId: fx.clinicA.id, fullName: 'Idempotent Patient' },
    });
    expect(count).toBe(1);

    const auditCount = await prisma.auditLog.count({
      where: { clinicId: fx.clinicA.id, action: 'patient.created' },
    });
    expect(auditCount).toBe(1);

    const mismatch = await admin
      .post('/api/patients').set('Origin', APP_ORIGIN)
      .set(headers)
      .send({ ...body, phone: '9805555556' });
    expect(mismatch.status).toBe(409);
    expect(mismatch.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');

    const badKey = await admin
      .post('/api/patients').set('Origin', APP_ORIGIN)
      .set({ 'Idempotency-Key': 'short' })
      .send({ ...body, phone: '9805555557' });
    expect(badKey.status).toBe(400);
    expect(badKey.body.error.code).toBe('VALIDATION_ERROR');
    expect(badKey.body.error.details[0].field).toBe('Idempotency-Key');
  });

  it('enforces validation, version conflicts, and role permissions on update', async () => {
    const admin = await signIn(fx.adminA.email);
    const reception = await signIn(fx.receptionA.email);
    const lab = await signIn(fx.labA.email);
    const created = await createPatientVia(admin, {
      fullName: 'Update Me',
      dateOfBirth: '1980-01-01',
      allergiesSummary: 'Penicillin',
    });
    const patientId = created.body.patient.id;

    const empty = await admin.patch(`/api/patients/${patientId}`).set('Origin', APP_ORIGIN).send({});
    expect(empty.status).toBe(400);

    const unknown = await admin
      .patch(`/api/patients/${patientId}`).set('Origin', APP_ORIGIN)
      .send({ fullName: 'Update Me', linkedUserId: fx.adminA.user.id });
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.code).toBe('VALIDATION_ERROR');

    const futureDob = await admin
      .patch(`/api/patients/${patientId}`).set('Origin', APP_ORIGIN)
      .send({ dateOfBirth: '2999-01-01' });
    expect(futureDob.status).toBe(400);
    expect(futureDob.body.error.details[0].field).toBe('dateOfBirth');

    const invalidPhone = await admin
      .patch(`/api/patients/${patientId}`).set('Origin', APP_ORIGIN)
      .send({ phone: 'abc' });
    expect(invalidPhone.status).toBe(400);

    const updated = await admin
      .patch(`/api/patients/${patientId}`).set('Origin', APP_ORIGIN)
      .send({ fullName: 'Updated Name', expectedVersion: 1 });
    expect(updated.status).toBe(200);
    expect(updated.body.patient).toMatchObject({
      fullName: 'Updated Name',
      version: 2,
      allergiesSummary: 'Penicillin',
    });

    const stale = await admin
      .patch(`/api/patients/${patientId}`).set('Origin', APP_ORIGIN)
      .send({ fullName: 'Stale Write', expectedVersion: 1 });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');

    const receptionAllergies = await reception
      .patch(`/api/patients/${patientId}`).set('Origin', APP_ORIGIN)
      .send({ allergiesSummary: 'Latex' });
    expect(receptionAllergies.status).toBe(403);
    expect(receptionAllergies.body.error.code).toBe('FORBIDDEN');

    const receptionPhone = await reception
      .patch(`/api/patients/${patientId}`).set('Origin', APP_ORIGIN)
      .send({ phone: '9800000001' });
    expect(receptionPhone.status).toBe(200);
    expect(receptionPhone.body.patient).not.toHaveProperty('allergiesSummary');
    expect(receptionPhone.body.patient.version).toBe(3);

    const labPatch = await lab
      .patch(`/api/patients/${patientId}`).set('Origin', APP_ORIGIN)
      .send({ fullName: 'Lab Edit' });
    expect(labPatch.status).toBe(403);

    const missing = await admin
      .patch('/api/patients/00000000-0000-4000-8000-000000000000').set('Origin', APP_ORIGIN)
      .send({ fullName: 'Nobody' });
    expect(missing.status).toBe(404);

    const badId = await admin.patch('/api/patients/not-a-uuid').set('Origin', APP_ORIGIN).send({ fullName: 'Nobody' });
    expect(badId.status).toBe(400);

    const auditRows = await prisma.auditLog.findMany({
      where: { clinicId: fx.clinicA.id, action: 'patient.updated' },
      orderBy: { createdAt: 'asc' },
    });
    expect(auditRows).toHaveLength(2);
    expect(auditRows[0].metadata).toEqual({ changedFields: ['fullName'] });
    expect(auditRows[1].metadata).toEqual({ changedFields: ['phone'] });
  });

  it('shapes detail and timeline by role, doctor panel, and clinic', async () => {
    const admin = await signIn(fx.adminA.email);
    const reception = await signIn(fx.receptionA.email);
    const nurse = await signIn(fx.nurseA.email);
    const doctor1 = await signIn(fx.doctorA1.email);
    const doctor2 = await signIn(fx.doctorA2.email);
    const lab = await signIn(fx.labA.email);
    const adminB = await signIn(fx.adminB.email);

    const created = await createPatientVia(admin, {
      fullName: 'Clinical Patient',
      allergiesSummary: 'Penicillin',
    });
    const patientId = created.body.patient.id;
    const panelCreated = await createPatientVia(admin, { fullName: 'Other Doctor Patient' });
    const otherPatientId = panelCreated.body.patient.id;

    const appointment = await createAppointment({
      clinicId: fx.clinicA.id,
      patientId,
      doctorId: fx.doctorA1.profile.id,
      createdById: fx.adminA.user.id,
      scheduledStart: new Date(`${fx.futureDateKey}T03:15:00.000Z`),
      scheduledEnd: new Date(`${fx.futureDateKey}T03:30:00.000Z`),
    });
    await createAppointment({
      clinicId: fx.clinicA.id,
      patientId: otherPatientId,
      doctorId: fx.doctorA2.profile.id,
      createdById: fx.adminA.user.id,
      scheduledStart: new Date(`${fx.futureDateKey}T03:45:00.000Z`),
      scheduledEnd: new Date(`${fx.futureDateKey}T04:00:00.000Z`),
    });
    await createConsultation({
      clinicId: fx.clinicA.id,
      patientId,
      doctorId: fx.doctorA1.profile.id,
      appointmentId: appointment.id,
      createdById: fx.doctorA1.user.id,
      status: 'COMPLETED',
    });

    const consultation = await prisma.consultation.findFirst({ where: { patientId } });
    await prisma.document.create({
      data: {
        clinicId: fx.clinicA.id,
        patientId,
        uploadedById: fx.adminA.user.id,
        kind: 'CONSENT',
        status: 'READY',
        storageKey: 'private/secret-storage-key-123',
        mimeType: 'application/pdf',
        sizeBytes: BigInt(2048),
        title: 'Consent form',
      },
    });
    const labOrder = await prisma.labOrder.create({
      data: {
        clinicId: fx.clinicA.id,
        patientId,
        consultationId: consultation.id,
        orderedById: fx.doctorA1.user.id,
        status: 'RESULT_READY',
        items: {
          create: {
            clinicId: fx.clinicA.id,
            testName: 'Complete Blood Count',
            status: 'COMPLETED',
            resultSummary: 'Normal',
            resultValue: '13.4',
            resultUnit: 'g/dL',
          },
        },
      },
    });
    expect(labOrder.id).toBeTruthy();

    const receptionDetail = await reception.get(`/api/patients/${patientId}`);
    expect(receptionDetail.status).toBe(200);
    expect(receptionDetail.body.patient).not.toHaveProperty('allergiesSummary');
    expect(receptionDetail.body.patient).not.toHaveProperty('consultations');
    expect(receptionDetail.body.summary.appointmentsCount).toBe(1);
    expect(receptionDetail.body.recentVisits.appointments[0]).toMatchObject({
      doctorId: fx.doctorA1.profile.id,
      doctorName: 'Dr Aayush Sharma',
      status: 'SCHEDULED',
    });

    const receptionTimeline = await reception.get(`/api/patients/${patientId}/timeline`);
    expect(receptionTimeline.status).toBe(403);

    const labList = await lab.get('/api/patients');
    expect(labList.status).toBe(403);
    const labDetail = await lab.get(`/api/patients/${patientId}`);
    expect(labDetail.status).toBe(403);

    const nurseDetail = await nurse.get(`/api/patients/${patientId}`);
    expect(nurseDetail.status).toBe(200);
    expect(nurseDetail.body.patient.allergiesSummary).toBe('Penicillin');

    const nurseTimeline = await nurse.get(`/api/patients/${patientId}/timeline`);
    expect(nurseTimeline.status).toBe(200);
    expect(nurseTimeline.body.timeline).toHaveProperty('consultations');
    expect(nurseTimeline.body.timeline.consultations).toHaveLength(1);
    expect(nurseTimeline.body.timeline.labOrders[0].items[0]).toMatchObject({
      testName: 'Complete Blood Count',
      resultValue: '13.4',
    });
    expect(nurseTimeline.body.timeline.documents[0]).toMatchObject({
      kind: 'CONSENT',
      title: 'Consent form',
      sizeBytes: 2048,
      status: 'READY',
    });
    expect(JSON.stringify(nurseTimeline.body)).not.toContain('private/secret-storage-key-123');

    const adminTimeline = await admin.get(`/api/patients/${patientId}/timeline`);
    expect(adminTimeline.status).toBe(200);
    expect(adminTimeline.body.timeline).not.toHaveProperty('consultations');
    expect(adminTimeline.body.timeline.labOrders[0].items[0]).not.toHaveProperty('resultValue');
    expect(adminTimeline.body.timeline.labOrders[0].items[0]).not.toHaveProperty('resultSummary');
    expect(JSON.stringify(adminTimeline.body)).not.toContain('secret-storage-key');
    expect(adminTimeline.body.timeline.appointments[0]).not.toHaveProperty('reason');

    const doctorList = await doctor1.get('/api/patients');
    expect(doctorList.status).toBe(200);
    expect(doctorList.body.patients.map((row) => row.id)).toEqual([patientId]);

    const doctorPanelDetail = await doctor1.get(`/api/patients/${patientId}`);
    expect(doctorPanelDetail.status).toBe(200);
    expect(doctorPanelDetail.body.patient.allergiesSummary).toBe('Penicillin');

    const outsidePanel = await doctor1.get(`/api/patients/${otherPatientId}`);
    expect(outsidePanel.status).toBe(404);
    const outsideTimeline = await doctor1.get(`/api/patients/${otherPatientId}/timeline`);
    expect(outsideTimeline.status).toBe(404);

    const doctorTimeline = await doctor1.get(`/api/patients/${patientId}/timeline`);
    expect(doctorTimeline.status).toBe(200);
    expect(doctorTimeline.body.timeline.appointments).toHaveLength(1);
    expect(doctorTimeline.body.timeline.consultations).toHaveLength(1);

    const doctorEdit = await doctor1
      .patch(`/api/patients/${patientId}`).set('Origin', APP_ORIGIN)
      .send({ fullName: 'Doctor Cannot Rename' });
    expect(doctorEdit.status).toBe(403);

    const doctorAllergies = await doctor1
      .patch(`/api/patients/${patientId}`).set('Origin', APP_ORIGIN)
      .send({ allergiesSummary: 'Penicillin, Sulfa' });
    expect(doctorAllergies.status).toBe(200);
    expect(doctorAllergies.body.patient.allergiesSummary).toBe('Penicillin, Sulfa');

    const doctorOutsideEdit = await doctor2
      .patch(`/api/patients/${patientId}`).set('Origin', APP_ORIGIN)
      .send({ allergiesSummary: 'Should not apply' });
    expect(doctorOutsideEdit.status).toBe(404);

    const crossClinicDetail = await adminB.get(`/api/patients/${patientId}`);
    expect(crossClinicDetail.status).toBe(404);
    const crossClinicTimeline = await adminB.get(`/api/patients/${patientId}/timeline`);
    expect(crossClinicTimeline.status).toBe(404);
    const crossClinicPatch = await adminB
      .patch(`/api/patients/${patientId}`).set('Origin', APP_ORIGIN)
      .send({ fullName: 'Cross Clinic Write' });
    expect(crossClinicPatch.status).toBe(404);
    const otherClinicList = await adminB.get('/api/patients');
    expect(otherClinicList.body.patients).toEqual([]);

    const missing = await admin.get('/api/patients/00000000-0000-4000-8000-000000000000');
    expect(missing.status).toBe(404);
  });
});
