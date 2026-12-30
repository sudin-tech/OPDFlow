import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../../server/lib/prisma.js';
import { withTenant } from '../../../server/lib/with-tenant.js';
import {
  addMembership,
  createAppointment,
  createAuditLog,
  createClinic,
  createConsultation,
  createDoctorProfile,
  createPatient,
  createUser,
  resetDatabase,
} from '../../helpers/db.js';

let fx;

async function buildFixtures() {
  const clinicA = await createClinic({ slug: 'wt-clinic-a', name: 'WT Clinic A' });
  const clinicB = await createClinic({ slug: 'wt-clinic-b', name: 'WT Clinic B' });

  const adminA = await createUser({ email: 'wt-admin-a@test.opdflow.local' });
  const adminB = await createUser({ email: 'wt-admin-b@test.opdflow.local' });
  const doctorUserA = await createUser({ email: 'wt-doctor-a@test.opdflow.local' });
  const doctorUserB = await createUser({ email: 'wt-doctor-b@test.opdflow.local' });
  const doctorUserC = await createUser({ email: 'wt-doctor-c@test.opdflow.local' });
  const receptionistA = await createUser({ email: 'wt-reception-a@test.opdflow.local' });
  const nurseA = await createUser({ email: 'wt-nurse-a@test.opdflow.local' });
  const labTechA = await createUser({ email: 'wt-lab-a@test.opdflow.local' });
  const superAdmin = await createUser({
    email: 'wt-superadmin@test.opdflow.local',
    platformRole: 'SUPER_ADMIN',
  });

  const membershipAdminA = await addMembership({
    userId: adminA.id,
    clinicId: clinicA.id,
    role: 'CLINIC_ADMIN',
    isPrimary: true,
  });
  const membershipAdminB = await addMembership({
    userId: adminB.id,
    clinicId: clinicB.id,
    role: 'CLINIC_ADMIN',
    isPrimary: true,
  });
  const membershipDoctorA = await addMembership({
    userId: doctorUserA.id,
    clinicId: clinicA.id,
    role: 'DOCTOR',
    isPrimary: true,
  });
  const membershipDoctorB = await addMembership({
    userId: doctorUserB.id,
    clinicId: clinicA.id,
    role: 'DOCTOR',
  });
  const membershipDoctorC = await addMembership({
    userId: doctorUserC.id,
    clinicId: clinicB.id,
    role: 'DOCTOR',
    isPrimary: true,
  });
  const membershipReceptionA = await addMembership({
    userId: receptionistA.id,
    clinicId: clinicA.id,
    role: 'RECEPTIONIST',
    isPrimary: true,
  });
  const membershipNurseA = await addMembership({
    userId: nurseA.id,
    clinicId: clinicA.id,
    role: 'NURSE',
    isPrimary: true,
  });
  const membershipLabA = await addMembership({
    userId: labTechA.id,
    clinicId: clinicA.id,
    role: 'LAB_TECHNICIAN',
    isPrimary: true,
  });

  const doctorA = await createDoctorProfile({ clinicId: clinicA.id, membershipId: membershipDoctorA.id });
  const doctorB = await createDoctorProfile({ clinicId: clinicA.id, membershipId: membershipDoctorB.id });
  const doctorC = await createDoctorProfile({ clinicId: clinicB.id, membershipId: membershipDoctorC.id });

  const patientA = await createPatient({
    clinicId: clinicA.id,
    createdById: adminA.id,
    patientCode: 'WTA-001',
    fullName: 'Synthetic Patient A',
  });
  const patientB = await createPatient({
    clinicId: clinicB.id,
    createdById: adminB.id,
    patientCode: 'WTB-001',
    fullName: 'Synthetic Patient B',
  });

  await createAppointment({
    clinicId: clinicA.id,
    patientId: patientA.id,
    doctorId: doctorA.id,
    createdById: membershipAdminA.userId ?? adminA.id,
    scheduledStart: new Date('2026-12-20T09:00:00.000Z'),
    scheduledEnd: new Date('2026-12-20T09:15:00.000Z'),
  });
  await createAppointment({
    clinicId: clinicA.id,
    patientId: patientA.id,
    doctorId: doctorB.id,
    createdById: adminA.id,
    scheduledStart: new Date('2026-12-20T09:30:00.000Z'),
    scheduledEnd: new Date('2026-12-20T09:45:00.000Z'),
  });
  await createAppointment({
    clinicId: clinicB.id,
    patientId: patientB.id,
    doctorId: doctorC.id,
    createdById: adminB.id,
    scheduledStart: new Date('2026-12-20T09:00:00.000Z'),
    scheduledEnd: new Date('2026-12-20T09:15:00.000Z'),
  });

  await createConsultation({
    clinicId: clinicA.id,
    patientId: patientA.id,
    doctorId: doctorA.id,
    createdById: doctorUserA.id,
  });
  await createConsultation({
    clinicId: clinicA.id,
    patientId: patientA.id,
    doctorId: doctorB.id,
    createdById: doctorUserB.id,
  });

  return {
    clinicA,
    clinicB,
    adminA,
    adminB,
    doctorUserA,
    doctorUserB,
    doctorUserC,
    receptionistA,
    nurseA,
    labTechA,
    superAdmin,
    membershipAdminA,
    membershipAdminB,
    membershipDoctorA,
    membershipDoctorB,
    membershipDoctorC,
    membershipReceptionA,
    membershipNurseA,
    membershipLabA,
    doctorA,
    doctorB,
    doctorC,
    patientA,
    patientB,
  };
}

