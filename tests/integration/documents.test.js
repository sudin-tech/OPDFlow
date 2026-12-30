import crypto from 'node:crypto';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../server/app.js';
import { getEnv } from '../../server/config/env.js';
import { prisma } from '../../server/lib/prisma.js';
import { resetRateLimitsForTests } from '../../server/lib/rate-limit.js';
import { configureRealtimePublisherForTests } from '../../server/lib/realtime-publish.js';
import { hashOpaqueToken } from '../../server/lib/tokens.js';
import { APP_ORIGIN, signInAgent } from '../helpers/auth.js';
import { createConsultation, createPatient, resetDatabase } from '../helpers/db.js';
import { buildPhase5Fixtures, PASSWORD } from '../helpers/phase5.js';

const app = createApp();
const ORIGIN = { Origin: APP_ORIGIN };
const PDF_BYTES = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');
const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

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

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

async function makePanelPatient(doctor = fx.doctorA1) {
  const patient = await createPatient({
    clinicId: fx.clinicA.id,
    createdById: fx.receptionA.user.id,
    patientCode: `DOC-${crypto.randomUUID().slice(0, 8)}`,
    fullName: 'Document Synthetic Patient',
  });
  const consultation = await createConsultation({
    clinicId: fx.clinicA.id,
    patientId: patient.id,
    doctorId: doctor.profile.id,
    createdById: doctor.user.id,
  });
  return { patient, consultation };
}

async function initUpload(agent, patient, overrides = {}) {
  return agent
    .post('/api/documents/uploads')
    .set(ORIGIN)
    .send({
      patientId: patient.id,
      kind: 'OTHER',
      title: 'Synthetic document',
      mimeType: 'application/pdf',
      sizeBytes: PDF_BYTES.length,
      ...overrides,
    });
}

async function putUpload(uploadUrl, bytes = PDF_BYTES, contentType = 'application/pdf') {
  return request(app)
    .put(uploadUrl)
    .set(ORIGIN)
    .set('Content-Type', contentType)
    .send(bytes);
}

async function uploadReady(agent, patient, overrides = {}, bytes = PDF_BYTES) {
  const init = await initUpload(agent, patient, {
    sizeBytes: bytes.length,
    ...overrides,
  });
  expect(init.status).toBe(201);
  const put = await putUpload(init.body.uploadUrl, bytes, overrides.mimeType || 'application/pdf');
  expect(put.status).toBe(200);
  const complete = await agent
    .post(`/api/documents/${init.body.documentId}/complete`)
    .set(ORIGIN)
    .send({});
  expect(complete.status).toBe(200);
  return complete.body.document;
}

async function createShare(agent, documentId, body = {}) {
  return agent
    .post(`/api/documents/${documentId}/shares`)
    .set(ORIGIN)
    .send(body);
}

