import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  E2E_DATABASE_URL,
  E2E_DB_NAME,
  E2E_FIXTURES_PATH,
  E2E_OUTBOX_DIR,
  E2E_PASSWORD,
  assertLocalE2eDatabase,
  buildE2eServerEnv,
} from './e2e-env.js';

// This script starts the local API for Playwright. It prepares the dedicated
// local E2E database and deterministic fixtures before importing the server.
assertLocalE2eDatabase();
const env = buildE2eServerEnv();
Object.assign(process.env, env);

// Create/migrate the local E2E database (idempotent; refuses non-local hosts).
execFileSync(process.execPath, ['scripts/setup-local-db.js', E2E_DB_NAME], {
  stdio: 'inherit',
  env: { ...process.env, DIRECT_URL: E2E_DATABASE_URL },
});

// Fresh outbox, document storage, and fixture directory for this run.
await fs.rm(path.resolve(process.cwd(), E2E_OUTBOX_DIR), { recursive: true, force: true });
await fs.rm(path.resolve(process.cwd(), '.tmp/e2e-storage'), { recursive: true, force: true });
await fs.mkdir(path.resolve(process.cwd(), '.tmp'), { recursive: true });
await fs.rm(path.resolve(process.cwd(), E2E_FIXTURES_PATH), { force: true });

const { generateOpaqueToken } = await import('../../server/lib/tokens.js');
const { clinicDateKey, clinicDateToUtcDate } = await import('../../server/lib/clinic-time.js');
const {
  addMembership,
  createAuditLog,
  createClinic,
  createConsultation,
  createDepartment,
  createDoctorAvailability,
  createDoctorProfile,
  createInvitation,
  createLabTest,
  createPatient,
  createQueueEntry,
  createService,
  createUser,
  resetDatabase,
  setActiveClinic,
} = await import('../helpers/db.js');

await resetDatabase();

await createUser({
  email: 'platform@e2e.opdflow.local',
  name: 'E2E Platform Admin',
  password: E2E_PASSWORD,
  platformRole: 'SUPER_ADMIN',
});

const clinicA = await createClinic({
  slug: 'e2e-clinic-a',
  name: 'E2E Clinic A',
  displayName: 'E2E Clinic A',
});
const clinicB = await createClinic({
  slug: 'e2e-clinic-b',
  name: 'E2E Clinic B',
  displayName: 'E2E Clinic B',
});

const admin = await createUser({
  email: 'admin@e2e.opdflow.local',
  name: 'E2E Admin',
  password: E2E_PASSWORD,
});
await addMembership({
  userId: admin.id,
  clinicId: clinicA.id,
  role: 'CLINIC_ADMIN',
  displayName: 'E2E Admin',
  isPrimary: true,
});
await setActiveClinic(admin.id, clinicA.id);

const switcher = await createUser({
  email: 'switcher@e2e.opdflow.local',
  name: 'E2E Switcher',
  password: E2E_PASSWORD,
});
await addMembership({
  userId: switcher.id,
  clinicId: clinicA.id,
  role: 'RECEPTIONIST',
  displayName: 'E2E Switcher',
  isPrimary: true,
});
await addMembership({
  userId: switcher.id,
  clinicId: clinicB.id,
  role: 'CLINIC_ADMIN',
  displayName: 'E2E Switcher',
});
await setActiveClinic(switcher.id, clinicA.id);

// Phase 11 isolation fixture: a real patient that lives only in clinic B.
const clinicBPatient = await createPatient({
  clinicId: clinicB.id,
  createdById: switcher.id,
  patientCode: 'E2E-B-001',
  fullName: 'E2E Clinic B Patient',
  phone: '9800099001',
});

const resetUser = await createUser({
  email: 'reset@e2e.opdflow.local',
  name: 'Reset Nurse',
  password: E2E_PASSWORD,
});
await addMembership({
  userId: resetUser.id,
  clinicId: clinicA.id,
  role: 'NURSE',
  displayName: 'Reset Nurse',
  isPrimary: true,
});
await setActiveClinic(resetUser.id, clinicA.id);

const clinicalNurse = await createUser({
  email: 'nurse@e2e.opdflow.local',
  name: 'E2E Clinical Nurse',
  password: E2E_PASSWORD,
});
await addMembership({
  userId: clinicalNurse.id,
  clinicId: clinicA.id,
  role: 'NURSE',
  displayName: 'E2E Clinical Nurse',
  isPrimary: true,
});
await setActiveClinic(clinicalNurse.id, clinicA.id);

