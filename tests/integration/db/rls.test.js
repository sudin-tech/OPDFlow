import crypto from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../../server/lib/prisma.js';
import { withTenant } from '../../../server/lib/with-tenant.js';
import {
  addMembership,
  createAppointment,
  createClinic,
  createDoctorAvailability,
  createDoctorProfile,
  createPatient,
  createQueueEntry,
  resetDatabase,
} from '../../helpers/db.js';

let fx;
let client;

function rawUser(email, platformRole = null) {
  return prisma.user.create({
    data: {
      id: crypto.randomUUID(),
      email,
      name: 'RLS Test User',
      emailVerified: true,
      platformRole,
    },
  });
}

async function buildFixtures() {
  const clinicA = await createClinic({ slug: 'rls-clinic-a', name: 'RLS Clinic A' });
  const clinicB = await createClinic({ slug: 'rls-clinic-b', name: 'RLS Clinic B' });

  const adminA = await rawUser('rls-admin-a@test.opdflow.local');
  const adminB = await rawUser('rls-admin-b@test.opdflow.local');
  const doctorAUser = await rawUser('rls-doctor-a@test.opdflow.local');
  const doctorBUser = await rawUser('rls-doctor-b@test.opdflow.local');
  const receptionistA = await rawUser('rls-reception-a@test.opdflow.local');
  const nurseA = await rawUser('rls-nurse-a@test.opdflow.local');
  const labTechA = await rawUser('rls-lab-a@test.opdflow.local');
  const superAdmin = await rawUser('rls-superadmin@test.opdflow.local', 'SUPER_ADMIN');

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
    userId: doctorAUser.id,
    clinicId: clinicA.id,
    role: 'DOCTOR',
    isPrimary: true,
  });
  const membershipDoctorB = await addMembership({
    userId: doctorBUser.id,
    clinicId: clinicA.id,
    role: 'DOCTOR',
  });
  await addMembership({
    userId: receptionistA.id,
    clinicId: clinicA.id,
    role: 'RECEPTIONIST',
    isPrimary: true,
  });
  await addMembership({
    userId: nurseA.id,
    clinicId: clinicA.id,
    role: 'NURSE',
    isPrimary: true,
  });
  await addMembership({
    userId: labTechA.id,
    clinicId: clinicA.id,
    role: 'LAB_TECHNICIAN',
    isPrimary: true,
  });

  const doctorA = await createDoctorProfile({
    clinicId: clinicA.id,
    membershipId: membershipDoctorA.id,
  });
  const doctorB = await createDoctorProfile({
    clinicId: clinicB.id,
    membershipId: membershipDoctorB.id,
  });

  const patientA = await createPatient({
    clinicId: clinicA.id,
    createdById: adminA.id,
    patientCode: 'RLS-A-001',
    fullName: 'Synthetic RLS Patient A',
  });
  const patientB = await createPatient({
    clinicId: clinicB.id,
    createdById: adminB.id,
    patientCode: 'RLS-B-001',
    fullName: 'Synthetic RLS Patient B',
  });

  const appointmentA = await createAppointment({
    clinicId: clinicA.id,
    patientId: patientA.id,
    doctorId: doctorA.id,
    createdById: adminA.id,
    scheduledStart: new Date('2026-12-21T09:00:00.000Z'),
    scheduledEnd: new Date('2026-12-21T09:15:00.000Z'),
  });
  const appointmentB = await createAppointment({
    clinicId: clinicB.id,
    patientId: patientB.id,
    doctorId: doctorB.id,
    createdById: adminB.id,
    scheduledStart: new Date('2026-12-21T09:00:00.000Z'),
    scheduledEnd: new Date('2026-12-21T09:15:00.000Z'),
  });

  await createQueueEntry({
    clinicId: clinicA.id,
    patientId: patientA.id,
    createdById: adminA.id,
    tokenNumber: 1,
    assignedDoctorId: doctorA.id,
    appointmentId: appointmentA.id,
  });
  await createQueueEntry({
    clinicId: clinicB.id,
    patientId: patientB.id,
    createdById: adminB.id,
    tokenNumber: 1,
    assignedDoctorId: doctorB.id,
    appointmentId: appointmentB.id,
  });

  await createDoctorAvailability({ clinicId: clinicA.id, doctorId: doctorA.id });
  await createDoctorAvailability({ clinicId: clinicB.id, doctorId: doctorB.id });

  return {
    clinicA,
    clinicB,
    adminA,
    adminB,
    doctorAUser,
    doctorBUser,
    receptionistA,
    nurseA,
    labTechA,
    superAdmin,
    membershipAdminA,
    membershipAdminB,
    doctorA,
    doctorB,
    patientA,
    patientB,
    appointmentA,
    appointmentB,
  };
}