describe('documents and shares API', () => {
  beforeEach(async () => {
    await resetDatabase();
    fx = await buildPhase5Fixtures();
    resetRateLimitsForTests();
    capturePublishes();
  });

  afterEach(() => {
    capturePublishes();
  });

  it('validates uploads, verifies content, quarantines mismatches, downloads, and soft deletes', async () => {
    const doctor = await signIn(fx.doctorA1.email);
    const nurse = await signIn(fx.nurseA.email);
    const reception = await signIn(fx.receptionA.email);
    const admin = await signIn(fx.adminA.email);
    const lab = await signIn(fx.labA.email);
    const { patient, consultation } = await makePanelPatient(fx.doctorA1);
    const other = await makePanelPatient(fx.doctorA2);
    const secondOwn = await makePanelPatient(fx.doctorA1);

    const badMime = await initUpload(doctor, patient, { mimeType: 'text/html' });
    expect(badMime.status).toBe(400);
    const tooLarge = await initUpload(doctor, patient, { sizeBytes: getEnv().UPLOAD_MAX_BYTES + 1 });
    expect(tooLarge.status).toBe(400);
    expect(tooLarge.body.error.code).toBe('BAD_REQUEST');
    const receptionOther = await initUpload(reception, patient, { kind: 'REFERRAL' });
    expect(receptionOther.status).toBe(403);
    const labOther = await initUpload(lab, patient, { kind: 'OTHER' });
    expect(labOther.status).toBe(403);
    const doctorOutsidePanel = await initUpload(doctor, other.patient);
    expect(doctorOutsidePanel.status).toBe(404);
    const otherDoctorConsult = await initUpload(doctor, patient, {
      consultationId: other.consultation.id,
    });
    expect(otherDoctorConsult.status).toBe(404);
    const mismatchedConsult = await initUpload(doctor, patient, {
      consultationId: secondOwn.consultation.id,
    });
    expect(mismatchedConsult.status).toBe(422);
    expect(mismatchedConsult.body.error.code).toBe('PATIENT_MISMATCH');

    const init = await initUpload(doctor, patient, {
      consultationId: consultation.id,
      checksumSha256: sha256(PDF_BYTES),
    });
    expect(init.status).toBe(201);
    expect(init.body).toMatchObject({
      documentId: expect.any(String),
      method: 'PUT',
      headers: { 'Content-Type': 'application/pdf' },
      maxBytes: getEnv().UPLOAD_MAX_BYTES,
    });
    expect(init.body.uploadUrl).toContain('/api/storage/local/upload?');
    expect(JSON.stringify(init.body)).not.toContain('clinics/');
    const pendingRow = await prisma.document.findUnique({ where: { id: init.body.documentId } });
    expect(pendingRow.status).toBe('PENDING');
    expect(pendingRow.storageKey).toMatch(
      new RegExp(`^clinics/${fx.clinicA.id}/documents/${init.body.documentId}/[0-9a-f-]+\\.pdf$`),
    );
    expect(pendingRow.checksumSha256).toBe(sha256(PDF_BYTES));

    const wrongType = await putUpload(init.body.uploadUrl, PDF_BYTES, 'image/png');
    expect(wrongType.status).toBe(415);
    const wrongSize = await putUpload(init.body.uploadUrl, PDF_BYTES.subarray(0, 10));
    expect(wrongSize.status).toBe(400);
    expect(wrongSize.body.error.code).toBe('UPLOAD_SIZE_MISMATCH');

    const reSignOwn = await doctor
      .post(`/api/documents/${init.body.documentId}/upload-url`)
      .set(ORIGIN)
      .send({});
    expect(reSignOwn.status).toBe(200);
    const reSignOther = await nurse
      .post(`/api/documents/${init.body.documentId}/upload-url`)
      .set(ORIGIN)
      .send({});
    expect(reSignOther.status).toBe(403);

    const put = await putUpload(init.body.uploadUrl);
    expect(put.status).toBe(200);
    const complete = await doctor
      .post(`/api/documents/${init.body.documentId}/complete`)
      .set(ORIGIN)
      .send({});
    expect(complete.status).toBe(200);
    const ready = complete.body.document;
    expect(ready).toMatchObject({
      id: init.body.documentId,
      kind: 'OTHER',
      status: 'READY',
      mimeType: 'application/pdf',
      sizeBytes: PDF_BYTES.length,
      checksumSha256: sha256(PDF_BYTES),
    });
    expect(ready).not.toHaveProperty('storageKey');

    const completeAgain = await doctor
      .post(`/api/documents/${init.body.documentId}/complete`)
      .set(ORIGIN)
      .send({});
    expect(completeAgain.status).toBe(200);
    expect(completeAgain.body.document.status).toBe('READY');

    const completeMessages = publishMessages().filter(
      (message) => message.event === 'document.updated' && message.payload.entity.id === ready.id,
    );
    expect(completeMessages).toHaveLength(1);
    expect(completeMessages[0].payload.data).toEqual({ kind: 'OTHER', status: 'READY' });
    expect(JSON.stringify(completeMessages[0])).not.toContain('Synthetic document');
    expect(JSON.stringify(completeMessages[0])).not.toContain('clinics/');

    const download = await doctor.get(`/api/documents/${ready.id}/download-url`);
    expect(download.status).toBe(200);
    expect(download.body.url).toContain('/api/storage/local/file?');
    const ttl = new Date(download.body.expiresAt).getTime() - Date.now();
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(61_000);
    const file = await request(app).get(download.body.url);
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toContain('application/pdf');
    expect(file.headers['content-disposition']).toMatch(/^attachment; filename="Synthetic document\.pdf"$/);
    expect(file.headers['cache-control']).toBe('no-store');
    expect(file.body.equals(PDF_BYTES)).toBe(true);

    const magicInit = await initUpload(doctor, patient, { sizeBytes: JPEG_BYTES.length });
    expect(magicInit.status).toBe(201);
    const magicPut = await putUpload(magicInit.body.uploadUrl, JPEG_BYTES, 'application/pdf');
    expect(magicPut.status).toBe(200);
    const magicComplete = await doctor
      .post(`/api/documents/${magicInit.body.documentId}/complete`)
      .set(ORIGIN)
      .send({});
    expect(magicComplete.status).toBe(422);
    expect(magicComplete.body.error.code).toBe('FILE_CONTENT_MISMATCH');
    const quarantined = await prisma.document.findUnique({ where: { id: magicInit.body.documentId } });
    expect(quarantined.status).toBe('QUARANTINED');
    const quarantinedAgain = await doctor
      .post(`/api/documents/${magicInit.body.documentId}/complete`)
      .set(ORIGIN)
      .send({});
    expect(quarantinedAgain.status).toBe(409);
    expect(quarantinedAgain.body.error.code).toBe('DOCUMENT_QUARANTINED');
    const pendingDownload = await doctor.get(`/api/documents/${magicInit.body.documentId}/download-url`);
    expect(pendingDownload.status).toBe(409);
    expect(pendingDownload.body.error.code).toBe('DOCUMENT_NOT_READY');

    const checksumInit = await initUpload(doctor, patient, {
      sizeBytes: PNG_BYTES.length,
      mimeType: 'image/png',
      checksumSha256: '0'.repeat(64),
    });
    expect(checksumInit.status).toBe(201);
    const checksumPut = await putUpload(checksumInit.body.uploadUrl, PNG_BYTES, 'image/png');
    expect(checksumPut.status).toBe(200);
    const checksumComplete = await doctor
      .post(`/api/documents/${checksumInit.body.documentId}/complete`)
      .set(ORIGIN)
      .send({});
    expect(checksumComplete.status).toBe(422);
    expect(checksumComplete.body.error.code).toBe('CHECKSUM_MISMATCH');

    const missingInit = await initUpload(doctor, patient);
    expect(missingInit.status).toBe(201);
    const missingComplete = await doctor
      .post(`/api/documents/${missingInit.body.documentId}/complete`)
      .set(ORIGIN)
      .send({});
    expect(missingComplete.status).toBe(404);
    expect(missingComplete.body.error.code).toBe('UPLOAD_NOT_FOUND');

    const receptionDoc = await uploadReady(reception, patient, {
      kind: 'CONSENT',
      title: 'Consent scan',
      mimeType: 'image/png',
    }, PNG_BYTES);
    expect(receptionDoc.status).toBe('READY');
    const nurseDeleteReception = await nurse.delete(`/api/documents/${receptionDoc.id}`).set(ORIGIN);
    expect(nurseDeleteReception.status).toBe(403);
    const receptionDeleteOwn = await reception.delete(`/api/documents/${receptionDoc.id}`).set(ORIGIN);
    expect(receptionDeleteOwn.status).toBe(204);
    const deletedRow = await prisma.document.findUnique({ where: { id: receptionDoc.id } });
    expect(deletedRow.status).toBe('DELETED');

    const listDoctor = await doctor.get('/api/documents').query({ patientId: patient.id });
    expect(listDoctor.status).toBe(200);
    expect(listDoctor.body.documents.map((row) => row.id)).not.toContain(receptionDoc.id);
    for (const row of listDoctor.body.documents) {
      expect(row).not.toHaveProperty('storageKey');
      expect(row.patient).toMatchObject({ id: patient.id, fullName: patient.fullName });
    }
    const deletedDetail = await doctor.get(`/api/documents/${receptionDoc.id}`);
    expect(deletedDetail.status).toBe(404);
    const deletedDownload = await reception.get(`/api/documents/${receptionDoc.id}/download-url`);
    expect(deletedDownload.status).toBe(404);

    const adminDelete = await admin.delete(`/api/documents/${ready.id}`).set(ORIGIN);
    expect(adminDelete.status).toBe(204);

    const actions = await prisma.auditLog.findMany({
      where: {
        clinicId: fx.clinicA.id,
        action: { startsWith: 'document.' },
      },
      orderBy: { createdAt: 'asc' },
    });
    const actionCounts = actions.reduce((acc, row) => {
      acc[row.action] = (acc[row.action] || 0) + 1;
      return acc;
    }, {});
    expect(actionCounts['document.upload_initiated']).toBe(5);
    expect(actionCounts['document.completed']).toBe(2);
    expect(actionCounts['document.quarantined']).toBe(2);
    expect(actionCounts['document.deleted']).toBe(2);
    for (const row of actions) {
      const serialized = JSON.stringify(row.metadata ?? {});
      expect(serialized).not.toContain('Synthetic document');
      expect(serialized).not.toContain('clinics/');
      expect(serialized).not.toContain(PDF_BYTES.toString('utf8'));
    }
  });

  it('shapes document lists and detail by clinic, role, and doctor panel', async () => {
    const doctor1 = await signIn(fx.doctorA1.email);
    const doctor2 = await signIn(fx.doctorA2.email);
    const admin = await signIn(fx.adminA.email);
    const nurse = await signIn(fx.nurseA.email);
    const reception = await signIn(fx.receptionA.email);
    const lab = await signIn(fx.labA.email);
    const adminB = await signIn(fx.adminB.email);
    const { patient, consultation } = await makePanelPatient(fx.doctorA1);

    const patientB = await createPatient({
      clinicId: fx.clinicB.id,
      createdById: fx.receptionB.user.id,
      patientCode: 'DOC-B-001',
      fullName: 'Clinic B Synthetic Patient',
    });

    const otherDoc = await uploadReady(doctor1, patient, {
      title: 'Referral letter',
      kind: 'REFERRAL',
      consultationId: consultation.id,
    });
    const consentDoc = await uploadReady(reception, patient, {
      title: 'Consent form',
      kind: 'CONSENT',
    });
    const labDoc = await uploadReady(lab, patient, {
      title: 'CBC report',
      kind: 'LAB_REPORT',
    });
    const clinicBDoc = await uploadReady(adminB, patientB, {
      title: 'Clinic B doc',
      kind: 'OTHER',
    });

    const createOrder = await doctor1
      .post('/api/lab/orders')
      .set(ORIGIN)
      .send({
        patientId: patient.id,
        consultationId: consultation.id,
        items: [{ testName: 'Hemoglobin' }],
      });
    expect(createOrder.status).toBe(201);
    const labOrderDoc = await uploadReady(lab, patient, {
      title: 'Order report',
      kind: 'OTHER',
      labOrderId: createOrder.body.labOrder.id,
    });

    const doctorList = await doctor1.get('/api/documents').query({ patientId: patient.id });
    expect(doctorList.status).toBe(200);
    expect(doctorList.body.documents.map((row) => row.id).sort()).toEqual(
      [otherDoc.id, consentDoc.id, labDoc.id, labOrderDoc.id].sort(),
    );
    const doctorDetail = await doctor1.get(`/api/documents/${otherDoc.id}`);
    expect(doctorDetail.status).toBe(200);
    expect(doctorDetail.body.document).not.toHaveProperty('storageKey');

    const doctor2List = await doctor2.get('/api/documents').query({ patientId: patient.id });
    expect(doctor2List.status).toBe(200);
    expect(doctor2List.body.documents).toEqual([]);
    const doctor2Detail = await doctor2.get(`/api/documents/${otherDoc.id}`);
    expect(doctor2Detail.status).toBe(404);

    const adminList = await admin.get('/api/documents');
    expect(adminList.status).toBe(200);
    expect(adminList.body.documents.map((row) => row.id).sort()).toEqual(
      [otherDoc.id, consentDoc.id, labDoc.id, labOrderDoc.id].sort(),
    );

    const otherClinicList = await adminB.get('/api/documents');
    expect(otherClinicList.status).toBe(200);
    expect(otherClinicList.body.documents.map((row) => row.id)).toEqual([clinicBDoc.id]);

    const nurseList = await nurse.get('/api/documents');
    expect(nurseList.status).toBe(200);
    expect(nurseList.body.documents.map((row) => row.id).sort()).toEqual(
      [otherDoc.id, consentDoc.id, labDoc.id, labOrderDoc.id].sort(),
    );

    const receptionList = await reception.get('/api/documents');
    expect(receptionList.status).toBe(200);
    expect(receptionList.body.documents.map((row) => row.id)).toEqual([consentDoc.id]);
    const receptionDenied = await reception.get(`/api/documents/${otherDoc.id}`);
    expect(receptionDenied.status).toBe(404);
    const receptionConsent = await reception.get(`/api/documents/${consentDoc.id}`);
    expect(receptionConsent.status).toBe(200);

    const labList = await lab.get('/api/documents');
    expect(labList.status).toBe(200);
    expect(labList.body.documents.map((row) => row.id).sort()).toEqual(
      [labDoc.id, labOrderDoc.id].sort(),
    );
    const labDenied = await lab.get(`/api/documents/${consentDoc.id}`);
    expect(labDenied.status).toBe(404);
    const labOrderScoped = await lab.get('/api/documents').query({ labOrderId: createOrder.body.labOrder.id });
    expect(labOrderScoped.status).toBe(200);
    expect(labOrderScoped.body.documents.map((row) => row.id)).toEqual([labOrderDoc.id]);

    const pendingInit = await initUpload(doctor1, patient, {
      kind: 'LAB_REPORT',
      title: 'Pending report',
    });
    expect(pendingInit.status).toBe(201);
    const pendingList = await doctor1.get('/api/documents').query({ status: 'PENDING' });
    expect(pendingList.status).toBe(200);
    expect(pendingList.body.documents.map((row) => row.id)).toEqual([pendingInit.body.documentId]);
    const invalidStatus = await doctor1.get('/api/documents').query({ status: 'DELETED' });
    expect(invalidStatus.status).toBe(400);
  });

  it('creates one-time share links, resolves atomically, audits accesses, and revokes', async () => {
    const doctor = await signIn(fx.doctorA1.email);
    const admin = await signIn(fx.adminA.email);
    const nurse = await signIn(fx.nurseA.email);
    const reception = await signIn(fx.receptionA.email);
    const { patient } = await makePanelPatient(fx.doctorA1);
    const doc = await uploadReady(doctor, patient, {
      title: 'Shareable report',
      kind: 'LAB_REPORT',
    });

    const pending = await initUpload(doctor, patient);
    expect(pending.status).toBe(201);
    const sharePending = await createShare(doctor, pending.body.documentId, {});
    expect(sharePending.status).toBe(409);
    expect(sharePending.body.error.code).toBe('DOCUMENT_NOT_READY');

    const nurseShare = await createShare(nurse, doc.id, {});
    expect(nurseShare.status).toBe(403);
    const receptionShare = await createShare(reception, doc.id, {});
    expect(receptionShare.status).toBe(403);

    const badExpiry = await createShare(doctor, doc.id, { expiresInHours: 169 });
    expect(badExpiry.status).toBe(400);
    const badMax = await createShare(doctor, doc.id, { maxAccesses: 51 });
    expect(badMax.status).toBe(400);

    const created = await createShare(doctor, doc.id, { expiresInHours: 2, maxAccesses: 2 });
    expect(created.status).toBe(201);
    const token = created.body.token;
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(created.body.shareUrl).toBe(`${APP_ORIGIN}/share#${token}`);
    expect(created.body.share).toMatchObject({
      documentId: doc.id,
      maxAccesses: 2,
      accessCount: 0,
      revokedAt: null,
    });
    expect(created.body.share).not.toHaveProperty('tokenHash');
    const stored = await prisma.documentShare.findUnique({ where: { id: created.body.share.id } });
    expect(stored.tokenHash).toBe(hashOpaqueToken(token));
    expect(stored.tokenHash).not.toBe(token);

    const listed = await admin.get(`/api/documents/${doc.id}/shares`);
    expect(listed.status).toBe(200);
    expect(listed.body.shares).toHaveLength(1);
    expect(listed.body.shares[0]).not.toHaveProperty('tokenHash');
    expect(listed.body.shares[0]).not.toHaveProperty('token');

    const resolve1 = await request(app)
      .post('/api/share/resolve')
      .set(ORIGIN)
      .send({ token });
    expect(resolve1.status).toBe(200);
    expect(resolve1.body).toMatchObject({
      clinic: { displayName: 'Phase 5 Clinic A' },
      document: {
        title: 'Shareable report',
        kind: 'LAB_REPORT',
        mimeType: 'application/pdf',
        sizeBytes: PDF_BYTES.length,
      },
      share: { maxAccesses: 2, accessCount: 1 },
    });
    expect(resolve1.body.share).not.toHaveProperty('documentId');
    expect(JSON.stringify(resolve1.body)).not.toContain('storageKey');
    const downloaded = await request(app).get(resolve1.body.url);
    expect(downloaded.status).toBe(200);
    expect(downloaded.body.equals(PDF_BYTES)).toBe(true);

    const longUa = 'Agent/1.0 ' + 'x'.repeat(300);
    const resolve2 = await request(app)
      .post('/api/share/resolve')
      .set(ORIGIN)
      .set('User-Agent', longUa)
      .send({ token });
    expect(resolve2.status).toBe(200);
    expect(resolve2.body.share.accessCount).toBe(2);

    const resolve3 = await request(app)
      .post('/api/share/resolve')
      .set(ORIGIN)
      .send({ token });
    expect(resolve3.status).toBe(404);
    expect(resolve3.body.error.code).toBe('SHARE_UNAVAILABLE');

    const accessRows = await prisma.documentShareAccess.findMany({
      where: { shareId: created.body.share.id },
      orderBy: { accessedAt: 'asc' },
    });
    expect(accessRows).toHaveLength(2);
    expect(accessRows[0].ipHash).toMatch(/^[a-f0-9]{64}$/);
    expect(accessRows[0].ipHash).not.toBe('::ffff:127.0.0.1');
    expect(accessRows[1].userAgent).toBe(longUa.slice(0, 200));

    const accessAudits = await prisma.auditLog.findMany({
      where: {
        clinicId: fx.clinicA.id,
        action: 'document.share_accessed',
        entityId: created.body.share.id,
      },
    });
    expect(accessAudits).toHaveLength(2);
    expect(accessAudits.every((row) => row.actorUserId === null)).toBe(true);
    expect(accessAudits.every((row) => row.ipHash && !JSON.stringify(row.metadata).includes(token))).toBe(true);

    const revocable = await createShare(doctor, doc.id, { expiresInHours: 24 });
    expect(revocable.status).toBe(201);
    const revoked = await doctor
      .delete(`/api/documents/${doc.id}/shares/${revocable.body.share.id}`)
      .set(ORIGIN);
    expect(revoked.status).toBe(200);
    expect(revoked.body.share.revokedAt).toBeTruthy();
    const revokedAgain = await doctor
      .delete(`/api/documents/${doc.id}/shares/${revocable.body.share.id}`)
      .set(ORIGIN);
    expect(revokedAgain.status).toBe(200);
    const resolveRevoked = await request(app)
      .post('/api/share/resolve')
      .set(ORIGIN)
      .send({ token: revocable.body.token });
    expect(resolveRevoked.status).toBe(404);
    expect(resolveRevoked.body.error.code).toBe('SHARE_UNAVAILABLE');
    const revokeAudits = await prisma.auditLog.count({
      where: { action: 'document.share_revoked', entityId: revocable.body.share.id },
    });
    expect(revokeAudits).toBe(1);

    const expired = await createShare(doctor, doc.id, { expiresInHours: 1 });
    expect(expired.status).toBe(201);
    await prisma.documentShare.update({
      where: { id: expired.body.share.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    const resolveExpired = await request(app)
      .post('/api/share/resolve')
      .set(ORIGIN)
      .send({ token: expired.body.token });
    expect(resolveExpired.status).toBe(404);
    expect(resolveExpired.body.error).toMatchObject({
      code: resolveRevoked.body.error.code,
      message: resolveRevoked.body.error.message,
    });
    const unknown = await request(app)
      .post('/api/share/resolve')
      .set(ORIGIN)
      .send({ token: 'unknown-token-that-does-not-exist-1234567890' });
    expect(unknown.status).toBe(404);
    expect(unknown.body.error).toMatchObject({
      code: resolveRevoked.body.error.code,
      message: resolveRevoked.body.error.message,
    });
    const expiredRow = await prisma.documentShare.findUnique({ where: { id: expired.body.share.id } });
    expect(expiredRow.accessCount).toBe(0);

    const deleteDoc = await uploadReady(doctor, patient, { title: 'Deleted share doc' });
    const deletedShare = await createShare(doctor, deleteDoc.id, {});
    expect(deletedShare.status).toBe(201);
    const deleteResponse = await doctor.delete(`/api/documents/${deleteDoc.id}`).set(ORIGIN);
    expect(deleteResponse.status).toBe(204);
    const resolveDeleted = await request(app)
      .post('/api/share/resolve')
      .set(ORIGIN)
      .send({ token: deletedShare.body.token });
    expect(resolveDeleted.status).toBe(404);
    expect(resolveDeleted.body.error.code).toBe('SHARE_UNAVAILABLE');

    const concurrentDoc = await uploadReady(doctor, patient, { title: 'Race doc' });
    const raceShare = await createShare(doctor, concurrentDoc.id, { maxAccesses: 1 });
    expect(raceShare.status).toBe(201);
    const attempts = await Promise.all(
      Array.from({ length: 6 }, () =>
        request(app).post('/api/share/resolve').set(ORIGIN).send({ token: raceShare.body.token }),
      ),
    );
    expect(attempts.filter((response) => response.status === 200)).toHaveLength(1);
    expect(attempts.filter((response) => response.status === 404)).toHaveLength(5);
    const raceAccesses = await prisma.documentShareAccess.count({
      where: { shareId: raceShare.body.share.id },
    });
    expect(raceAccesses).toBe(1);
    const raceRow = await prisma.documentShare.findUnique({ where: { id: raceShare.body.share.id } });
    expect(raceRow.accessCount).toBe(1);

    const shareAudit = await prisma.auditLog.findFirst({
      where: { action: 'document.share_created', entityId: created.body.share.id },
    });
    expect(JSON.stringify(shareAudit.metadata)).not.toContain(token);
  });

  it('enforces download rate limits', async () => {
    const doctor = await signIn(fx.doctorA1.email);
    const { patient } = await makePanelPatient(fx.doctorA1);
    const doc = await uploadReady(doctor, patient, { title: 'Rate limited doc' });

    for (let index = 0; index < 60; index += 1) {
      const response = await doctor.get(`/api/documents/${doc.id}/download-url`);
      expect(response.status).toBe(200);
    }
    const limited = await doctor.get(`/api/documents/${doc.id}/download-url`);
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');
  });
});