const suspendedUser = await createUser({
  email: 'suspended@e2e.opdflow.local',
  name: 'Suspended Nurse',
  password: E2E_PASSWORD,
});
await addMembership({
  userId: suspendedUser.id,
  clinicId: clinicA.id,
  role: 'NURSE',
  displayName: 'Suspended Nurse',
  isPrimary: true,
  status: 'SUSPENDED',
  suspendedAt: new Date(),
});
await setActiveClinic(suspendedUser.id, clinicA.id);

const joiner = await createUser({
  email: 'joiner@e2e.opdflow.local',
  name: 'Joiner',
  password: E2E_PASSWORD,
});
await addMembership({
  userId: joiner.id,
  clinicId: clinicA.id,
  role: 'NURSE',
  displayName: 'Joiner',
  isPrimary: true,
});
await setActiveClinic(joiner.id, clinicA.id);

const inviteeToken = generateOpaqueToken();
await createInvitation({
  clinicId: clinicA.id,
  invitedById: admin.id,
  email: 'invitee@e2e.opdflow.local',
  role: 'NURSE',
  title: 'Triage nurse',
  token: inviteeToken,
});

const joinToken = generateOpaqueToken();
await createInvitation({
  clinicId: clinicB.id,
  invitedById: admin.id,
  email: 'joiner@e2e.opdflow.local',
  role: 'RECEPTIONIST',
  title: 'Front desk',
  token: joinToken,
});

const mismatchToken = generateOpaqueToken();
await createInvitation({
  clinicId: clinicB.id,
  invitedById: admin.id,
  email: 'someone-else@e2e.opdflow.local',
  role: 'NURSE',
  token: mismatchToken,
});

// Phase 5 fixtures: a doctor with all-week availability for appointment E2E
// tests, a standalone receptionist, and one active service for duration tests.
const panelDoctorUser = await createUser({
  email: 'doctor@e2e.opdflow.local',
  name: 'E2E Panel Doctor',
  password: E2E_PASSWORD,
});
const panelDoctorMembership = await addMembership({
  userId: panelDoctorUser.id,
  clinicId: clinicA.id,
  role: 'DOCTOR',
  title: 'General Physician',
  displayName: 'E2E Panel Doctor',
  isPrimary: true,
});
const panelDoctorProfile = await createDoctorProfile({
  clinicId: clinicA.id,
  membershipId: panelDoctorMembership.id,
  specialty: 'General Practice',
  registrationNumber: 'NMC-E2E-PANEL',
  consultationMinutes: 15,
});
for (let dayOfWeek = 0; dayOfWeek < 7; dayOfWeek += 1) {
  await createDoctorAvailability({
    clinicId: clinicA.id,
    doctorId: panelDoctorProfile.id,
    dayOfWeek,
    startTime: new Date('1970-01-01T09:00:00.000Z'),
    endTime: new Date('1970-01-01T13:00:00.000Z'),
    slotMinutes: 15,
  });
}
await setActiveClinic(panelDoctorUser.id, clinicA.id);

const receptionUser = await createUser({
  email: 'reception@e2e.opdflow.local',
  name: 'E2E Reception',
  password: E2E_PASSWORD,
});
await addMembership({
  userId: receptionUser.id,
  clinicId: clinicA.id,
  role: 'RECEPTIONIST',
  title: 'Front desk',
  displayName: 'E2E Reception',
  isPrimary: true,
});
await setActiveClinic(receptionUser.id, clinicA.id);

// Phase 8 fixtures live in their own clinic so earlier phase assertions about
// clinic A's empty patient list and first patient code stay isolated.
const clinicLab = await createClinic({
  slug: 'e2e-lab-clinic',
  name: 'E2E Lab Clinic',
  displayName: 'E2E Lab Clinic',
});

const labAdmin = await createUser({
  email: 'labadmin@e2e.opdflow.local',
  name: 'E2E Lab Admin',
  password: E2E_PASSWORD,
});
await addMembership({
  userId: labAdmin.id,
  clinicId: clinicLab.id,
  role: 'CLINIC_ADMIN',
  displayName: 'E2E Lab Admin',
  isPrimary: true,
});
await setActiveClinic(labAdmin.id, clinicLab.id);

const labDoctorUser = await createUser({
  email: 'labdoctor@e2e.opdflow.local',
  name: 'E2E Lab Doctor',
  password: E2E_PASSWORD,
});
const labDoctorMembership = await addMembership({
  userId: labDoctorUser.id,
  clinicId: clinicLab.id,
  role: 'DOCTOR',
  title: 'General Physician',
  displayName: 'E2E Lab Doctor',
  isPrimary: true,
});
const labDoctorProfile = await createDoctorProfile({
  clinicId: clinicLab.id,
  membershipId: labDoctorMembership.id,
  specialty: 'General Practice',
  registrationNumber: 'NMC-E2E-LAB',
  consultationMinutes: 15,
});
await setActiveClinic(labDoctorUser.id, clinicLab.id);