const WEB_SOCKET_URL = process.env.DATABASE_URL || process.env.DIRECT_URL;

function claimsFor(overrides) {
  return {
    sub: fx.receptionistA.id,
    role: 'authenticated',
    aud: 'authenticated',
    clinic_id: fx.clinicA.id,
    app_role: 'RECEPTIONIST',
    ...overrides,
  };
}

/**
 * Run fn inside a transaction as the `authenticated` role with local JWT
 * claims, mirroring a direct PostgREST/Realtime request (no API transaction flag).
 */
async function asAuthenticated(claims, fn) {
  await client.query('BEGIN');
  try {
    await client.query('SET LOCAL ROLE authenticated');
    await client.query(
      `SELECT
         set_config('request.jwt.claims', $1, true),
         set_config('request.jwt.claim.sub', $2, true),
         set_config('request.jwt.claim.role', 'authenticated', true)`,
      [JSON.stringify(claims), claims.sub || ''],
    );
    return await fn(client);
  } finally {
    await client.query('ROLLBACK');
  }
}

async function allowedTopics(claims, topics) {
  return asAuthenticated(claims, async (db) => {
    const results = {};
    for (const topic of topics) {
      const { rows } = await db.query('SELECT app.can_access_topic($1) AS allowed', [topic]);
      results[topic] = rows[0].allowed === true;
    }
    return results;
  });
}

