import crypto from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../server/app.js';
import {
  addDaysToDateKey,
  clinicDateKey,
  weekdayForDateKey,
} from '../../server/lib/clinic-time.js';
import { prisma } from '../../server/lib/prisma.js';
import { resetRateLimitsForTests } from '../../server/lib/rate-limit.js';
import { EVENT_CATALOG } from '../../server/lib/realtime-payload.js';
import { configureRealtimePublisherForTests } from '../../server/lib/realtime-publish.js';
import { withTenant } from '../../server/lib/with-tenant.js';
import { APP_ORIGIN, signInAgent } from '../helpers/auth.js';
import {
  createDoctorAvailability,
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

function todayKey() {
  return clinicDateKey('Asia/Kathmandu', new Date());
}

function addTodayAvailability(doctorId, clinicId = fx.clinicA.id) {
  return createDoctorAvailability({
    clinicId,
    doctorId,
    dayOfWeek: weekdayForDateKey(todayKey()),
    startTime: new Date('1970-01-01T00:00:00.000Z'),
    endTime: new Date('1970-01-01T23:59:00.000Z'),
  });
}

async function createPatientVia(agent, fullName, phone) {
  const response = await agent
    .post('/api/patients')
    .set(ORIGIN)
    .send({ fullName, phone });
  expect(response.status).toBe(201);
  return response.body.patient;
}

function walkIn(agent, body, headers = {}) {
  return agent
    .post('/api/queue/walk-ins')
    .set({ ...ORIGIN, ...headers })
    .send(body);
}

function createEntry(agent, body, headers = {}) {
  return agent
    .post('/api/queue/entries')
    .set({ ...ORIGIN, ...headers })
    .send(body);
}

async function assertRealtimePayloadPrivacy(clinicId) {
  const rows = await prisma.realtimeEvent.findMany({ where: { clinicId } });
  expect(rows.length).toBeGreaterThan(0);
  for (const row of rows) {
    const catalog = EVENT_CATALOG[row.eventType];
    expect(catalog, `event type ${row.eventType} should exist in catalog`).toBeTruthy();
    const data = row.payload?.data ?? row.data ?? null;
    if (data) {
      for (const key of Object.keys(data)) {
        expect(catalog.dataKeys).toContain(key);
      }
    }
  }
  const serialized = JSON.stringify(rows);
  expect(serialized).not.toContain('9801234567');
}

describe('queue module', () => {
  beforeEach(async () => {
    await resetDatabase();
    fx = await buildPhase5Fixtures();
    resetRateLimitsForTests();
    capturePublishes();
  });

  afterEach(() => {
    capturePublishes();
  });

  it('registers a walk-in with a new patient, atomic token, events, and no falsified allocation', async () => {
    const reception = await signIn(fx.receptionA.email);

    published.length = 0;
    const response = await walkIn(reception, {
      patient: {
        fullName: 'Maya Rai',
        phone: '9801234567',
        dateOfBirth: '1994-06-12',
        gender: 'FEMALE',
        address: 'Biratnagar',
      },
      priority: 'NORMAL',
      departmentId: fx.departmentA.id,
      serviceId: fx.serviceA.id,
    });
    expect(response.status).toBe(201);
    expect(response.body.createdPatient).toBe(true);
    expect(response.body.patient).toMatchObject({
      patientCode: 'CLN-000001',
      fullName: 'Maya Rai',
      phone: '9801234567',
    });
    expect(response.body.entry).toMatchObject({
      tokenNumber: 1,
      status: 'WAITING',
      priority: 'NORMAL',
      counterDate: todayKey(),
      assignedDoctorId: null,
      doctor: null,
      allocation: null,
      departmentId: fx.departmentA.id,
      serviceId: fx.serviceA.id,
      version: 1,
    });
    expect(response.body.entry.patient).toMatchObject({
      fullName: 'Maya Rai',
      phone: '9801234567',
    });
    expect(response.body.entry.score).toBe(0);
    expect(response.body.entry.effectiveWaitMinutes).toBeGreaterThanOrEqual(0);
    expect(response.body.allocationDecision).toMatchObject({
      decision: 'NO_ELIGIBLE_DOCTOR',
      method: 'AUTO',
    });
    expect(response.body.allocationDecision.message).toContain('No eligible doctor');

    const entryRow = await prisma.queueEntry.findUnique({
      where: { id: response.body.entry.id },
    });
    expect(entryRow.assignedDoctorId).toBeNull();
    expect(entryRow.carriedWaitSeconds).toBe(0);
    expect(
      await prisma.doctorAllocation.count({ where: { queueEntryId: entryRow.id } }),
    ).toBe(0);

    const events = await prisma.queueEvent.findMany({
      where: { queueEntryId: entryRow.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(events.map((event) => event.type)).toEqual(['created', 'allocation_skipped']);
    expect(events[0]).toMatchObject({ fromStatus: null, toStatus: 'WAITING' });
    expect(events[0].metadata).toMatchObject({
      tokenNumber: 1,
      priority: 'NORMAL',
      source: 'WALK_IN',
      assignedDoctorId: null,
    });

    const audit = await prisma.auditLog.findMany({
      where: { clinicId: fx.clinicA.id, action: { in: ['patient.created', 'queue.entry_created'] } },
    });
    expect(audit.map((row) => row.action).sort()).toEqual([
      'patient.created',
      'queue.entry_created',
    ]);

    const messages = publishMessages();
    expect(messages).toHaveLength(2);
    expect(messages[0]).toMatchObject({
      topic: `clinic:${fx.clinicA.id}:queue`,
      event: 'queue.entry.created',
    });
    expect(messages[0].payload.data).toEqual({
      tokenNumber: 1,
      priority: 'NORMAL',
      status: 'WAITING',
      doctorId: null,
    });
    expect(messages[1]).toMatchObject({
      topic: `clinic:${fx.clinicA.id}:display`,
      event: 'display.state.changed',
    });
    expect(messages[1].payload.data).toEqual({
      currentToken: null,
      currentRoom: null,
      upcomingTokens: [1],
      updatedAt: expect.any(String),
    });
    expect(JSON.stringify(published)).not.toContain('Maya Rai');
    expect(JSON.stringify(published)).not.toContain('9801234567');
    await assertRealtimePayloadPrivacy(fx.clinicA.id);

    // Same patient cannot hold two active entries.
    const duplicate = await walkIn(reception, {
      patientId: response.body.patient.id,
      serviceId: fx.serviceA.id,
    });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('PATIENT_ALREADY_IN_QUEUE');
  });

  it('validates walk-in input and manual allocation reasons', async () => {
    const reception = await signIn(fx.receptionA.email);

    const noPatient = await walkIn(reception, { priority: 'NORMAL' });
    expect(noPatient.status).toBe(400);
    expect(noPatient.body.error.code).toBe('VALIDATION_ERROR');

    const bothPatients = await walkIn(reception, {
      patientId: fx.receptionA.user.id,
      patient: { fullName: 'Both', phone: '9801234567' },
    });
    expect(bothPatients.status).toBe(400);

    const reasonWithoutDoctor = await walkIn(reception, {
      patient: { fullName: 'No Doctor', phone: '9801234567' },
      overrideReason: 'Not needed',
    });
    expect(reasonWithoutDoctor.status).toBe(400);
    expect(reasonWithoutDoctor.body.error.details).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: 'overrideReason' })]),
    );

    const doctorWithoutReason = await walkIn(reception, {
      patient: { fullName: 'Missing Reason', phone: '9801234567' },
      doctorId: fx.doctorA1.profile.id,
    });
    expect(doctorWithoutReason.status).toBe(400);
    expect(doctorWithoutReason.body.error.details).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: 'overrideReason' })]),
    );

    const unknownDoctor = await walkIn(reception, {
      patient: { fullName: 'Unknown Doctor', phone: '9801234567' },
      doctorId: '00000000-0000-4000-8000-000000000000',
      overrideReason: 'Requested doctor',
    });
    expect(unknownDoctor.status).toBe(404);

    const strictField = await walkIn(reception, {
      patient: { fullName: 'Strict', phone: '9801234567' },
      unexpected: true,
    });
    expect(strictField.status).toBe(400);
  });

  it('auto-allocates deterministically by load and department eligibility', async () => {
    const reception = await signIn(fx.receptionA.email);
    await addTodayAvailability(fx.doctorA1.profile.id);
    await addTodayAvailability(fx.doctorA2.profile.id);
    // Doctor A2 is department-specific; a visit in another department must not
    // be routed to A2 while general doctor A1 stays eligible.
    const otherDepartment = await prisma.department.create({
      data: { clinicId: fx.clinicA.id, name: 'Dermatology', code: 'DERM' },
    });
    await prisma.doctorProfile.update({
      where: { id: fx.doctorA2.profile.id },
      data: { departmentId: otherDepartment.id },
    });
    const expectedFirst = fx.doctorA1.profile.id;

    const first = await walkIn(reception, {
      patient: { fullName: 'Auto One', phone: '9811111111' },
      departmentId: fx.departmentA.id,
      serviceId: fx.serviceA.id,
    });
    expect(first.status).toBe(201);
    expect(first.body.allocationDecision).toMatchObject({
      decision: 'ALLOCATED',
      method: 'AUTO',
      doctorId: expectedFirst,
    });
    expect(first.body.entry.assignedDoctorId).toBe(expectedFirst);
    expect(first.body.entry.allocation).toMatchObject({
      doctorId: expectedFirst,
      method: 'AUTO',
      overrideReason: null,
    });
    const explanation = first.body.entry.allocation.explanation;
    expect(explanation).toMatchObject({
      version: 1,
      method: 'AUTO',
      decision: 'ALLOCATED',
      chosenDoctorId: expectedFirst,
      capacity: { maxActiveQueuePerDoctor: 12 },
      availabilityWindowMinutes: 60,
      weights: { waitingCount: 1, inConsultationCount: 1.5, upcomingAppointmentsNextHour: 0.5 },
    });
    expect(explanation.candidates.length).toBe(2);
    const rejected = explanation.candidates.find(
      (candidate) => candidate.doctorId === fx.doctorA2.profile.id,
    );
    expect(rejected).toMatchObject({ eligible: false });
    expect(rejected.reasons).toContain('DEPARTMENT_MISMATCH');

    const allocationRows = await prisma.doctorAllocation.findMany({
      where: { queueEntryId: first.body.entry.id },
    });
    expect(allocationRows).toHaveLength(1);
    expect(allocationRows[0].method).toBe('AUTO');
    expect(allocationRows[0].allocatedById).toBeNull();

    // Doctor-general visit twice: second walks to the other eligible doctor
    // because the first doctor now carries waiting load.
    await prisma.doctorProfile.update({
      where: { id: fx.doctorA2.profile.id },
      data: { departmentId: null },
    });
    const second = await walkIn(reception, {
      patient: { fullName: 'Auto Two', phone: '9811111112' },
      departmentId: fx.departmentA.id,
      serviceId: fx.serviceA.id,
    });
    expect(second.status).toBe(201);
    expect(second.body.allocationDecision.doctorId).not.toBe(expectedFirst);
    expect(second.body.allocationDecision.doctorId).toBe(fx.doctorA2.profile.id);

    const eventTypes = publishMessages().map((message) => message.event);
    expect(eventTypes).toContain('queue.allocation.updated');
    const allocationMessage = publishMessages().find(
      (message) => message.event === 'queue.allocation.updated',
    );
    expect(allocationMessage.payload.data).toEqual({
      queueEntryId: first.body.entry.id,
      doctorId: expectedFirst,
      method: 'AUTO',
    });
  });

  it('requires a recorded reason for manual walk-in allocation and stores the explanation', async () => {
    const reception = await signIn(fx.receptionA.email);
    published.length = 0;

    const response = await walkIn(reception, {
      patient: { fullName: 'Manual Patient', phone: '9822222222' },
      doctorId: fx.doctorA1.profile.id,
      overrideReason: 'Patient requested Dr Aayush',
      priority: 'HIGH',
    });
    expect(response.status).toBe(201);
    expect(response.body.allocationDecision).toMatchObject({
      decision: 'ALLOCATED',
      method: 'MANUAL',
      doctorId: fx.doctorA1.profile.id,
    });
    expect(response.body.entry.allocation).toMatchObject({
      doctorId: fx.doctorA1.profile.id,
      method: 'MANUAL',
      overrideReason: 'Patient requested Dr Aayush',
    });
    expect(response.body.entry.allocation.explanation).toMatchObject({
      method: 'MANUAL',
      chosenDoctorId: fx.doctorA1.profile.id,
      overrideReasonRecorded: true,
      doctorLoad: { loadScore: 0 },
    });
    expect(response.body.entry.priority).toBe('HIGH');
    expect(response.body.entry.score).toBeGreaterThanOrEqual(120);

    const allocation = await prisma.doctorAllocation.findFirst({
      where: { queueEntryId: response.body.entry.id },
    });
    expect(allocation).toMatchObject({
      method: 'MANUAL',
      overrideReason: 'Patient requested Dr Aayush',
      allocatedById: fx.receptionA.user.id,
    });

    const allocationEvents = publishMessages().filter(
      (message) => message.event === 'queue.allocation.updated',
    );
    expect(allocationEvents).toHaveLength(2);
    expect(allocationEvents.map((message) => message.topic).sort()).toEqual(
      [
        `clinic:${fx.clinicA.id}:queue`,
        `clinic:${fx.clinicA.id}:doctor:${fx.doctorA1.profile.id}`,
      ].sort(),
    );
  });

  it('creates entries from existing patients and appointments with idempotent replay', async () => {
    const reception = await signIn(fx.receptionA.email);
    const patient = await createPatientVia(reception, 'Appointment Patient', '9833333333');

    // Book an appointment using the doctor's future availability.
    const slot = (time) => fx.slotIso(fx.futureDateKey, time);
    const booked = await reception
      .post('/api/appointments')
      .set(ORIGIN)
      .send({
        patientId: patient.id,
        doctorId: fx.doctorA1.profile.id,
        serviceId: fx.serviceA.id,
        departmentId: fx.departmentA.id,
        scheduledStart: slot('09:00'),
        reason: 'Queue check-in',
      });
    expect(booked.status).toBe(201);

    const idem = { 'Idempotency-Key': 'queue-entry-key-0001' };
    published.length = 0;
    const created = await createEntry(
      reception,
      {
        patientId: patient.id,
        appointmentId: booked.body.appointment.id,
      },
      idem,
    );
    expect(created.status).toBe(201);
    expect(created.body.entry).toMatchObject({
      patientId: patient.id,
      appointmentId: booked.body.appointment.id,
      assignedDoctorId: fx.doctorA1.profile.id,
      status: 'WAITING',
      tokenNumber: 1,
      counterDate: todayKey(),
    });
    expect(created.body.entry.allocation).toMatchObject({
      doctorId: fx.doctorA1.profile.id,
      method: 'AUTO',
    });
    expect(created.body.entry.allocation.explanation.note).toContain('appointment doctor');

    const appointmentRow = await prisma.appointment.findUnique({
      where: { id: booked.body.appointment.id },
    });
    expect(appointmentRow).toMatchObject({ status: 'CHECKED_IN', version: 2 });
    expect(appointmentRow.checkedInAt).toBeTruthy();

    const eventTypes = publishMessages().map((message) => message.event).sort();
    expect(eventTypes).toEqual([
      'appointment.checked_in',
      'appointment.checked_in',
      'display.state.changed',
      'queue.allocation.updated',
      'queue.allocation.updated',
      'queue.entry.created',
      'queue.entry.created',
    ]);

    // Replaying the same key returns the original response after CHECKED_IN.
    const replay = await createEntry(
      reception,
      { patientId: patient.id, appointmentId: booked.body.appointment.id },
      idem,
    );
    expect(replay.status).toBe(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body.entry.id).toBe(created.body.entry.id);
    expect(await prisma.queueEntry.count({ where: { clinicId: fx.clinicA.id } })).toBe(1);

    // Reusing a key with different content is rejected.
    const reused = await createEntry(
      reception,
      { patientId: patient.id, priority: 'HIGH', doctorId: fx.doctorA1.profile.id, overrideReason: 'x' },
      idem,
    );
    expect(reused.status).toBe(409);
    expect(reused.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');

    // A new request after the appointment is already checked in is rejected.
    const repeat = await createEntry(reception, {
      patientId: patient.id,
      appointmentId: booked.body.appointment.id,
    });
    expect(repeat.status).toBe(409);
    expect(repeat.body.error.code).toBe('APPOINTMENT_ALREADY_CHECKED_IN');

    const appointmentEntry = await createEntry(reception, {
      patientId: patient.id,
      appointmentId: '00000000-0000-4000-8000-000000000000',
    });
    expect(appointmentEntry.status).toBe(404);
  });

  it('orders the queue by score and supports priority changes with version checks', async () => {
    const reception = await signIn(fx.receptionA.email);
    const doctor = await signIn(fx.doctorA1.email);
    const nurse = await signIn(fx.nurseA.email);

    const normal = await walkIn(reception, {
      patient: { fullName: 'Normal Patient', phone: '9844444441' },
    });
    const emergency = await walkIn(nurse, {
      patient: { fullName: 'Emergency Patient', phone: '9844444442' },
      priority: 'EMERGENCY',
    });
    expect(normal.status).toBe(201);
    expect(emergency.status).toBe(201);
    expect(emergency.body.entry.tokenNumber).toBe(2);

    const list = await reception.get('/api/queue');
    expect(list.status).toBe(200);
    expect(list.body.date).toBe(todayKey());
    expect(list.body.entries.map((entry) => entry.id)).toEqual([
      emergency.body.entry.id,
      normal.body.entry.id,
    ]);
    expect(list.body.entries[0].score).toBeGreaterThanOrEqual(240);
    expect(list.body.counts).toMatchObject({
      total: 2,
      active: 2,
      waiting: 2,
      inConsultation: 0,
    });
    expect(list.body.counts.byPriority).toMatchObject({ EMERGENCY: 1, NORMAL: 1 });

    // Priority change with reason and version.
    const changed = await reception
      .patch(`/api/queue/entries/${normal.body.entry.id}/priority`)
      .set(ORIGIN)
      .send({ priority: 'HIGH', reason: 'Bleeding reported at desk', expectedVersion: 1 });
    expect(changed.status).toBe(200);
    expect(changed.body.entry).toMatchObject({ priority: 'HIGH', version: 2 });
    expect(changed.body.entry.score).toBeGreaterThanOrEqual(120);

    const stale = await reception
      .patch(`/api/queue/entries/${normal.body.entry.id}/priority`)
      .set(ORIGIN)
      .send({ priority: 'EMERGENCY', reason: 'Stale', expectedVersion: 1 });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');
    expect(stale.body.error.details[0].message).toContain('Expected version 1');

    const unchanged = await reception
      .patch(`/api/queue/entries/${normal.body.entry.id}/priority`)
      .set(ORIGIN)
      .send({ priority: 'HIGH', reason: 'Same', expectedVersion: 2 });
    expect(unchanged.status).toBe(422);
    expect(unchanged.body.error.code).toBe('PRIORITY_UNCHANGED');

    // Doctor cannot change priority on an unassigned entry, but can on own.
    const unassignedPatch = await doctor
      .patch(`/api/queue/entries/${normal.body.entry.id}/priority`)
      .set(ORIGIN)
      .send({ priority: 'EMERGENCY', reason: 'Doctor attempt', expectedVersion: 2 });
    expect(unassignedPatch.status).toBe(422);
    expect(unassignedPatch.body.error.code).toBe('UNASSIGNED_ENTRY');

    // Lab technician has no queue access anywhere.
    const lab = await signIn(fx.labA.email);
    const forbiddenList = await lab.get('/api/queue');
    expect(forbiddenList.status).toBe(403);
    const forbiddenEstimate = await lab.get('/api/queue/estimate').query({
      entryId: normal.body.entry.id,
    });
    expect(forbiddenEstimate.status).toBe(403);

    const detail = await reception.get(`/api/queue/entries/${normal.body.entry.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.events.map((event) => event.type)).toEqual([
      'created',
      'allocation_skipped',
      'priority_changed',
    ]);
    expect(detail.body.events[2].metadata).toMatchObject({
      fromPriority: 'NORMAL',
      toPriority: 'HIGH',
      reason: 'Bleeding reported at desk',
    });
    expect(detail.body.allocations).toEqual([]);

    const counters = await reception.get('/api/queue/counters');
    expect(counters.status).toBe(200);
    expect(counters.body).toMatchObject({
      date: todayKey(),
      lastIssuedTokenNumber: 2,
      nextTokenNumber: 3,
      issuedCount: 2,
    });
    expect(counters.body.countsByStatus.WAITING).toBe(2);
  });

  it('runs call, start, complete with versioning, audit, realtime, and allocation release', async () => {
    const reception = await signIn(fx.receptionA.email);
    const doctor = await signIn(fx.doctorA1.email);
    const nurse = await signIn(fx.nurseA.email);
    const lab = await signIn(fx.labA.email);

    const created = await walkIn(reception, {
      patient: { fullName: 'Flow Patient', phone: '9855555551' },
      doctorId: fx.doctorA1.profile.id,
      overrideReason: 'Doctor Aayush accepts',
    });
    const id = created.body.entry.id;
    published.length = 0;

    const called = await nurse
      .post(`/api/queue/entries/${id}/call`)
      .set(ORIGIN)
      .send({ expectedVersion: 1 });
    expect(called.status).toBe(200);
    expect(called.body.entry).toMatchObject({
      status: 'CALLED',
      version: 2,
      assignedDoctorId: fx.doctorA1.profile.id,
    });
    expect(called.body.entry.calledAt).toBeTruthy();
    expect(publishMessages().map((message) => message.event)).toEqual([
      'queue.entry.called',
      'queue.entry.called',
      'display.state.changed',
    ]);

    const invalidSecondCall = await reception
      .post(`/api/queue/entries/${id}/call`)
      .set(ORIGIN)
      .send({ expectedVersion: 2 });
    expect(invalidSecondCall.status).toBe(409);
    expect(invalidSecondCall.body.error.code).toBe('INVALID_STATUS_TRANSITION');

    const labStart = await lab
      .post(`/api/queue/entries/${id}/start`)
      .set(ORIGIN)
      .send({ expectedVersion: 2 });
    expect(labStart.status).toBe(403);

    const receptionComplete = await reception
      .post(`/api/queue/entries/${id}/complete`)
      .set(ORIGIN)
      .send({ expectedVersion: 2 });
    expect(receptionComplete.status).toBe(403);

    published.length = 0;
    const started = await doctor
      .post(`/api/queue/entries/${id}/start`)
      .set(ORIGIN)
      .send({ expectedVersion: 2 });
    expect(started.status).toBe(200);
    expect(started.body.entry).toMatchObject({
      status: 'IN_CONSULTATION',
      version: 3,
      assignedDoctorId: fx.doctorA1.profile.id,
    });
    expect(started.body.entry.startedAt).toBeTruthy();
    expect(started.body.consultation).toMatchObject({
      queueEntryId: id,
      status: 'IN_PROGRESS',
      doctorId: fx.doctorA1.profile.id,
    });
    expect(publishMessages().map((message) => message.event)).toEqual([
      'queue.entry.updated',
      'queue.entry.updated',
      'consultation.started',
      'consultation.started',
      'display.state.changed',
    ]);

    const completed = await nurse
      .post(`/api/queue/entries/${id}/complete`)
      .set(ORIGIN)
      .send({ expectedVersion: 3 });
    expect(completed.status).toBe(200);
    expect(completed.body.entry).toMatchObject({
      status: 'COMPLETED',
      version: 4,
    });
    expect(completed.body.entry.completedAt).toBeTruthy();
    expect(completed.body.entry.endedAt).toBeTruthy();
    expect(completed.body.entry.allocation).toBeNull();

    const released = await prisma.doctorAllocation.findFirst({
      where: { queueEntryId: id },
    });
    expect(released.releasedAt).toBeTruthy();

    const queueEvents = await prisma.queueEvent.findMany({
      where: { queueEntryId: id },
      orderBy: { createdAt: 'asc' },
    });
    expect(queueEvents.map((event) => event.type)).toEqual([
      'created',
      'allocated',
      'called',
      'started',
      'completed',
    ]);

    const audits = await prisma.auditLog.findMany({
      where: { clinicId: fx.clinicA.id, entityId: id },
    });
    expect(audits.map((row) => row.action).sort()).toEqual(
      [
        'queue.entry_called',
        'queue.entry_completed',
        'queue.entry_created',
        'queue.manually_allocated',
        'queue.consultation_started',
      ].sort(),
    );
    expect(
      await prisma.auditLog.count({
        where: { clinicId: fx.clinicA.id, action: 'queue.manually_allocated' },
      }),
    ).toBe(1);

    // Completed entry rejects further transitions.
    const revive = await doctor
      .post(`/api/queue/entries/${id}/start`)
      .set(ORIGIN)
      .send({ expectedVersion: 4 });
    expect(revive.status).toBe(409);
    expect(revive.body.error.code).toBe('INVALID_STATUS_TRANSITION');

    const completedList = await reception.get('/api/queue').query({ status: 'COMPLETED' });
    expect(completedList.status).toBe(200);
    expect(completedList.body.entries.map((entry) => entry.id)).toEqual([id]);
  });

  it('broadcasts clinic-wide sanitized display state changes from doctor queue actions', async () => {
    const doctor = await signIn(fx.doctorA1.email);
    const counterDate = new Date(`${todayKey()}T00:00:00.000Z`);
    const now = Date.now();

    const firstPatient = await createPatient({
      clinicId: fx.clinicA.id,
      createdById: fx.adminA.user.id,
      patientCode: 'D-0001',
      fullName: 'Display Secret One',
      phone: '9800000001',
    });
    const secondPatient = await createPatient({
      clinicId: fx.clinicA.id,
      createdById: fx.adminA.user.id,
      patientCode: 'D-0002',
      fullName: 'Display Secret Two',
      phone: '9800000002',
    });

    const firstEntry = await createQueueEntry({
      clinicId: fx.clinicA.id,
      patientId: firstPatient.id,
      createdById: fx.adminA.user.id,
      tokenNumber: 1,
      status: 'WAITING',
      priority: 'NORMAL',
      assignedDoctorId: fx.doctorA1.profile.id,
      counterDate,
      waitingSince: new Date(now - 10 * 60_000),
    });
    await prisma.queueEntry.update({
      where: { id: firstEntry.id },
      data: { departmentId: fx.departmentA.id },
    });
    await createQueueEntry({
      clinicId: fx.clinicA.id,
      patientId: secondPatient.id,
      createdById: fx.adminA.user.id,
      tokenNumber: 2,
      status: 'WAITING',
      priority: 'NORMAL',
      assignedDoctorId: fx.doctorA2.profile.id,
      counterDate,
      waitingSince: new Date(now - 5 * 60_000),
    });

    published.length = 0;
    const called = await doctor
      .post(`/api/queue/entries/${firstEntry.id}/call`)
      .set(ORIGIN)
      .send({ expectedVersion: 1 });
    expect(called.status).toBe(200);

    const started = await doctor
      .post(`/api/queue/entries/${firstEntry.id}/start`)
      .set(ORIGIN)
      .send({ expectedVersion: 2 });
    expect(started.status).toBe(200);
    const consultationId = started.body.consultation.id;

    const displayMessages = () =>
      publishMessages().filter((message) => message.event === 'display.state.changed');

    const startedDisplay = displayMessages().at(-1);
    expect(startedDisplay.topic).toBe(`clinic:${fx.clinicA.id}:display`);
    expect(Object.keys(startedDisplay.payload.data).sort()).toEqual([
      'currentRoom',
      'currentToken',
      'upcomingTokens',
      'updatedAt',
    ]);
    expect(startedDisplay.payload.data).toMatchObject({
      currentToken: 1,
      currentRoom: 'General Medicine',
      upcomingTokens: [2],
    });

    const publicDisplay = await doctor.get(`/api/public/display/${fx.clinicA.slug}`);
    expect(publicDisplay.status).toBe(200);
    expect(publicDisplay.body.current[0]).toMatchObject({
      tokenNumber: 1,
      doctorLabel: 'Dr Aayush Sharma',
      roomLabel: 'General Medicine',
    });
    expect(publicDisplay.body.upcoming.map((entry) => entry.tokenNumber)).toEqual([2]);

    const completed = await doctor
      .post(`/api/consultations/${consultationId}/complete`)
      .set(ORIGIN)
      .send({ expectedVersion: 1, diagnosis: 'Display test complete' });
    expect(completed.status).toBe(200);

    const allDisplay = displayMessages();
    expect(allDisplay.length).toBe(3);
    const versions = allDisplay.map((message) => message.payload.entity.version);
    expect(versions).toEqual([...versions].sort((a, b) => a - b));
    expect(new Set(versions).size).toBe(versions.length);
    for (const message of allDisplay) {
      expect(message.payload.entity).toMatchObject({
        type: 'display_state',
        id: fx.clinicA.id,
      });
      expect(Object.keys(message.payload.data).sort()).toEqual([
        'currentRoom',
        'currentToken',
        'upcomingTokens',
        'updatedAt',
      ]);
    }
    expect(allDisplay.at(-1).payload.data).toMatchObject({
      currentToken: null,
      currentRoom: null,
      upcomingTokens: [2],
    });
    const serialized = JSON.stringify(allDisplay);
    expect(serialized).not.toContain('Display Secret One');
    expect(serialized).not.toContain('Display Secret Two');
    expect(serialized).not.toContain('9800000001');
    expect(serialized).not.toContain('9800000002');
    expect(serialized).not.toContain('Dr Aayush Sharma');
    expect(serialized).not.toContain('Dr Bina Thapa');
    await assertRealtimePayloadPrivacy(fx.clinicA.id);
  });

  it('skips, releases allocation, re-enters with carried wait credit and enforces limits', async () => {
    const reception = await signIn(fx.receptionA.email);

    const created = await walkIn(reception, {
      patient: { fullName: 'Skip Patient', phone: '9866666661' },
      doctorId: fx.doctorA1.profile.id,
      overrideReason: 'Manual assignment for skip test',
    });
    expect(created.status).toBe(201);
    const originalId = created.body.entry.id;

    // Give the original entry 10 minutes of accrued wait credit.
    await prisma.queueEntry.update({
      where: { id: originalId },
      data: { waitingSince: new Date(Date.now() - 10 * 60 * 1000) },
    });

    const skipped = await reception
      .post(`/api/queue/entries/${originalId}/skip`)
      .set(ORIGIN)
      .send({ reasonCode: 'PATIENT_NOT_PRESENT', expectedVersion: 1 });
    expect(skipped.status).toBe(200);
    expect(skipped.body.entry).toMatchObject({
      status: 'SKIPPED',
      version: 2,
    });
    expect(skipped.body.entry.skippedAt).toBeTruthy();
    expect(skipped.body.entry.allocation).toBeNull();
    const firstAllocation = await prisma.doctorAllocation.findFirst({
      where: { queueEntryId: originalId },
    });
    expect(firstAllocation.releasedAt).toBeTruthy();

    const skipEvents = await prisma.queueEvent.findMany({
      where: { queueEntryId: originalId, type: 'skipped' },
    });
    expect(skipEvents[0].metadata).toMatchObject({
      reasonCode: 'PATIENT_NOT_PRESENT',
      tokenNumber: 1,
    });

    // Re-entry creates a new linked entry with wait credit and preserves doctor.
    const reentered = await reception
      .post(`/api/queue/entries/${originalId}/reenter`)
      .set(ORIGIN)
      .send({ expectedVersion: 2 });
    expect(reentered.status).toBe(201);
    expect(reentered.body.reentryOfId).toBe(originalId);
    expect(reentered.body.carriedWaitSeconds).toBeGreaterThanOrEqual(600);
    expect(reentered.body.entry).toMatchObject({
      status: 'WAITING',
      tokenNumber: 2,
      reentryOfId: originalId,
      assignedDoctorId: fx.doctorA1.profile.id,
      priority: 'NORMAL',
      version: 1,
    });
    expect(reentered.body.entry.carriedWaitSeconds).toBeGreaterThanOrEqual(600);
    expect(reentered.body.entry.allocation).toMatchObject({
      method: 'AUTO',
      doctorId: fx.doctorA1.profile.id,
    });
    expect(reentered.body.entry.allocation.explanation.note).toContain('Previous doctor preserved');
    expect(reentered.body.allocationDecision).toMatchObject({
      decision: 'ALLOCATED',
      method: 'AUTO',
      doctorId: fx.doctorA1.profile.id,
    });

    const reentryEvents = await prisma.queueEvent.findMany({
      where: { queueEntryId: reentered.body.entry.id },
    });
    expect(reentryEvents.map((event) => event.type)).toEqual(['reentered', 'allocated']);

    const duplicateReentry = await reception
      .post(`/api/queue/entries/${originalId}/reenter`)
      .set(ORIGIN)
      .send({ expectedVersion: 2 });
    expect(duplicateReentry.status).toBe(409);
    expect(duplicateReentry.body.error.code).toBe('REENTRY_ALREADY_CREATED');

    // Same-day chain limit: three re-entries are allowed, the fourth is rejected.
    let current = reentered.body.entry;
    for (let index = 0; index < 2; index += 1) {
      const nextSkip = await reception
        .post(`/api/queue/entries/${current.id}/skip`)
        .set(ORIGIN)
        .send({ reasonCode: 'OTHER', expectedVersion: 1 });
      expect(nextSkip.status).toBe(200);
      const nextReentry = await reception
        .post(`/api/queue/entries/${current.id}/reenter`)
        .set(ORIGIN)
        .send({ expectedVersion: 2 });
      expect(nextReentry.status).toBe(201);
      current = nextReentry.body.entry;
    }
    const finalSkip = await reception
      .post(`/api/queue/entries/${current.id}/skip`)
      .set(ORIGIN)
      .send({ reasonCode: 'OTHER', expectedVersion: 1 });
    expect(finalSkip.status).toBe(200);
    const overLimit = await reception
      .post(`/api/queue/entries/${current.id}/reenter`)
      .set(ORIGIN)
      .send({ expectedVersion: 2 });
    expect(overLimit.status).toBe(422);
    expect(overLimit.body.error.code).toBe('REENTRY_LIMIT_REACHED');

    // A skipped entry from a previous clinic day cannot be re-entered today.
    const yesterdayKey = addDaysToDateKey(todayKey(), -1);
    const patient = await createPatientVia(reception, 'Old Skip Patient', '9866666662');
    const oldEntry = await createQueueEntry({
      clinicId: fx.clinicA.id,
      patientId: patient.id,
      createdById: fx.receptionA.user.id,
      tokenNumber: 1,
      status: 'SKIPPED',
      counterDate: new Date(`${yesterdayKey}T00:00:00.000Z`),
    });
    const oldReentry = await reception
      .post(`/api/queue/entries/${oldEntry.id}/reenter`)
      .set(ORIGIN)
      .send({ expectedVersion: 1 });
    expect(oldReentry.status).toBe(422);
    expect(oldReentry.body.error.code).toBe('REENTRY_DAY_CLOSED');
  });

  it('manually allocates and reallocates entries with single active allocation', async () => {
    const reception = await signIn(fx.receptionA.email);
    const admin = await signIn(fx.adminA.email);

    const created = await walkIn(reception, {
      patient: { fullName: 'Allocation Patient', phone: '9877777771' },
    });
    const id = created.body.entry.id;
    expect(created.body.entry.assignedDoctorId).toBeNull();

    // Manual allocate to doctor A1.
    const first = await reception
      .post(`/api/queue/entries/${id}/allocate`)
      .set(ORIGIN)
      .send({
        doctorId: fx.doctorA1.profile.id,
        overrideReason: 'Patient asked for Dr Aayush',
        expectedVersion: 1,
      });
    expect(first.status).toBe(200);
    expect(first.body.entry).toMatchObject({
      assignedDoctorId: fx.doctorA1.profile.id,
      version: 2,
    });
    expect(first.body.entry.allocation).toMatchObject({
      doctorId: fx.doctorA1.profile.id,
      method: 'MANUAL',
      overrideReason: 'Patient asked for Dr Aayush',
    });
    expect(first.body.entry.allocation.explanation).toMatchObject({
      method: 'MANUAL',
      chosenDoctorId: fx.doctorA1.profile.id,
      previousDoctorId: null,
    });

    // Reallocate to doctor A2: previous allocation is released, new one active.
    const second = await admin
      .post(`/api/queue/entries/${id}/allocate`)
      .set(ORIGIN)
      .send({
        doctorId: fx.doctorA2.profile.id,
        overrideReason: 'Balance load between doctors',
        expectedVersion: 2,
      });
    expect(second.status).toBe(200);
    expect(second.body.entry).toMatchObject({
      assignedDoctorId: fx.doctorA2.profile.id,
      version: 3,
    });
    expect(second.body.entry.allocation).toMatchObject({
      doctorId: fx.doctorA2.profile.id,
      method: 'MANUAL',
      overrideReason: 'Balance load between doctors',
    });
    expect(second.body.entry.allocation.explanation.previousDoctorId).toBe(
      fx.doctorA1.profile.id,
    );

    const allocations = await prisma.doctorAllocation.findMany({
      where: { queueEntryId: id },
      orderBy: { allocatedAt: 'asc' },
    });
    expect(allocations).toHaveLength(2);
    expect(allocations[0].releasedAt).toBeTruthy();
    expect(allocations[1].releasedAt).toBeNull();
    expect(
      await prisma.doctorAllocation.count({
        where: { queueEntryId: id, releasedAt: null },
      }),
    ).toBe(1);

    // Missing reason / stale version / non-allocatable status are rejected.
    const missingReason = await reception
      .post(`/api/queue/entries/${id}/allocate`)
      .set(ORIGIN)
      .send({ doctorId: fx.doctorA1.profile.id, expectedVersion: 3 });
    expect(missingReason.status).toBe(400);

    const stale = await reception
      .post(`/api/queue/entries/${id}/allocate`)
      .set(ORIGIN)
      .send({
        doctorId: fx.doctorA1.profile.id,
        overrideReason: 'Stale update',
        expectedVersion: 1,
      });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');

    const called = await reception
      .post(`/api/queue/entries/${id}/call`)
      .set(ORIGIN)
      .send({ expectedVersion: 3 });
    expect(called.status).toBe(200);
    const started = await admin
      .post(`/api/queue/entries/${id}/start`)
      .set(ORIGIN)
      .send({ expectedVersion: 4 });
    expect(started.status).toBe(200);
    const notAllocatable = await reception
      .post(`/api/queue/entries/${id}/allocate`)
      .set(ORIGIN)
      .send({
        doctorId: fx.doctorA1.profile.id,
        overrideReason: 'During consult',
        expectedVersion: 5,
      });
    expect(notAllocatable.status).toBe(422);
    expect(notAllocatable.body.error.code).toBe('NOT_ALLOCATABLE');

    const detail = await reception.get(`/api/queue/entries/${id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.allocations).toHaveLength(2);
    expect(detail.body.allocations.filter((row) => row.releasedAt === null)).toHaveLength(1);
    expect(detail.body.allocations.filter((row) => row.releasedAt !== null)).toHaveLength(1);
  });

  it('lets a doctor self-claim an unassigned entry and enforces doctor RLS visibility', async () => {
    const reception = await signIn(fx.receptionA.email);
    const doctor1 = await signIn(fx.doctorA1.email);
    const doctor2 = await signIn(fx.doctorA2.email);

    const created = await walkIn(reception, {
      patient: { fullName: 'Self Claim Patient', phone: '9888888881' },
    });
    const id = created.body.entry.id;

    // Doctor cannot see another doctor's entry (RLS hides it).
    const assigned = await reception
      .post(`/api/queue/entries/${id}/allocate`)
      .set(ORIGIN)
      .send({
        doctorId: fx.doctorA1.profile.id,
        overrideReason: 'Assign to A1',
        expectedVersion: 1,
      });
    expect(assigned.status).toBe(200);
    const otherDoctorView = await doctor2.get(`/api/queue/entries/${id}`);
    expect(otherDoctorView.status).toBe(404);
    const otherDoctorCall = await doctor2
      .post(`/api/queue/entries/${id}/call`)
      .set(ORIGIN)
      .send({ expectedVersion: 2 });
    expect(otherDoctorCall.status).toBe(404);

    // Create a second unassigned entry; doctor1 calls it and self-claims.
    const unassigned = await walkIn(reception, {
      patient: { fullName: 'Unassigned Patient', phone: '9888888882' },
    });
    const unassignedId = unassigned.body.entry.id;
    published.length = 0;
    const called = await doctor1
      .post(`/api/queue/entries/${unassignedId}/call`)
      .set(ORIGIN)
      .send({ expectedVersion: 1 });
    expect(called.status).toBe(200);
    expect(called.body.entry).toMatchObject({
      status: 'CALLED',
      assignedDoctorId: fx.doctorA1.profile.id,
      version: 2,
    });
    expect(called.body.entry.allocation).toMatchObject({
      doctorId: fx.doctorA1.profile.id,
      method: 'AUTO',
    });
    expect(called.body.entry.allocation.explanation.note).toContain('self-assigned');

    const allocationEvents = publishMessages().filter(
      (message) => message.event === 'queue.allocation.updated',
    );
    expect(allocationEvents).toHaveLength(2);
    expect(
      await prisma.queueEvent.count({
        where: { queueEntryId: unassignedId, type: 'allocated' },
      }),
    ).toBe(1);

    // Doctor can change priority on their own entry, then start and complete.
    const priority = await doctor1
      .patch(`/api/queue/entries/${unassignedId}/priority`)
      .set(ORIGIN)
      .send({ priority: 'HIGH', reason: 'Doctor triage', expectedVersion: 2 });
    expect(priority.status).toBe(200);
    expect(priority.body.entry.priority).toBe('HIGH');

    const started = await doctor1
      .post(`/api/queue/entries/${unassignedId}/start`)
      .set(ORIGIN)
      .send({ expectedVersion: 3 });
    expect(started.status).toBe(200);
    expect(started.body.entry.status).toBe('IN_CONSULTATION');

    // Direct RLS: a doctor cannot update another doctor's row to self.
    const rlsUpdate = await withTenant(
      {
        userId: fx.doctorA2.user.id,
        clinicId: fx.clinicA.id,
        role: 'DOCTOR',
        doctorId: fx.doctorA2.profile.id,
      },
      (tx) =>
        tx.queueEntry.updateMany({
          where: { id },
          data: { assignedDoctorId: fx.doctorA2.profile.id },
        }),
    );
    expect(rlsUpdate.count).toBe(0);

    // List is scoped by RLS for doctors; only own/unassigned rows are visible,
    // and filtering by another doctor is rejected.
    const doctorList = await doctor2.get('/api/queue');
    expect(doctorList.status).toBe(200);
    expect(doctorList.body.entries.map((entry) => entry.id)).toEqual([]);
    const crossFilter = await doctor2.get('/api/queue').query({
      doctorId: fx.doctorA1.profile.id,
    });
    expect(crossFilter.status).toBe(403);
  });

  it('cancels with a reason, releases allocations, and rejects invalid cancel bodies', async () => {
    const reception = await signIn(fx.receptionA.email);
    const created = await walkIn(reception, {
      patient: { fullName: 'Cancel Patient', phone: '9899999991' },
      doctorId: fx.doctorA2.profile.id,
      overrideReason: 'Assigned for cancellation test',
    });
    const id = created.body.entry.id;

    const noReason = await reception
      .post(`/api/queue/entries/${id}/cancel`)
      .set(ORIGIN)
      .send({ expectedVersion: 1 });
    expect(noReason.status).toBe(400);

    published.length = 0;
    const cancelled = await reception
      .post(`/api/queue/entries/${id}/cancel`)
      .set(ORIGIN)
      .send({ cancelReason: 'Patient left before consult', expectedVersion: 1 });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.entry).toMatchObject({
      status: 'CANCELLED',
      cancelReason: 'Patient left before consult',
      version: 2,
    });
    expect(cancelled.body.entry.allocation).toBeNull();
    expect(
      await prisma.doctorAllocation.count({
        where: { queueEntryId: id, releasedAt: null },
      }),
    ).toBe(0);
    const cancelEvent = await prisma.queueEvent.findFirst({
      where: { queueEntryId: id, type: 'cancelled' },
    });
    expect(cancelEvent).toBeTruthy();
    expect(cancelEvent.metadata).toEqual({ tokenNumber: 1 });
    expect(publishMessages().some((message) => message.event === 'queue.entry.updated')).toBe(true);

    const cancelAgain = await reception
      .post(`/api/queue/entries/${id}/cancel`)
      .set(ORIGIN)
      .send({ cancelReason: 'Again', expectedVersion: 2 });
    expect(cancelAgain.status).toBe(409);
    expect(cancelAgain.body.error.code).toBe('INVALID_STATUS_TRANSITION');
  });

  it('isolates queue data across clinics and denies cross-tenant mutations', async () => {
    const receptionA = await signIn(fx.receptionA.email);
    const adminB = await signIn(fx.adminB.email);

    const created = await walkIn(receptionA, {
      patient: { fullName: 'Clinic A Patient', phone: '9800000001' },
      doctorId: fx.doctorA1.profile.id,
      overrideReason: 'Clinic A doctor',
    });
    expect(created.status).toBe(201);

    const listB = await adminB.get('/api/queue');
    expect(listB.status).toBe(200);
    expect(listB.body.entries).toEqual([]);
    expect(listB.body.counterDate).toBeUndefined();
    expect(listB.body.counts.total).toBe(0);

    const countersB = await adminB.get('/api/queue/counters');
    expect(countersB.status).toBe(200);
    expect(countersB.body).toMatchObject({
      lastIssuedTokenNumber: 0,
      nextTokenNumber: 1,
      issuedCount: 0,
    });

    const detailB = await adminB.get(`/api/queue/entries/${created.body.entry.id}`);
    expect(detailB.status).toBe(404);
    const callB = await adminB
      .post(`/api/queue/entries/${created.body.entry.id}/call`)
      .set(ORIGIN)
      .send({ expectedVersion: 1 });
    expect(callB.status).toBe(404);

    // Direct RLS check: clinic B tenant transaction cannot read clinic A rows.
    const leaked = await withTenant(
      { userId: fx.adminB.user.id, clinicId: fx.clinicB.id, role: 'CLINIC_ADMIN' },
      (tx) => tx.queueEntry.findMany({ where: { clinicId: fx.clinicA.id } }),
    );
    expect(leaked).toEqual([]);
    const leakedEvents = await withTenant(
      { userId: fx.adminB.user.id, clinicId: fx.clinicB.id, role: 'CLINIC_ADMIN' },
      (tx) => tx.queueEvent.findMany({ where: { clinicId: fx.clinicA.id } }),
    );
    expect(leakedEvents).toEqual([]);

    // Token counters are per clinic.
    const walkInB = await adminB.post('/api/queue/walk-ins').set(ORIGIN).send({
      patient: { fullName: 'Clinic B Patient', phone: '9800000002' },
    });
    expect(walkInB.status).toBe(201);
    expect(walkInB.body.entry.tokenNumber).toBe(1);
  });

  it('returns explicit insufficient-history estimate, then real median-based ranges', async () => {
    const reception = await signIn(fx.receptionA.email);
    const created = await walkIn(reception, {
      patient: { fullName: 'Estimate Patient', phone: '9812340001' },
      departmentId: fx.departmentA.id,
      serviceId: fx.serviceA.id,
      doctorId: fx.doctorA1.profile.id,
      overrideReason: 'Doctor for estimate',
    });
    const id = created.body.entry.id;
    const entryRow = await prisma.queueEntry.findUnique({ where: { id } });

    const empty = await reception.get('/api/queue/estimate').query({ entryId: id });
    expect(empty.status).toBe(200);
    expect(empty.body.estimate).toMatchObject({
      available: false,
      estimate: true,
      label: 'Estimate',
      reason: 'INSUFFICIENT_HISTORY',
      message: 'Not enough consultation history to estimate',
    });

    // Seed six service-specific completed consultations (durations 10..60 min).
    const patient = await prisma.patientProfile.findUnique({ where: { id: entryRow.patientId } });
    const durations = [10, 20, 30, 40, 50, 60];
    const base = new Date('2026-12-01T00:00:00.000Z');
    for (let index = 0; index < durations.length; index += 1) {
      const completedEntry = await prisma.queueEntry.create({
        data: {
          id: crypto.randomUUID(),
          clinicId: fx.clinicA.id,
          counterDate: new Date('2026-12-01T00:00:00.000Z'),
          tokenNumber: index + 1,
          patientId: patient.id,
          departmentId: fx.departmentA.id,
          serviceId: fx.serviceA.id,
          priority: 'NORMAL',
          status: 'COMPLETED',
          waitingSince: base,
          assignedDoctorId: fx.doctorA1.profile.id,
          startedAt: base,
          completedAt: new Date(base.getTime() + durations[index] * 60000),
          createdById: fx.receptionA.user.id,
          version: 1,
        },
      });
      const startedAt = new Date(base.getTime() + index * 60 * 60000);
      await prisma.consultation.create({
        data: {
          id: crypto.randomUUID(),
          clinicId: fx.clinicA.id,
          patientId: patient.id,
          doctorId: fx.doctorA1.profile.id,
          queueEntryId: completedEntry.id,
          status: 'COMPLETED',
          startedAt,
          completedAt: new Date(startedAt.getTime() + durations[index] * 60000),
          createdById: fx.doctorA1.user.id,
          updatedById: fx.doctorA1.user.id,
        },
      });
    }
    await addTodayAvailability(fx.doctorA1.profile.id);
    await addTodayAvailability(fx.doctorA2.profile.id);

    const estimate = await reception.get('/api/queue/estimate').query({ entryId: id });
    expect(estimate.status).toBe(200);
    expect(estimate.body.estimate).toMatchObject({
      available: true,
      estimate: true,
      label: 'Estimate',
      basis: 'service',
      sampleSize: 6,
      medianConsultationMinutes: 35,
      activeDoctors: 2,
      waitingAhead: 0,
      queuePosition: 1,
      lowMinutes: 0,
      highMinutes: 35,
    });
    expect(estimate.body.estimate.message).toContain('about 0');
    expect(estimate.body.estimate.message).toContain('35');
    expect(estimate.body.estimate.message).toContain('this service');

    // Add a second waiting entry ahead so the estimate accounts for position.
    const second = await walkIn(reception, {
      patient: { fullName: 'Second Estimate', phone: '9812340002' },
      departmentId: fx.departmentA.id,
      serviceId: fx.serviceA.id,
    });
    const secondId = second.body.entry.id;
    const secondEstimate = await reception.get('/api/queue/estimate').query({
      entryId: secondId,
    });
    expect(secondEstimate.status).toBe(200);
    expect(secondEstimate.body.estimate.available).toBe(true);
    expect(secondEstimate.body.estimate.waitingAhead).toBe(1);

    // A completed entry is no longer waiting.
    const completedEntry = await prisma.queueEntry.findFirst({
      where: { clinicId: fx.clinicA.id, status: 'COMPLETED' },
    });
    const notWaiting = await reception.get('/api/queue/estimate').query({
      entryId: completedEntry.id,
    });
    expect(notWaiting.status).toBe(200);
    expect(notWaiting.body.estimate).toMatchObject({
      available: false,
      reason: 'NOT_WAITING',
    });
  });

  it('does not fail the request when realtime publishing fails and keeps events for drain', async () => {
    const reception = await signIn(fx.receptionA.email);
    const failed = [];
    configureRealtimePublisherForTests({
      fetchImpl: async (_url, init) => {
        failed.push(JSON.parse(init.body));
        return new Response('unavailable', { status: 503 });
      },
      retryDelaysMs: [],
    });

    const response = await walkIn(reception, {
      patient: { fullName: 'Publish Failure', phone: '9823456789' },
      doctorId: fx.doctorA1.profile.id,
      overrideReason: 'Test publish failure',
    });
    expect(response.status).toBe(201);
    expect(response.body.entry.status).toBe('WAITING');
    expect(failed.length).toBeGreaterThan(0);

    const events = await prisma.realtimeEvent.findMany({
      where: { entityId: response.body.entry.id },
    });
    expect(events.length).toBeGreaterThan(0);
    for (const event of events) {
      expect(event.publishedAt).toBeNull();
      expect(event.attempts).toBeGreaterThanOrEqual(1);
      expect(event.lastError).toContain('HTTP 503');
    }
  });
});