const labReceptionUser = await createUser({
  email: 'labreception@e2e.opdflow.local',
  name: 'E2E Lab Reception',
  password: E2E_PASSWORD,
});
await addMembership({
  userId: labReceptionUser.id,
  clinicId: clinicLab.id,
  role: 'RECEPTIONIST',
  title: 'Front desk',
  displayName: 'E2E Lab Reception',
  isPrimary: true,
});
await setActiveClinic(labReceptionUser.id, clinicLab.id);

const labTechUser = await createUser({
  email: 'labtech@e2e.opdflow.local',
  name: 'E2E Lab Tech',
  password: E2E_PASSWORD,
});
await addMembership({
  userId: labTechUser.id,
  clinicId: clinicLab.id,
  role: 'LAB_TECHNICIAN',
  title: 'Lab Technologist',
  displayName: 'E2E Lab Tech',
  isPrimary: true,
});
await setActiveClinic(labTechUser.id, clinicLab.id);

const labPatient = await createPatient({
  clinicId: clinicLab.id,
  createdById: labAdmin.id,
  patientCode: 'E2E-LAB-001',
  fullName: 'E2E Lab Patient',
  phone: '9847700018',
});
await createConsultation({
  clinicId: clinicLab.id,
  patientId: labPatient.id,
  doctorId: labDoctorProfile.id,
  createdById: labDoctorUser.id,
});

await createLabTest({ clinicId: clinicLab.id, name: 'Complete Blood Count', code: 'CBC' });
await createLabTest({ clinicId: clinicLab.id, name: 'Lipid Profile', code: 'LIPID' });

// Phase 9 fixtures live in their own clinic with no operational activity so
// analytics empty states and the insufficient-forecast state can be asserted
// before the walk-in test creates real queue activity.
const clinicAnalytics = await createClinic({
  slug: 'e2e-analytics-clinic',
  name: 'E2E Analytics Clinic',
  displayName: 'E2E Analytics Clinic',
});

const analyticsAdmin = await createUser({
  email: 'analyticsadmin@e2e.opdflow.local',
  name: 'E2E Analytics Admin',
  password: E2E_PASSWORD,
});
await addMembership({
  userId: analyticsAdmin.id,
  clinicId: clinicAnalytics.id,
  role: 'CLINIC_ADMIN',
  displayName: 'E2E Analytics Admin',
  isPrimary: true,
});
await setActiveClinic(analyticsAdmin.id, clinicAnalytics.id);

const analyticsDoctorUser = await createUser({
  email: 'analyticsdoctor@e2e.opdflow.local',
  name: 'E2E Analytics Doctor',
  password: E2E_PASSWORD,
});
const analyticsDoctorMembership = await addMembership({
  userId: analyticsDoctorUser.id,
  clinicId: clinicAnalytics.id,
  role: 'DOCTOR',
  title: 'General Physician',
  displayName: 'E2E Analytics Doctor',
  isPrimary: true,
});
const analyticsDoctorProfile = await createDoctorProfile({
  clinicId: clinicAnalytics.id,
  membershipId: analyticsDoctorMembership.id,
  specialty: 'General Practice',
  registrationNumber: 'NMC-E2E-ANALYTICS',
  consultationMinutes: 15,
});
for (let dayOfWeek = 0; dayOfWeek < 7; dayOfWeek += 1) {
  await createDoctorAvailability({
    clinicId: clinicAnalytics.id,
    doctorId: analyticsDoctorProfile.id,
    dayOfWeek,
    startTime: new Date('1970-01-01T09:00:00.000Z'),
    endTime: new Date('1970-01-01T13:00:00.000Z'),
    slotMinutes: 15,
  });
}
await setActiveClinic(analyticsDoctorUser.id, clinicAnalytics.id);

await createAuditLog({
  clinicId: clinicAnalytics.id,
  actorUserId: analyticsAdmin.id,
  action: 'clinic.created',
});

const analyticsDepartment = await createDepartment({
  clinicId: clinicAnalytics.id,
  name: 'General Medicine',
  code: 'GENMED',
});
await createService({
  clinicId: clinicAnalytics.id,
  departmentId: analyticsDepartment.id,
  name: 'General consultation',
  code: 'GENCONS',
  defaultDurationMinutes: 30,
  price: '500.00',
});

