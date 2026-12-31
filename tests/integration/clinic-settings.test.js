import fs from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../server/app.js';
import { getEnv } from '../../server/config/env.js';
import { prisma } from '../../server/lib/prisma.js';
import { resetRateLimitsForTests } from '../../server/lib/rate-limit.js';
import { APP_ORIGIN, signInAgent } from '../helpers/auth.js';
import {
  addMembership,
  createAuditLog,
  createClinic,
  createUser,
  resetDatabase,
  setActiveClinic,
} from '../helpers/db.js';

const app = createApp();
const PASSWORD = 'TestPassword!2026';
const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);
const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);

let fixtures;

function storagePath(...segments) {
  return path.resolve(process.cwd(), getEnv().LOCAL_STORAGE_DIR, ...segments);
}

async function uploadLogo(agent, { mimeType = 'image/png', bytes = PNG_BYTES, declaredSize = bytes.length } = {}) {
  const init = await agent
    .post('/api/clinic/logo')
    .set('Origin', APP_ORIGIN)
    .send({ mimeType, sizeBytes: declaredSize });
  return init;
}

async function putLocalUpload(uploadUrl, bytes, mimeType) {
  return request(app)
    .put(uploadUrl)
    .set('Origin', APP_ORIGIN)
    .set('Content-Type', mimeType)
    .send(bytes);
}

async function buildFixtures() {
  const clinicA = await createClinic({
    slug: 'settings-clinic-a',
    name: 'Settings Clinic A',
    displayName: 'Settings Clinic A',
  });
  const clinicB = await createClinic({
    slug: 'settings-clinic-b',
    name: 'Settings Clinic B',
    displayName: 'Settings Clinic B',
  });

  const adminA = await createUser({ email: 'settings-admin-a@test.opdflow.local', name: 'Admin A' });
  await addMembership({
    userId: adminA.id,
    clinicId: clinicA.id,
    role: 'CLINIC_ADMIN',
    displayName: 'Admin A',
    isPrimary: true,
  });
  await setActiveClinic(adminA.id, clinicA.id);

  const doctorA = await createUser({ email: 'settings-doctor-a@test.opdflow.local', name: 'Doctor A' });
  await addMembership({
    userId: doctorA.id,
    clinicId: clinicA.id,
    role: 'DOCTOR',
    displayName: 'Doctor A',
  });
  await setActiveClinic(doctorA.id, clinicA.id);

  const nurseA = await createUser({ email: 'settings-nurse-a@test.opdflow.local', name: 'Nurse A' });
  await addMembership({
    userId: nurseA.id,
    clinicId: clinicA.id,
    role: 'NURSE',
    displayName: 'Nurse A',
  });
  await setActiveClinic(nurseA.id, clinicA.id);

  const adminB = await createUser({ email: 'settings-admin-b@test.opdflow.local', name: 'Admin B' });
  await addMembership({
    userId: adminB.id,
    clinicId: clinicB.id,
    role: 'CLINIC_ADMIN',
    displayName: 'Admin B',
    isPrimary: true,
  });
  await setActiveClinic(adminB.id, clinicB.id);

  const superAdmin = await createUser({
    email: 'settings-super@test.opdflow.local',
    platformRole: 'SUPER_ADMIN',
  });

  return { clinicA, clinicB, adminA, doctorA, nurseA, adminB, superAdmin };
}