describe('app.can_access_topic authorization matrix', () => {
  beforeAll(async () => {
    await resetDatabase();
    fx = await buildFixtures();
    client = new pg.Client({ connectionString: WEB_SOCKET_URL });
    await client.connect();
  });

  afterAll(async () => {
    if (client) {
      await client.end();
      client = null;
    }
  });

  it('authorizes front-desk roles for queue, appointments, presence and display only', async () => {
    const claims = claimsFor({});
    const topics = {
      queue: `clinic:${fx.clinicA.id}:queue`,
      appointments: `clinic:${fx.clinicA.id}:appointments`,
      presence: `clinic:${fx.clinicA.id}:presence`,
      display: `clinic:${fx.clinicA.id}:display`,
      clinical: `clinic:${fx.clinicA.id}:clinical`,
      lab: `clinic:${fx.clinicA.id}:lab`,
      documents: `clinic:${fx.clinicA.id}:documents`,
      doctor: `clinic:${fx.clinicA.id}:doctor:${fx.doctorA.id}`,
      ownUser: `user:${fx.receptionistA.id}`,
      otherUser: `user:${fx.adminA.id}`,
      otherClinic: `clinic:${fx.clinicB.id}:queue`,
      platform: 'platform:clinics',
    };
    const result = await allowedTopics(claims, Object.values(topics));
    expect(result[topics.queue]).toBe(true);
    expect(result[topics.appointments]).toBe(true);
    expect(result[topics.presence]).toBe(true);
    expect(result[topics.display]).toBe(true);
    expect(result[topics.clinical]).toBe(false);
    expect(result[topics.lab]).toBe(false);
    expect(result[topics.documents]).toBe(true);
    expect(result[topics.doctor]).toBe(false);
    expect(result[topics.ownUser]).toBe(true);
    expect(result[topics.otherUser]).toBe(false);
    expect(result[topics.otherClinic]).toBe(false);
    expect(result[topics.platform]).toBe(false);
  });

  it('authorizes doctors for clinical/lab and only their own doctor channel', async () => {
    const claims = claimsFor({
      sub: fx.doctorAUser.id,
      app_role: 'DOCTOR',
      doctor_id: fx.doctorA.id,
    });
    const ownChannel = `clinic:${fx.clinicA.id}:doctor:${fx.doctorA.id}`;
    const otherDoctorChannel = `clinic:${fx.clinicA.id}:doctor:${fx.doctorBUser.id}`;
    expect(
      await allowedTopics(claims, [
        `clinic:${fx.clinicA.id}:queue`,
        `clinic:${fx.clinicA.id}:appointments`,
        `clinic:${fx.clinicA.id}:clinical`,
        `clinic:${fx.clinicA.id}:lab`,
        `clinic:${fx.clinicA.id}:documents`,
        `clinic:${fx.clinicA.id}:presence`,
        `clinic:${fx.clinicA.id}:display`,
        ownChannel,
        otherDoctorChannel,
        `clinic:${fx.clinicB.id}:clinical`,
      ]),
    ).toEqual({
      [`clinic:${fx.clinicA.id}:queue`]: true,
      [`clinic:${fx.clinicA.id}:appointments`]: true,
      [`clinic:${fx.clinicA.id}:clinical`]: true,
      [`clinic:${fx.clinicA.id}:lab`]: true,
      [`clinic:${fx.clinicA.id}:documents`]: true,
      [`clinic:${fx.clinicA.id}:presence`]: true,
      [`clinic:${fx.clinicA.id}:display`]: true,
      [ownChannel]: true,
      [otherDoctorChannel]: false,
      [`clinic:${fx.clinicB.id}:clinical`]: false,
    });
  });

  it('authorizes clinic admins for every valid clinic channel including any doctor channel', async () => {
    const claims = claimsFor({ sub: fx.adminA.id, app_role: 'CLINIC_ADMIN' });
    const doctorAChannel = `clinic:${fx.clinicA.id}:doctor:${fx.doctorA.id}`;
    const doctorBChannel = `clinic:${fx.clinicA.id}:doctor:${fx.doctorBUser.id}`;
    expect(
      await allowedTopics(claims, [
        `clinic:${fx.clinicA.id}:queue`,
        `clinic:${fx.clinicA.id}:appointments`,
        `clinic:${fx.clinicA.id}:clinical`,
        `clinic:${fx.clinicA.id}:lab`,
        `clinic:${fx.clinicA.id}:documents`,
        `clinic:${fx.clinicA.id}:presence`,
        `clinic:${fx.clinicA.id}:display`,
        doctorAChannel,
        doctorBChannel,
        `clinic:${fx.clinicB.id}:queue`,
        'platform:clinics',
      ]),
    ).toEqual({
      [`clinic:${fx.clinicA.id}:queue`]: true,
      [`clinic:${fx.clinicA.id}:appointments`]: true,
      [`clinic:${fx.clinicA.id}:clinical`]: true,
      [`clinic:${fx.clinicA.id}:lab`]: true,
      [`clinic:${fx.clinicA.id}:documents`]: true,
      [`clinic:${fx.clinicA.id}:presence`]: true,
      [`clinic:${fx.clinicA.id}:display`]: true,
      [doctorAChannel]: true,
      [doctorBChannel]: true,
      [`clinic:${fx.clinicB.id}:queue`]: false,
      'platform:clinics': false,
    });
  });

  it('authorizes nurses for clinical/lab but not doctor channels', async () => {
    const claims = claimsFor({ sub: fx.nurseA.id, app_role: 'NURSE' });
    expect(
      await allowedTopics(claims, [
        `clinic:${fx.clinicA.id}:queue`,
        `clinic:${fx.clinicA.id}:clinical`,
        `clinic:${fx.clinicA.id}:lab`,
        `clinic:${fx.clinicA.id}:documents`,
        `clinic:${fx.clinicA.id}:doctor:${fx.doctorA.id}`,
      ]),
    ).toEqual({
      [`clinic:${fx.clinicA.id}:queue`]: true,
      [`clinic:${fx.clinicA.id}:clinical`]: true,
      [`clinic:${fx.clinicA.id}:lab`]: true,
      [`clinic:${fx.clinicA.id}:documents`]: true,
      [`clinic:${fx.clinicA.id}:doctor:${fx.doctorA.id}`]: false,
    });
  });

  it('limits lab technicians to lab, documents, presence and display channels', async () => {
    const claims = claimsFor({ sub: fx.labTechA.id, app_role: 'LAB_TECHNICIAN' });
    expect(
      await allowedTopics(claims, [
        `clinic:${fx.clinicA.id}:lab`,
        `clinic:${fx.clinicA.id}:documents`,
        `clinic:${fx.clinicA.id}:presence`,
        `clinic:${fx.clinicA.id}:display`,
        `clinic:${fx.clinicA.id}:queue`,
        `clinic:${fx.clinicA.id}:appointments`,
        `clinic:${fx.clinicA.id}:clinical`,
      ]),
    ).toEqual({
      [`clinic:${fx.clinicA.id}:lab`]: true,
      [`clinic:${fx.clinicA.id}:documents`]: true,
      [`clinic:${fx.clinicA.id}:presence`]: true,
      [`clinic:${fx.clinicA.id}:display`]: true,
      [`clinic:${fx.clinicA.id}:queue`]: false,
      [`clinic:${fx.clinicA.id}:appointments`]: false,
      [`clinic:${fx.clinicA.id}:clinical`]: false,
    });
  });

  it('allows platform Super Admin only platform:clinics and their own user channel', async () => {
    const claims = {
      sub: fx.superAdmin.id,
      role: 'authenticated',
      aud: 'authenticated',
      clinic_id: null,
      app_role: 'SUPER_ADMIN',
    };
    expect(
      await allowedTopics(claims, [
        'platform:clinics',
        `clinic:${fx.clinicA.id}:queue`,
        `clinic:${fx.clinicA.id}:clinical`,
        `user:${fx.superAdmin.id}`,
        `user:${fx.adminA.id}`,
      ]),
    ).toEqual({
      'platform:clinics': true,
      [`clinic:${fx.clinicA.id}:queue`]: false,
      [`clinic:${fx.clinicA.id}:clinical`]: false,
      [`user:${fx.superAdmin.id}`]: true,
      [`user:${fx.adminA.id}`]: false,
    });
  });

  it('denies clinic and platform topics for missing, anonymous or malformed claim sets', async () => {
    const topics = [
      `clinic:${fx.clinicA.id}:queue`,
      `clinic:${fx.clinicA.id}:clinical`,
      'platform:clinics',
    ];
    const malformedClaims = [
      { sub: fx.adminA.id, role: 'anon', clinic_id: fx.clinicA.id, app_role: 'CLINIC_ADMIN' },
      { sub: fx.adminA.id, role: 'authenticated', clinic_id: 'not-a-uuid', app_role: 'CLINIC_ADMIN' },
      { sub: fx.adminA.id, role: 'authenticated', clinic_id: null, app_role: 'CLINIC_ADMIN' },
      // No app_role claim at all.
      { sub: fx.adminA.id, role: 'authenticated', clinic_id: fx.clinicA.id },
    ];
    for (const claims of malformedClaims) {
      const result = await allowedTopics(claims, topics);
      expect(Object.values(result).every((value) => value === false), JSON.stringify(claims)).toBe(true);
    }
    // A malformed subject still cannot join a user channel, and subject/role
    // presence is evaluated for user topics independently of clinic access.
    expect(
      await allowedTopics(
        { sub: 'not-a-uuid', role: 'authenticated', clinic_id: fx.clinicA.id, app_role: 'CLINIC_ADMIN' },
        ['user:not-a-uuid', `user:${fx.adminA.id}`],
      ),
    ).toEqual({ 'user:not-a-uuid': false, [`user:${fx.adminA.id}`]: false });
  });

  it('denies malformed topic strings without raising SQL errors', async () => {
    const claims = claimsFor({ sub: fx.adminA.id, app_role: 'CLINIC_ADMIN' });
    const topics = [
      null,
      '',
      'queue',
      'clinic',
      'clinic:',
      'clinic:not-a-uuid:queue',
      `clinic:${fx.clinicA.id}`,
      `clinic:${fx.clinicA.id}:unknown`,
      `clinic:${fx.clinicA.id}:queue:extra`,
      `clinic:${fx.clinicA.id}:doctor`,
      `clinic:${fx.clinicA.id}:doctor:not-a-uuid`,
      `clinic:${fx.clinicA.id}:doctor:${fx.doctorA.id}:extra`,
      ` clinic:${fx.clinicA.id}:queue`,
      `clinic:${fx.clinicA.id}:queue `,
      'user:',
      'user:not-a-uuid',
      'platform:clinics:extra',
      `x${'a'.repeat(220)}`,
    ];
    const result = await asAuthenticated(claims, async (db) => {
      const entries = [];
      for (const topic of topics) {
        const { rows } = await db.query('SELECT app.can_access_topic($1) AS allowed', [topic]);
        entries.push([topic, rows[0].allowed === true]);
      }
      return entries;
    });
    for (const [topic, allowed] of result) {
      expect(allowed, String(topic)).toBe(false);
    }
  });

  it('allows Super Admin who also has clinic staff context to read clinic, not platform, topics', async () => {
    const claims = claimsFor({ sub: fx.superAdmin.id, app_role: 'SUPER_ADMIN' });
    expect(
      await allowedTopics(claims, [
        'platform:clinics',
        `clinic:${fx.clinicA.id}:queue`,
        `clinic:${fx.clinicA.id}:clinical`,
        `user:${fx.superAdmin.id}`,
      ]),
    ).toEqual({
      'platform:clinics': false,
      [`clinic:${fx.clinicA.id}:queue`]: false,
      [`clinic:${fx.clinicA.id}:clinical`]: false,
      [`user:${fx.superAdmin.id}`]: true,
    });
  });
});