// Phase 10 fixtures live in their own clinic with a deterministic queue board:
// one in-consultation token, six waiting tokens, and sensitive patient identity
// fields that the public display must never expose.
const clinicDisplay = await createClinic({
  slug: 'e2e-display-clinic',
  name: 'E2E Display Clinic',
  displayName: 'E2E Display Clinic',
});

const displayAdmin = await createUser({
  email: 'displayadmin@e2e.opdflow.local',
  name: 'E2E Display Admin',
  password: E2E_PASSWORD,
});
await addMembership({
  userId: displayAdmin.id,
  clinicId: clinicDisplay.id,
  role: 'CLINIC_ADMIN',
  displayName: 'E2E Display Admin',
  isPrimary: true,
});
await setActiveClinic(displayAdmin.id, clinicDisplay.id);

const displayDoctorUser = await createUser({
  email: 'displaydoctor@e2e.opdflow.local',
  name: 'E2E Display Doctor',
  password: E2E_PASSWORD,
});
const displayDoctorMembership = await addMembership({
  userId: displayDoctorUser.id,
  clinicId: clinicDisplay.id,
  role: 'DOCTOR',
  title: 'Consultant',
  displayName: 'Dr. E2E Display',
  isPrimary: true,
});
const displayDoctorProfile = await createDoctorProfile({
  clinicId: clinicDisplay.id,
  membershipId: displayDoctorMembership.id,
  specialty: 'General Practice',
  registrationNumber: 'NMC-E2E-DISPLAY',
  consultationMinutes: 15,
});
await setActiveClinic(displayDoctorUser.id, clinicDisplay.id);

const displayRoom = await createDepartment({
  clinicId: clinicDisplay.id,
  name: 'Display Room 2',
  code: 'DISP2',
});

const displayCounterDate = clinicDateToUtcDate(clinicDateKey(clinicDisplay.timezone));
const displayNow = Date.now();
const displayPatients = [];
for (let index = 0; index < 7; index += 1) {
  displayPatients.push(
    await createPatient({
      clinicId: clinicDisplay.id,
      createdById: displayAdmin.id,
      patientCode: `DISP-SECRET-${String(index + 1).padStart(2, '0')}`,
      fullName: `Confidential Display Patient ${index + 1}`,
      phone: `98000100${String(index + 1).padStart(2, '0')}`,
    }),
  );
}

await createQueueEntry({
  clinicId: clinicDisplay.id,
  patientId: displayPatients[0].id,
  createdById: displayAdmin.id,
  tokenNumber: 7,
  priority: 'NORMAL',
  status: 'IN_CONSULTATION',
  counterDate: displayCounterDate,
  waitingSince: new Date(displayNow - 120 * 60_000),
  assignedDoctorId: displayDoctorProfile.id,
  departmentId: displayRoom.id,
  calledAt: new Date(displayNow - 5 * 60_000),
  startedAt: new Date(displayNow - 4 * 60_000),
  version: 2,
});

for (let index = 0; index < 6; index += 1) {
  await createQueueEntry({
    clinicId: clinicDisplay.id,
    patientId: displayPatients[index + 1].id,
    createdById: displayAdmin.id,
    tokenNumber: 8 + index,
    priority: 'NORMAL',
    status: 'WAITING',
    counterDate: displayCounterDate,
    waitingSince: new Date(displayNow - (70 - index * 10) * 60_000),
  });
}

// Phase 11 suspension fixture: an active clinic admin whose only clinic is
// already suspended, with patient PHI that must never reach the shell or APIs.
const clinicSuspended = await createClinic({
  slug: 'e2e-suspended-clinic',
  name: 'E2E Suspended Clinic',
  displayName: 'E2E Suspended Clinic',
  status: 'SUSPENDED',
});

const suspendedClinicAdmin = await createUser({
  email: 'suspendedclinic@e2e.opdflow.local',
  name: 'Suspended Clinic Admin',
  password: E2E_PASSWORD,
});
await addMembership({
  userId: suspendedClinicAdmin.id,
  clinicId: clinicSuspended.id,
  role: 'CLINIC_ADMIN',
  displayName: 'Suspended Clinic Admin',
  isPrimary: true,
});
await setActiveClinic(suspendedClinicAdmin.id, clinicSuspended.id);

const suspendedClinicPatient = await createPatient({
  clinicId: clinicSuspended.id,
  createdById: suspendedClinicAdmin.id,
  patientCode: 'E2E-SUS-001',
  fullName: 'Suspended Clinic Patient',
  phone: '9800099002',
});

const generalMedicine = await createDepartment({
  clinicId: clinicA.id,
  name: 'General Medicine',
  code: 'GENMED',
});
await createService({
  clinicId: clinicA.id,
  departmentId: generalMedicine.id,
  name: 'General consultation',
  code: 'GENCONS',
  defaultDurationMinutes: 30,
  price: '500.00',
});