describe('clinic settings, catalogue, audit, and logo storage', () => {
  beforeAll(async () => {
    await resetDatabase();
    fixtures = await buildFixtures();
  });

  beforeEach(() => {
    resetRateLimitsForTests();
  });

  it('returns the clinic profile and default hours to clinic staff, and refuses other clinics', async () => {
    for (const email of [
      'settings-admin-a@test.opdflow.local',
      'settings-doctor-a@test.opdflow.local',
      'settings-nurse-a@test.opdflow.local',
    ]) {
      const agent = await signInAgent(app, email, PASSWORD);
      const response = await agent.get('/api/clinic');
      expect(response.status, email).toBe(200);
      expect(response.body.clinic).toMatchObject({
        id: fixtures.clinicA.id,
        slug: 'settings-clinic-a',
        name: 'Settings Clinic A',
        status: 'ACTIVE',
      });
      expect(response.body.clinic.hasLogo).toBe(false);
      expect(response.body.clinic.logoUrl).toBeNull();
      expect(response.body.hours).toHaveLength(7);
      expect(response.body.hours.map((day) => day.dayOfWeek)).toEqual([0, 1, 2, 3, 4, 5, 6]);
      expect(response.body.hours[6]).toEqual({
        dayOfWeek: 6,
        opensAt: '09:00',
        closesAt: '17:00',
        isClosed: true,
      });
      expect(response.body.hours[0].isClosed).toBe(false);
    }

    const superAdmin = await signInAgent(app, 'settings-super@test.opdflow.local', PASSWORD);
    const superResponse = await superAdmin.get('/api/clinic');
    expect(superResponse.status).toBe(403);
    expect(superResponse.body.error.code).toBe('CLINIC_CONTEXT_REQUIRED');

    const unauthenticated = await request(app).get('/api/clinic');
    expect(unauthenticated.status).toBe(401);

    const adminB = await signInAgent(app, 'settings-admin-b@test.opdflow.local', PASSWORD);
    const responseB = await adminB.get('/api/clinic');
    expect(responseB.status).toBe(200);
    expect(responseB.body.clinic.id).toBe(fixtures.clinicB.id);
  });

  it('updates the clinic profile only for clinic admins and audit-logs changed fields', async () => {
    const admin = await signInAgent(app, 'settings-admin-a@test.opdflow.local', PASSWORD);

    const updated = await admin
      .patch('/api/clinic')
      .set('Origin', APP_ORIGIN)
      .send({
        name: 'Settings Clinic A Pvt Ltd',
        displayName: 'Settings Clinic A',
        phone: '+977-1-4444444',
        email: 'HELLO@SETTINGS-CLINIC.EXAMPLE',
        address: 'Patan Dhoka, Lalitpur',
        currency: 'usd',
      });
    expect(updated.status).toBe(200);
    expect(updated.body.clinic).toMatchObject({
      name: 'Settings Clinic A Pvt Ltd',
      phone: '+977-1-4444444',
      email: 'hello@settings-clinic.example',
      address: 'Patan Dhoka, Lalitpur',
      currency: 'USD',
    });

    const audit = await prisma.auditLog.findFirst({
      where: { clinicId: fixtures.clinicA.id, action: 'clinic.updated' },
      orderBy: { createdAt: 'desc' },
    });
    expect(audit).toMatchObject({
      actorUserId: fixtures.adminA.id,
      entityType: 'Clinic',
      entityId: fixtures.clinicA.id,
    });
    expect(audit.metadata.changedFields).toEqual([
      'name',
      'phone',
      'email',
      'address',
      'currency',
    ]);

    const cleared = await admin
      .patch('/api/clinic')
      .set('Origin', APP_ORIGIN)
      .send({ phone: null, email: null, address: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.clinic).toMatchObject({ phone: null, email: null, address: null });

    const empty = await admin.patch('/api/clinic').set('Origin', APP_ORIGIN).send({});
    expect(empty.status).toBe(400);
    expect(empty.body.error.code).toBe('VALIDATION_ERROR');

    const invalidTimezone = await admin
      .patch('/api/clinic')
      .set('Origin', APP_ORIGIN)
      .send({ timezone: 'Mars/Olympus' });
    expect(invalidTimezone.status).toBe(400);
    expect(invalidTimezone.body.error.code).toBe('VALIDATION_ERROR');

    const extraField = await admin
      .patch('/api/clinic')
      .set('Origin', APP_ORIGIN)
      .send({ slug: 'hijacked-slug' });
    expect(extraField.status).toBe(400);
    expect(extraField.body.error.code).toBe('VALIDATION_ERROR');

    for (const email of [
      'settings-doctor-a@test.opdflow.local',
      'settings-nurse-a@test.opdflow.local',
    ]) {
      const agent = await signInAgent(app, email, PASSWORD);
      const denied = await agent
        .patch('/api/clinic')
        .set('Origin', APP_ORIGIN)
        .send({ displayName: 'Denied Update' });
      expect(denied.status, email).toBe(403);
      expect(denied.body.error.code, email).toBe('FORBIDDEN');
    }

    // Clinic B admins only ever modify clinic B.
    const adminB = await signInAgent(app, 'settings-admin-b@test.opdflow.local', PASSWORD);
    const updateB = await adminB
      .patch('/api/clinic')
      .set('Origin', APP_ORIGIN)
      .send({ displayName: 'Settings Clinic B Updated' });
    expect(updateB.status).toBe(200);
    expect(updateB.body.clinic.id).toBe(fixtures.clinicB.id);
    expect((await prisma.clinic.findUnique({ where: { id: fixtures.clinicA.id } })).displayName).toBe(
      'Settings Clinic A',
    );
  });

  it('validates and replaces all seven opening hours', async () => {
    const admin = await signInAgent(app, 'settings-admin-a@test.opdflow.local', PASSWORD);
    const baseHours = Array.from({ length: 7 }, (_, dayOfWeek) => ({
      dayOfWeek,
      opensAt: dayOfWeek === 0 ? '10:00' : '08:30',
      closesAt: dayOfWeek === 6 ? '13:00' : '16:45',
      isClosed: dayOfWeek === 6,
    }));

    const saved = await admin
      .put('/api/clinic/hours')
      .set('Origin', APP_ORIGIN)
      .send({ hours: baseHours });
    expect(saved.status).toBe(200);
    expect(saved.body.hours).toEqual(baseHours);

    const fetched = await admin.get('/api/clinic/hours');
    expect(fetched.status).toBe(200);
    expect(fetched.body.hours).toEqual(baseHours);

    const missingDay = await admin
      .put('/api/clinic/hours')
      .set('Origin', APP_ORIGIN)
      .send({ hours: baseHours.slice(0, 6) });
    expect(missingDay.status).toBe(400);
    expect(missingDay.body.error.code).toBe('VALIDATION_ERROR');
    expect(missingDay.body.error.details.map((detail) => detail.field)).toContain('hours');

    const duplicateDay = await admin
      .put('/api/clinic/hours')
      .set('Origin', APP_ORIGIN)
      .send({ hours: [...baseHours.slice(0, 6), { ...baseHours[0], dayOfWeek: 0 }] });
    expect(duplicateDay.status).toBe(400);
    expect(duplicateDay.body.error.code).toBe('VALIDATION_ERROR');

    const badRange = await admin
      .put('/api/clinic/hours')
      .set('Origin', APP_ORIGIN)
      .send({
        hours: baseHours.map((day, index) =>
          index === 1 ? { ...day, opensAt: '17:00', closesAt: '09:00', isClosed: false } : day,
        ),
      });
    expect(badRange.status).toBe(400);
    expect(badRange.body.error.code).toBe('VALIDATION_ERROR');
    expect(badRange.body.error.details).toEqual([
      expect.objectContaining({ field: 'hours.1.closesAt' }),
    ]);

    const audit = await prisma.auditLog.findFirst({
      where: { clinicId: fixtures.clinicA.id, action: 'clinic.hours_updated' },
    });
    expect(audit.metadata).toEqual({ days: 7 });

    const doctor = await signInAgent(app, 'settings-doctor-a@test.opdflow.local', PASSWORD);
    expect((await doctor.get('/api/clinic/hours')).status).toBe(200);
    const denied = await doctor
      .put('/api/clinic/hours')
      .set('Origin', APP_ORIGIN)
      .send({ hours: baseHours });
    expect(denied.status).toBe(403);
  });

  it('manages departments with unique clinic-scoped codes and audited deactivation', async () => {
    const admin = await signInAgent(app, 'settings-admin-a@test.opdflow.local', PASSWORD);
    const adminB = await signInAgent(app, 'settings-admin-b@test.opdflow.local', PASSWORD);

    const created = await admin
      .post('/api/clinic/departments')
      .set('Origin', APP_ORIGIN)
      .send({ name: 'General Medicine', code: 'gm', description: 'Outpatient general medicine' });
    expect(created.status).toBe(201);
    expect(created.body.department).toMatchObject({
      name: 'General Medicine',
      code: 'GM',
      description: 'Outpatient general medicine',
      isActive: true,
      serviceCount: 0,
    });
    const departmentId = created.body.department.id;

    const duplicate = await admin
      .post('/api/clinic/departments')
      .set('Origin', APP_ORIGIN)
      .send({ name: 'Duplicate General', code: 'GM' });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('DEPARTMENT_CODE_TAKEN');

    const badCode = await admin
      .post('/api/clinic/departments')
      .set('Origin', APP_ORIGIN)
      .send({ name: 'Bad Code', code: '!!' });
    expect(badCode.status).toBe(400);
    expect(badCode.body.error.code).toBe('VALIDATION_ERROR');

    // The same department code is allowed in another clinic.
    const createdB = await adminB
      .post('/api/clinic/departments')
      .set('Origin', APP_ORIGIN)
      .send({ name: 'General Medicine B', code: 'GM' });
    expect(createdB.status).toBe(201);

    const renamed = await admin
      .patch(`/api/clinic/departments/${departmentId}`)
      .set('Origin', APP_ORIGIN)
      .send({ name: 'Internal Medicine', description: null });
    expect(renamed.status).toBe(200);
    expect(renamed.body.department).toMatchObject({
      name: 'Internal Medicine',
      description: null,
    });

    const crossClinicPatch = await adminB
      .patch(`/api/clinic/departments/${departmentId}`)
      .set('Origin', APP_ORIGIN)
      .send({ name: 'Cross Clinic Hack' });
    expect(crossClinicPatch.status).toBe(404);

    const deactivated = await admin
      .delete(`/api/clinic/departments/${departmentId}`)
      .set('Origin', APP_ORIGIN);
    expect(deactivated.status).toBe(200);
    expect(deactivated.body.department).toMatchObject({ isActive: false, code: 'GM' });

    const list = await admin.get('/api/clinic/departments');
    expect(list.status).toBe(200);
    expect(list.body.departments.find((item) => item.id === departmentId).isActive).toBe(false);

    const auditAction = await prisma.auditLog.findFirst({
      where: { clinicId: fixtures.clinicA.id, action: 'department.deactivated', entityId: departmentId },
    });
    expect(auditAction.metadata).toEqual({ code: 'GM' });

    const crossClinicDelete = await adminB
      .delete(`/api/clinic/departments/${departmentId}`)
      .set('Origin', APP_ORIGIN);
    expect(crossClinicDelete.status).toBe(404);

    const nurse = await signInAgent(app, 'settings-nurse-a@test.opdflow.local', PASSWORD);
    expect((await nurse.get('/api/clinic/departments')).status).toBe(200);
    const denied = await nurse
      .post('/api/clinic/departments')
      .set('Origin', APP_ORIGIN)
      .send({ name: 'Denied', code: 'NO' });
    expect(denied.status).toBe(403);
  });

  it('manages services, validates departments within the clinic, and formats prices as strings', async () => {
    const admin = await signInAgent(app, 'settings-admin-a@test.opdflow.local', PASSWORD);
    const adminB = await signInAgent(app, 'settings-admin-b@test.opdflow.local', PASSWORD);

    const deptA = await admin
      .post('/api/clinic/departments')
      .set('Origin', APP_ORIGIN)
      .send({ name: 'Consultation', code: 'CONS' });
    const deptB = await adminB
      .post('/api/clinic/departments')
      .set('Origin', APP_ORIGIN)
      .send({ name: 'Consultation B', code: 'CONS' });

    const crossDept = await admin
      .post('/api/clinic/services')
      .set('Origin', APP_ORIGIN)
      .send({
        name: 'Cross Clinic Service',
        code: 'CROSS',
        departmentId: deptB.body.department.id,
      });
    expect(crossDept.status).toBe(400);
    expect(crossDept.body.error.code).toBe('VALIDATION_ERROR');
    expect(crossDept.body.error.details).toEqual([
      expect.objectContaining({ field: 'departmentId' }),
    ]);

    const created = await admin
      .post('/api/clinic/services')
      .set('Origin', APP_ORIGIN)
      .send({
        name: 'General Consultation',
        code: 'opd-cons',
        departmentId: deptA.body.department.id,
        defaultDurationMinutes: 20,
        price: '500.50',
      });
    expect(created.status).toBe(201);
    expect(created.body.service).toMatchObject({
      name: 'General Consultation',
      code: 'OPD-CONS',
      departmentId: deptA.body.department.id,
      department: { id: deptA.body.department.id, name: 'Consultation', code: 'CONS' },
      defaultDurationMinutes: 20,
      price: '500.5',
      isActive: true,
    });
    const serviceId = created.body.service.id;

    const defaultPrice = await admin
      .post('/api/clinic/services')
      .set('Origin', APP_ORIGIN)
      .send({ name: 'Follow-up', code: 'FU' });
    expect(defaultPrice.status).toBe(201);
    expect(defaultPrice.body.service).toMatchObject({
      defaultDurationMinutes: 15,
      price: null,
      departmentId: null,
      department: null,
    });

    const duplicate = await admin
      .post('/api/clinic/services')
      .set('Origin', APP_ORIGIN)
      .send({ name: 'Duplicate', code: 'FU' });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('SERVICE_CODE_TAKEN');

    const badPrice = await admin
      .post('/api/clinic/services')
      .set('Origin', APP_ORIGIN)
      .send({ name: 'Bad Price', code: 'BADP', price: '-5' });
    expect(badPrice.status).toBe(400);
    expect(badPrice.body.error.code).toBe('VALIDATION_ERROR');

    const patched = await admin
      .patch(`/api/clinic/services/${serviceId}`)
      .set('Origin', APP_ORIGIN)
      .send({ name: 'General Consultation Updated', price: 750, defaultDurationMinutes: 30, isActive: false });
    expect(patched.status).toBe(200);
    expect(patched.body.service).toMatchObject({
      name: 'General Consultation Updated',
      price: '750',
      defaultDurationMinutes: 30,
      isActive: false,
    });

    const crossClinicPatch = await adminB
      .patch(`/api/clinic/services/${serviceId}`)
      .set('Origin', APP_ORIGIN)
      .send({ name: 'Hacked' });
    expect(crossClinicPatch.status).toBe(404);

    const list = await admin.get('/api/clinic/services');
    expect(list.status).toBe(200);
    expect(list.body.services).toHaveLength(2);
    expect(list.body.services.find((item) => item.id === serviceId).price).toBe('750');

    const auditActions = await prisma.auditLog.findMany({
      where: { clinicId: fixtures.clinicA.id, entityType: 'Service' },
    });
    expect(auditActions.map((row) => row.action).sort()).toEqual([
      'service.created',
      'service.created',
      'service.updated',
    ]);
  });

  it('returns clinic-scoped audit logs with actor details and pagination, admin only', async () => {
    const admin = await signInAgent(app, 'settings-admin-a@test.opdflow.local', PASSWORD);
    await createAuditLog({
      clinicId: fixtures.clinicB.id,
      actorUserId: fixtures.adminB.id,
      action: 'other.clinic.action',
    });

    const response = await admin.get('/api/clinic/audit?page=1&limit=5');
    expect(response.status).toBe(200);
    expect(response.body.logs.length).toBeLessThanOrEqual(5);
    expect(response.body.pagination).toMatchObject({ page: 1, limit: 5 });
    expect(response.body.pagination.total).toBeGreaterThan(0);
    for (const log of response.body.logs) {
      expect(log.clinicId).toBe(fixtures.clinicA.id);
      expect(log.action).not.toBe('other.clinic.action');
      expect(log.actor).not.toHaveProperty('password');
    }
    const first = response.body.logs.find((log) => log.actorUserId === fixtures.adminA.id);
    expect(first.actor).toMatchObject({
      id: fixtures.adminA.id,
      name: 'Admin A',
      email: 'settings-admin-a@test.opdflow.local',
    });

    const pageTwo = await admin.get('/api/clinic/audit?page=2&limit=2');
    expect(pageTwo.status).toBe(200);
    expect(pageTwo.body.pagination.page).toBe(2);

    const invalidLimit = await admin.get('/api/clinic/audit?limit=500');
    expect(invalidLimit.status).toBe(400);
    expect(invalidLimit.body.error.code).toBe('VALIDATION_ERROR');

    for (const email of [
      'settings-doctor-a@test.opdflow.local',
      'settings-nurse-a@test.opdflow.local',
    ]) {
      const agent = await signInAgent(app, email, PASSWORD);
      const denied = await agent.get('/api/clinic/audit');
      expect(denied.status, email).toBe(403);
      expect(denied.body.error.code, email).toBe('FORBIDDEN');
    }
  });

  it('completes the local logo upload flow, serves signed downloads, and cleans up replaced logos', async () => {
    const admin = await signInAgent(app, 'settings-admin-a@test.opdflow.local', PASSWORD);

    const init = await uploadLogo(admin);
    expect(init.status).toBe(201);
    expect(init.body).toMatchObject({
      method: 'PUT',
      headers: { 'Content-Type': 'image/png' },
      maxBytes: 512 * 1024,
    });
    expect(init.body.uploadId).toMatch(/^[0-9a-f-]{36}$/);
    expect(init.body.uploadUrl).toMatch(/^\/api\/storage\/local\/upload\?token=/);
    expect(Date.parse(init.body.expiresAt)).toBeGreaterThan(Date.now() + 4 * 60 * 1000);
    expect(Date.parse(init.body.expiresAt)).toBeLessThanOrEqual(Date.now() + 5 * 60 * 1000 + 1000);
    expect(JSON.stringify(init.body)).not.toContain('clinics/');

    const upload = await putLocalUpload(init.body.uploadUrl, PNG_BYTES, 'image/png');
    expect(upload.status).toBe(200);
    expect(upload.body).toEqual({ uploaded: true });

    const complete = await admin
      .post('/api/clinic/logo/complete')
      .set('Origin', APP_ORIGIN)
      .send({
        uploadId: init.body.uploadId,
        mimeType: 'image/png',
        sizeBytes: PNG_BYTES.length,
      });
    expect(complete.status).toBe(200);
    expect(complete.body.clinic).toMatchObject({ hasLogo: true });
    expect(complete.body.clinic.logoUrl).toMatch(/^\/api\/storage\/local\/file\?token=/);
    expect(complete.body.clinic.logoExpiresAt).toEqual(expect.any(String));
    expect(JSON.stringify(complete.body)).not.toContain('clinics/');

    const storedKey = `clinics/${fixtures.clinicA.id}/branding/logo/${init.body.uploadId}.png`;
    const storedClinic = await prisma.clinic.findUnique({ where: { id: fixtures.clinicA.id } });
    expect(storedClinic.logoKey).toBe(storedKey);
    expect(await fs.readFile(storagePath(storedKey))).toEqual(PNG_BYTES);

    const audit = await prisma.auditLog.findFirst({
      where: { clinicId: fixtures.clinicA.id, action: 'clinic.logo_updated' },
    });
    expect(audit.metadata).toEqual({ mimeType: 'image/png', sizeBytes: PNG_BYTES.length });

    const fetched = await admin.get('/api/clinic');
    expect(fetched.body.clinic.logoUrl).toMatch(/^\/api\/storage\/local\/file\?token=/);

    const downloaded = await request(app).get(fetched.body.clinic.logoUrl);
    expect(downloaded.status).toBe(200);
    expect(downloaded.headers['content-type']).toBe('image/png');
    expect(downloaded.headers['cache-control']).toBe('no-store');
    expect(downloaded.headers['content-disposition']).toBe(
      'attachment; filename="settings-clinic-a-logo"',
    );
    expect(Buffer.from(downloaded.body)).toEqual(PNG_BYTES);

    // Replace the logo; the previous object is removed from storage.
    const nextInit = await uploadLogo(admin, { mimeType: 'image/jpeg', bytes: JPEG_BYTES });
    expect(nextInit.status).toBe(201);
    expect(nextInit.body.uploadUrl).toMatch(/^\/api\/storage\/local\/upload\?token=/);
    const nextUpload = await putLocalUpload(nextInit.body.uploadUrl, JPEG_BYTES, 'image/jpeg');
    expect(nextUpload.status).toBe(200);
    const nextComplete = await admin
      .post('/api/clinic/logo/complete')
      .set('Origin', APP_ORIGIN)
      .send({ uploadId: nextInit.body.uploadId, mimeType: 'image/jpeg' });
    expect(nextComplete.status).toBe(200);
    const nextKey = `clinics/${fixtures.clinicA.id}/branding/logo/${nextInit.body.uploadId}.jpg`;
    expect(
      (await prisma.clinic.findUnique({ where: { id: fixtures.clinicA.id } })).logoKey,
    ).toBe(nextKey);
    expect(await fs.readFile(storagePath(nextKey))).toEqual(JPEG_BYTES);
    await expect(fs.access(storagePath(storedKey))).rejects.toThrow();
    expect((await request(app).get(complete.body.clinic.logoUrl)).status).toBe(404);
  });

  it('rejects invalid logo requests, mismatched content, and tampered signed URLs', async () => {
    const admin = await signInAgent(app, 'settings-admin-a@test.opdflow.local', PASSWORD);
    const logoBefore = await prisma.clinic.findUnique({ where: { id: fixtures.clinicA.id } });

    const tooBig = await uploadLogo(admin, { declaredSize: 512 * 1024 + 1 });
    expect(tooBig.status).toBe(400);
    expect(tooBig.body.error.code).toBe('VALIDATION_ERROR');

    const empty = await uploadLogo(admin, { declaredSize: 0 });
    expect(empty.status).toBe(400);

    const pdf = await admin
      .post('/api/clinic/logo')
      .set('Origin', APP_ORIGIN)
      .send({ mimeType: 'application/pdf', sizeBytes: 100 });
    expect(pdf.status).toBe(400);
    expect(pdf.body.error.code).toBe('VALIDATION_ERROR');

    // Declared PNG bytes that are not a real PNG fail at completion and are removed.
    const badBytes = Buffer.from('this is definitely not a png file');
    const initBadSized = await admin
      .post('/api/clinic/logo')
      .set('Origin', APP_ORIGIN)
      .send({ mimeType: 'image/png', sizeBytes: badBytes.length });
    const badUpload = await putLocalUpload(initBadSized.body.uploadUrl, badBytes, 'image/png');
    expect(badUpload.status).toBe(200);
    const badComplete = await admin
      .post('/api/clinic/logo/complete')
      .set('Origin', APP_ORIGIN)
      .send({ uploadId: initBadSized.body.uploadId, mimeType: 'image/png' });
    expect(badComplete.status).toBe(400);
    expect(badComplete.body.error.code).toBe('FILE_CONTENT_MISMATCH');
    await expect(
      fs.access(
        storagePath(`clinics/${fixtures.clinicA.id}/branding/logo/${initBadSized.body.uploadId}.png`),
      ),
    ).rejects.toThrow();

    const missingComplete = await admin
      .post('/api/clinic/logo/complete')
      .set('Origin', APP_ORIGIN)
      .send({ uploadId: '00000000-0000-4000-8000-000000000000', mimeType: 'image/png' });
    expect(missingComplete.status).toBe(404);
    expect(missingComplete.body.error.code).toBe('UPLOAD_NOT_FOUND');

    const wrongSizeInit = await uploadLogo(admin);
    const wrongSizeUpload = await putLocalUpload(
      wrongSizeInit.body.uploadUrl,
      PNG_BYTES.subarray(0, 8),
      'image/png',
    );
    expect(wrongSizeUpload.status).toBe(400);
    expect(wrongSizeUpload.body.error.code).toBe('UPLOAD_SIZE_MISMATCH');

    const wrongTypeUpload = await putLocalUpload(wrongSizeInit.body.uploadUrl, PNG_BYTES, 'image/jpeg');
    expect(wrongTypeUpload.status).toBe(415);

    // Mutate the first base64url character (IV bytes) so the token is
    // deterministically invalid; the trailing base64url padding bits are
    // ignored by decoders and cannot reliably tamper the ciphertext.
    const tamperedUrl = new URL(wrongSizeInit.body.uploadUrl, 'http://localhost');
    const originalToken = tamperedUrl.searchParams.get('token');
    tamperedUrl.searchParams.set(
      'token',
      `${originalToken[0] === 'A' ? 'B' : 'A'}${originalToken.slice(1)}`,
    );
    const tampered = await putLocalUpload(
      `${tamperedUrl.pathname}${tamperedUrl.search}`,
      PNG_BYTES,
      'image/png',
    );
    expect(tampered.status).toBe(403);
    expect(tampered.body.error.code).toBe('SIGNED_URL_INVALID');

    // A download token cannot be replayed against the upload route.
    const fetched = await admin.get('/api/clinic');
    const downloadToken = new URL(fetched.body.clinic.logoUrl, 'http://localhost').searchParams.get('token');
    const replay = await request(app)
      .put(`/api/storage/local/upload?token=${encodeURIComponent(downloadToken)}`)
      .set('Origin', APP_ORIGIN)
      .set('Content-Type', 'image/png')
      .send(PNG_BYTES);
    expect(replay.status).toBe(403);
    expect(replay.body.error.code).toBe('SIGNED_URL_INVALID');

    const noOriginUpload = await request(app)
      .put(wrongSizeInit.body.uploadUrl)
      .set('Content-Type', 'image/png')
      .send(PNG_BYTES);
    expect(noOriginUpload.status).toBe(403);
    expect(noOriginUpload.body.error.code).toBe('ORIGIN_NOT_ALLOWED');

    expect((await prisma.clinic.findUnique({ where: { id: fixtures.clinicA.id } })).logoKey).toBe(
      logoBefore.logoKey,
    );

    const doctor = await signInAgent(app, 'settings-doctor-a@test.opdflow.local', PASSWORD);
    const denied = await doctor
      .post('/api/clinic/logo')
      .set('Origin', APP_ORIGIN)
      .send({ mimeType: 'image/png', sizeBytes: 10 });
    expect(denied.status).toBe(403);
  });
});
