import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../server/app.js';
import { prisma } from '../../server/lib/prisma.js';
import { resetRateLimitsForTests } from '../../server/lib/rate-limit.js';
import { configureRealtimePublisherForTests } from '../../server/lib/realtime-publish.js';
import { APP_ORIGIN, signInAgent } from '../helpers/auth.js';
import {
  addMembership,
  createClinic,
  createDoctorProfile,
  createUser,
  resetDatabase,
  setActiveClinic,
} from '../helpers/db.js';

const app = createApp();
const PASSWORD = 'TestPassword!2026';

let fx;

async function buildFixtures() {
  const clinicA = await createClinic({
    slug: 'doctor-clinic-a',
    name: 'Doctor Clinic A',
    displayName: 'Doctor Clinic A',
  });
  const clinicB = await createClinic({
    slug: 'doctor-clinic-b',
    name: 'Doctor Clinic B',
    displayName: 'Doctor Clinic B',
  });

  async function addMember({ email, name, clinic, role, withDoctor = false, isPrimary = false }) {
    const user = await createUser({ email, name });
    const membership = await addMembership({
      userId: user.id,
      clinicId: clinic.id,
      role,
      displayName: name,
      isPrimary,
    });
    let profile = null;
    if (withDoctor) {
      profile = await createDoctorProfile({
        clinicId: clinic.id,
        membershipId: membership.id,
        specialty: 'General Practice',
      });
    }
    await setActiveClinic(user.id, clinic.id);
    return { user, membership, profile };
  }

  const adminA = await addMember({
    email: 'doctor-admin-a@test.opdflow.local',
    name: 'Admin A',
    clinic: clinicA,
    role: 'CLINIC_ADMIN',
    isPrimary: true,
  });
  const doctorA = await addMember({
    email: 'doctor-a@test.opdflow.local',
    name: 'Doctor A',
    clinic: clinicA,
    role: 'DOCTOR',
    withDoctor: true,
  });
  const doctorA2 = await addMember({
    email: 'doctor-a2@test.opdflow.local',
    name: 'Doctor A2',
    clinic: clinicA,
    role: 'DOCTOR',
    withDoctor: true,
  });
  const nurseA = await addMember({
    email: 'doctor-nurse-a@test.opdflow.local',
    name: 'Nurse A',
    clinic: clinicA,
    role: 'NURSE',
  });
  const doctorNoProfile = await addMember({
    email: 'doctor-no-profile@test.opdflow.local',
    name: 'Doctor Without Profile',
    clinic: clinicA,
    role: 'DOCTOR',
    withDoctor: false,
  });
  const adminB = await addMember({
    email: 'doctor-admin-b@test.opdflow.local',
    name: 'Admin B',
    clinic: clinicB,
    role: 'CLINIC_ADMIN',
    isPrimary: true,
  });
  const doctorB = await addMember({
    email: 'doctor-b@test.opdflow.local',
    name: 'Doctor B',
    clinic: clinicB,
    role: 'DOCTOR',
    withDoctor: true,
  });

  return {
    clinicA,
    clinicB,
    adminA,
    doctorA,
    doctorA2,
    nurseA,
    doctorNoProfile,
    adminB,
    doctorB,
  };
}

