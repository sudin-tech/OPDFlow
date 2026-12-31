import crypto from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../server/app.js';
import { clinicDateKey } from '../../server/lib/clinic-time.js';
import { prisma } from '../../server/lib/prisma.js';
import { resetRateLimitsForTests } from '../../server/lib/rate-limit.js';
import { configureRealtimePublisherForTests } from '../../server/lib/realtime-publish.js';
import { APP_ORIGIN, signInAgent } from '../helpers/auth.js';
import {
  createAppointment,
  createConsultation,
  createPatient,
  createQueueEntry,
  resetDatabase,
} from '../helpers/db.js';
import { buildPhase5Fixtures, PASSWORD } from '../helpers/phase5.js';

const app = createApp();
const ORIGIN = { Origin: APP_ORIGIN };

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

async function makePatient(clinicId = fx.clinicA.id, overrides = {}) {
  return createPatient({
    clinicId,
    createdById: fx.receptionA.user.id,
    patientCode: overrides.patientCode || `P-${crypto.randomUUID().slice(0, 8)}`,
    fullName: overrides.fullName || 'Consult Patient',
    phone: overrides.phone || '9801112233',
  });
}

describe('consultations API', () => {
  beforeEach(async () => {
    await resetDatabase();
    fx = await buildPhase5Fixtures();
    resetRateLimitsForTests();
    capturePublishes();
  });

  afterEach(() => {
    capturePublishes();
  });

  it('enforces clinical role access and doctor/nurse list scoping', async () => {
    const patient = await makePatient();
    const own = await createConsultation({
      clinicId: fx.clinicA.id,
      patientId: patient.id,
      doctorId: fx.doctorA1.profile.id,
      createdById: fx.doctorA1.user.id,
    });
    const other = await createConsultation({
      clinicId: fx.clinicA.id,
      patientId: patient.id,
      doctorId: fx.doctorA2.profile.id,
      createdById: fx.doctorA2.user.id,
    });

    const doctorA1 = await signIn(fx.doctorA1.email);
    const doctorA2 = await signIn(fx.doctorA2.email);
    const nurse = await signIn(fx.nurseA.email);
    const reception = await signIn(fx.receptionA.email);
    const lab = await signIn(fx.labA.email);
    const admin = await signIn(fx.adminA.email);

    const ownList = await doctorA1.get('/api/consultations');
    expect(ownList.status).toBe(200);
    expect(ownList.body.consultations.map((item) => item.id)).toEqual([own.id]);
    expect(ownList.body.consultations[0]).toMatchObject({
      status: 'IN_PROGRESS',
      patient: { id: patient.id, fullName: patient.fullName },
      doctor: { id: fx.doctorA1.profile.id, name: 'Dr Aayush Sharma' },
    });

    const crossDoctorFilter = await doctorA1
      .get('/api/consultations')
      .query({ doctorId: fx.doctorA2.profile.id });
    expect(crossDoctorFilter.status).toBe(403);
    expect(crossDoctorFilter.body.error.code).toBe('FORBIDDEN');

    const nurseList = await nurse.get('/api/consultations');
    expect(nurseList.status).toBe(200);
    expect(nurseList.body.consultations.map((item) => item.id).sort()).toEqual(
      [own.id, other.id].sort(),
    );

    const nurseFiltered = await nurse
      .get('/api/consultations')
      .query({ doctorId: fx.doctorA2.profile.id });
    expect(nurseFiltered.status).toBe(200);
    expect(nurseFiltered.body.consultations.map((item) => item.id)).toEqual([other.id]);

    const today = clinicDateKey('Asia/Kathmandu');
    const todayList = await nurse.get('/api/consultations').query({ date: today, limit: 1 });
    expect(todayList.status).toBe(200);
    expect(todayList.body.consultations).toHaveLength(1);
    const emptyDay = await nurse
      .get('/api/consultations')
      .query({ date: '2020-01-01' });
    expect(emptyDay.status).toBe(200);
    expect(emptyDay.body.consultations).toEqual([]);

    for (const agent of [reception, lab, admin]) {
      const denied = await agent.get('/api/consultations');
      expect(denied.status).toBe(403);
    }

    const ownDetail = await doctorA1.get(`/api/consultations/${own.id}`);
    expect(ownDetail.status).toBe(200);
    expect(ownDetail.body.consultation.id).toEqual(own.id);

    const hiddenDetail = await doctorA2.get(`/api/consultations/${own.id}`);
    expect(hiddenDetail.status).toBe(404);

    const nurseDetail = await nurse.get(`/api/consultations/${own.id}`);
    expect(nurseDetail.status).toBe(200);
    expect(nurseDetail.body.consultation.notes).toBeNull();

    const receptionDetail = await reception.get(`/api/consultations/${own.id}`);
    expect(receptionDetail.status).toBe(403);
  });

  it('starts a consultation from a called queue entry, updates queue and appointment, and emits safe events', async () => {
    const doctorA1 = await signIn(fx.doctorA1.email);
    const nurse = await signIn(fx.nurseA.email);
    const patient = await makePatient();
    const appointment = await createAppointment({
      clinicId: fx.clinicA.id,
      patientId: patient.id,
      doctorId: fx.doctorA1.profile.id,
      createdById: fx.receptionA.user.id,
      scheduledStart: new Date(Date.now() + 60 * 60 * 1000),
      scheduledEnd: new Date(Date.now() + 75 * 60 * 1000),
      status: 'CHECKED_IN',
    });
    const queueEntry = await createQueueEntry({
      clinicId: fx.clinicA.id,
      patientId: patient.id,
      createdById: fx.receptionA.user.id,
      status: 'CALLED',
      assignedDoctorId: fx.doctorA1.profile.id,
      appointmentId: appointment.id,
      version: 2,
    });

    const denied = await nurse
      .post('/api/consultations')
      .set(ORIGIN)
      .send({ queueEntryId: queueEntry.id });
    expect(denied.status).toBe(403);

    const invalidSources = await doctorA1
      .post('/api/consultations')
      .set(ORIGIN)
      .send({ queueEntryId: queueEntry.id, patientId: patient.id });
    expect(invalidSources.status).toBe(400);

    const tooManyVitals = Object.fromEntries(
      Array.from({ length: 41 }, (_, index) => [`vital_${index}`, index]),
    );
    const badVitals = await doctorA1
      .post('/api/consultations')
      .set(ORIGIN)
      .send({ patientId: patient.id, vitals: tooManyVitals });
    expect(badVitals.status).toBe(400);

    const nestedVitals = await doctorA1
      .post('/api/consultations')
      .set(ORIGIN)
      .send({ patientId: patient.id, vitals: { bp: { systolic: 120 } } });
    expect(nestedVitals.status).toBe(400);

    published.length = 0;
    const started = await doctorA1
      .post('/api/consultations')
      .set(ORIGIN)
      .send({
        queueEntryId: queueEntry.id,
        chiefComplaint: 'Sore throat and fever for two days',
        vitals: {
          systolic: 118,
          diastolic: 76,
          temperature: 38.2,
          afebrile: false,
          note: 'Alert and oriented',
        },
      });
    expect(started.status).toBe(201);
    expect(started.body.consultation).toMatchObject({
      clinicId: fx.clinicA.id,
      patientId: patient.id,
      doctorId: fx.doctorA1.profile.id,
      appointmentId: appointment.id,
      queueEntryId: queueEntry.id,
      status: 'IN_PROGRESS',
      version: 1,
      chiefComplaint: 'Sore throat and fever for two days',
      vitals: {
        systolic: 118,
        diastolic: 76,
        temperature: 38.2,
        afebrile: false,
        note: 'Alert and oriented',
      },
      queueEntry: { id: queueEntry.id, status: 'IN_CONSULTATION' },
      appointment: { id: appointment.id, status: 'IN_CONSULTATION' },
    });
    const consultationId = started.body.consultation.id;

    const updatedQueue = await prisma.queueEntry.findUnique({ where: { id: queueEntry.id } });
    expect(updatedQueue).toMatchObject({ status: 'IN_CONSULTATION', version: 3 });
    expect(updatedQueue.startedAt).toBeTruthy();
    const updatedAppointment = await prisma.appointment.findUnique({
      where: { id: appointment.id },
    });
    expect(updatedAppointment).toMatchObject({ status: 'IN_CONSULTATION', version: 2 });

    const queueEvent = await prisma.queueEvent.findFirst({
      where: { queueEntryId: queueEntry.id, type: 'started' },
    });
    expect(queueEvent).toMatchObject({
      fromStatus: 'CALLED',
      toStatus: 'IN_CONSULTATION',
      actorUserId: fx.doctorA1.user.id,
    });

    const startAudit = await prisma.auditLog.findFirst({
      where: { clinicId: fx.clinicA.id, action: 'consultation.started' },
    });
    expect(startAudit).toMatchObject({
      entityType: 'Consultation',
      entityId: consultationId,
      actorUserId: fx.doctorA1.user.id,
      metadata: {
        doctorId: fx.doctorA1.profile.id,
        appointmentId: appointment.id,
        queueEntryId: queueEntry.id,
        status: 'IN_PROGRESS',
      },
    });

    const messages = publishMessages();
    expect(messages.map((message) => message.event)).toEqual([
      'queue.entry.updated',
      'queue.entry.updated',
      'display.state.changed',
      'appointment.updated',
      'appointment.updated',
      'consultation.started',
      'consultation.started',
    ]);
    const displayStarted = messages.find((message) => message.event === 'display.state.changed');
    expect(displayStarted.topic).toBe(`clinic:${fx.clinicA.id}:display`);
    // The fixture queue entry belongs to another clinic day, so the live display
    // snapshot is empty; the event still proves the broadcast is clinic-scoped.
    expect(Object.keys(displayStarted.payload.data).sort()).toEqual([
      'currentRoom',
      'currentToken',
      'upcomingTokens',
      'updatedAt',
    ]);
    expect(displayStarted.payload.data).toMatchObject({
      currentToken: null,
      currentRoom: null,
      upcomingTokens: [],
    });
    expect(JSON.stringify(displayStarted)).not.toContain('Queue One');
    expect(JSON.stringify(displayStarted)).not.toContain('9801111111');
    const consultationEvents = messages.filter((message) => message.event === 'consultation.started');
    expect(consultationEvents.map((message) => message.topic).sort()).toEqual(
      [
        `clinic:${fx.clinicA.id}:clinical`,
        `clinic:${fx.clinicA.id}:doctor:${fx.doctorA1.profile.id}`,
      ].sort(),
    );
    for (const message of messages) {
      expect(message.payload.data).not.toHaveProperty('chiefComplaint');
      expect(message.payload.data).not.toHaveProperty('vitals');
      expect(message.payload.data).not.toHaveProperty('patient');
    }
    expect(consultationEvents[0].payload.data).toEqual({
      doctorId: fx.doctorA1.profile.id,
      appointmentId: appointment.id,
      queueEntryId: queueEntry.id,
      status: 'IN_PROGRESS',
    });

    const duplicate = await doctorA1
      .post('/api/consultations')
      .set(ORIGIN)
      .send({ queueEntryId: queueEntry.id });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('CONSULTATION_ALREADY_EXISTS');
  });

  it('validates queue linkage and starts from appointment or patient sources', async () => {
    const doctorA1 = await signIn(fx.doctorA1.email);
    const patient = await makePatient();

    const unassigned = await createQueueEntry({
      clinicId: fx.clinicA.id,
      patientId: patient.id,
      createdById: fx.receptionA.user.id,
      status: 'CALLED',
      assignedDoctorId: null,
      tokenNumber: 2,
    });
    const unassignedStart = await doctorA1
      .post('/api/consultations')
      .set(ORIGIN)
      .send({ queueEntryId: unassigned.id });
    expect(unassignedStart.status).toBe(409);
    expect(unassignedStart.body.error.code).toBe('QUEUE_ENTRY_NOT_ASSIGNED');

    const waitingPatient = await makePatient();
    const waiting = await createQueueEntry({
      clinicId: fx.clinicA.id,
      patientId: waitingPatient.id,
      createdById: fx.receptionA.user.id,
      status: 'WAITING',
      assignedDoctorId: fx.doctorA1.profile.id,
      tokenNumber: 3,
    });
    const waitingStart = await doctorA1
      .post('/api/consultations')
      .set(ORIGIN)
      .send({ queueEntryId: waiting.id });
    expect(waitingStart.status).toBe(409);
    expect(waitingStart.body.error.code).toBe('INVALID_STATUS_TRANSITION');

    const scheduled = await createAppointment({
      clinicId: fx.clinicA.id,
      patientId: patient.id,
      doctorId: fx.doctorA1.profile.id,
      createdById: fx.receptionA.user.id,
      scheduledStart: new Date(Date.now() + 2 * 60 * 60 * 1000),
      scheduledEnd: new Date(Date.now() + 135 * 60 * 1000),
      status: 'SCHEDULED',
    });
    const scheduledStart = await doctorA1
      .post('/api/consultations')
      .set(ORIGIN)
      .send({ appointmentId: scheduled.id });
    expect(scheduledStart.status).toBe(409);
    expect(scheduledStart.body.error.code).toBe('INVALID_STATUS_TRANSITION');

    const checkedIn = await createAppointment({
      clinicId: fx.clinicA.id,
      patientId: patient.id,
      doctorId: fx.doctorA1.profile.id,
      createdById: fx.receptionA.user.id,
      scheduledStart: new Date(Date.now() + 3 * 60 * 60 * 1000),
      scheduledEnd: new Date(Date.now() + 195 * 60 * 1000),
      status: 'CHECKED_IN',
    });
    published.length = 0;
    const appointmentStart = await doctorA1
      .post('/api/consultations')
      .set(ORIGIN)
      .send({ appointmentId: checkedIn.id });
    expect(appointmentStart.status).toBe(201);
    expect(appointmentStart.body.consultation).toMatchObject({
      appointmentId: checkedIn.id,
      patientId: patient.id,
      queueEntryId: null,
      status: 'IN_PROGRESS',
      appointment: { id: checkedIn.id, status: 'IN_CONSULTATION' },
    });
    const appointmentRow = await prisma.appointment.findUnique({ where: { id: checkedIn.id } });
    expect(appointmentRow).toMatchObject({ status: 'IN_CONSULTATION', version: 2 });
    expect(publishMessages().map((message) => message.event)).toEqual([
      'appointment.updated',
      'appointment.updated',
      'consultation.started',
      'consultation.started',
    ]);

    const duplicateAppointment = await doctorA1
      .post('/api/consultations')
      .set(ORIGIN)
      .send({ appointmentId: checkedIn.id });
    expect(duplicateAppointment.status).toBe(409);
    expect(duplicateAppointment.body.error.code).toBe('CONSULTATION_ALREADY_EXISTS');

    const foreignAppointment = await createAppointment({
      clinicId: fx.clinicA.id,
      patientId: patient.id,
      doctorId: fx.doctorA2.profile.id,
      createdById: fx.receptionA.user.id,
      scheduledStart: new Date(Date.now() + 4 * 60 * 60 * 1000),
      scheduledEnd: new Date(Date.now() + 255 * 60 * 1000),
      status: 'CHECKED_IN',
    });
    const hiddenAppointment = await doctorA1
      .post('/api/consultations')
      .set(ORIGIN)
      .send({ appointmentId: foreignAppointment.id });
    expect(hiddenAppointment.status).toBe(404);

    const missingPatient = await doctorA1
      .post('/api/consultations')
      .set(ORIGIN)
      .send({ patientId: '00000000-0000-4000-8000-000000000000' });
    expect(missingPatient.status).toBe(404);

    const otherClinicPatient = await createPatient({
      clinicId: fx.clinicB.id,
      createdById: fx.adminB.user.id,
      patientCode: 'B-001',
      fullName: 'Other Clinic Patient',
    });
    const hiddenPatient = await doctorA1
      .post('/api/consultations')
      .set(ORIGIN)
      .send({ patientId: otherClinicPatient.id });
    expect(hiddenPatient.status).toBe(404);

    const patientStart = await doctorA1
      .post('/api/consultations')
      .set(ORIGIN)
      .send({ patientId: patient.id, chiefComplaint: 'Walk-in review' });
    expect(patientStart.status).toBe(201);
    expect(patientStart.body.consultation).toMatchObject({
      patientId: patient.id,
      doctorId: fx.doctorA1.profile.id,
      appointmentId: null,
      queueEntryId: null,
      status: 'IN_PROGRESS',
      chiefComplaint: 'Walk-in review',
      version: 1,
    });
  });

  it('patches with optimistic versioning, sanitises audit metadata, and guards completed records', async () => {
    const doctorA1 = await signIn(fx.doctorA1.email);
    const doctorA2 = await signIn(fx.doctorA2.email);
    const nurse = await signIn(fx.nurseA.email);
    const patient = await makePatient();

    const started = await doctorA1
      .post('/api/consultations')
      .set(ORIGIN)
      .send({ patientId: patient.id });
    const id = started.body.consultation.id;

    const emptyPatch = await doctorA1
      .patch(`/api/consultations/${id}`)
      .set(ORIGIN)
      .send({ expectedVersion: 1 });
    expect(emptyPatch.status).toBe(400);

    const unknownField = await doctorA1
      .patch(`/api/consultations/${id}`)
      .set(ORIGIN)
      .send({ expectedVersion: 1, status: 'COMPLETED' });
    expect(unknownField.status).toBe(400);

    const nursePatch = await nurse
      .patch(`/api/consultations/${id}`)
      .set(ORIGIN)
      .send({ expectedVersion: 1, notes: 'Nurse note' });
    expect(nursePatch.status).toBe(403);

    const hiddenPatch = await doctorA2
      .patch(`/api/consultations/${id}`)
      .set(ORIGIN)
      .send({ expectedVersion: 1, notes: 'Not mine' });
    expect(hiddenPatch.status).toBe(404);

    published.length = 0;
    const patched = await doctorA1
      .patch(`/api/consultations/${id}`)
      .set(ORIGIN)
      .send({
        expectedVersion: 1,
        chiefComplaint: 'Cough for one week',
        vitals: { pulse: 82, temperature: 37.1 },
        notes: 'Chest clear on auscultation',
        diagnosis: 'Acute bronchitis',
        followUpAt: '2027-01-05T09:00:00.000Z',
        followUpNote: 'Return if fever persists',
      });
    expect(patched.status).toBe(200);
    expect(patched.body.consultation).toMatchObject({
      version: 2,
      chiefComplaint: 'Cough for one week',
      vitals: { pulse: 82, temperature: 37.1 },
      notes: 'Chest clear on auscultation',
      diagnosis: 'Acute bronchitis',
      followUpAt: '2027-01-05T09:00:00.000Z',
      followUpNote: 'Return if fever persists',
    });

    const updateAudit = await prisma.auditLog.findFirst({
      where: { clinicId: fx.clinicA.id, action: 'consultation.updated' },
    });
    expect(updateAudit.metadata).toEqual({
      changedFields: [
        'chiefComplaint',
        'vitals',
        'notes',
        'diagnosis',
        'followUpAt',
        'followUpNote',
      ],
      status: 'IN_PROGRESS',
    });
    expect(JSON.stringify(updateAudit.metadata)).not.toContain('bronchitis');

    const messages = publishMessages();
    expect(messages.map((message) => message.event)).toEqual([
      'consultation.updated',
      'consultation.updated',
    ]);
    expect(messages[0].payload.data).toEqual({
      doctorId: fx.doctorA1.profile.id,
      appointmentId: null,
      queueEntryId: null,
      status: 'IN_PROGRESS',
    });
    expect(JSON.stringify(messages)).not.toContain('Cough');
    expect(JSON.stringify(messages)).not.toContain('bronchitis');

    const stale = await doctorA1
      .patch(`/api/consultations/${id}`)
      .set(ORIGIN)
      .send({ expectedVersion: 1, notes: 'Stale write' });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');

    const cleared = await doctorA1
      .patch(`/api/consultations/${id}`)
      .set(ORIGIN)
      .send({ expectedVersion: 2, vitals: null, followUpAt: null, notes: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.consultation).toMatchObject({
      version: 3,
      vitals: null,
      followUpAt: null,
      notes: null,
    });

    const completed = await doctorA1
      .post(`/api/consultations/${id}/complete`)
      .set(ORIGIN)
      .send({ expectedVersion: 3 });
    expect(completed.status).toBe(200);

    const editCompleted = await doctorA1
      .patch(`/api/consultations/${id}`)
      .set(ORIGIN)
      .send({ expectedVersion: 4, notes: 'Too late' });
    expect(editCompleted.status).toBe(409);
    expect(editCompleted.body.error.code).toBe('INVALID_STATUS_TRANSITION');
  });

  it('completes a consultation atomically with queue, allocation, appointment, audit, and events', async () => {
    const doctorA1 = await signIn(fx.doctorA1.email);
    const admin = await signIn(fx.adminA.email);
    const patient = await makePatient();
    const appointment = await createAppointment({
      clinicId: fx.clinicA.id,
      patientId: patient.id,
      doctorId: fx.doctorA1.profile.id,
      createdById: fx.receptionA.user.id,
      scheduledStart: new Date(Date.now() + 5 * 60 * 60 * 1000),
      scheduledEnd: new Date(Date.now() + 315 * 60 * 1000),
      status: 'CHECKED_IN',
    });
    const queueEntry = await createQueueEntry({
      clinicId: fx.clinicA.id,
      patientId: patient.id,
      createdById: fx.receptionA.user.id,
      status: 'CALLED',
      assignedDoctorId: fx.doctorA1.profile.id,
      appointmentId: appointment.id,
      version: 1,
    });
    await prisma.doctorAllocation.create({
      data: {
        id: crypto.randomUUID(),
        clinicId: fx.clinicA.id,
        queueEntryId: queueEntry.id,
        doctorId: fx.doctorA1.profile.id,
        method: 'MANUAL',
        overrideReason: 'Test manual allocation',
        explanation: { method: 'MANUAL' },
        allocatedById: fx.receptionA.user.id,
      },
    });

    const started = await doctorA1
      .post('/api/consultations')
      .set(ORIGIN)
      .send({ queueEntryId: queueEntry.id });
    expect(started.status).toBe(201);
    const id = started.body.consultation.id;

    const adminCompleteQueue = await admin
      .post(`/api/queue/entries/${queueEntry.id}/complete`)
      .set(ORIGIN)
      .send({ expectedVersion: 2 });
    expect(adminCompleteQueue.status).toBe(409);
    expect(adminCompleteQueue.body.error.code).toBe('CONSULTATION_IN_PROGRESS');

    const incomplete = await doctorA1
      .post(`/api/consultations/${id}/complete`)
      .set(ORIGIN)
      .send({ expectedVersion: 1 });
    expect(incomplete.status).toBe(422);
    expect(incomplete.body.error.code).toBe('INCOMPLETE_CONSULTATION');

    const blankDiagnosis = await doctorA1
      .post(`/api/consultations/${id}/complete`)
      .set(ORIGIN)
      .send({ expectedVersion: 1, diagnosis: '   ' });
    expect(blankDiagnosis.status).toBe(422);

    published.length = 0;
    const completed = await doctorA1
      .post(`/api/consultations/${id}/complete`)
      .set(ORIGIN)
      .send({ expectedVersion: 1, diagnosis: 'Acute pharyngitis' });
    expect(completed.status).toBe(200);
    expect(completed.body.consultation).toMatchObject({
      status: 'COMPLETED',
      diagnosis: 'Acute pharyngitis',
      version: 2,
      queueEntry: { id: queueEntry.id, status: 'COMPLETED' },
      appointment: { id: appointment.id, status: 'COMPLETED' },
    });
    expect(completed.body.consultation.completedAt).toBeTruthy();

    const queueRow = await prisma.queueEntry.findUnique({ where: { id: queueEntry.id } });
    expect(queueRow).toMatchObject({ status: 'COMPLETED', version: 3 });
    expect(queueRow.completedAt).toBeTruthy();
    expect(queueRow.endedAt).toBeTruthy();
    const allocation = await prisma.doctorAllocation.findFirst({
      where: { queueEntryId: queueEntry.id },
    });
    expect(allocation.releasedAt).toBeTruthy();
    const appointmentRow = await prisma.appointment.findUnique({
      where: { id: appointment.id },
    });
    expect(appointmentRow).toMatchObject({ status: 'COMPLETED', version: 3 });
    expect(appointmentRow.completedAt).toBeTruthy();

    const queueEvent = await prisma.queueEvent.findFirst({
      where: { queueEntryId: queueEntry.id, type: 'completed' },
    });
    expect(queueEvent).toMatchObject({ fromStatus: 'IN_CONSULTATION', toStatus: 'COMPLETED' });

    const audits = await prisma.auditLog.findMany({
      where: {
        clinicId: fx.clinicA.id,
        action: { in: ['consultation.completed', 'queue.entry_completed', 'appointment.status_changed'] },
      },
    });
    const completedAppointmentAudits = audits.filter(
      (row) =>
        row.action === 'appointment.status_changed' &&
        row.entityId === appointment.id &&
        row.metadata?.toStatus === 'COMPLETED',
    );
    expect(completedAppointmentAudits).toHaveLength(1);
    expect(
      audits
        .filter((row) => row.action !== 'appointment.status_changed')
        .map((row) => row.action)
        .sort(),
    ).toEqual(['consultation.completed', 'queue.entry_completed'].sort());
    const completeAudit = audits.find((row) => row.action === 'consultation.completed');
    expect(completeAudit.metadata).toEqual({
      doctorId: fx.doctorA1.profile.id,
      appointmentId: appointment.id,
      queueEntryId: queueEntry.id,
      status: 'COMPLETED',
    });

    const messages = publishMessages();
    expect(messages.map((message) => message.event)).toEqual([
      'queue.entry.completed',
      'queue.entry.completed',
      'display.state.changed',
      'appointment.updated',
      'appointment.updated',
      'consultation.completed',
      'consultation.completed',
    ]);
    for (const message of messages) {
      expect(JSON.stringify(message)).not.toContain('pharyngitis');
    }
    const consultationMessages = messages.filter(
      (message) => message.event === 'consultation.completed',
    );
    expect(consultationMessages.map((message) => message.topic).sort()).toEqual(
      [
        `clinic:${fx.clinicA.id}:clinical`,
        `clinic:${fx.clinicA.id}:doctor:${fx.doctorA1.profile.id}`,
      ].sort(),
    );
    expect(consultationMessages[0].payload.data).toEqual({
      doctorId: fx.doctorA1.profile.id,
      appointmentId: appointment.id,
      queueEntryId: queueEntry.id,
      status: 'COMPLETED',
    });

    const secondComplete = await doctorA1
      .post(`/api/consultations/${id}/complete`)
      .set(ORIGIN)
      .send({ expectedVersion: 2 });
    expect(secondComplete.status).toBe(409);
    expect(secondComplete.body.error.code).toBe('INVALID_STATUS_TRANSITION');
  });

  it('auto-completes the linked consultation when a nurse completes the queue entry', async () => {
    const doctorA1 = await signIn(fx.doctorA1.email);
    const nurse = await signIn(fx.nurseA.email);
    const patient = await makePatient();
    const queueEntry = await createQueueEntry({
      clinicId: fx.clinicA.id,
      patientId: patient.id,
      createdById: fx.receptionA.user.id,
      status: 'CALLED',
      assignedDoctorId: fx.doctorA1.profile.id,
      version: 2,
    });

    const started = await doctorA1
      .post(`/api/queue/entries/${queueEntry.id}/start`)
      .set(ORIGIN)
      .send({ expectedVersion: 2 });
    expect(started.status).toBe(200);
    expect(started.body.consultation).toMatchObject({
      queueEntryId: queueEntry.id,
      status: 'IN_PROGRESS',
    });
    const consultationId = started.body.consultation.id;

    published.length = 0;
    const completed = await nurse
      .post(`/api/queue/entries/${queueEntry.id}/complete`)
      .set(ORIGIN)
      .send({ expectedVersion: 3 });
    expect(completed.status).toBe(200);
    expect(completed.body.entry).toMatchObject({ status: 'COMPLETED', version: 4 });
    expect(completed.body.consultation).toMatchObject({
      id: consultationId,
      status: 'COMPLETED',
      queueEntryId: queueEntry.id,
    });
    const consultationRow = await prisma.consultation.findUnique({ where: { id: consultationId } });
    expect(consultationRow).toMatchObject({ status: 'COMPLETED', version: 2 });

    const messages = publishMessages();
    expect(messages.map((message) => message.event)).toEqual([
      'queue.entry.completed',
      'queue.entry.completed',
      'consultation.completed',
      'consultation.completed',
      'display.state.changed',
    ]);
  });

  it('versions prescriptions, audits only metadata, and never broadcasts prescription content', async () => {
    const doctorA1 = await signIn(fx.doctorA1.email);
    const doctorA2 = await signIn(fx.doctorA2.email);
    const nurse = await signIn(fx.nurseA.email);
    const patient = await makePatient();

    const started = await doctorA1
      .post('/api/consultations')
      .set(ORIGIN)
      .send({ patientId: patient.id });
    const id = started.body.consultation.id;

    const empty = await doctorA1.get(`/api/consultations/${id}/prescription`);
    expect(empty.status).toBe(200);
    expect(empty.body).toEqual({ prescription: null });

    const denied = await nurse.get(`/api/consultations/${id}/prescription`);
    expect(denied.status).toBe(403);

    const hidden = await doctorA2.get(`/api/consultations/${id}/prescription`);
    expect(hidden.status).toBe(404);

    const badCreateVersion = await doctorA1
      .put(`/api/consultations/${id}/prescription`)
      .set(ORIGIN)
      .send({
        expectedVersion: 2,
        items: [{ medicationName: 'Paracetamol', dose: '500 mg', route: 'Oral', frequency: 'BD', duration: '3 days' }],
      });
    expect(badCreateVersion.status).toBe(409);
    expect(badCreateVersion.body.error.code).toBe('VERSION_CONFLICT');

    const emptyItems = await doctorA1
      .put(`/api/consultations/${id}/prescription`)
      .set(ORIGIN)
      .send({ items: [] });
    expect(emptyItems.status).toBe(400);

    published.length = 0;
    const created = await doctorA1
      .put(`/api/consultations/${id}/prescription`)
      .set(ORIGIN)
      .send({
        expectedVersion: 0,
        notes: 'Take after food',
        items: [
          {
            medicationName: 'Paracetamol',
            dose: '500 mg',
            route: 'Oral',
            frequency: 'BD',
            duration: '3 days',
            instructions: 'After meals',
          },
          {
            medicationName: 'Cetirizine',
            dose: '10 mg',
            route: 'Oral',
            frequency: 'OD',
            duration: '5 days',
          },
        ],
      });
    expect(created.status).toBe(200);
    expect(created.body.prescription).toMatchObject({
      consultationId: id,
      notes: 'Take after food',
      version: 1,
    });
    expect(created.body.prescription.items.map((item) => item.medicationName)).toEqual([
      'Paracetamol',
      'Cetirizine',
    ]);
    expect(created.body.prescription.items.map((item) => item.sortOrder)).toEqual([0, 1]);
    expect(publishMessages()).toEqual([]);

    const createAudit = await prisma.auditLog.findFirst({
      where: { clinicId: fx.clinicA.id, action: 'prescription.created' },
    });
    expect(createAudit.metadata).toEqual({
      consultationId: id,
      version: 1,
      itemCount: 2,
    });
    expect(JSON.stringify(createAudit.metadata)).not.toContain('Paracetamol');

    const noRealtime = await prisma.realtimeEvent.count({
      where: { clinicId: fx.clinicA.id, eventType: { startsWith: 'prescription.' } },
    });
    expect(noRealtime).toBe(0);

    const stale = await doctorA1
      .put(`/api/consultations/${id}/prescription`)
      .set(ORIGIN)
      .send({
        expectedVersion: 0,
        items: [{ medicationName: 'Amoxicillin', dose: '500 mg', route: 'Oral', frequency: 'TDS', duration: '5 days' }],
      });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');

    const amended = await doctorA1
      .put(`/api/consultations/${id}/prescription`)
      .set(ORIGIN)
      .send({
        expectedVersion: 1,
        items: [
          { medicationName: 'Amoxicillin', dose: '500 mg', route: 'Oral', frequency: 'TDS', duration: '5 days' },
        ],
      });
    expect(amended.status).toBe(200);
    expect(amended.body.prescription).toMatchObject({
      version: 2,
      notes: 'Take after food',
    });
    expect(amended.body.prescription.items).toHaveLength(1);
    expect(amended.body.prescription.items[0].medicationName).toBe('Amoxicillin');

    const amendAudit = await prisma.auditLog.findFirst({
      where: { clinicId: fx.clinicA.id, action: 'prescription.amended' },
    });
    expect(amendAudit.metadata).toEqual({
      consultationId: id,
      version: 2,
      itemCount: 1,
    });

    const completed = await doctorA1
      .post(`/api/consultations/${id}/complete`)
      .set(ORIGIN)
      .send({ expectedVersion: 1, diagnosis: 'Upper respiratory tract infection' });
    expect(completed.status).toBe(200);

    const amendedAfterComplete = await doctorA1
      .put(`/api/consultations/${id}/prescription`)
      .set(ORIGIN)
      .send({
        expectedVersion: 2,
        notes: 'Updated after completion',
        items: [
          { medicationName: 'Azithromycin', dose: '500 mg', route: 'Oral', frequency: 'OD', duration: '3 days' },
        ],
      });
    expect(amendedAfterComplete.status).toBe(200);
    expect(amendedAfterComplete.body.prescription.version).toBe(3);

    const fetched = await doctorA1.get(`/api/consultations/${id}/prescription`);
    expect(fetched.status).toBe(200);
    expect(fetched.body.prescription).toMatchObject({
      version: 3,
      notes: 'Updated after completion',
    });
    expect(fetched.body.prescription.items.map((item) => item.medicationName)).toEqual([
      'Azithromycin',
    ]);
  });

  it('creates and cancels lab orders with validation, audit, and safe lab events', async () => {
    const doctorA1 = await signIn(fx.doctorA1.email);
    const doctorA2 = await signIn(fx.doctorA2.email);
    const nurse = await signIn(fx.nurseA.email);
    const patient = await makePatient();
    const cbc = await prisma.labTest.create({
      data: {
        id: crypto.randomUUID(),
        clinicId: fx.clinicA.id,
        name: 'Complete Blood Count',
        code: 'CBC-' + crypto.randomUUID().slice(0, 6),
      },
    });
    const inactive = await prisma.labTest.create({
      data: {
        id: crypto.randomUUID(),
        clinicId: fx.clinicA.id,
        name: 'Retired Test',
        code: 'OLD-' + crypto.randomUUID().slice(0, 6),
        isActive: false,
      },
    });
    const foreignTest = await prisma.labTest.create({
      data: {
        id: crypto.randomUUID(),
        clinicId: fx.clinicB.id,
        name: 'Other Clinic Test',
        code: 'B-CBC',
      },
    });

    const started = await doctorA1
      .post('/api/consultations')
      .set(ORIGIN)
      .send({ patientId: patient.id });
    const id = started.body.consultation.id;

    const nurseCreate = await nurse
      .post(`/api/consultations/${id}/lab-orders`)
      .set(ORIGIN)
      .send({ items: [{ testName: 'CBC' }] });
    expect(nurseCreate.status).toBe(403);

    const hiddenCreate = await doctorA2
      .post(`/api/consultations/${id}/lab-orders`)
      .set(ORIGIN)
      .send({ items: [{ testName: 'CBC' }] });
    expect(hiddenCreate.status).toBe(404);

    const missingItem = await doctorA1
      .post(`/api/consultations/${id}/lab-orders`)
      .set(ORIGIN)
      .send({ items: [{}] });
    expect(missingItem.status).toBe(400);

    const tooManyItems = await doctorA1
      .post(`/api/consultations/${id}/lab-orders`)
      .set(ORIGIN)
      .send({ items: Array.from({ length: 31 }, () => ({ testName: 'CBC' })) });
    expect(tooManyItems.status).toBe(400);

    const inactiveTest = await doctorA1
      .post(`/api/consultations/${id}/lab-orders`)
      .set(ORIGIN)
      .send({ items: [{ labTestId: inactive.id }] });
    expect(inactiveTest.status).toBe(422);
    expect(inactiveTest.body.error.code).toBe('LAB_TEST_NOT_FOUND');

    const foreignClinicTest = await doctorA1
      .post(`/api/consultations/${id}/lab-orders`)
      .set(ORIGIN)
      .send({ items: [{ labTestId: foreignTest.id }] });
    expect(foreignClinicTest.status).toBe(422);

    published.length = 0;
    const created = await doctorA1
      .post(`/api/consultations/${id}/lab-orders`)
      .set(ORIGIN)
      .send({
        priority: 'HIGH',
        notes: 'Fasting sample preferred',
        items: [{ labTestId: cbc.id }, { testName: 'Chest X-ray' }],
      });
    expect(created.status).toBe(201);
    expect(created.body.labOrder).toMatchObject({
      clinicId: fx.clinicA.id,
      patientId: patient.id,
      consultationId: id,
      orderedById: fx.doctorA1.user.id,
      priority: 'HIGH',
      status: 'ORDERED',
      notes: 'Fasting sample preferred',
      version: 1,
    });
    expect(created.body.labOrder.items).toMatchObject([
      { labTestId: cbc.id, testName: 'Complete Blood Count', status: 'PENDING' },
      { labTestId: null, testName: 'Chest X-ray', status: 'PENDING' },
    ]);
    const labOrderId = created.body.labOrder.id;

    const createAudit = await prisma.auditLog.findFirst({
      where: { clinicId: fx.clinicA.id, action: 'lab.order_created' },
    });
    expect(createAudit).toMatchObject({
      entityType: 'LabOrder',
      entityId: labOrderId,
      metadata: {
        consultationId: id,
        priority: 'HIGH',
        itemCount: 2,
      },
    });

    const messages = publishMessages();
    expect(messages.map((message) => message.event)).toEqual([
      'lab.order.created',
      'lab.order.created',
    ]);
    expect(messages.map((message) => message.topic).sort()).toEqual(
      [
        `clinic:${fx.clinicA.id}:lab`,
        `clinic:${fx.clinicA.id}:doctor:${fx.doctorA1.profile.id}`,
      ].sort(),
    );
    for (const message of messages) {
      expect(message.payload.data).toEqual({ priority: 'HIGH', status: 'ORDERED' });
      expect(JSON.stringify(message)).not.toContain('Chest X-ray');
      expect(JSON.stringify(message)).not.toContain('Fasting');
    }

    const staleCancel = await doctorA1
      .patch(`/api/consultations/${id}/lab-orders/${labOrderId}/cancel`)
      .set(ORIGIN)
      .send({ expectedVersion: 5 });
    expect(staleCancel.status).toBe(409);
    expect(staleCancel.body.error.code).toBe('VERSION_CONFLICT');

    published.length = 0;
    const cancelled = await doctorA1
      .patch(`/api/consultations/${id}/lab-orders/${labOrderId}/cancel`)
      .set(ORIGIN)
      .send({ expectedVersion: 1 });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.labOrder).toMatchObject({
      id: labOrderId,
      status: 'CANCELLED',
      version: 2,
    });
    expect(cancelled.body.labOrder.items.every((item) => item.status === 'CANCELLED')).toBe(true);

    const cancelAudit = await prisma.auditLog.findFirst({
      where: { clinicId: fx.clinicA.id, action: 'lab.order_cancelled' },
    });
    expect(cancelAudit).toMatchObject({
      entityType: 'LabOrder',
      entityId: labOrderId,
      metadata: {
        consultationId: id,
        priority: 'HIGH',
        status: 'CANCELLED',
      },
    });

    const cancelMessages = publishMessages();
    expect(cancelMessages.map((message) => message.event)).toEqual([
      'lab.order.updated',
      'lab.order.updated',
    ]);
    for (const message of cancelMessages) {
      expect(message.payload.data).toEqual({ priority: 'HIGH', status: 'CANCELLED' });
    }

    const secondCancel = await doctorA1
      .patch(`/api/consultations/${id}/lab-orders/${labOrderId}/cancel`)
      .set(ORIGIN)
      .send({ expectedVersion: 2 });
    expect(secondCancel.status).toBe(409);
    expect(secondCancel.body.error.code).toBe('INVALID_STATUS_TRANSITION');
  });
});
