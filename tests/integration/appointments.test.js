import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../server/app.js';
import { addDaysToDateKey, clinicDateKey } from '../../server/lib/clinic-time.js';
import { isExclusionViolation } from '../../server/lib/pg-errors.js';
import { prisma } from '../../server/lib/prisma.js';
import { resetRateLimitsForTests } from '../../server/lib/rate-limit.js';
import { configureRealtimePublisherForTests } from '../../server/lib/realtime-publish.js';
import { APP_ORIGIN, signInAgent } from '../helpers/auth.js';
import { resetDatabase } from '../helpers/db.js';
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

async function createPatient(agent, fullName, phone) {
  const response = await agent
    .post('/api/patients')
    .set(ORIGIN)
    .send({ fullName, phone });
  expect(response.status).toBe(201);
  return response.body.patient;
}

function book(agent, body, headers = {}) {
  return agent
    .post('/api/appointments')
    .set({ ...ORIGIN, ...headers })
    .send({
      doctorId: fx.doctorA1.profile.id,
      serviceId: fx.serviceA.id,
      departmentId: fx.departmentA.id,
      reason: 'Follow-up consultation',
      ...body,
    });
}

async function createLongService() {
  return prisma.service.create({
    data: {
      clinicId: fx.clinicA.id,
      departmentId: fx.departmentA.id,
      name: 'Detailed Consultation',
      code: 'DETAIL30',
      defaultDurationMinutes: 30,
      price: '900.00',
    },
  });
}