describe('grants and API transaction guard', () => {
  beforeAll(async () => {
    await resetDatabase();
    fx = await buildFixtures();
    if (!client) {
      client = new pg.Client({ connectionString: WEB_SOCKET_URL });
      await client.connect();
    }
  });

  afterAll(async () => {
    if (client) {
      await client.end();
      client = null;
    }
  });

  it('grants tenant table privileges only where intended', async () => {
    const { rows } = await client.query(`
      SELECT
        has_table_privilege('authenticated', 'public.patient_profiles', 'SELECT') AS pp_select,
        has_table_privilege('authenticated', 'public.patient_profiles', 'INSERT') AS pp_insert,
        has_table_privilege('authenticated', 'public.patient_profiles', 'UPDATE') AS pp_update,
        has_table_privilege('authenticated', 'public.patient_profiles', 'DELETE') AS pp_delete,
        has_table_privilege('authenticated', 'public.appointments', 'DELETE') AS appt_delete,
        has_table_privilege('authenticated', 'public.clinics', 'INSERT') AS clinics_insert,
        has_table_privilege('authenticated', 'public.audit_logs', 'UPDATE') AS audit_update,
        has_table_privilege('authenticated', 'public.audit_logs', 'DELETE') AS audit_delete,
        has_table_privilege('authenticated', 'public.prescription_items', 'DELETE') AS rx_item_delete,
        has_table_privilege('authenticated', 'public.queue_events', 'DELETE') AS queue_event_delete,
        has_table_privilege('authenticated', 'public.realtime_events', 'SELECT') AS rt_event_select,
        has_table_privilege('authenticated', 'public.realtime_events', 'INSERT') AS rt_event_insert,
        has_table_privilege('anon', 'public.patient_profiles', 'SELECT') AS anon_pp_select,
        has_table_privilege('authenticated', 'public.auth_users', 'SELECT') AS auth_users_select,
        has_table_privilege('authenticated', 'public.auth_sessions', 'SELECT') AS session_select,
        has_table_privilege('authenticated', 'public.user_preferences', 'SELECT') AS prefs_select,
        has_table_privilege('authenticated', 'public.notifications', 'SELECT') AS notif_select,
        has_table_privilege('authenticated', 'public.document_share_accesses', 'SELECT') AS share_access_select,
        has_table_privilege('authenticated', 'realtime.messages', 'SELECT') AS rt_select,
        has_table_privilege('authenticated', 'realtime.messages', 'INSERT') AS rt_insert,
        has_table_privilege('authenticated', 'realtime.messages', 'UPDATE') AS rt_update,
        has_table_privilege('authenticated', 'realtime.messages', 'DELETE') AS rt_delete
    `);
    expect(rows[0]).toEqual({
      pp_select: true,
      pp_insert: true,
      pp_update: true,
      pp_delete: false,
      appt_delete: false,
      clinics_insert: false,
      audit_update: true,
      audit_delete: false,
      rx_item_delete: true,
      queue_event_delete: false,
      rt_event_select: false,
      rt_event_insert: true,
      anon_pp_select: false,
      auth_users_select: false,
      session_select: false,
      prefs_select: false,
      notif_select: false,
      share_access_select: false,
      rt_select: true,
      rt_insert: true,
      rt_update: false,
      rt_delete: false,
    });
  });

  it('grants topic authorization only to authenticated, never to anon', async () => {
    const { rows } = await client.query(`
      SELECT
        has_function_privilege('authenticated', 'app.can_access_topic(text)', 'EXECUTE') AS auth_exec,
        has_function_privilege('anon', 'app.can_access_topic(text)', 'EXECUTE') AS anon_exec,
        has_function_privilege('authenticated', 'app.is_api_transaction()', 'EXECUTE') AS flag_exec
    `);
    expect(rows[0]).toEqual({
      auth_exec: true,
      anon_exec: false,
      flag_exec: true,
    });
  });

  it('blocks tenant reads and writes over a plain Realtime JWT until withTenant sets the API flag', async () => {
    const claims = claimsFor({ sub: fx.receptionistA.id, app_role: 'RECEPTIONIST' });

    const plain = await asAuthenticated(claims, async (db) => {
      const patients = await db.query('SELECT count(*)::int AS count FROM patient_profiles');
      const clinics = await db.query('SELECT count(*)::int AS count FROM clinics');
      const appointments = await db.query('SELECT count(*)::int AS count FROM appointments');
      const availability = await db.query('SELECT count(*)::int AS count FROM doctor_availability');
      const audit = await db.query('SELECT count(*)::int AS count FROM audit_logs');
      return {
        patients: patients.rows[0].count,
        clinics: clinics.rows[0].count,
        appointments: appointments.rows[0].count,
        availability: availability.rows[0].count,
        audit: audit.rows[0].count,
      };
    });
    // Publication tables keep their SELECT policy for Realtime/PostgREST RLS.
    // All other tenant tables stay invisible without the API flag.
    expect(plain.patients).toBe(0);
    expect(plain.clinics).toBe(0);
    expect(plain.audit).toBe(0);
    expect(plain.appointments).toBe(1);
    expect(plain.availability).toBe(1);

    await expect(
      asAuthenticated(claims, (db) =>
        db.query(
          `INSERT INTO patient_profiles (clinic_id, patient_code, full_name, phone, created_by)
           VALUES ($1, 'DENIED-001', 'Denied Synthetic', '9800000000', $2)`,
          [fx.clinicA.id, fx.adminA.id],
        ),
      ),
    ).rejects.toThrow(/row-level security|permission denied/i);

    await expect(
      asAuthenticated(claims, (db) =>
        db.query(
          `INSERT INTO appointments
             (clinic_id, patient_id, doctor_id, scheduled_start, scheduled_end, status, created_by)
           VALUES ($1, $2, $3, '2026-12-22T10:00:00Z', '2026-12-22T10:15:00Z', 'SCHEDULED', $4)`,
          [fx.clinicA.id, fx.patientA.id, fx.doctorA.id, fx.adminA.id],
        ),
      ),
    ).rejects.toThrow(/row-level security|permission denied/i);

    const updateAttempt = await asAuthenticated(claims, (db) =>
      db.query("UPDATE appointments SET status = 'CONFIRMED' WHERE id = $1", [fx.appointmentA.id]),
    );
    expect(updateAttempt.rowCount).toBe(0);

    const flagged = await asAuthenticated(claims, async (db) => {
      await db.query("SELECT set_config('app.api_transaction', 'true', true)");
      const patients = await db.query('SELECT count(*)::int AS count FROM patient_profiles');
      const clinics = await db.query('SELECT count(*)::int AS count FROM clinics');
      const otherClinic = await db.query('SELECT count(*)::int AS count FROM patient_profiles WHERE clinic_id = $1', [
        fx.clinicB.id,
      ]);
      const update = await db.query("UPDATE appointments SET status = 'CONFIRMED' WHERE id = $1 RETURNING status", [
        fx.appointmentA.id,
      ]);
      return {
        patients: patients.rows[0].count,
        clinics: clinics.rows[0].count,
        otherClinic: otherClinic.rows[0].count,
        updated: update.rowCount,
        status: update.rows[0]?.status,
      };
    });
    expect(flagged).toEqual({ patients: 1, clinics: 1, otherClinic: 0, updated: 1, status: 'CONFIRMED' });
    // The probe transaction was rolled back, so the stored row is unchanged.
    expect(await prisma.appointment.findUnique({ where: { id: fx.appointmentA.id } })).toMatchObject({
      status: 'SCHEDULED',
    });
  });

  it('scopes RLS to the JWT clinic and never allows cross-clinic reads even with the flag', async () => {
    const claimsB = claimsFor({ sub: fx.adminB.id, app_role: 'CLINIC_ADMIN', clinic_id: fx.clinicB.id });
    const seen = await asAuthenticated(claimsB, async (db) => {
      await db.query("SELECT set_config('app.api_transaction', 'true', true)");
      const own = await db.query('SELECT count(*)::int AS count FROM patient_profiles WHERE clinic_id = $1', [
        fx.clinicB.id,
      ]);
      const foreign = await db.query('SELECT count(*)::int AS count FROM patient_profiles WHERE clinic_id = $1', [
        fx.clinicA.id,
      ]);
      return { own: own.rows[0].count, foreign: foreign.rows[0].count };
    });
    expect(seen.own).toBe(1);
    expect(seen.foreign).toBe(0);

    await expect(
      asAuthenticated(claimsB, (db) => {
        return db.query(
          `INSERT INTO patient_profiles (clinic_id, patient_code, full_name, phone, created_by)
           VALUES ($1, 'CROSS-001', 'Cross Synthetic', '9800000000', $2)`,
          [fx.clinicA.id, fx.adminB.id],
        );
      }),
    ).rejects.toThrow(/row-level security|permission denied/i);

    const otherClinicServiceOnly = await asAuthenticated(claimsB, (db) =>
      db.query('SELECT count(*)::int AS count FROM auth_users'),
    ).catch((error) => error);
    expect(String(otherClinicServiceOnly.message)).toMatch(/permission denied/i);
  });

  it('denies direct PostgREST access to auth and service-only tables', async () => {
    const claims = claimsFor({ sub: fx.adminA.id, app_role: 'CLINIC_ADMIN' });
    for (const table of [
      'auth_users',
      'auth_sessions',
      'auth_accounts',
      'auth_verifications',
      'user_preferences',
      'notifications',
      'document_share_accesses',
    ]) {
      await expect(
        asAuthenticated(claims, (db) => db.query(`SELECT 1 FROM ${table} LIMIT 1`)),
        table,
      ).rejects.toThrow(/permission denied/i);
    }
  });
});

