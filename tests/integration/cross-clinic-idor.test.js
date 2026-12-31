import crypto from 'node:crypto';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../server/app.js';
import { prisma } from '../../server/lib/prisma.js';
import { resetRateLimitsForTests } from '../../server/lib/rate-limit.js';
import { configureRealtimePublisherForTests } from '../../server/lib/realtime-publish.js';
import { APP_ORIGIN, signInAgent } from '../helpers/auth.js';
import {
  addMembership,
  createAppointment,
  createClinic,
  createConsultation,
  createInvitation,
  createPatient,
  createQueueEntry,
  createUser,
  resetDatabase,
  setActiveClinic,
} from '../helpers/db.js';
import { buildPhase5Fixtures, PASSWORD } from '../helpers/phase5.js';

const app = createApp();
const ORIGIN = { Origin: APP_ORIGIN };
const PDF_BYTES = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');

let fx;

function signIn(email) {
  return signInAgent(app, email, PASSWORD);
}

function stubRealtime() {
  configureRealtimePublisherForTests({
    fetchImpl: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
    retryDelaysMs: [],
  });
}

async function uploadReady(agent, patient, title) {
  const init = await agent
    .post('/api/documents/uploads')
    .set(ORIGIN)
    .send({
      patientId: patient.id,
      kind: 'OTHER',
      title,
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

function expectNoLeak(body, forbidden) {
  const text = JSON.stringify(body);
  for (const value of forbidden) {
    expect(text, `response leaked ${value}`).not.toContain(value);
  }
}

describe('consolidated cross-clinic IDOR and suspension matrix', () => {
  let clinicS;
  let adminS;
  let patientB;
  let patientS;
  let appointmentB;
  let queueB;
  let consultationB;
  let labOrderB;
  let documentB;
  let shareB;
  let invitationB;
  let adminSUser;
  let suspendedMemberUser;
  let superAdminUser;
  let suspendedMemberMembership;

  beforeEach(async () => {
    await resetDatabase();
    fx = await buildPhase5Fixtures();
    resetRateLimitsForTests();
    stubRealtime();

    clinicS = await createClinic({
      slug: 'idor-suspended-clinic',
      name: 'IDOR Suspended Clinic',
      status: 'SUSPENDED',
    });
    adminSUser = await createUser({ email: 'idor-admin-s@test.opdflow.local' });
    await addMembership({
      userId: adminSUser.id,
      clinicId: clinicS.id,
      role: 'CLINIC_ADMIN',
      isPrimary: true,
    });
    await setActiveClinic(adminSUser.id, clinicS.id);
    adminS = adminSUser;

    suspendedMemberUser = await createUser({ email: 'idor-suspended-member@test.opdflow.local' });
    suspendedMemberMembership = await addMembership({
      userId: suspendedMemberUser.id,
      clinicId: fx.clinicA.id,
      role: 'NURSE',
      status: 'SUSPENDED',
      suspendedAt: new Date(),
    });
    await setActiveClinic(suspendedMemberUser.id, fx.clinicA.id);

    superAdminUser = await createUser({
      email: 'idor-platform-admin@test.opdflow.local',
      platformRole: 'SUPER_ADMIN',
    });

    // Clinic B owns a full slice of records across every clinical module.
    patientB = await createPatient({
      clinicId: fx.clinicB.id,
      createdById: fx.receptionB.user.id,
      patientCode: 'IDOR-B-001',
      fullName: 'Clinic B Secret Patient',
      phone: '9809990001',
    });
    const consultationBRow = await createConsultation({
      clinicId: fx.clinicB.id,
      patientId: patientB.id,
      doctorId: fx.doctorB1.profile.id,
      createdById: fx.doctorB1.user.id,
    });
    consultationB = consultationBRow;
    appointmentB = await createAppointment({
      clinicId: fx.clinicB.id,
      patientId: patientB.id,
      doctorId: fx.doctorB1.profile.id,
      createdById: fx.receptionB.user.id,
      scheduledStart: new Date(Date.now() + 2 * 60 * 60 * 1000),
      scheduledEnd: new Date(Date.now() + 135 * 60 * 1000),
    });
    queueB = await createQueueEntry({
      clinicId: fx.clinicB.id,
      patientId: patientB.id,
      createdById: fx.receptionB.user.id,
      tokenNumber: 41,
      status: 'WAITING',
    });

    const doctorB = await signIn(fx.doctorB1.email);
    const orderB = await doctorB
      .post('/api/lab/orders')
      .set(ORIGIN)
      .send({
        patientId: patientB.id,
        consultationId: consultationB.id,
        priority: 'HIGH',
        notes: 'Clinic B private lab note',
        items: [{ testName: 'Clinic B Hemoglobin' }],
      });
    expect(orderB.status).toBe(201);
    labOrderB = orderB.body.labOrder;

    const adminB = await signIn(fx.adminB.email);
    documentB = await uploadReady(adminB, patientB, 'Clinic B secret document');
    const shareResponse = await adminB
      .post(`/api/documents/${documentB.id}/shares`)
      .set(ORIGIN)
      .send({ expiresInHours: 4 });
    expect(shareResponse.status).toBe(201);
    shareB = shareResponse.body.share;

    invitationB = await createInvitation({
      clinicId: fx.clinicB.id,
      invitedById: fx.adminB.user.id,
      email: 'clinic-b-invitee@test.opdflow.local',
      role: 'NURSE',
      token: crypto.randomBytes(24).toString('base64url'),
    });

    // Suspended clinic S has its own patient/queue data; active membership
    // still cannot read or mutate it while the clinic is suspended.
    patientS = await createPatient({
      clinicId: clinicS.id,
      createdById: adminS.id,
      patientCode: 'IDOR-S-001',
      fullName: 'Suspended Clinic Patient',
    });
    await createQueueEntry({
      clinicId: clinicS.id,
      patientId: patientS.id,
      createdById: adminS.id,
      tokenNumber: 7,
      status: 'WAITING',
    });
  });

  afterEach(() => {
    stubRealtime();
  });

  it('denies clinic A admins and doctors every clinic B resource by id without leaks', async () => {
    const adminA = await signIn(fx.adminA.email);
    const doctorA1 = await signIn(fx.doctorA1.email);
    const forbidden = [
      patientB.id,
      patientB.patientCode,
      patientB.fullName,
      patientB.phone,
      appointmentB.id,
      queueB.id,
      consultationB.id,
      labOrderB.id,
      documentB.id,
      shareB.id,
      invitationB.id,
      fx.clinicB.id,
      'Clinic B secret document',
      'Clinic B private lab note',
    ];

    // Lists in clinic A never include clinic B rows.
    const patientList = await adminA.get('/api/patients');
    expect(patientList.status).toBe(200);
    expectNoLeak(patientList.body, [patientB.id, patientB.patientCode, patientB.fullName]);

    const appointmentList = await adminA.get('/api/appointments').query({ limit: 100 });
    expect(appointmentList.status).toBe(200);
    expectNoLeak(appointmentList.body, [appointmentB.id, patientB.id]);

    const queueList = await adminA.get('/api/queue');
    expect(queueList.status).toBe(200);
    expectNoLeak(queueList.body, [queueB.id, patientB.id]);

    const consultationList = await doctorA1.get('/api/consultations');
    expect(consultationList.status).toBe(200);
    expectNoLeak(consultationList.body, [consultationB.id, patientB.id]);

    const labList = await adminA.get('/api/lab/orders');
    expect(labList.status).toBe(200);
    expectNoLeak(labList.body, [labOrderB.id, patientB.id, 'Clinic B private lab note']);

    const documentList = await adminA.get('/api/documents');
    expect(documentList.status).toBe(200);
    expectNoLeak(documentList.body, [documentB.id, patientB.id, 'Clinic B secret document']);

    const staffList = await adminA.get('/api/staff');
    expect(staffList.status).toBe(200);
    expectNoLeak(staffList.body, [fx.adminB.membership.id, fx.receptionB.membership.id, 'p5-admin-b@test.opdflow.local']);

    const auditList = await adminA.get('/api/clinic/audit').query({ limit: 100 });
    expect(auditList.status).toBe(200);
    expectNoLeak(auditList.body, [fx.clinicB.id, labOrderB.id, documentB.id, patientB.id]);

    // Direct reads against clinic B ids fail without returning row data.
    const crossReads = [
      adminA.get(`/api/patients/${patientB.id}`),
      adminA.get(`/api/patients/${patientB.id}/timeline`),
      adminA.get(`/api/appointments/${appointmentB.id}`),
      adminA.get(`/api/queue/entries/${queueB.id}`),
      doctorA1.get(`/api/consultations/${consultationB.id}`),
      doctorA1.get(`/api/consultations/${consultationB.id}/prescription`),
      adminA.get(`/api/lab/orders/${labOrderB.id}`),
      adminA.get(`/api/documents/${documentB.id}`),
      adminA.get(`/api/documents/${documentB.id}/download-url`),
      adminA.get(`/api/documents/${documentB.id}/shares`),
    ];
    for (const response of await Promise.all(crossReads)) {
      expect([403, 404]).toContain(response.status);
      expectNoLeak(response.body, forbidden);
    }

    // Cross-clinic mutations fail before touching the row.
    const crossMutations = [
      adminA.patch(`/api/patients/${patientB.id}`).set(ORIGIN).send({ fullName: 'Tampered Name' }),
      adminA.patch(`/api/appointments/${appointmentB.id}`).set(ORIGIN).send({ reason: 'Tampered' }),
      adminA.post(`/api/appointments/${appointmentB.id}/cancel`).set(ORIGIN).send({ cancelReason: 'Tampered' }),
      adminA.post(`/api/appointments/${appointmentB.id}/check-in`).set(ORIGIN).send({}),
      adminA.post(`/api/queue/entries/${queueB.id}/cancel`).set(ORIGIN).send({ cancelReason: 'Tampered' }),
      adminA.patch(`/api/queue/entries/${queueB.id}/priority`).set(ORIGIN).send({ priority: 'HIGH', reason: 'Tampered' }),
      adminA.post(`/api/queue/entries/${queueB.id}/call`).set(ORIGIN).send({}),
      doctorA1.patch(`/api/consultations/${consultationB.id}`).set(ORIGIN).send({ diagnosis: 'Tampered' }),
      doctorA1.post(`/api/consultations/${consultationB.id}/complete`).set(ORIGIN).send({ diagnosis: 'Tampered' }),
      doctorA1
        .put(`/api/consultations/${consultationB.id}/prescription`)
        .set(ORIGIN)
        .send({ items: [{ medicationName: 'Tampered', dose: '1', route: 'PO', frequency: 'OD', duration: '1d' }] }),
      doctorA1
        .post(`/api/consultations/${consultationB.id}/lab-orders`)
        .set(ORIGIN)
        .send({ items: [{ testName: 'Tampered' }] }),
      adminA.patch(`/api/lab/orders/${labOrderB.id}/status`).set(ORIGIN).send({ status: 'CANCELLED' }),
      adminA.post(`/api/documents/${documentB.id}/shares`).set(ORIGIN).send({ expiresInHours: 1 }),
      adminA.delete(`/api/documents/${documentB.id}/shares/${shareB.id}`).set(ORIGIN),
      adminA.delete(`/api/documents/${documentB.id}`).set(ORIGIN),
      adminA.post(`/api/staff/invitations/${invitationB.id}/resend`).set(ORIGIN).send({}),
      adminA.delete(`/api/staff/invitations/${invitationB.id}`).set(ORIGIN),
      adminA.patch(`/api/staff/${fx.receptionB.membership.id}`).set(ORIGIN).send({ status: 'SUSPENDED' }),
      adminA.delete(`/api/staff/${fx.receptionB.membership.id}`).set(ORIGIN),
    ];
    for (const response of await Promise.all(crossMutations)) {
      expect([403, 404, 409]).toContain(response.status);
      expect(response.status).not.toBe(200);
      expect(response.status).not.toBe(204);
      expectNoLeak(response.body, forbidden);
    }

    // Verify clinic B rows are untouched after the attack sweep.
    const [patientRow, appointmentRow, queueRow, consultationRow, labRow, documentRow, shareRow] =
      await Promise.all([
        prisma.patientProfile.findUnique({ where: { id: patientB.id } }),
        prisma.appointment.findUnique({ where: { id: appointmentB.id } }),
        prisma.queueEntry.findUnique({ where: { id: queueB.id } }),
        prisma.consultation.findUnique({ where: { id: consultationB.id } }),
        prisma.labOrder.findUnique({ where: { id: labOrderB.id } }),
        prisma.document.findUnique({ where: { id: documentB.id } }),
        prisma.documentShare.findUnique({ where: { id: shareB.id } }),
      ]);
    expect(patientRow.fullName).toBe('Clinic B Secret Patient');
    expect(appointmentRow.status).toBe('SCHEDULED');
    expect(queueRow.status).toBe('WAITING');
    expect(consultationRow.status).toBe('IN_PROGRESS');
    expect(consultationRow.diagnosis).toBeNull();
    expect(labRow.status).toBe('ORDERED');
    expect(documentRow.status).toBe('READY');
    expect(shareRow.revokedAt).toBeNull();

    // Clinic B admins cannot reach clinic A resources either.
    const adminB = await signIn(fx.adminB.email);
    const patientA = await createPatient({
      clinicId: fx.clinicA.id,
      createdById: fx.receptionA.user.id,
      patientCode: 'IDOR-A-001',
      fullName: 'Clinic A Private Patient',
    });
    const crossRead = await adminB.get(`/api/patients/${patientA.id}`);
    expect(crossRead.status).toBe(404);
    expectNoLeak(crossRead.body, [patientA.id, patientA.fullName, patientA.patientCode]);
    const crossSearch = await adminB.get('/api/patients').query({ query: 'Clinic A Private Patient' });
    expect(crossSearch.status).toBe(200);
    expect(crossSearch.body.patients).toEqual([]);
  });

  it('blocks suspended clinics, suspended memberships, and wrong-context callers', async () => {
    const adminS = await signIn(adminSUser.email);
    const suspendedMember = await signIn(suspendedMemberUser.email);
    const superAdmin = await signIn(superAdminUser.email);
    const adminA = await signIn(fx.adminA.email);

    // Active clinic admin membership cannot act while the clinic is SUSPENDED,
    // even on the suspended clinic's own records.
    const clinicRows = await Promise.all([
      adminS.get('/api/patients'),
      adminS.get(`/api/patients/${patientS.id}`),
      adminS.patch(`/api/patients/${patientS.id}`).set(ORIGIN).send({ fullName: 'Tampered' }),
      adminS.get('/api/queue'),
      adminS.get('/api/clinic'),
      adminS.get('/api/analytics/overview'),
      adminS.get('/api/staff'),
      adminS
        .post('/api/queue/walk-ins')
        .set(ORIGIN)
        .send({ patient: { fullName: 'Suspended Walk In', phone: '9800000000' } }),
    ]);
    for (const response of clinicRows) {
      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe('CLINIC_SUSPENDED');
    }
    const suspendedPatient = await prisma.patientProfile.findUnique({ where: { id: patientS.id } });
    expect(suspendedPatient.fullName).toBe('Suspended Clinic Patient');

    // A suspended membership in an active clinic is similarly blocked.
    const memberRows = await Promise.all([
      suspendedMember.get('/api/patients'),
      suspendedMember.get(`/api/patients/${patientS.id}`),
      suspendedMember.get('/api/queue'),
      suspendedMember.get('/api/appointments/doctors'),
      suspendedMember.get('/api/realtime/token'),
    ]);
    for (const response of memberRows) {
      expect(response.status).toBe(403);
      expect(['MEMBERSHIP_INACTIVE', 'FORBIDDEN']).toContain(response.body.error.code);
    }
    const membershipRow = await prisma.clinicMembership.findUnique({
      where: { id: suspendedMemberMembership.id },
    });
    expect(membershipRow.status).toBe('SUSPENDED');

    // Platform superadmin has no clinic context and cannot read clinic data.
    const platformRows = await Promise.all([
      superAdmin.get('/api/patients'),
      superAdmin.get(`/api/patients/${patientB.id}`),
      superAdmin.get('/api/queue'),
      superAdmin.get('/api/documents'),
      superAdmin.get('/api/clinic/audit'),
    ]);
    for (const response of platformRows) {
      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe('CLINIC_CONTEXT_REQUIRED');
    }
    const platformClinics = await superAdmin.get('/api/platform/clinics');
    expect(platformClinics.status).toBe(200);
    expectNoLeak(platformClinics.body, [patientB.id, patientB.fullName, patientB.phone, patientB.patientCode]);

    // A clinic admin membership is not a platform role.
    const clinicToPlatform = await adminA.get('/api/platform/clinics');
    expect(clinicToPlatform.status).toBe(403);
    expect(clinicToPlatform.body.error.code).toBe('FORBIDDEN');
  });
});
