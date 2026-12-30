import crypto from 'node:crypto';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../server/app.js';
import { prisma } from '../../server/lib/prisma.js';
import { resetRateLimitsForTests } from '../../server/lib/rate-limit.js';
import { configureRealtimePublisherForTests } from '../../server/lib/realtime-publish.js';
import { APP_ORIGIN, signInAgent } from '../helpers/auth.js';
import { createConsultation, createPatient, resetDatabase } from '../helpers/db.js';
import { buildPhase5Fixtures, PASSWORD } from '../helpers/phase5.js';

const app = createApp();
const ORIGIN = { Origin: APP_ORIGIN };
const PDF_BYTES = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');

let fx;
let published;

function signIn(email) {
  return signInAgent(app, email, PASSWORD);
}

function capturePublishes() {
  published = [];
  configureRealtimePublisherForTests({
    fetchImpl: async (_url, init) => {
      published.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    },
    retryDelaysMs: [],
  });
}

function publishMessages() {
  return published.flatMap((body) => body.messages);
}

async function makePanelPatient(doctor = fx.doctorA1) {
  const patient = await createPatient({
    clinicId: fx.clinicA.id,
    createdById: fx.receptionA.user.id,
    patientCode: `LAB-${crypto.randomUUID().slice(0, 8)}`,
    fullName: 'Lab Synthetic Patient',
  });
  const consultation = await createConsultation({
    clinicId: fx.clinicA.id,
    patientId: patient.id,
    doctorId: doctor.profile.id,
    createdById: doctor.user.id,
  });
  return { patient, consultation };
}

async function createCatalogTest(agent, overrides = {}) {
  const suffix = crypto.randomUUID().slice(0, 6).toUpperCase();
  const response = await agent
    .post('/api/lab/tests')
    .set(ORIGIN)
    .send({
      name: `Complete Blood Count ${suffix}`,
      code: `CBC_${suffix}`,
      ...overrides,
    });
  return response;
}

async function createOrder(agent, { patient, consultation, items, ...rest }) {
  return agent
    .post('/api/lab/orders')
    .set(ORIGIN)
    .send({
      patientId: patient.id,
      consultationId: consultation?.id ?? null,
      priority: 'HIGH',
      notes: 'Private clinical note for lab order',
      items: items || [{ testName: 'Hemoglobin' }],
      ...rest,
    });
}

async function advanceStatus(agent, orderId, status, expectedVersion) {
  return agent
    .patch(`/api/lab/orders/${orderId}/status`)
    .set(ORIGIN)
    .send({ status, ...(expectedVersion !== undefined ? { expectedVersion } : {}) });
}

async function uploadReadyReport(agent, patient) {
  const init = await agent
    .post('/api/documents/uploads')
    .set(ORIGIN)
    .send({
      patientId: patient.id,
      kind: 'LAB_REPORT',
      title: 'Lab report scan',
      mimeType: 'application/pdf',
      sizeBytes: PDF_BYTES.length,
    });
  expect(init.status).toBe(201);
  const put = await request(app)
    .put(init.body.uploadUrl)
    .set(ORIGIN)
    .set('Content-Type', 'application/pdf')
    .send(PDF_BYTES);
  expect(put.status).toBe(200);
  const complete = await agent
    .post(`/api/documents/${init.body.documentId}/complete`)
    .set(ORIGIN)
    .send({});
  expect(complete.status).toBe(200);
  return complete.body.document;
}