describe('realtime.messages RLS', () => {
  beforeAll(async () => {
    await resetDatabase();
    fx = await buildFixtures();
    if (!client) {
      client = new pg.Client({ connectionString: WEB_SOCKET_URL });
      await client.connect();
    }
  });

  afterAll(async () => {
    if (client) {
      await client.end();
      client = null;
    }
  });

  it('allows presence writes on an authorized topic only, and never client broadcasts', async () => {
    const claims = claimsFor({ sub: fx.receptionistA.id, app_role: 'RECEPTIONIST' });
    const queueTopic = `clinic:${fx.clinicA.id}:queue`;
    const clinicalTopic = `clinic:${fx.clinicA.id}:clinical`;

    const inserted = await asAuthenticated(claims, async (db) => {
      await db.query("SELECT set_config('realtime.topic', $1, true)", [queueTopic]);
      return db.query(
        `INSERT INTO realtime.messages (topic, extension, payload, private)
         VALUES ($1, 'presence', '{"kind":"join"}'::jsonb, true)
         RETURNING id`,
        [queueTopic],
      );
    });
    expect(inserted.rowCount).toBe(1);

    await expect(
      asAuthenticated(claims, async (db) => {
        await db.query("SELECT set_config('realtime.topic', $1, true)", [queueTopic]);
        return db.query(
          `INSERT INTO realtime.messages (topic, extension, payload, private)
           VALUES ($1, 'broadcast', '{"event":"fake"}'::jsonb, true)`,
          [queueTopic],
        );
      }),
    ).rejects.toThrow(/row-level security|permission denied/i);

    await expect(
      asAuthenticated(claims, async (db) => {
        await db.query("SELECT set_config('realtime.topic', $1, true)", [clinicalTopic]);
        return db.query(
          `INSERT INTO realtime.messages (topic, extension, payload, private)
           VALUES ($1, 'presence', '{"kind":"join"}'::jsonb, true)`,
          [clinicalTopic],
        );
      }),
    ).rejects.toThrow(/row-level security|permission denied/i);

    await expect(
      asAuthenticated(claims, async (db) => {
        await db.query("SELECT set_config('realtime.topic', $1, true)", [`clinic:${fx.clinicB.id}:queue`]);
        return db.query(
          `INSERT INTO realtime.messages (topic, extension, payload, private)
           VALUES ($1, 'presence', '{"kind":"join"}'::jsonb, true)`,
          [`clinic:${fx.clinicB.id}:queue`],
        );
      }),
    ).rejects.toThrow(/row-level security|permission denied/i);
  });

  it('filters realtime.messages selects by the topic authorization function', async () => {
    const claims = claimsFor({ sub: fx.receptionistA.id, app_role: 'RECEPTIONIST' });
    const queueTopic = `clinic:${fx.clinicA.id}:queue`;
    const otherClinic = `clinic:${fx.clinicB.id}:queue`;
    await client.query(
      `INSERT INTO realtime.messages (topic, extension, payload, private)
       VALUES ($1, 'presence', '{}'::jsonb, true)`,
      [queueTopic],
    );

    const own = await asAuthenticated(claims, async (db) => {
      await db.query("SELECT set_config('realtime.topic', $1, true)", [queueTopic]);
      return db.query('SELECT count(*)::int AS count FROM realtime.messages');
    });
    expect(own.rows[0].count).toBeGreaterThanOrEqual(1);

    const foreign = await asAuthenticated(claims, async (db) => {
      await db.query("SELECT set_config('realtime.topic', $1, true)", [otherClinic]);
      return db.query('SELECT count(*)::int AS count FROM realtime.messages');
    });
    expect(foreign.rows[0].count).toBe(0);

    const missingTopic = await asAuthenticated(claims, (db) =>
      db.query('SELECT count(*)::int AS count FROM realtime.messages'),
    );
    expect(missingTopic.rows[0].count).toBe(0);
  });

  it('does not grant updates or deletes on realtime.messages', async () => {
    const claims = claimsFor({ sub: fx.receptionistA.id, app_role: 'RECEPTIONIST' });
    const queueTopic = `clinic:${fx.clinicA.id}:queue`;
    for (const sql of [
      "UPDATE realtime.messages SET topic = 'tampered'",
      'DELETE FROM realtime.messages',
    ]) {
      await expect(
        asAuthenticated(claims, async (db) => {
          await db.query("SELECT set_config('realtime.topic', $1, true)", [queueTopic]);
          return db.query(sql);
        }),
      ).rejects.toThrow(/permission denied/i);
    }
  });

  it('has RLS enabled on every application table and realtime.messages', async () => {
    const { rows } = await client.query(`
      SELECT c.relname
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind = 'r'
        AND c.relrowsecurity = false
        AND (
          (n.nspname = 'public' AND c.relname <> '_prisma_migrations')
          OR (n.nspname = 'realtime' AND c.relname = 'messages')
        )
      ORDER BY c.relname
    `);
    expect(rows.map((row) => row.relname)).toEqual([]);
  });

  it('publishes exactly appointments, queue_entries and doctor_availability', async () => {
    const { rows } = await client.query(`
      SELECT schemaname || '.' || tablename AS name
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
      ORDER BY 1
    `);
    expect(rows.map((row) => row.name)).toEqual([
      'public.appointments',
      'public.doctor_availability',
      'public.queue_entries',
    ]);
  });
});