describe('appointments module', () => {
  beforeEach(async () => {
    await resetDatabase();
    fx = await buildPhase5Fixtures();
    resetRateLimitsForTests();
    capturePublishes();
  });

  afterEach(() => {
    capturePublishes();
  });

  it('lists active doctors and generates slots from availability and bookings', async () => {
    const reception = await signIn(fx.receptionA.email);
    const doctor1 = await signIn(fx.doctorA1.email);
    const lab = await signIn(fx.labA.email);

    const doctors = await reception.get('/api/appointments/doctors');
    expect(doctors.status).toBe(200);
    expect(doctors.body.doctors.map((doctor) => doctor.id).sort()).toEqual(
      [fx.doctorA1.profile.id, fx.doctorA2.profile.id].sort(),
    );
    expect(doctors.body.doctors.find((d) => d.id === fx.doctorA1.profile.id)).toMatchObject({
      name: 'Dr Aayush Sharma',
      consultationMinutes: 15,
    });

    const labDoctors = await lab.get('/api/appointments/doctors');
    expect(labDoctors.status).toBe(403);

    const slots = await reception.get('/api/appointments/slots').query({
      doctorId: fx.doctorA1.profile.id,
      date: fx.futureDateKey,
      serviceId: fx.serviceA.id,
    });
    expect(slots.status).toBe(200);
    expect(slots.body).toMatchObject({
      doctorId: fx.doctorA1.profile.id,
      doctorName: 'Dr Aayush Sharma',
      date: fx.futureDateKey,
      dayOfWeek: fx.futureDayOfWeek,
      timezone: 'Asia/Kathmandu',
      durationMinutes: 15,
      service: { id: fx.serviceA.id, name: 'General Consultation' },
    });
    expect(slots.body.availability).toHaveLength(1);
    expect(slots.body.slots.map((slot) => slot.startTime)).toEqual([
      '09:00',
      '09:15',
      '09:30',
      '09:45',
    ]);
    expect(slots.body.slots.every((slot) => slot.available && slot.reason === null)).toBe(true);

    const longService = await createLongService();
    const longSlots = await reception.get('/api/appointments/slots').query({
      doctorId: fx.doctorA1.profile.id,
      date: fx.futureDateKey,
      serviceId: longService.id,
    });
    expect(longSlots.status).toBe(200);
    expect(longSlots.body.durationMinutes).toBe(30);
    expect(longSlots.body.slots.map((slot) => slot.startTime)).toEqual([
      '09:00',
      '09:15',
      '09:30',
    ]);
    expect(longSlots.body.slots[0]).toMatchObject({ startTime: '09:00', endTime: '09:30' });

    const noAvailabilityDate = addDaysToDateKey(fx.futureDateKey, 1);
    const emptySlots = await reception.get('/api/appointments/slots').query({
      doctorId: fx.doctorA1.profile.id,
      date: noAvailabilityDate,
    });
    expect(emptySlots.status).toBe(200);
    expect(emptySlots.body.slots).toEqual([]);
    expect(emptySlots.body.availability).toEqual([]);

    const ownSlots = await doctor1.get('/api/appointments/slots').query({
      doctorId: fx.doctorA1.profile.id,
      date: fx.futureDateKey,
    });
    expect(ownSlots.status).toBe(200);
    const otherSlots = await doctor1.get('/api/appointments/slots').query({
      doctorId: fx.doctorA2.profile.id,
      date: fx.futureDateKey,
    });
    expect(otherSlots.status).toBe(403);

    const unknownDoctor = await reception.get('/api/appointments/slots').query({
      doctorId: '00000000-0000-4000-8000-000000000000',
      date: fx.futureDateKey,
    });
    expect(unknownDoctor.status).toBe(404);

    const badDate = await reception.get('/api/appointments/slots').query({
      doctorId: fx.doctorA1.profile.id,
      date: '2026-02-31',
    });
    expect(badDate.status).toBe(400);

    const badQuery = await reception.get('/api/appointments/slots').query({
      doctorId: fx.doctorA1.profile.id,
      date: fx.futureDateKey,
      extra: 'nope',
    });
    expect(badQuery.status).toBe(400);
  });

  it('books from available slots with idempotency, blocks double-booking, and enforces DB exclusion', async () => {
    const reception = await signIn(fx.receptionA.email);
    const adminB = await signIn(fx.adminB.email);

    const patient1 = await createPatient(reception, 'Sita Gurung', '9801111111');
    const patient2 = await createPatient(reception, 'Ram Thapa', '9802222222');
    await createPatient(adminB, 'Clinic B Patient', '9803333333');

    const key = { 'Idempotency-Key': 'appointment-create-0001' };
    const first = await book(
      reception,
      { patientId: patient1.id, scheduledStart: fx.slotIso(fx.futureDateKey, '09:00') },
      key,
    );
    expect(first.status).toBe(201);
    expect(first.body.appointment).toMatchObject({
      clinicId: fx.clinicA.id,
      patientId: patient1.id,
      doctorId: fx.doctorA1.profile.id,
      doctorName: 'Dr Aayush Sharma',
      departmentId: fx.departmentA.id,
      departmentName: 'General Medicine',
      serviceId: fx.serviceA.id,
      serviceName: 'General Consultation',
      scheduledStart: new Date(fx.slotIso(fx.futureDateKey, '09:00')).toISOString(),
      scheduledEnd: new Date(fx.slotIso(fx.futureDateKey, '09:15')).toISOString(),
      status: 'SCHEDULED',
      reason: 'Follow-up consultation',
      version: 1,
      queueEntry: null,
      patient: {
        id: patient1.id,
        patientCode: 'CLN-000001',
        fullName: 'Sita Gurung',
        phone: '9801111111',
      },
    });

    const messages = publishMessages();
    expect(messages).toHaveLength(2);
    expect(messages.map((message) => message.topic).sort()).toEqual(
      [
        `clinic:${fx.clinicA.id}:appointments`,
        `clinic:${fx.clinicA.id}:doctor:${fx.doctorA1.profile.id}`,
      ].sort(),
    );
    for (const message of messages) {
      expect(message.event).toBe('appointment.created');
      expect(message.payload).toMatchObject({
        v: 1,
        type: 'appointment.created',
        clinicId: fx.clinicA.id,
        entity: { type: 'appointment', id: first.body.appointment.id, version: 1 },
      });
      expect(Object.keys(message.payload.data).sort()).toEqual([
        'doctorId',
        'scheduledEnd',
        'scheduledStart',
        'status',
      ]);
    }
    const publishText = JSON.stringify(published);
    expect(publishText).not.toContain('Sita Gurung');
    expect(publishText).not.toContain('9801111111');

    const audit = await prisma.auditLog.findFirst({
      where: { clinicId: fx.clinicA.id, action: 'appointment.created' },
    });
    expect(audit?.entityId).toBe(first.body.appointment.id);
    expect(audit?.metadata).toMatchObject({ doctorId: fx.doctorA1.profile.id, status: 'SCHEDULED' });

    const replay = await book(
      reception,
      { patientId: patient1.id, scheduledStart: fx.slotIso(fx.futureDateKey, '09:00') },
      key,
    );
    expect(replay.status).toBe(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body.appointment.id).toBe(first.body.appointment.id);
    expect(await prisma.appointment.count({ where: { clinicId: fx.clinicA.id } })).toBe(1);
    expect(publishMessages()).toHaveLength(2);

    const mismatched = await book(
      reception,
      { patientId: patient2.id, scheduledStart: fx.slotIso(fx.futureDateKey, '09:00') },
      key,
    );
    expect(mismatched.status).toBe(409);
    expect(mismatched.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');

    const sameSlot = await book(reception, {
      patientId: patient2.id,
      scheduledStart: fx.slotIso(fx.futureDateKey, '09:00'),
    });
    expect(sameSlot.status).toBe(409);
    expect(sameSlot.body.error.code).toBe('APPOINTMENT_CONFLICT');

    const slots = await reception.get('/api/appointments/slots').query({
      doctorId: fx.doctorA1.profile.id,
      date: fx.futureDateKey,
    });
    expect(slots.body.slots[0]).toMatchObject({ startTime: '09:00', available: false, reason: 'BOOKED' });
    expect(slots.body.slots[1]).toMatchObject({ startTime: '09:15', available: true, reason: null });
  });

  it('validates create permissions, cross-clinic references, off-grid slots, and partial overlaps', async () => {
    const reception = await signIn(fx.receptionA.email);
    const nurse = await signIn(fx.nurseA.email);
    const doctor = await signIn(fx.doctorA1.email);
    const lab = await signIn(fx.labA.email);
    const adminA = await signIn(fx.adminA.email);
    const adminB = await signIn(fx.adminB.email);

    const patient1 = await createPatient(reception, 'Sita Gurung', '9801111111');
    const patient2 = await createPatient(reception, 'Ram Thapa', '9802222222');
    const patientB = await createPatient(adminB, 'Clinic B Patient', '9803333333');

    const base = { patientId: patient1.id, scheduledStart: fx.slotIso(fx.futureDateKey, '09:00') };
    expect((await book(doctor, base)).status).toBe(403);
    expect((await book(lab, base)).status).toBe(403);

    const crossPatient = await book(adminA, {
      ...base,
      patientId: patientB.id,
    });
    expect(crossPatient.status).toBe(404);
    expect(crossPatient.body.error.code).toBe('NOT_FOUND');

    const crossDoctor = await book(adminA, {
      ...base,
      doctorId: fx.doctorB1.profile.id,
    });
    expect(crossDoctor.status).toBe(404);

    const crossService = await book(adminA, {
      ...base,
      serviceId: fx.serviceB.id,
    });
    expect(crossService.status).toBe(404);

    const crossDepartment = await book(adminA, {
      ...base,
      departmentId: fx.departmentB.id,
    });
    expect(crossDepartment.status).toBe(404);

    const offGrid = await book(adminA, {
      patientId: patient1.id,
      scheduledStart: fx.slotIso(fx.futureDateKey, '09:07'),
    });
    expect(offGrid.status).toBe(409);
    expect(offGrid.body.error.code).toBe('SLOT_UNAVAILABLE');

    const unavailableDay = await book(adminA, {
      patientId: patient1.id,
      scheduledStart: fx.slotIso(addDaysToDateKey(fx.futureDateKey, 1), '09:00'),
    });
    expect(unavailableDay.status).toBe(409);
    expect(unavailableDay.body.error.code).toBe('SLOT_UNAVAILABLE');

    const nonJson = await adminA
      .post('/api/appointments')
      .set(ORIGIN)
      .set('Content-Type', 'text/plain')
      .send('not json');
    expect(nonJson.status).toBe(415);

    const missingReason = await adminA.post('/api/appointments').set(ORIGIN).send({
      patientId: patient1.id,
      doctorId: fx.doctorA1.profile.id,
      scheduledStart: fx.slotIso(fx.futureDateKey, '09:00'),
    });
    expect(missingReason.status).toBe(201);
    expect(missingReason.body.appointment.reason).toBeNull();

    // Partial overlap through a 30-minute service booked before a 15-minute slot.
    const longService = await createLongService();
    const longBooking = await book(nurse, {
      patientId: patient1.id,
      doctorId: fx.doctorA2.profile.id,
      serviceId: longService.id,
      scheduledStart: fx.slotIso(fx.futureDateKey, '09:00'),
    });
    expect(longBooking.status).toBe(201);
    expect(longBooking.body.appointment.scheduledEnd).toBe(
      new Date(fx.slotIso(fx.futureDateKey, '09:30')).toISOString(),
    );

    const overlapping = await book(reception, {
      patientId: patient2.id,
      doctorId: fx.doctorA2.profile.id,
      scheduledStart: fx.slotIso(fx.futureDateKey, '09:15'),
    });
    expect(overlapping.status).toBe(409);
    expect(overlapping.body.error.code).toBe('APPOINTMENT_CONFLICT');

    let dbExclusion = null;
    try {
      await prisma.appointment.create({
        data: {
          clinicId: fx.clinicA.id,
          patientId: patient2.id,
          doctorId: fx.doctorA1.profile.id,
          createdById: fx.adminA.user.id,
          scheduledStart: new Date(fx.slotIso(fx.futureDateKey, '09:05')),
          scheduledEnd: new Date(fx.slotIso(fx.futureDateKey, '09:20')),
          status: 'SCHEDULED',
        },
      });
    } catch (error) {
      dbExclusion = error;
    }
    expect(dbExclusion).toBeTruthy();
    expect(isExclusionViolation(dbExclusion)).toBe(true);
  });

  it('lists and scopes appointments, reschedules, reassigns, enforces transitions and doctor limits', async () => {
    const reception = await signIn(fx.receptionA.email);
    const doctor1 = await signIn(fx.doctorA1.email);
    const doctor2 = await signIn(fx.doctorA2.email);
    const adminB = await signIn(fx.adminB.email);

    const patient1 = await createPatient(reception, 'Patient One', '9801111111');
    const patient2 = await createPatient(reception, 'Patient Two', '9802222222');

    const apt1 = await book(reception, {
      patientId: patient1.id,
      scheduledStart: fx.slotIso(fx.futureDateKey, '09:00'),
    });
    expect(apt1.status).toBe(201);
    const apt2 = await book(reception, {
      patientId: patient2.id,
      doctorId: fx.doctorA2.profile.id,
      scheduledStart: fx.slotIso(fx.futureDateKey, '09:00'),
    });
    expect(apt2.status).toBe(201);
    const apt3 = await book(reception, {
      patientId: patient2.id,
      scheduledStart: fx.slotIso(fx.futureDateKey, '09:15'),
    });
    expect(apt3.status).toBe(201);

    const list = await reception
      .get('/api/appointments')
      .query({ from: fx.futureDateKey, to: fx.futureDateKey });
    expect(list.status).toBe(200);
    expect(list.body.appointments).toHaveLength(3);
    expect(list.body.range).toEqual({
      from: fx.futureDateKey,
      to: fx.futureDateKey,
      timezone: 'Asia/Kathmandu',
    });

    const filtered = await reception
      .get('/api/appointments')
      .query({ from: fx.futureDateKey, to: fx.futureDateKey, doctorId: fx.doctorA2.profile.id });
    expect(filtered.body.appointments.map((a) => a.id)).toEqual([apt2.body.appointment.id]);

    const todayList = await reception.get('/api/appointments');
    expect(todayList.status).toBe(200);
    expect(todayList.body.range.from).toBe(clinicDateKey('Asia/Kathmandu', new Date()));
    expect(todayList.body.appointments).toEqual([]);

    const badRange = await reception
      .get('/api/appointments')
      .query({ from: fx.futureDateKey, to: addDaysToDateKey(fx.futureDateKey, -1) });
    expect(badRange.status).toBe(400);
    const wideRange = await reception
      .get('/api/appointments')
      .query({ from: fx.futureDateKey, to: addDaysToDateKey(fx.futureDateKey, 63) });
    expect(wideRange.status).toBe(400);
    const badStatus = await reception.get('/api/appointments').query({ status: 'NOPE' });
    expect(badStatus.status).toBe(400);
    const badLimit = await reception.get('/api/appointments').query({ limit: '0' });
    expect(badLimit.status).toBe(400);

    const doctorList = await doctor1
      .get('/api/appointments')
      .query({ from: fx.futureDateKey, to: fx.futureDateKey });
    expect(doctorList.status).toBe(200);
    expect(doctorList.body.appointments.map((a) => a.id)).toEqual([
      apt1.body.appointment.id,
      apt3.body.appointment.id,
    ]);

    const doctorOther = await doctor1
      .get('/api/appointments')
      .query({ from: fx.futureDateKey, to: fx.futureDateKey, doctorId: fx.doctorA2.profile.id });
    expect(doctorOther.status).toBe(403);

    const doctorOwnDetail = await doctor1.get(`/api/appointments/${apt1.body.appointment.id}`);
    expect(doctorOwnDetail.status).toBe(200);
    expect(doctorOwnDetail.body.appointment.patient.fullName).toBe('Patient One');
    const doctorOtherDetail = await doctor1.get(`/api/appointments/${apt2.body.appointment.id}`);
    expect(doctorOtherDetail.status).toBe(404);

    const crossClinicDetail = await adminB.get(`/api/appointments/${apt1.body.appointment.id}`);
    expect(crossClinicDetail.status).toBe(404);
    const crossClinicList = await adminB
      .get('/api/appointments')
      .query({ from: fx.futureDateKey, to: fx.futureDateKey });
    expect(crossClinicList.body.appointments).toEqual([]);

    // Reschedule apt1 from 09:00 to 09:30.
    published.length = 0;
    const rescheduled = await reception
      .patch(`/api/appointments/${apt1.body.appointment.id}`)
      .set(ORIGIN)
      .send({
        expectedVersion: 1,
        scheduledStart: fx.slotIso(fx.futureDateKey, '09:30'),
      });
    expect(rescheduled.status).toBe(200);
    expect(rescheduled.body.appointment).toMatchObject({
      scheduledStart: new Date(fx.slotIso(fx.futureDateKey, '09:30')).toISOString(),
      scheduledEnd: new Date(fx.slotIso(fx.futureDateKey, '09:45')).toISOString(),
      version: 2,
    });
    const rescheduledMessages = publishMessages();
    expect(rescheduledMessages).toHaveLength(2);
    expect(rescheduledMessages.every((m) => m.event === 'appointment.updated')).toBe(true);
    const rescheduleAudit = await prisma.auditLog.findFirst({
      where: { clinicId: fx.clinicA.id, action: 'appointment.rescheduled' },
    });
    expect(rescheduleAudit?.metadata).toMatchObject({
      doctorId: fx.doctorA1.profile.id,
      changedFields: ['scheduledStart'],
    });

    const stale = await reception
      .patch(`/api/appointments/${apt1.body.appointment.id}`)
      .set(ORIGIN)
      .send({ expectedVersion: 1, scheduledStart: fx.slotIso(fx.futureDateKey, '09:45') });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');

    // apt2 (doctor A2, 09:00) conflicts with apt3 (doctor A1, 09:15) when moved.
    const conflictMove = await reception
      .patch(`/api/appointments/${apt2.body.appointment.id}`)
      .set(ORIGIN)
      .send({
        doctorId: fx.doctorA1.profile.id,
        scheduledStart: fx.slotIso(fx.futureDateKey, '09:15'),
      });
    expect(conflictMove.status).toBe(409);
    expect(conflictMove.body.error.code).toBe('APPOINTMENT_CONFLICT');

    published.length = 0;
    const reassigned = await reception
      .patch(`/api/appointments/${apt2.body.appointment.id}`)
      .set(ORIGIN)
      .send({
        doctorId: fx.doctorA1.profile.id,
        scheduledStart: fx.slotIso(fx.futureDateKey, '09:00'),
      });
    expect(reassigned.status).toBe(200);
    expect(reassigned.body.appointment).toMatchObject({
      doctorId: fx.doctorA1.profile.id,
      doctorName: 'Dr Aayush Sharma',
      version: 2,
    });
    const reassignMessages = publishMessages();
    expect(reassignMessages).toHaveLength(3);
    expect(reassignMessages.map((m) => m.topic).sort()).toEqual(
      [
        `clinic:${fx.clinicA.id}:appointments`,
        `clinic:${fx.clinicA.id}:doctor:${fx.doctorA1.profile.id}`,
        `clinic:${fx.clinicA.id}:doctor:${fx.doctorA2.profile.id}`,
      ].sort(),
    );

    const combined = await reception
      .patch(`/api/appointments/${apt1.body.appointment.id}`)
      .set(ORIGIN)
      .send({ status: 'CONFIRMED', scheduledStart: fx.slotIso(fx.futureDateKey, '09:45') });
    expect(combined.status).toBe(400);

    const fakeCheckIn = await reception
      .patch(`/api/appointments/${apt1.body.appointment.id}`)
      .set(ORIGIN)
      .send({ status: 'CHECKED_IN' });
    expect(fakeCheckIn.status).toBe(400);

    const reasonOnly = await reception
      .patch(`/api/appointments/${apt1.body.appointment.id}`)
      .set(ORIGIN)
      .send({ cancelReason: 'No reason status' });
    expect(reasonOnly.status).toBe(400);

    const doctorReschedule = await doctor1
      .patch(`/api/appointments/${apt1.body.appointment.id}`)
      .set(ORIGIN)
      .send({ scheduledStart: fx.slotIso(fx.futureDateKey, '09:45') });
    expect(doctorReschedule.status).toBe(403);

    const doctorConfirm = await doctor1
      .patch(`/api/appointments/${apt1.body.appointment.id}`)
      .set(ORIGIN)
      .send({ expectedVersion: 2, status: 'CONFIRMED' });
    expect(doctorConfirm.status).toBe(200);
    expect(doctorConfirm.body.appointment).toMatchObject({ status: 'CONFIRMED', version: 3 });

    const doctorInvalid = await doctor1
      .patch(`/api/appointments/${apt1.body.appointment.id}`)
      .set(ORIGIN)
      .send({ status: 'COMPLETED' });
    expect(doctorInvalid.status).toBe(409);
    expect(doctorInvalid.body.error.code).toBe('INVALID_STATUS_TRANSITION');

    const staffInvalid = await reception
      .patch(`/api/appointments/${apt1.body.appointment.id}`)
      .set(ORIGIN)
      .send({ status: 'IN_PROGRESS' });
    expect(staffInvalid.status).toBe(400);

    const doctorOtherWrite = await doctor2
      .patch(`/api/appointments/${apt1.body.appointment.id}`)
      .set(ORIGIN)
      .send({ status: 'NO_SHOW' });
    expect(doctorOtherWrite.status).toBe(404);

    const noShow = await reception
      .patch(`/api/appointments/${apt1.body.appointment.id}`)
      .set(ORIGIN)
      .send({ status: 'NO_SHOW' });
    expect(noShow.status).toBe(200);
    expect(noShow.body.appointment.status).toBe('NO_SHOW');

    const afterNoShow = await reception
      .patch(`/api/appointments/${apt1.body.appointment.id}`)
      .set(ORIGIN)
      .send({ status: 'CONFIRMED' });
    expect(afterNoShow.status).toBe(409);
    expect(afterNoShow.body.error.code).toBe('INVALID_STATUS_TRANSITION');

    const blockedStatus = await reception
      .patch(`/api/appointments/${apt1.body.appointment.id}`)
      .set(ORIGIN)
      .send({ status: 'CANCELLED', cancelReason: 'Should not bypass cancel' });
    expect(blockedStatus.status).toBe(409);
  });

  it('cancels with a reason, frees the slot, and rejects invalid cancellations', async () => {
    const reception = await signIn(fx.receptionA.email);
    const doctor1 = await signIn(fx.doctorA1.email);
    const adminB = await signIn(fx.adminB.email);

    const patient1 = await createPatient(reception, 'Cancel One', '9801111111');
    const patient2 = await createPatient(reception, 'Cancel Two', '9802222222');
    const patient3 = await createPatient(reception, 'Cancel Three', '9803333333');

    const apt1 = await book(reception, {
      patientId: patient1.id,
      scheduledStart: fx.slotIso(fx.futureDateKey, '09:00'),
    });
    const aptId = apt1.body.appointment.id;

    const noReason = await reception
      .post(`/api/appointments/${aptId}/cancel`)
      .set(ORIGIN)
      .send({});
    expect(noReason.status).toBe(400);

    const doctorCancel = await doctor1
      .post(`/api/appointments/${aptId}/cancel`)
      .set(ORIGIN)
      .send({ cancelReason: 'Doctor cannot cancel' });
    expect(doctorCancel.status).toBe(403);

    const stale = await reception
      .post(`/api/appointments/${aptId}/cancel`)
      .set(ORIGIN)
      .send({ cancelReason: 'Patient request', expectedVersion: 9 });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');

    const crossClinic = await adminB
      .post(`/api/appointments/${aptId}/cancel`)
      .set(ORIGIN)
      .send({ cancelReason: 'Cross clinic' });
    expect(crossClinic.status).toBe(404);

    published.length = 0;
    const cancelled = await reception
      .post(`/api/appointments/${aptId}/cancel`)
      .set(ORIGIN)
      .send({ cancelReason: 'Patient has a fever', expectedVersion: 1 });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.appointment).toMatchObject({
      status: 'CANCELLED',
      cancelReason: 'Patient has a fever',
      version: 2,
    });
    expect(cancelled.body.appointment.cancelledAt).toBeTruthy();

    const messages = publishMessages();
    expect(messages).toHaveLength(2);
    expect(messages.every((m) => m.event === 'appointment.cancelled')).toBe(true);
    const audit = await prisma.auditLog.findFirst({
      where: { clinicId: fx.clinicA.id, action: 'appointment.cancelled', entityId: aptId },
    });
    expect(audit?.metadata).toEqual({ fromStatus: 'SCHEDULED' });

    const again = await reception
      .post(`/api/appointments/${aptId}/cancel`)
      .set(ORIGIN)
      .send({ cancelReason: 'Second attempt' });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('APPOINTMENT_ALREADY_CANCELLED');

    const slots = await reception.get('/api/appointments/slots').query({
      doctorId: fx.doctorA1.profile.id,
      date: fx.futureDateKey,
    });
    expect(slots.body.slots[0]).toMatchObject({ startTime: '09:00', available: true, reason: null });

    const rebook = await book(reception, {
      patientId: patient2.id,
      scheduledStart: fx.slotIso(fx.futureDateKey, '09:00'),
    });
    expect(rebook.status).toBe(201);

    const apt3 = await book(reception, {
      patientId: patient3.id,
      scheduledStart: fx.slotIso(fx.futureDateKey, '09:15'),
    });
    const checkedIn = await reception
      .post(`/api/appointments/${apt3.body.appointment.id}/check-in`)
      .set(ORIGIN)
      .send({});
    expect(checkedIn.status).toBe(200);

    const cancelCheckedIn = await reception
      .post(`/api/appointments/${apt3.body.appointment.id}/cancel`)
      .set(ORIGIN)
      .send({ cancelReason: 'Too late to cancel' });
    expect(cancelCheckedIn.status).toBe(409);
    expect(cancelCheckedIn.body.error.code).toBe('INVALID_STATUS_TRANSITION');

    const cancelMissing = await reception
      .post('/api/appointments/00000000-0000-4000-8000-000000000000/cancel')
      .set(ORIGIN)
      .send({ cancelReason: 'Missing' });
    expect(cancelMissing.status).toBe(404);
  });

  it('checks in atomically, creates queue entries with idempotency, and survives publish failure', async () => {
    const reception = await signIn(fx.receptionA.email);
    const nurse = await signIn(fx.nurseA.email);
    const doctor1 = await signIn(fx.doctorA1.email);

    const patient1 = await createPatient(reception, 'Queue One', '9801111111');
    const patient2 = await createPatient(reception, 'Queue Two', '9802222222');
    const patient3 = await createPatient(reception, 'Queue Three', '9803333333');
    const patient4 = await createPatient(reception, 'Queue Four', '9804444444');

    const slot = (time) => fx.slotIso(fx.futureDateKey, time);
    const apt1 = await book(reception, { patientId: patient1.id, scheduledStart: slot('09:00') });
    const apt2 = await book(reception, { patientId: patient2.id, scheduledStart: slot('09:15') });
    const apt3 = await book(reception, { patientId: patient3.id, scheduledStart: slot('09:30') });
    const apt4 = await book(reception, { patientId: patient1.id, scheduledStart: slot('09:45') });
    const apt5 = await book(reception, {
      patientId: patient4.id,
      doctorId: fx.doctorA2.profile.id,
      scheduledStart: slot('09:00'),
    });
    const apt6 = await book(reception, {
      patientId: patient4.id,
      doctorId: fx.doctorA2.profile.id,
      scheduledStart: slot('09:15'),
    });
    for (const response of [apt1, apt2, apt3, apt4, apt5, apt6]) {
      expect(response.status).toBe(201);
    }

    const todayKey = clinicDateKey('Asia/Kathmandu', new Date());
    const idempotencyKey = { 'Idempotency-Key': 'check-in-key-0001' };
    published.length = 0;
    const firstCheckIn = await reception
      .post(`/api/appointments/${apt1.body.appointment.id}/check-in`)
      .set({ ...ORIGIN, ...idempotencyKey })
      .send({ expectedVersion: 1 });
    expect(firstCheckIn.status).toBe(200);
    expect(firstCheckIn.body.appointment).toMatchObject({
      id: apt1.body.appointment.id,
      status: 'CHECKED_IN',
      version: 2,
      queueEntry: {
        id: firstCheckIn.body.queueEntry.id,
        tokenNumber: 1,
        status: 'WAITING',
      },
    });
    expect(firstCheckIn.body.appointment.checkedInAt).toBeTruthy();
    expect(firstCheckIn.body.queueEntry).toMatchObject({
      tokenNumber: 1,
      counterDate: todayKey,
      status: 'WAITING',
      priority: 'NORMAL',
      assignedDoctorId: fx.doctorA1.profile.id,
      version: 1,
    });

    const firstMessages = publishMessages();
    expect(firstMessages).toHaveLength(5);
    expect(firstMessages.map((m) => m.event).sort()).toEqual([
      'appointment.checked_in',
      'appointment.checked_in',
      'display.state.changed',
      'queue.entry.created',
      'queue.entry.created',
    ]);
    expect(firstMessages.map((m) => m.topic).sort()).toEqual(
      [
        `clinic:${fx.clinicA.id}:appointments`,
        `clinic:${fx.clinicA.id}:display`,
        `clinic:${fx.clinicA.id}:doctor:${fx.doctorA1.profile.id}`,
        `clinic:${fx.clinicA.id}:doctor:${fx.doctorA1.profile.id}`,
        `clinic:${fx.clinicA.id}:queue`,
      ].sort(),
    );
    const publishText = JSON.stringify(published);
    expect(publishText).not.toContain('Queue One');
    expect(publishText).not.toContain('9801111111');
    const appointmentEvent = firstMessages.find((m) => m.event === 'appointment.checked_in');
    expect(appointmentEvent.payload.data).toEqual({
      doctorId: fx.doctorA1.profile.id,
      status: 'CHECKED_IN',
      queueEntryId: firstCheckIn.body.queueEntry.id,
    });
    const queueEvent = firstMessages.find((m) => m.event === 'queue.entry.created');
    expect(queueEvent.payload.data).toEqual({
      tokenNumber: 1,
      priority: 'NORMAL',
      status: 'WAITING',
      doctorId: fx.doctorA1.profile.id,
    });
    const displayEvent = firstMessages.find((m) => m.event === 'display.state.changed');
    expect(displayEvent.payload.data).toEqual({
      currentToken: null,
      currentRoom: null,
      upcomingTokens: [1],
      updatedAt: expect.any(String),
    });
    expect(JSON.stringify(displayEvent)).not.toContain('Patient One');
    expect(JSON.stringify(displayEvent)).not.toContain('9801111111');

    const queueEvents = await prisma.queueEvent.findMany({
      where: { clinicId: fx.clinicA.id, queueEntryId: firstCheckIn.body.queueEntry.id },
    });
    expect(queueEvents).toHaveLength(1);
    expect(queueEvents[0]).toMatchObject({
      type: 'created',
      fromStatus: null,
      toStatus: 'WAITING',
      actorUserId: fx.receptionA.user.id,
    });
    expect(queueEvents[0].metadata).toEqual({
      appointmentId: apt1.body.appointment.id,
      tokenNumber: 1,
    });

    const checkInAudit = await prisma.auditLog.findFirst({
      where: {
        clinicId: fx.clinicA.id,
        action: 'appointment.checked_in',
        entityId: apt1.body.appointment.id,
      },
    });
    expect(checkInAudit?.metadata).toMatchObject({
      queueEntryId: firstCheckIn.body.queueEntry.id,
      tokenNumber: 1,
    });

    const retry = await reception
      .post(`/api/appointments/${apt1.body.appointment.id}/check-in`)
      .set({ ...ORIGIN, ...idempotencyKey })
      .send({ expectedVersion: 1 });
    expect(retry.status).toBe(200);
    expect(retry.headers['idempotent-replayed']).toBe('true');
    expect(retry.body.queueEntry.id).toBe(firstCheckIn.body.queueEntry.id);
    expect(await prisma.queueEntry.count({ where: { clinicId: fx.clinicA.id } })).toBe(1);
    expect(publishMessages()).toHaveLength(5);

    const repeatCheckIn = await reception
      .post(`/api/appointments/${apt1.body.appointment.id}/check-in`)
      .set(ORIGIN)
      .send({});
    expect(repeatCheckIn.status).toBe(409);
    expect(repeatCheckIn.body.error.code).toBe('APPOINTMENT_ALREADY_CHECKED_IN');

    const staleVersion = await reception
      .post(`/api/appointments/${apt1.body.appointment.id}/check-in`)
      .set(ORIGIN)
      .send({ expectedVersion: 1 });
    expect(staleVersion.status).toBe(409);

    const doctorCheckIn = await doctor1
      .post(`/api/appointments/${apt2.body.appointment.id}/check-in`)
      .set(ORIGIN)
      .send({});
    expect(doctorCheckIn.status).toBe(403);

    // Same patient already active in the queue: the whole check-in rolls back.
    const activeConflict = await reception
      .post(`/api/appointments/${apt4.body.appointment.id}/check-in`)
      .set(ORIGIN)
      .send({});
    expect(activeConflict.status).toBe(409);
    expect(activeConflict.body.error.code).toBe('PATIENT_ALREADY_IN_QUEUE');
    const apt4Row = await prisma.appointment.findUnique({
      where: { id: apt4.body.appointment.id },
    });
    expect(apt4Row.status).toBe('SCHEDULED');
    expect(apt4Row.checkedInAt).toBeNull();

    // Cancelled appointment cannot check in.
    const cancelled = await reception
      .post(`/api/appointments/${apt5.body.appointment.id}/cancel`)
      .set(ORIGIN)
      .send({ cancelReason: 'Patient unavailable' });
    expect(cancelled.status).toBe(200);
    const checkInCancelled = await reception
      .post(`/api/appointments/${apt5.body.appointment.id}/check-in`)
      .set(ORIGIN)
      .send({});
    expect(checkInCancelled.status).toBe(409);
    expect(checkInCancelled.body.error.code).toBe('INVALID_STATUS_TRANSITION');

    // Concurrent check-ins issue distinct atomic queue tokens.
    const [checkIn2, checkIn3] = await Promise.all([
      reception
        .post(`/api/appointments/${apt2.body.appointment.id}/check-in`)
        .set(ORIGIN)
        .send({}),
      nurse.post(`/api/appointments/${apt3.body.appointment.id}/check-in`).set(ORIGIN).send({}),
    ]);
    expect(checkIn2.status).toBe(200);
    expect(checkIn3.status).toBe(200);
    expect(
      [checkIn2.body.queueEntry.tokenNumber, checkIn3.body.queueEntry.tokenNumber].sort(),
    ).toEqual([2, 3]);

    const counter = await prisma.queueCounter.findUnique({
      where: {
        clinicId_counterDate: {
          clinicId: fx.clinicA.id,
          counterDate: new Date(`${todayKey}T00:00:00.000Z`),
        },
      },
    });
    expect(counter?.nextValue).toBe(3);

    // Publish failure never fails the check-in; events stay for drain.
    const failingPublished = [];
    configureRealtimePublisherForTests({
      fetchImpl: async (_url, init) => {
        failingPublished.push(JSON.parse(init.body));
        return new Response('unavailable', { status: 503 });
      },
      retryDelaysMs: [],
    });
    const failedPublishCheckIn = await reception
      .post(`/api/appointments/${apt6.body.appointment.id}/check-in`)
      .set(ORIGIN)
      .send({});
    expect(failedPublishCheckIn.status).toBe(200);
    expect(failedPublishCheckIn.body.appointment.status).toBe('CHECKED_IN');
    expect(failedPublishCheckIn.body.queueEntry.tokenNumber).toBe(4);
    expect(failingPublished.length).toBe(1);

    const persisted = await prisma.appointment.findUnique({
      where: { id: apt6.body.appointment.id },
    });
    expect(persisted.status).toBe('CHECKED_IN');
    const queued = await prisma.queueEntry.findFirst({
      where: { appointmentId: apt6.body.appointment.id },
    });
    expect(queued.tokenNumber).toBe(4);

    const unpublished = await prisma.realtimeEvent.findMany({
      where: { entityId: apt6.body.appointment.id, eventType: 'appointment.checked_in' },
    });
    expect(unpublished.length).toBe(2);
    for (const row of unpublished) {
      expect(row.publishedAt).toBeNull();
      expect(row.attempts).toBeGreaterThanOrEqual(1);
      expect(row.lastError).toContain('HTTP 503');
    }
    const unpublishedQueue = await prisma.realtimeEvent.findMany({
      where: { entityId: queued.id, eventType: 'queue.entry.created' },
    });
    expect(unpublishedQueue.length).toBe(2);
    expect(unpublishedQueue.every((row) => row.publishedAt === null)).toBe(true);

    const missingCheckIn = await reception
      .post('/api/appointments/00000000-0000-4000-8000-000000000000/check-in')
      .set(ORIGIN)
      .send({});
    expect(missingCheckIn.status).toBe(404);

    const badCheckInBody = await reception
      .post(`/api/appointments/${apt6.body.appointment.id}/check-in`)
      .set(ORIGIN)
      .send({ unexpected: true });
    expect(badCheckInBody.status).toBe(400);
  });
});