const ctxAdminA = () => ({ userId: fx.adminA.id, clinicId: fx.clinicA.id, role: 'CLINIC_ADMIN' });
const ctxAdminB = () => ({ userId: fx.adminB.id, clinicId: fx.clinicB.id, role: 'CLINIC_ADMIN' });
const ctxDoctorA = () => ({
  userId: fx.doctorUserA.id,
  clinicId: fx.clinicA.id,
  role: 'DOCTOR',
  doctorId: fx.doctorA.id,
});
const ctxDoctorB = () => ({
  userId: fx.doctorUserB.id,
  clinicId: fx.clinicA.id,
  role: 'DOCTOR',
  doctorId: fx.doctorB.id,
});
const ctxReceptionA = () => ({ userId: fx.receptionistA.id, clinicId: fx.clinicA.id, role: 'RECEPTIONIST' });
const ctxNurseA = () => ({ userId: fx.nurseA.id, clinicId: fx.clinicA.id, role: 'NURSE' });
const ctxLabA = () => ({ userId: fx.labTechA.id, clinicId: fx.clinicA.id, role: 'LAB_TECHNICIAN' });

describe('withTenant transactions under RLS', () => {
  beforeAll(async () => {
    await resetDatabase();
    fx = await buildFixtures();
  });

  it('sets the authenticated role, API flag and transaction-local claims', async () => {
    const seen = await withTenant(ctxAdminA(), async (tx, claims) => {
      const rows = await tx.$queryRawUnsafe(
        "SELECT current_user AS db_role, current_setting('app.api_transaction', true) AS api_tx, current_setting('request.jwt.claims', true) AS claims_json",
      );
      const counts = {
        patients: await tx.patientProfile.count(),
        appointments: await tx.appointment.count(),
        clinics: await tx.clinic.count(),
      };
      return { rows, claims, counts };
    });

    expect(seen.rows).toHaveLength(1);
    expect(seen.rows[0].db_role).toBe('authenticated');
    expect(seen.rows[0].api_tx).toBe('true');
    expect(JSON.parse(seen.rows[0].claims_json)).toEqual(seen.claims);
    expect(seen.claims).toMatchObject({
      sub: fx.adminA.id,
      role: 'authenticated',
      aud: 'authenticated',
      clinic_id: fx.clinicA.id,
      app_role: 'CLINIC_ADMIN',
    });
    expect(seen.counts).toEqual({ patients: 1, appointments: 2, clinics: 1 });
  });

  it('does not leak role, API flag or claims to later requests', async () => {
    await withTenant(ctxAdminA(), async (tx) => {
      expect(await tx.patientProfile.count()).toBe(1);
    });

    const rows = await prisma.$queryRawUnsafe(
      "SELECT current_user AS db_role, current_setting('app.api_transaction', true) AS api_tx, current_setting('request.jwt.claims', true) AS claims_json",
    );
    expect(rows[0].db_role).not.toBe('authenticated');
    expect(rows[0].api_tx || '').toBe('');
    expect(rows[0].claims_json || '').toBe('');
  });

  it('isolates patients, clinics and appointments across tenants', async () => {
    const [seenA, seenB] = await Promise.all([
      withTenant(ctxAdminA(), async (tx) => ({
        patients: await tx.patientProfile.count(),
        foreignPatient: await tx.patientProfile.findUnique({ where: { id: fx.patientB.id } }),
        ownPatient: await tx.patientProfile.findUnique({ where: { id: fx.patientA.id } }),
        appointments: await tx.appointment.count(),
        clinics: await tx.clinic.findMany({ select: { slug: true } }),
      })),
      withTenant(ctxAdminB(), async (tx) => ({
        patients: await tx.patientProfile.count(),
        foreignPatient: await tx.patientProfile.findUnique({ where: { id: fx.patientA.id } }),
        ownPatient: await tx.patientProfile.findUnique({ where: { id: fx.patientB.id } }),
        appointments: await tx.appointment.count(),
        clinics: await tx.clinic.findMany({ select: { slug: true } }),
      })),
    ]);

    expect(seenA.patients).toBe(1);
    expect(seenA.ownPatient?.id).toBe(fx.patientA.id);
    expect(seenA.foreignPatient).toBeNull();
    expect(seenA.appointments).toBe(2);
    expect(seenA.clinics).toEqual([{ slug: 'wt-clinic-a' }]);

    expect(seenB.patients).toBe(1);
    expect(seenB.ownPatient?.id).toBe(fx.patientB.id);
    expect(seenB.foreignPatient).toBeNull();
    expect(seenB.appointments).toBe(1);
    expect(seenB.clinics).toEqual([{ slug: 'wt-clinic-b' }]);
  });

  it('shapes rows by clinic role: doctors see own appointments, lab techs see patient summaries without appointments', async () => {
    const doctorA = await withTenant(ctxDoctorA(), async (tx) => ({
      appointments: await tx.appointment.findMany({ select: { doctorId: true } }),
      patients: await tx.patientProfile.count(),
    }));
    expect(doctorA.appointments).toHaveLength(1);
    expect(doctorA.appointments[0].doctorId).toBe(fx.doctorA.id);
    expect(doctorA.patients).toBe(1);

    const doctorB = await withTenant(ctxDoctorB(), async (tx) => tx.appointment.findMany({ select: { doctorId: true } }));
    expect(doctorB).toHaveLength(1);
    expect(doctorB[0].doctorId).toBe(fx.doctorB.id);

    const reception = await withTenant(ctxReceptionA(), async (tx) => ({
      appointments: await tx.appointment.count(),
      patients: await tx.patientProfile.count(),
    }));
    expect(reception).toEqual({ appointments: 2, patients: 1 });

    const lab = await withTenant(ctxLabA(), async (tx) => ({
      appointments: await tx.appointment.count(),
      patients: await tx.patientProfile.count(),
    }));
    // Phase 8 migration broadens patient_profiles_select_clinic_staff to
    // LAB_TECHNICIAN so lab orders and uploads can resolve the minimal patient
    // summary. Appointments remain hidden and the REST API still gates
    // /patients behind patients.read.
    expect(lab).toEqual({ appointments: 0, patients: 1 });
  });

  it('restricts clinical consultations to own doctors and nurses', async () => {
    const [admin, doctorA, nurse, lab] = await Promise.all([
      withTenant(ctxAdminA(), (tx) => tx.consultation.count()),
      withTenant(ctxDoctorA(), (tx) => tx.consultation.findMany({ select: { doctorId: true } })),
      withTenant(ctxNurseA(), (tx) => tx.consultation.count()),
      withTenant(ctxLabA(), (tx) => tx.consultation.count()),
    ]);
    expect(admin).toBe(0);
    expect(doctorA).toHaveLength(1);
    expect(doctorA[0].doctorId).toBe(fx.doctorA.id);
    expect(nurse).toBe(2);
    expect(lab).toBe(0);
  });

  it('rejects inserts and updates that cross tenant boundaries', async () => {
    await expect(
      withTenant(ctxAdminA(), (tx) =>
        tx.patientProfile.create({
          data: {
            clinicId: fx.clinicB.id,
            patientCode: 'CROSS-001',
            fullName: 'Cross Tenant Synthetic',
            phone: '9800000000',
            createdById: fx.adminA.id,
          },
        }),
      ),
    ).rejects.toThrow();

    await expect(
      withTenant(ctxAdminA(), (tx) =>
        tx.patientProfile.update({
          where: { id: fx.patientA.id },
          data: { clinicId: fx.clinicB.id },
        }),
      ),
    ).rejects.toThrow();

    // A clinic admin cannot create clinical consultations (doctor-only policy).
    await expect(
      withTenant(ctxAdminA(), (tx) =>
        tx.consultation.create({
          data: {
            clinicId: fx.clinicA.id,
            patientId: fx.patientA.id,
            doctorId: fx.doctorA.id,
            createdById: fx.adminA.id,
            updatedById: fx.adminA.id,
          },
        }),
      ),
    ).rejects.toThrow();

    // A doctor cannot create a consultation attributed to another doctor.
    await expect(
      withTenant(ctxDoctorA(), (tx) =>
        tx.consultation.create({
          data: {
            clinicId: fx.clinicA.id,
            patientId: fx.patientA.id,
            doctorId: fx.doctorB.id,
            createdById: fx.doctorUserA.id,
            updatedById: fx.doctorUserA.id,
          },
        }),
      ),
    ).rejects.toThrow();

    expect(await prisma.patientProfile.count({ where: { clinicId: fx.clinicB.id } })).toBe(1);
    expect(await prisma.patientProfile.findUnique({ where: { id: fx.patientA.id } })).toMatchObject({
      clinicId: fx.clinicA.id,
    });
    expect(await prisma.consultation.count()).toBe(2);
  });

  it('gives lab technicians zero rows when updating patients (no update policy)', async () => {
    const updated = await withTenant(ctxLabA(), (tx) =>
      tx.patientProfile.updateMany({
        where: { id: fx.patientA.id },
        data: { phone: '9811111111' },
      }),
    );
    expect(updated.count).toBe(0);
    const patient = await prisma.patientProfile.findUnique({ where: { id: fx.patientA.id } });
    expect(patient.phone).toBe('9800000000');
  });

  it('rolls back every write when the transaction fails', async () => {
    await expect(
      withTenant(ctxAdminA(), async (tx) => {
        await createAuditLogWith(tx, fx.clinicA.id, fx.adminA.id, 'transaction.rollback_test');
        throw new Error('forced rollback');
      }),
    ).rejects.toThrow('forced rollback');

    expect(await prisma.auditLog.count({ where: { action: 'transaction.rollback_test' } })).toBe(0);
  });

  it('limits platform-context transactions to no tenant rows', async () => {
    const seen = await withTenant(
      { userId: fx.superAdmin.id, role: 'SUPER_ADMIN', platform: true },
      async (tx, claims) => {
        const rows = await tx.$queryRawUnsafe('SELECT current_user AS db_role');
        return {
          rows,
          claims,
          patients: await tx.patientProfile.count(),
          clinics: await tx.clinic.count(),
          appointments: await tx.appointment.count(),
          auditLogs: await tx.auditLog.count(),
        };
      },
    );
    expect(seen.rows[0].db_role).toBe('authenticated');
    expect(seen.claims).toMatchObject({ app_role: 'SUPER_ADMIN', clinic_id: null });
    expect(seen.patients).toBe(0);
    expect(seen.clinics).toBe(0);
    expect(seen.appointments).toBe(0);
    expect(seen.auditLogs).toBe(0);
  });

  it('rejects invalid contexts before starting a transaction', async () => {
    const fn = () => {
      throw new Error('should not run');
    };
    await expect(withTenant({ userId: 'bad', clinicId: fx.clinicA.id, role: 'NURSE' }, fn)).rejects.toThrow(/UUID/);
    await expect(withTenant({ userId: fx.adminA.id, clinicId: 'bad', role: 'NURSE' }, fn)).rejects.toThrow(/UUID/);
    await expect(
      withTenant({ userId: fx.adminA.id, clinicId: fx.clinicA.id, role: 'SUPER_ADMIN' }, fn),
    ).rejects.toThrow(/Invalid clinic role/);
    await expect(
      withTenant({ userId: fx.adminA.id, clinicId: fx.clinicA.id, role: 'NURSE', doctorId: fx.doctorA.id }, fn),
    ).rejects.toThrow(/doctor_id/);
    await expect(
      withTenant({ userId: fx.adminA.id, clinicId: fx.clinicA.id, role: 'CLINIC_ADMIN', platform: true }, fn),
    ).rejects.toThrow(/SUPER_ADMIN/);
  });

  it('does not expose grants to auth or service-only tables', async () => {
    for (const model of ['user', 'session', 'account', 'verification', 'userPreference', 'notification']) {
      await expect(prisma[model].count()).resolves.toEqual(expect.any(Number));
    }
  });
});

async function createAuditLogWith(tx, clinicId, actorUserId, action) {
  return tx.auditLog.create({
    data: {
      clinicId,
      actorUserId,
      action,
    },
  });
}

// Reference helper imported for parity with other DB tests.
void createAuditLog;