describe('database business constraints', () => {
  beforeAll(async () => {
    await resetDatabase();
    fx = await buildFixtures();
  });

  it('rejects overlapping active appointments for the same doctor but allows adjacent slots', async () => {
    await expect(
      createAppointment({
        clinicId: fx.clinicA.id,
        patientId: fx.patientA.id,
        doctorId: fx.doctorA.id,
        createdById: fx.adminA.id,
        scheduledStart: new Date('2026-12-21T09:10:00.000Z'),
        scheduledEnd: new Date('2026-12-21T09:25:00.000Z'),
      }),
    ).rejects.toThrow();

    const adjacent = await createAppointment({
      clinicId: fx.clinicA.id,
      patientId: fx.patientA.id,
      doctorId: fx.doctorA.id,
      createdById: fx.adminA.id,
      scheduledStart: new Date('2026-12-21T09:15:00.000Z'),
      scheduledEnd: new Date('2026-12-21T09:30:00.000Z'),
    });
    expect(adjacent.id).toBeTruthy();

    // Cancelled appointments are outside the partial exclusion constraint.
    const cancelledOverlap = await createAppointment({
      clinicId: fx.clinicA.id,
      patientId: fx.patientA.id,
      doctorId: fx.doctorA.id,
      createdById: fx.adminA.id,
      scheduledStart: new Date('2026-12-21T09:00:00.000Z'),
      scheduledEnd: new Date('2026-12-21T09:15:00.000Z'),
      status: 'CANCELLED',
    });
    expect(cancelledOverlap.id).toBeTruthy();
  });

  it('rejects appointment times that do not move forward', async () => {
    await expect(
      createAppointment({
        clinicId: fx.clinicA.id,
        patientId: fx.patientA.id,
        doctorId: fx.doctorA.id,
        createdById: fx.adminA.id,
        scheduledStart: new Date('2026-12-23T09:30:00.000Z'),
        scheduledEnd: new Date('2026-12-23T09:30:00.000Z'),
      }),
    ).rejects.toThrow();
  });

  it('allows only one active queue entry per patient and appointment', async () => {
    await expect(
      createQueueEntry({
        clinicId: fx.clinicA.id,
        patientId: fx.patientA.id,
        createdById: fx.adminA.id,
        tokenNumber: 2,
        appointmentId: fx.appointmentA.id,
      }),
    ).rejects.toThrow();
    await expect(
      createQueueEntry({
        clinicId: fx.clinicA.id,
        patientId: fx.patientA.id,
        createdById: fx.adminA.id,
        tokenNumber: 3,
        counterDate: new Date('2026-12-21T00:00:00.000Z'),
      }),
    ).rejects.toThrow();

    const reentry = await createQueueEntry({
      clinicId: fx.clinicA.id,
      patientId: fx.patientA.id,
      createdById: fx.adminA.id,
      tokenNumber: 4,
      status: 'COMPLETED',
    });
    expect(reentry.status).toBe('COMPLETED');
  });

  it('enforces check constraints on queue entries and counters', async () => {
    await expect(
      prisma.queueEntry.create({
        data: {
          clinicId: fx.clinicA.id,
          patientId: fx.patientB.id,
          createdById: fx.adminA.id,
          tokenNumber: 0,
          counterDate: new Date('2026-12-21T00:00:00.000Z'),
          waitingSince: new Date('2026-12-21T01:00:00.000Z'),
        },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.queueCounter.create({
        data: { clinicId: fx.clinicA.id, counterDate: new Date('2026-12-21T00:00:00.000Z'), nextValue: 0 },
      }),
    ).rejects.toThrow();
  });

  it('supports tenant transactions with consistent view of writes', async () => {
    const created = await withTenant(
      { userId: fx.adminA.id, clinicId: fx.clinicA.id, role: 'CLINIC_ADMIN' },
      (tx) =>
        tx.patientProfile.create({
          data: {
            clinicId: fx.clinicA.id,
            patientCode: 'RLS-API-001',
            fullName: 'Synthetic API Created Patient',
            phone: '9812345678',
            createdById: fx.adminA.id,
          },
        }),
    );
    expect(created.id).toBeTruthy();
    const seen = await withTenant(
      { userId: fx.adminA.id, clinicId: fx.clinicA.id, role: 'CLINIC_ADMIN' },
      (tx) => tx.patientProfile.findUnique({ where: { id: created.id } }),
    );
    expect(seen?.fullName).toBe('Synthetic API Created Patient');
  });
});