describe('lab API', () => {
  beforeEach(async () => {
    await resetDatabase();
    fx = await buildPhase5Fixtures();
    resetRateLimitsForTests();
    capturePublishes();
  });

  afterEach(() => {
    capturePublishes();
  });

  it('manages the test catalog with admin/lab permissions and duplicate protection', async () => {
    const admin = await signIn(fx.adminA.email);
    const lab = await signIn(fx.labA.email);
    const doctor = await signIn(fx.doctorA1.email);
    const nurse = await signIn(fx.nurseA.email);
    const reception = await signIn(fx.receptionA.email);
    const adminB = await signIn(fx.adminB.email);

    const created = await createCatalogTest(lab, { code: 'cbc_01', name: 'Complete Blood Count' });
    expect(created.status).toBe(201);
    expect(created.body.test).toMatchObject({
      clinicId: fx.clinicA.id,
      name: 'Complete Blood Count',
      code: 'CBC_01',
      isActive: true,
    });

    const duplicate = await createCatalogTest(admin, { code: 'CBC_01' });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('LAB_TEST_DUPLICATE');

    const otherClinicSameCode = await createCatalogTest(adminB, { code: 'CBC_01' });
    expect(otherClinicSameCode.status).toBe(201);

    const forbiddenCreate = await createCatalogTest(doctor, { code: 'DR_01' });
    expect(forbiddenCreate.status).toBe(403);

    const updated = await admin
      .patch(`/api/lab/tests/${created.body.test.id}`)
      .set(ORIGIN)
      .send({ name: 'Complete Blood Count Updated', isActive: false });
    expect(updated.status).toBe(200);
    expect(updated.body.test).toMatchObject({
      name: 'Complete Blood Count Updated',
      isActive: false,
    });

    const secondTest = await createCatalogTest(admin, { code: 'ESR_01', name: 'ESR' });
    expect(secondTest.status).toBe(201);
    const duplicateUpdate = await admin
      .patch(`/api/lab/tests/${secondTest.body.test.id}`)
      .set(ORIGIN)
      .send({ code: 'CBC_01' });
    expect(duplicateUpdate.status).toBe(409);
    expect(duplicateUpdate.body.error.code).toBe('LAB_TEST_DUPLICATE');

    const activeOnly = await doctor.get('/api/lab/tests');
    expect(activeOnly.status).toBe(200);
    expect(activeOnly.body.tests.map((row) => row.code)).toEqual(['ESR_01']);

    const doctorInactive = await doctor.get('/api/lab/tests').query({ includeInactive: 'true' });
    expect(doctorInactive.status).toBe(403);

    const labInactive = await lab.get('/api/lab/tests').query({ includeInactive: 'true' });
    expect(labInactive.status).toBe(200);
    expect(labInactive.body.tests).toHaveLength(2);
    expect(labInactive.body.tests.map((row) => row.id)).toContain(created.body.test.id);

    const nurseCatalog = await nurse.get('/api/lab/tests');
    expect(nurseCatalog.status).toBe(200);
    const denied = await reception.get('/api/lab/tests');
    expect(denied.status).toBe(403);

    const missing = await admin
      .patch(`/api/lab/tests/${crypto.randomUUID()}`)
      .set(ORIGIN)
      .send({ name: 'Missing' });
    expect(missing.status).toBe(404);

    const audits = await prisma.auditLog.findMany({
      where: {
        clinicId: fx.clinicA.id,
        action: { in: ['lab.test_created', 'lab.test_updated'] },
      },
      orderBy: { createdAt: 'asc' },
    });
    expect(audits.map((row) => row.action)).toEqual([
      'lab.test_created',
      'lab.test_updated',
      'lab.test_created',
    ]);
  });

  it('creates orders for panel patients, filters by role, and emits safe created events', async () => {
    const doctorA1 = await signIn(fx.doctorA1.email);
    const doctorA2 = await signIn(fx.doctorA2.email);
    const admin = await signIn(fx.adminA.email);
    const nurse = await signIn(fx.nurseA.email);
    const lab = await signIn(fx.labA.email);
    const reception = await signIn(fx.receptionA.email);
    const { patient, consultation } = await makePanelPatient(fx.doctorA1);
    const outside = await makePanelPatient(fx.doctorA2);

    const test = await createCatalogTest(admin, { code: 'CBC_ORDER', name: 'Complete Blood Count' });
    expect(test.status).toBe(201);

    const deniedCreate = await nurse.post('/api/lab/orders').set(ORIGIN).send({
      patientId: patient.id,
      items: [{ testName: 'Nurse order' }],
    });
    expect(deniedCreate.status).toBe(403);

    const outsidePanel = await createOrder(doctorA1, {
      patient: outside.patient,
      consultation: outside.consultation,
    });
    expect(outsidePanel.status).toBe(404);

    const otherDoctorConsult = await createOrder(doctorA1, {
      patient: patient,
      consultation: outside.consultation,
    });
    expect(otherDoctorConsult.status).toBe(404);

    const mismatch = await createOrder(doctorA1, {
      patient: patient,
      consultation: null,
      consultationId: consultation.id,
      items: [{ testName: 'Hemoglobin' }],
    });
    expect(mismatch.status).toBe(201);

    const created = await createOrder(doctorA1, {
      patient,
      consultation,
      priority: 'EMERGENCY',
      items: [
        { labTestId: test.body.test.id },
        { testName: 'Peripheral Smear' },
      ],
    });
    expect(created.status).toBe(201);
    expect(created.body.labOrder).toMatchObject({
      patientId: patient.id,
      consultationId: consultation.id,
      orderedById: fx.doctorA1.user.id,
      priority: 'EMERGENCY',
      status: 'ORDERED',
      notes: 'Private clinical note for lab order',
      version: 1,
      patient: { id: patient.id, fullName: patient.fullName },
    });
    expect(created.body.labOrder.items).toHaveLength(2);
    expect(created.body.labOrder.items[0]).toMatchObject({
      labTestId: test.body.test.id,
      testName: 'Complete Blood Count',
      status: 'PENDING',
      resultSummary: null,
    });
    expect(created.body.labOrder.items[1]).toMatchObject({
      labTestId: null,
      testName: 'Peripheral Smear',
      status: 'PENDING',
    });

    const invalidItems = await createOrder(doctorA1, { patient, consultation, items: [] });
    expect(invalidItems.status).toBe(400);

    const unknownTest = await createOrder(doctorA1, {
      patient,
      consultation,
      items: [{ labTestId: crypto.randomUUID() }],
    });
    expect(unknownTest.status).toBe(422);
    expect(unknownTest.body.error.code).toBe('LAB_TEST_NOT_FOUND');

    const doctorList = await doctorA1.get('/api/lab/orders');
    expect(doctorList.status).toBe(200);
    expect(doctorList.body.labOrders).toHaveLength(2);

    const otherDoctorList = await doctorA2.get('/api/lab/orders');
    expect(otherDoctorList.status).toBe(200);
    expect(otherDoctorList.body.labOrders).toEqual([]);

    const otherDoctorDetail = await doctorA2.get(`/api/lab/orders/${created.body.labOrder.id}`);
    expect(otherDoctorDetail.status).toBe(404);

    const nurseList = await nurse.get('/api/lab/orders').query({ status: 'ORDERED', patientId: patient.id });
    expect(nurseList.status).toBe(200);
    expect(nurseList.body.labOrders).toHaveLength(2);
    expect(nurseList.body.labOrders.find((row) => row.id === created.body.labOrder.id).notes).toBe(
      'Private clinical note for lab order',
    );

    const adminList = await admin.get('/api/lab/orders').query({ patientId: patient.id });
    expect(adminList.status).toBe(200);
    const adminOrder = adminList.body.labOrders.find((row) => row.id === created.body.labOrder.id);
    expect(adminOrder.notes).toBeNull();
    expect(adminOrder.items[0]).not.toHaveProperty('resultSummary');
    expect(adminOrder.items[0]).not.toHaveProperty('resultValue');

    const labList = await lab.get('/api/lab/orders');
    expect(labList.status).toBe(200);
    expect(labList.body.labOrders).toHaveLength(2);

    const deniedList = await reception.get('/api/lab/orders');
    expect(deniedList.status).toBe(403);

    const messages = publishMessages().filter((message) => message.event === 'lab.order.created');
    const createdMessages = messages.filter(
      (message) => message.payload.entity.id === created.body.labOrder.id,
    );
    expect(createdMessages.length).toBeGreaterThanOrEqual(2);
    for (const message of createdMessages) {
      expect(message.payload.data).toEqual({ priority: 'EMERGENCY', status: 'ORDERED' });
      expect(message.payload.entity.type).toBe('lab_order');
      expect(JSON.stringify(message)).not.toContain('Private clinical note');
      expect(JSON.stringify(message)).not.toContain('Peripheral Smear');
    }
  });

  it('enforces status transitions, version checks, results, report attachment, and audit/events', async () => {
    const doctor = await signIn(fx.doctorA1.email);
    const nurse = await signIn(fx.nurseA.email);
    const lab = await signIn(fx.labA.email);
    const admin = await signIn(fx.adminA.email);
    const adminB = await signIn(fx.adminB.email);
    const { patient, consultation } = await makePanelPatient(fx.doctorA1);

    const created = await createOrder(doctor, { patient, consultation });
    expect(created.status).toBe(201);
    const order = created.body.labOrder;
    const itemId = order.items[0].id;

    const skipped = await advanceStatus(lab, order.id, 'PROCESSING');
    expect(skipped.status).toBe(409);
    expect(skipped.body.error.code).toBe('INVALID_STATUS_TRANSITION');

    const stale = await advanceStatus(lab, order.id, 'SAMPLE_COLLECTED', 99);
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');

    const noAdminStatus = await advanceStatus(admin, order.id, 'CANCELLED');
    expect(noAdminStatus.status).toBe(403);

    const otherClinicAdminStatus = await advanceStatus(adminB, order.id, 'CANCELLED');
    expect(otherClinicAdminStatus.status).toBe(403);

    const collected = await advanceStatus(lab, order.id, 'SAMPLE_COLLECTED', 1);
    expect(collected.status).toBe(200);
    expect(collected.body.labOrder).toMatchObject({ status: 'SAMPLE_COLLECTED', version: 2 });

    const cancelLate = await advanceStatus(lab, order.id, 'CANCELLED');
    expect(cancelLate.status).toBe(409);

    const processing = await advanceStatus(nurse, order.id, 'PROCESSING', 2);
    expect(processing.status).toBe(200);
    expect(processing.body.labOrder.version).toBe(3);

    const earlyReady = await advanceStatus(lab, order.id, 'RESULT_READY', 3);
    expect(earlyReady.status).toBe(409);
    expect(earlyReady.body.error.code).toBe('LAB_RESULTS_INCOMPLETE');

    const emptyResult = await lab
      .post(`/api/lab/orders/${order.id}/items/${itemId}/result`)
      .set(ORIGIN)
      .send({});
    expect(emptyResult.status).toBe(400);

    const wrongStatusResult = await lab
      .post(`/api/lab/orders/${created.body.labOrder.id}/items/${crypto.randomUUID()}/result`)
      .set(ORIGIN)
      .send({ resultValue: '14' });
    expect(wrongStatusResult.status).toBe(404);

    const report = await uploadReadyReport(lab, patient);
    const otherPatient = await createPatient({
      clinicId: fx.clinicA.id,
      createdById: fx.receptionA.user.id,
      patientCode: `LAB-OTHER-${crypto.randomUUID().slice(0, 6)}`,
      fullName: 'Other Lab Patient',
    });
    const otherPatientReport = await uploadReadyReport(lab, otherPatient);

    const mismatchedReport = await lab
      .post(`/api/lab/orders/${order.id}/items/${itemId}/result`)
      .set(ORIGIN)
      .send({ resultValue: '14.2', resultUnit: 'g/dL', reportDocumentId: otherPatientReport.id });
    expect(mismatchedReport.status).toBe(422);
    expect(mismatchedReport.body.error.code).toBe('LAB_REPORT_NOT_FOUND');

    const saved = await lab
      .post(`/api/lab/orders/${order.id}/items/${itemId}/result`)
      .set(ORIGIN)
      .send({
        resultSummary: 'Within reference range',
        resultValue: '14.2',
        resultUnit: 'g/dL',
        reportDocumentId: report.id,
      });
    expect(saved.status).toBe(200);
    expect(saved.body.labOrder.items[0]).toMatchObject({
      id: itemId,
      status: 'COMPLETED',
      resultSummary: 'Within reference range',
      resultValue: '14.2',
      resultUnit: 'g/dL',
    });

    const duplicateResult = await lab
      .post(`/api/lab/orders/${order.id}/items/${itemId}/result`)
      .set(ORIGIN)
      .send({ resultValue: '99' });
    expect(duplicateResult.status).toBe(409);
    expect(duplicateResult.body.error.code).toBe('LAB_ITEM_ALREADY_COMPLETED');

    const linkedReport = await prisma.document.findUnique({ where: { id: report.id } });
    expect(linkedReport.labOrderId).toBe(order.id);

    const resultEvents = publishMessages().filter(
      (message) => message.event === 'lab.order.updated' && message.payload.entity.id === order.id,
    );
    // The result save itself broadcasts nothing; only statuses do.
    expect(resultEvents).toHaveLength(2);

    const ready = await advanceStatus(lab, order.id, 'RESULT_READY', 3);
    expect(ready.status).toBe(200);
    expect(ready.body.labOrder).toMatchObject({
      status: 'RESULT_READY',
      version: 4,
    });
    expect(ready.body.labOrder.completedAt).toBeTruthy();

    const events = publishMessages().filter(
      (message) => message.event === 'lab.order.updated' && message.payload.entity.id === order.id,
    );
    expect(events).toHaveLength(3);
    for (const message of events) {
      expect(Object.keys(message.payload.data).sort()).toEqual(['priority', 'status']);
      expect(JSON.stringify(message)).not.toContain('Within reference range');
      expect(JSON.stringify(message)).not.toContain('Hemoglobin');
      expect(JSON.stringify(message)).not.toContain('Lab report scan');
    }

    const audits = await prisma.auditLog.findMany({
      where: { clinicId: fx.clinicA.id, entityId: order.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(audits.map((row) => row.action)).toEqual([
      'lab.order_created',
      'lab.order_status_changed',
      'lab.order_status_changed',
      'lab.order_status_changed',
    ]);
    expect(
      audits.every((row) => !JSON.stringify(row.metadata ?? {}).includes('Hemoglobin')),
    ).toBe(true);

    const cancelCreated = await createOrder(doctor, {
      patient,
      consultation,
      items: [{ testName: 'Cancelled test' }],
    });
    expect(cancelCreated.status).toBe(201);
    const cancelled = await advanceStatus(
      lab,
      cancelCreated.body.labOrder.id,
      'CANCELLED',
      1,
    );
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.labOrder).toMatchObject({ status: 'CANCELLED', version: 2 });
    expect(cancelled.body.labOrder.items[0].status).toBe('CANCELLED');

    const cancelAgain = await advanceStatus(lab, cancelCreated.body.labOrder.id, 'CANCELLED', 2);
    expect(cancelAgain.status).toBe(409);
  });
});