const fixtures = {
  password: E2E_PASSWORD,
  clinicA: { id: clinicA.id, slug: clinicA.slug, displayName: clinicA.displayName },
  clinicB: { id: clinicB.id, slug: clinicB.slug, displayName: clinicB.displayName },
  clinicLab: { id: clinicLab.id, slug: clinicLab.slug, displayName: clinicLab.displayName },
  clinicAnalytics: {
    id: clinicAnalytics.id,
    slug: clinicAnalytics.slug,
    displayName: clinicAnalytics.displayName,
  },
  clinicDisplay: {
    id: clinicDisplay.id,
    slug: clinicDisplay.slug,
    displayName: clinicDisplay.displayName,
    timezone: clinicDisplay.timezone,
  },
  displayAdmin: { email: 'displayadmin@e2e.opdflow.local', name: 'E2E Display Admin' },
  displayDoctor: { email: 'displaydoctor@e2e.opdflow.local', displayName: 'Dr. E2E Display' },
  display: {
    currentToken: 7,
    roomLabel: 'Display Room 2',
    doctorLabel: 'Dr. E2E Display',
    upcomingTokens: [8, 9, 10, 11, 12],
    cappedToken: 13,
    patientIds: displayPatients.map((patient) => patient.id),
    patientNames: displayPatients.map((patient) => patient.fullName),
    patientCodes: displayPatients.map((patient) => patient.patientCode),
    phones: displayPatients.map((patient) => patient.phone),
  },
  platformAdmin: { email: 'platform@e2e.opdflow.local', name: 'E2E Platform Admin' },
  admin: { email: 'admin@e2e.opdflow.local', name: 'E2E Admin' },
  panelDoctor: { email: 'doctor@e2e.opdflow.local', name: 'E2E Panel Doctor' },
  labDoctor: { email: 'labdoctor@e2e.opdflow.local', name: 'E2E Lab Doctor' },
  analyticsAdmin: { email: 'analyticsadmin@e2e.opdflow.local', name: 'E2E Analytics Admin' },
  analyticsDoctor: { email: 'analyticsdoctor@e2e.opdflow.local', name: 'E2E Analytics Doctor' },
  labReception: { email: 'labreception@e2e.opdflow.local', name: 'E2E Lab Reception' },
  labTech: { email: 'labtech@e2e.opdflow.local', name: 'E2E Lab Tech' },
  labPatient: {
    id: labPatient.id,
    fullName: labPatient.fullName,
    patientCode: labPatient.patientCode,
    phone: labPatient.phone,
  },
  clinicBPatient: {
    id: clinicBPatient.id,
    fullName: clinicBPatient.fullName,
    patientCode: clinicBPatient.patientCode,
    phone: clinicBPatient.phone,
  },
  clinicSuspended: {
    id: clinicSuspended.id,
    slug: clinicSuspended.slug,
    displayName: clinicSuspended.displayName,
  },
  suspendedClinicAdmin: { email: 'suspendedclinic@e2e.opdflow.local', name: 'Suspended Clinic Admin' },
  suspendedClinicPatient: {
    id: suspendedClinicPatient.id,
    fullName: suspendedClinicPatient.fullName,
    patientCode: suspendedClinicPatient.patientCode,
    phone: suspendedClinicPatient.phone,
  },
  reception: { email: 'reception@e2e.opdflow.local', name: 'E2E Reception' },
  switcher: { email: 'switcher@e2e.opdflow.local', name: 'E2E Switcher' },
  resetUser: { email: 'reset@e2e.opdflow.local', name: 'Reset Nurse' },
  clinicalNurse: { email: 'nurse@e2e.opdflow.local', name: 'E2E Clinical Nurse' },
  suspendedUser: { email: 'suspended@e2e.opdflow.local', name: 'Suspended Nurse' },
  joiner: { email: 'joiner@e2e.opdflow.local', name: 'Joiner', token: joinToken },
  invitee: {
    email: 'invitee@e2e.opdflow.local',
    name: 'E2E Invitee',
    password: 'InviteePass!2026',
    token: inviteeToken,
    role: 'NURSE',
    title: 'Triage nurse',
  },
  mismatchInvite: { token: mismatchToken, email: 'someone-else@e2e.opdflow.local' },
};

await fs.writeFile(path.resolve(process.cwd(), E2E_FIXTURES_PATH), `${JSON.stringify(fixtures, null, 2)}\n`, 'utf8');

await import('../../server/index.js');