describe('doctor profile and availability', () => {
  beforeEach(async () => {
    await resetDatabase();
    fx = await buildFixtures();
    resetRateLimitsForTests();
  });

  afterEach(() => {
    configureRealtimePublisherForTests({
      fetchImpl: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
      retryDelaysMs: [],
    });
  });

  it('reads doctor profiles for admins and doctors with role and clinic scoping', async () => {
    const admin = await signInAgent(app, 'doctor-admin-a@test.opdflow.local', PASSWORD);
    const missingId = await admin.get('/api/doctor/profile');
    expect(missingId.status).toBe(400);
    expect(missingId.body.error.code).toBe('VALIDATION_ERROR');

    const view = await admin.get(`/api/doctor/profile?doctorId=${fx.doctorA.profile.id}`);
    expect(view.status).toBe(200);
    expect(view.body.profile).toMatchObject({
      id: fx.doctorA.profile.id,
      clinicId: fx.clinicA.id,
      membershipId: fx.doctorA.membership.id,
      specialty: 'General Practice',
      consultationMinutes: 15,
      isAcceptingQueue: true,
    });

    const badQuery = await admin.get('/api/doctor/profile?doctorId=not-a-uuid');
    expect(badQuery.status).toBe(400);
    expect(badQuery.body.error.code).toBe('VALIDATION_ERROR');

    const doctor = await signInAgent(app, 'doctor-a@test.opdflow.local', PASSWORD);
    const own = await doctor.get('/api/doctor/profile');
    expect(own.status).toBe(200);
    expect(own.body.profile.id).toBe(fx.doctorA.profile.id);
    const ownWithId = await doctor.get(`/api/doctor/profile?doctorId=${fx.doctorA.profile.id}`);
    expect(ownWithId.status).toBe(200);
    const otherDoctor = await doctor.get(`/api/doctor/profile?doctorId=${fx.doctorA2.profile.id}`);
    expect(otherDoctor.status).toBe(403);
    expect(otherDoctor.body.error.code).toBe('FORBIDDEN');

    const nurse = await signInAgent(app, 'doctor-nurse-a@test.opdflow.local', PASSWORD);
    const nurseDenied = await nurse.get(`/api/doctor/profile?doctorId=${fx.doctorA.profile.id}`);
    expect(nurseDenied.status).toBe(403);

    const noProfile = await signInAgent(app, 'doctor-no-profile@test.opdflow.local', PASSWORD);
    const noProfileResponse = await noProfile.get('/api/doctor/profile');
    expect(noProfileResponse.status).toBe(403);
    expect(noProfileResponse.body.error.code).toBe('DOCTOR_PROFILE_REQUIRED');

    // Another clinic's admin cannot read this clinic's doctor profile.
    const adminB = await signInAgent(app, 'doctor-admin-b@test.opdflow.local', PASSWORD);
    const cross = await adminB.get(`/api/doctor/profile?doctorId=${fx.doctorA.profile.id}`);
    expect(cross.status).toBe(404);
    expect(cross.body.error.code).toBe('NOT_FOUND');
  });

  it('lets only the doctor update their own profile with validation and audit', async () => {
    const doctor = await signInAgent(app, 'doctor-a@test.opdflow.local', PASSWORD);

    const updated = await doctor
      .put('/api/doctor/profile')
      .set('Origin', APP_ORIGIN)
      .send({
        specialty: 'Cardiology',
        registrationNumber: 'NMC-12345',
        consultationMinutes: 20,
        isAcceptingQueue: false,
      });
    expect(updated.status).toBe(200);
    expect(updated.body.profile).toMatchObject({
      id: fx.doctorA.profile.id,
      specialty: 'Cardiology',
      registrationNumber: 'NMC-12345',
      consultationMinutes: 20,
      isAcceptingQueue: false,
    });

    const cleared = await doctor
      .put('/api/doctor/profile')
      .set('Origin', APP_ORIGIN)
      .send({ specialty: null, registrationNumber: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.profile).toMatchObject({ specialty: null, registrationNumber: null });

    const audit = await prisma.auditLog.findMany({
      where: { clinicId: fx.clinicA.id, action: 'doctor.profile_updated' },
      orderBy: { createdAt: 'asc' },
    });
    expect(audit).toHaveLength(2);
    expect(audit[0]).toMatchObject({
      actorUserId: fx.doctorA.user.id,
      entityType: 'DoctorProfile',
      entityId: fx.doctorA.profile.id,
      metadata: {
        changedFields: ['specialty', 'registrationNumber', 'consultationMinutes', 'isAcceptingQueue'],
      },
    });

    const empty = await doctor.put('/api/doctor/profile').set('Origin', APP_ORIGIN).send({});
    expect(empty.status).toBe(400);
    expect(empty.body.error.code).toBe('VALIDATION_ERROR');

    const badMinutes = await doctor
      .put('/api/doctor/profile')
      .set('Origin', APP_ORIGIN)
      .send({ consultationMinutes: 4 });
    expect(badMinutes.status).toBe(400);
    expect(badMinutes.body.error.code).toBe('VALIDATION_ERROR');

    const extraField = await doctor
      .put('/api/doctor/profile')
      .set('Origin', APP_ORIGIN)
      .send({ clinicId: fx.clinicB.id });
    expect(extraField.status).toBe(400);
    expect(extraField.body.error.code).toBe('VALIDATION_ERROR');

    const admin = await signInAgent(app, 'doctor-admin-a@test.opdflow.local', PASSWORD);
    const adminDenied = await admin
      .put('/api/doctor/profile')
      .set('Origin', APP_ORIGIN)
      .send({ specialty: 'Admin Edit' });
    expect(adminDenied.status).toBe(403);
    expect(adminDenied.body.error.code).toBe('FORBIDDEN');
  });

  it('creates availability blocks with validation, overlap checks, and realtime events', async () => {
    const admin = await signInAgent(app, 'doctor-admin-a@test.opdflow.local', PASSWORD);
    const doctorId = fx.doctorA.profile.id;

    const missingDoctor = await admin
      .post('/api/doctor/availability')
      .set('Origin', APP_ORIGIN)
      .send({ dayOfWeek: 1, startTime: '09:00', endTime: '12:00' });
    expect(missingDoctor.status).toBe(400);
    expect(missingDoctor.body.error.code).toBe('VALIDATION_ERROR');

    const created = await admin
      .post('/api/doctor/availability')
      .set('Origin', APP_ORIGIN)
      .send({
        doctorId,
        dayOfWeek: 1,
        startTime: '09:00',
        endTime: '12:00',
        slotMinutes: 20,
      });
    expect(created.status).toBe(201);
    expect(created.body.availability).toMatchObject({
      clinicId: fx.clinicA.id,
      doctorId,
      dayOfWeek: 1,
      startTime: '09:00',
      endTime: '12:00',
      slotMinutes: 20,
      isActive: true,
      version: 1,
    });
    const firstId = created.body.availability.id;

    const event = await prisma.realtimeEvent.findFirst({
      where: { eventType: 'doctor.availability.updated', clinicId: fx.clinicA.id },
      orderBy: { createdAt: 'desc' },
    });
    expect(event.channel).toBe(`clinic:${fx.clinicA.id}:doctor:${doctorId}`);
    expect(event.entityId).toBe(firstId);
    expect(event.entityVersion).toBe(1);
    expect(event.publishedAt).toBeInstanceOf(Date);
    expect(event.payload.data).toEqual({
      doctorId,
      dayOfWeek: 1,
      slotMinutes: 20,
      isActive: true,
    });

    const audit = await prisma.auditLog.findFirst({
      where: {
        clinicId: fx.clinicA.id,
        action: 'doctor.availability_created',
        entityId: firstId,
      },
    });
    expect(audit.metadata).toEqual({ doctorId, dayOfWeek: 1, slotMinutes: 20 });

    // Adjacent blocks do not overlap; partial or contained overlaps do.
    const adjacent = await admin
      .post('/api/doctor/availability')
      .set('Origin', APP_ORIGIN)
      .send({ doctorId, dayOfWeek: 1, startTime: '12:00', endTime: '14:00' });
    expect(adjacent.status).toBe(201);

    const overlap = await admin
      .post('/api/doctor/availability')
      .set('Origin', APP_ORIGIN)
      .send({ doctorId, dayOfWeek: 1, startTime: '11:30', endTime: '12:30' });
    expect(overlap.status).toBe(409);
    expect(overlap.body.error.code).toBe('AVAILABILITY_OVERLAP');

    // Inactive blocks never block scheduling time.
    const inactiveOverlap = await admin
      .post('/api/doctor/availability')
      .set('Origin', APP_ORIGIN)
      .send({
        doctorId,
        dayOfWeek: 1,
        startTime: '10:00',
        endTime: '11:00',
        isActive: false,
      });
    expect(inactiveOverlap.status).toBe(201);

    // Another day is independent, and another doctor has their own schedule.
    const otherDay = await admin
      .post('/api/doctor/availability')
      .set('Origin', APP_ORIGIN)
      .send({ doctorId, dayOfWeek: 2, startTime: '09:00', endTime: '12:00' });
    expect(otherDay.status).toBe(201);
    const otherDoctor = await admin
      .post('/api/doctor/availability')
      .set('Origin', APP_ORIGIN)
      .send({
        doctorId: fx.doctorA2.profile.id,
        dayOfWeek: 1,
        startTime: '09:00',
        endTime: '12:00',
      });
    expect(otherDoctor.status).toBe(201);

    for (const [body, field] of [
      [{ doctorId, dayOfWeek: 1, startTime: '12:00', endTime: '12:00' }, 'endTime'],
      [{ doctorId, dayOfWeek: 7, startTime: '09:00', endTime: '10:00' }, 'dayOfWeek'],
      [{ doctorId, dayOfWeek: 1, startTime: '9am', endTime: '10:00' }, 'startTime'],
      [{ doctorId, dayOfWeek: 1, startTime: '09:00', endTime: '10:00', slotMinutes: 3 }, 'slotMinutes'],
    ]) {
      const response = await admin.post('/api/doctor/availability').set('Origin', APP_ORIGIN).send(body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(response.body.error.code, JSON.stringify(body)).toBe('VALIDATION_ERROR');
      expect(response.body.error.details.map((detail) => detail.field)).toContain(field);
    }

    // A doctor in another clinic cannot be addressed through this clinic.
    const crossClinicDoctor = await admin
      .post('/api/doctor/availability')
      .set('Origin', APP_ORIGIN)
      .send({
        doctorId: fx.doctorB.profile.id,
        dayOfWeek: 3,
        startTime: '09:00',
        endTime: '10:00',
      });
    expect(crossClinicDoctor.status).toBe(404);

    const nurse = await signInAgent(app, 'doctor-nurse-a@test.opdflow.local', PASSWORD);
    const nurseDenied = await nurse
      .post('/api/doctor/availability')
      .set('Origin', APP_ORIGIN)
      .send({ doctorId, dayOfWeek: 3, startTime: '09:00', endTime: '10:00' });
    expect(nurseDenied.status).toBe(403);
    expect(nurseDenied.body.error.code).toBe('FORBIDDEN');
  });

  it('lets doctors manage only their own availability and lists scoped schedules', async () => {
    const doctor = await signInAgent(app, 'doctor-a@test.opdflow.local', PASSWORD);
    const doctorId = fx.doctorA.profile.id;

    const created = await doctor
      .post('/api/doctor/availability')
      .set('Origin', APP_ORIGIN)
      .send({ dayOfWeek: 3, startTime: '10:00', endTime: '13:00' });
    expect(created.status).toBe(201);
    expect(created.body.availability).toMatchObject({
      doctorId,
      dayOfWeek: 3,
      startTime: '10:00',
      endTime: '13:00',
      slotMinutes: 15,
    });
    const blockId = created.body.availability.id;

    const spoofed = await doctor
      .post('/api/doctor/availability')
      .set('Origin', APP_ORIGIN)
      .send({
        doctorId: fx.doctorA2.profile.id,
        dayOfWeek: 3,
        startTime: '14:00',
        endTime: '15:00',
      });
    expect(spoofed.status).toBe(403);
    expect(spoofed.body.error.code).toBe('FORBIDDEN');

    const otherProfile = await doctor
      .post('/api/doctor/availability')
      .set('Origin', APP_ORIGIN)
      .send({
        doctorId: fx.doctorA2.profile.id,
        dayOfWeek: 3,
        startTime: '14:00',
        endTime: '15:00',
      });
    expect(otherProfile.status).toBe(403);

    const ownList = await doctor.get('/api/doctor/availability');
    expect(ownList.status).toBe(200);
    expect(ownList.body.availability.map((row) => row.id)).toEqual([blockId]);
    const otherList = await doctor.get(
      `/api/doctor/availability?doctorId=${fx.doctorA2.profile.id}`,
    );
    expect(otherList.status).toBe(403);

    const admin = await signInAgent(app, 'doctor-admin-a@test.opdflow.local', PASSWORD);
    const a2Block = await admin
      .post('/api/doctor/availability')
      .set('Origin', APP_ORIGIN)
      .send({
        doctorId: fx.doctorA2.profile.id,
        dayOfWeek: 3,
        startTime: '09:00',
        endTime: '11:00',
      });
    const crossDoctorPatch = await doctor
      .patch(`/api/doctor/availability/${a2Block.body.availability.id}`)
      .set('Origin', APP_ORIGIN)
      .send({ slotMinutes: 30 });
    expect(crossDoctorPatch.status).toBe(403);
    expect(crossDoctorPatch.body.error.code).toBe('FORBIDDEN');
    const crossDoctorDelete = await doctor
      .delete(`/api/doctor/availability/${a2Block.body.availability.id}`)
      .set('Origin', APP_ORIGIN);
    expect(crossDoctorDelete.status).toBe(403);

    const adminList = await admin.get('/api/doctor/availability');
    expect(adminList.status).toBe(200);
    expect(adminList.body.availability).toHaveLength(2);
    const filtered = await admin.get(
      `/api/doctor/availability?doctorId=${fx.doctorA2.profile.id}`,
    );
    expect(filtered.body.availability.map((row) => row.id)).toEqual([
      a2Block.body.availability.id,
    ]);

    const nurse = await signInAgent(app, 'doctor-nurse-a@test.opdflow.local', PASSWORD);
    const nurseList = await nurse.get(`/api/doctor/availability?doctorId=${doctorId}`);
    expect(nurseList.status).toBe(200);
    expect(nurseList.body.availability).toHaveLength(1);

    // Other clinic sees none of this clinic's blocks and cannot query its doctor.
    const adminB = await signInAgent(app, 'doctor-admin-b@test.opdflow.local', PASSWORD);
    const listB = await adminB.get('/api/doctor/availability');
    expect(listB.status).toBe(200);
    expect(listB.body.availability).toEqual([]);
    const crossQuery = await adminB.get(`/api/doctor/availability?doctorId=${doctorId}`);
    expect(crossQuery.status).toBe(404);
  });

  it('updates availability with optimistic version checks, overlap checks, and events', async () => {
    const admin = await signInAgent(app, 'doctor-admin-a@test.opdflow.local', PASSWORD);
    const doctorId = fx.doctorA.profile.id;
    const first = await admin
      .post('/api/doctor/availability')
      .set('Origin', APP_ORIGIN)
      .send({ doctorId, dayOfWeek: 4, startTime: '09:00', endTime: '12:00' });
    const second = await admin
      .post('/api/doctor/availability')
      .set('Origin', APP_ORIGIN)
      .send({ doctorId, dayOfWeek: 4, startTime: '13:00', endTime: '15:00' });
    const firstId = first.body.availability.id;

    const stale = await admin
      .patch(`/api/doctor/availability/${firstId}`)
      .set('Origin', APP_ORIGIN)
      .send({ slotMinutes: 30, expectedVersion: 2 });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');

    const updated = await admin
      .patch(`/api/doctor/availability/${firstId}`)
      .set('Origin', APP_ORIGIN)
      .send({ startTime: '08:30', endTime: '11:30', slotMinutes: 30, expectedVersion: 1 });
    expect(updated.status).toBe(200);
    expect(updated.body.availability).toMatchObject({
      id: firstId,
      startTime: '08:30',
      endTime: '11:30',
      slotMinutes: 30,
      version: 2,
    });

    const overlap = await admin
      .patch(`/api/doctor/availability/${firstId}`)
      .set('Origin', APP_ORIGIN)
      .send({ endTime: '13:30', expectedVersion: 2 });
    expect(overlap.status).toBe(409);
    expect(overlap.body.error.code).toBe('AVAILABILITY_OVERLAP');

    const badRange = await admin
      .patch(`/api/doctor/availability/${firstId}`)
      .set('Origin', APP_ORIGIN)
      .send({ startTime: '12:00', endTime: '12:00' });
    expect(badRange.status).toBe(400);
    expect(badRange.body.error.code).toBe('VALIDATION_ERROR');

    const empty = await admin
      .patch(`/api/doctor/availability/${firstId}`)
      .set('Origin', APP_ORIGIN)
      .send({ expectedVersion: 2 });
    expect(empty.status).toBe(400);
    expect(empty.body.error.code).toBe('VALIDATION_ERROR');

    const deactivated = await admin
      .patch(`/api/doctor/availability/${firstId}`)
      .set('Origin', APP_ORIGIN)
      .send({ isActive: false, expectedVersion: 2 });
    expect(deactivated.status).toBe(200);
    expect(deactivated.body.availability).toMatchObject({ isActive: false, version: 3 });

    // The deactivated block no longer blocks a new overlapping active block.
    const overlapInactive = await admin
      .patch(`/api/doctor/availability/${second.body.availability.id}`)
      .set('Origin', APP_ORIGIN)
      .send({ startTime: '10:00', endTime: '11:00', expectedVersion: 1 });
    expect(overlapInactive.status).toBe(200);

    const events = await prisma.realtimeEvent.findMany({
      where: { eventType: 'doctor.availability.updated', clinicId: fx.clinicA.id },
      orderBy: { createdAt: 'asc' },
    });
    // create, create, update, deactivate, update
    expect(events).toHaveLength(5);
    expect(events[2]).toMatchObject({ entityId: firstId, entityVersion: 2 });
    expect(events[2].payload.data).toMatchObject({
      doctorId,
      dayOfWeek: 4,
      slotMinutes: 30,
      isActive: true,
    });
    expect(events[3]).toMatchObject({ entityId: firstId, entityVersion: 3 });
    expect(events[3].payload.data).toMatchObject({ isActive: false });

    const audit = await prisma.auditLog.findMany({
      where: { clinicId: fx.clinicA.id, action: 'doctor.availability_updated' },
      orderBy: { createdAt: 'asc' },
    });
    expect(audit).toHaveLength(3);
    expect(audit[0].metadata).toMatchObject({
      doctorId,
      dayOfWeek: 4,
      changedFields: ['startTime', 'endTime', 'slotMinutes'],
    });

    // Cross-clinic patch is not found; nurses cannot patch at all.
    const adminB = await signInAgent(app, 'doctor-admin-b@test.opdflow.local', PASSWORD);
    const crossPatch = await adminB
      .patch(`/api/doctor/availability/${firstId}`)
      .set('Origin', APP_ORIGIN)
      .send({ slotMinutes: 15 });
    expect(crossPatch.status).toBe(404);
    const nurse = await signInAgent(app, 'doctor-nurse-a@test.opdflow.local', PASSWORD);
    const nursePatch = await nurse
      .patch(`/api/doctor/availability/${firstId}`)
      .set('Origin', APP_ORIGIN)
      .send({ slotMinutes: 15 });
    expect(nursePatch.status).toBe(403);
  });

  it('deletes availability blocks, audits the removal, and emits an inactive event', async () => {
    const admin = await signInAgent(app, 'doctor-admin-a@test.opdflow.local', PASSWORD);
    const doctorId = fx.doctorA.profile.id;
    const created = await admin
      .post('/api/doctor/availability')
      .set('Origin', APP_ORIGIN)
      .send({ doctorId, dayOfWeek: 5, startTime: '09:00', endTime: '11:00' });
    const id = created.body.availability.id;

    const deleted = await admin
      .delete(`/api/doctor/availability/${id}`)
      .set('Origin', APP_ORIGIN);
    expect(deleted.status).toBe(200);
    expect(deleted.body).toEqual({ deleted: true, id });
    expect(await prisma.doctorAvailability.findUnique({ where: { id } })).toBeNull();

    const latestEvent = await prisma.realtimeEvent.findFirst({
      where: { eventType: 'doctor.availability.updated', clinicId: fx.clinicA.id },
      orderBy: { createdAt: 'desc' },
    });
    expect(latestEvent.entityId).toBe(id);
    expect(latestEvent.entityVersion).toBe(2);
    expect(latestEvent.payload.data).toEqual({
      doctorId,
      dayOfWeek: 5,
      slotMinutes: 15,
      isActive: false,
    });

    const audit = await prisma.auditLog.findFirst({
      where: {
        clinicId: fx.clinicA.id,
        action: 'doctor.availability_deleted',
        entityId: id,
      },
    });
    expect(audit.metadata).toEqual({ doctorId, dayOfWeek: 5 });

    const deleteAgain = await admin
      .delete(`/api/doctor/availability/${id}`)
      .set('Origin', APP_ORIGIN);
    expect(deleteAgain.status).toBe(404);
    expect(deleteAgain.body.error.code).toBe('NOT_FOUND');

    const adminB = await signInAgent(app, 'doctor-admin-b@test.opdflow.local', PASSWORD);
    const crossDelete = await adminB
      .delete(`/api/doctor/availability/${created.body.availability.id}`)
      .set('Origin', APP_ORIGIN);
    expect(crossDelete.status).toBe(404);
  });
});
