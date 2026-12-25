import dotenv from 'dotenv';

dotenv.config({ path: process.env.DOTENV_CONFIG_PATH || '.env', quiet: true });

// Safety gates run before importing the Prisma client / env schema.
if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to seed: NODE_ENV=production.');
  process.exit(1);
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const targetUrl = process.env.DATABASE_URL || process.env.DIRECT_URL;
if (!targetUrl) {
  console.error('Refusing to seed: DATABASE_URL or DIRECT_URL must be set.');
  process.exit(1);
}

let targetHost;
try {
  targetHost = new URL(targetUrl).hostname;
} catch {
  console.error('Refusing to seed: target database URL is not valid.');
  process.exit(1);
}

if (!LOCAL_HOSTS.has(targetHost) && process.env.ALLOW_DEMO_SEED !== 'true') {
  console.error(
    'Refusing to seed a non-local database. Set ALLOW_DEMO_SEED=true only for an explicitly labelled demo/staging database.',
  );
  process.exit(1);
}

const { prisma, disconnectPrisma } = await import('../server/lib/prisma.js');
const { hashPassword } = await import('../server/lib/password.js');
const { addDaysToDateKey, clinicDateKey, clinicLocalDateTimeToUtc, weekdayForDateKey } = await import(
  '../server/lib/clinic-time.js'
);
const crypto = await import('node:crypto');

const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD || 'OpdflowDemo!2026';

function timeOfDay(hours, minutes = 0) {
  // Prisma Time columns store only the time portion; use a fixed UTC epoch date.
  return new Date(Date.UTC(1970, 0, 1, hours, minutes, 0));
}

async function ensureUser({ email, name, platformRole = null }) {
  let user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    user = await prisma.user.create({
      data: { name, email, emailVerified: true, platformRole },
    });
  } else if (platformRole && user.platformRole !== platformRole) {
    user = await prisma.user.update({ where: { id: user.id }, data: { platformRole } });
  }
  const existingAccount = await prisma.account.findFirst({
    where: { userId: user.id, providerId: 'credential' },
  });
  if (!existingAccount) {
    const password = await hashPassword(DEMO_PASSWORD);
    await prisma.account.create({
      data: {
        id: crypto.randomUUID(),
        accountId: user.id,
        providerId: 'credential',
        userId: user.id,
        password,
      },
    });
  }
  return user;
}

async function ensureMembership({ userId, clinicId, role, title, displayName, isPrimary = false }) {
  return prisma.clinicMembership.upsert({
    where: { userId_clinicId: { userId, clinicId } },
    update: {},
    create: { userId, clinicId, role, title, displayName, isPrimary, status: 'ACTIVE' },
  });
}

async function ensureClinic({ slug, name, displayName, email, address }) {
  return prisma.clinic.upsert({
    where: { slug },
    update: {},
    create: {
      slug,
      name,
      displayName,
      email,
      address,
      timezone: 'Asia/Kathmandu',
      currency: 'NPR',
      status: 'ACTIVE',
      onboardingStep: 'COMPLETE',
    },
  });
}

async function ensureClinicSetup(clinicId) {
  for (let day = 0; day <= 6; day += 1) {
    const isClosed = day === 6; // Saturday closure (demo)
    await prisma.clinicOpeningHour.upsert({
      where: { clinicId_dayOfWeek: { clinicId, dayOfWeek: day } },
      update: {},
      create: {
        clinicId,
        dayOfWeek: day,
        opensAt: timeOfDay(9),
        closesAt: timeOfDay(17),
        isClosed,
      },
    });
  }

  const department = await prisma.department.upsert({
    where: { clinicId_code: { clinicId, code: 'GENMED' } },
    update: {},
    create: {
      clinicId,
      name: 'General Medicine',
      code: 'GENMED',
      description: 'Demo outpatient general medicine department',
    },
  });

  await prisma.service.upsert({
    where: { clinicId_code: { clinicId, code: 'GENCONS' } },
    update: {},
    create: {
      clinicId,
      departmentId: department.id,
      name: 'General Consultation',
      code: 'GENCONS',
      defaultDurationMinutes: 15,
      price: '500.00',
    },
  });
  const service = await prisma.service.findUnique({
    where: { clinicId_code: { clinicId, code: 'GENCONS' } },
  });

  for (const test of [
    { code: 'CBC', name: 'Complete Blood Count' },
    { code: 'RBS', name: 'Blood Sugar (Random)' },
  ]) {
    await prisma.labTest.upsert({
      where: { clinicId_code: { clinicId, code: test.code } },
      update: {},
      create: { clinicId, code: test.code, name: test.name },
    });
  }

  await prisma.patientCounter.upsert({
    where: { clinicId },
    update: {},
    create: { clinicId, nextValue: 1 },
  });

  return { department, service };
}

async function ensureDoctorProfile(membershipId, clinicId) {
  const profile = await prisma.doctorProfile.upsert({
    where: { membershipId },
    update: {},
    create: {
      clinicId,
      membershipId,
      specialty: 'General Practice (Demo)',
      registrationNumber: 'DEMO-NMC-0001',
      consultationMinutes: 15,
      isAcceptingQueue: true,
    },
  });

  for (const dayOfWeek of [0, 1, 2, 3, 4, 5]) {
    const existing = await prisma.doctorAvailability.findFirst({
      where: { clinicId, doctorId: profile.id, dayOfWeek, isActive: true },
    });
    if (!existing) {
      await prisma.doctorAvailability.create({
        data: {
          clinicId,
          doctorId: profile.id,
          dayOfWeek,
          startTime: timeOfDay(9),
          endTime: timeOfDay(16),
          slotMinutes: 15,
        },
      });
    }
  }
  return profile;
}

const DEMO_PATIENTS = [
  {
    fullName: 'Sita Gurung (Synthetic Demo)',
    phone: '9800000011',
    dateOfBirth: new Date('1992-04-18T00:00:00.000Z'),
    gender: 'FEMALE',
    address: 'Demo Lakeside, Pokhara (synthetic address)',
    allergiesSummary: 'Penicillin (synthetic demo note)',
  },
  {
    fullName: 'Ram Bahadur Thapa (Synthetic Demo)',
    phone: '9800000012',
    dateOfBirth: new Date('1985-11-02T00:00:00.000Z'),
    gender: 'MALE',
    address: 'Demo Chowk, Lalitpur (synthetic address)',
    allergiesSummary: null,
  },
  {
    fullName: 'Anita Shrestha (Synthetic Demo)',
    phone: '9800000013',
    dateOfBirth: new Date('1998-07-25T00:00:00.000Z'),
    gender: 'FEMALE',
    address: 'Demo Patan, Lalitpur (synthetic address)',
    allergiesSummary: 'Dust, sulfa drugs (synthetic demo note)',
  },
  {
    fullName: 'Bikash Karki (Synthetic Demo)',
    phone: '9800000014',
    dateOfBirth: new Date('1976-02-09T00:00:00.000Z'),
    gender: 'MALE',
    address: 'Demo Baneshwor, Kathmandu (synthetic address)',
    allergiesSummary: null,
  },
];

async function ensureDemoPatients(clinicId, createdById) {
  const patients = [];
  let sequence = 0;
  for (const demo of DEMO_PATIENTS) {
    sequence += 1;
    const patientCode = `CLN-${String(sequence).padStart(6, '0')}`;
    let patient = await prisma.patientProfile.findUnique({
      where: { clinicId_patientCode: { clinicId, patientCode } },
    });
    if (!patient) {
      patient = await prisma.patientProfile.create({
        data: {
          id: crypto.randomUUID(),
          clinicId,
          patientCode,
          createdById,
          ...demo,
        },
      });
    }
    patients.push(patient);
  }
  const counter = await prisma.patientCounter.findUnique({ where: { clinicId } });
  const nextValue = Math.max(counter?.nextValue ?? 1, sequence + 1);
  await prisma.patientCounter.upsert({
    where: { clinicId },
    update: { nextValue },
    create: { clinicId, nextValue },
  });
  return patients;
}

async function ensureDemoAppointments({ clinicId, doctorId, patients, createdById, service }) {
  const existing = await prisma.appointment.count({
    where: { clinicId, reason: { startsWith: 'Synthetic demo' } },
  });
  if (existing > 0) return;

  const plans = [
    { patientIndex: 0, time: '09:30', status: 'SCHEDULED', reason: 'Synthetic demo: blood pressure follow-up' },
    { patientIndex: 1, time: '10:00', status: 'CONFIRMED', reason: 'Synthetic demo: persistent cough review' },
    { patientIndex: 2, time: '10:30', status: 'SCHEDULED', reason: 'Synthetic demo: new patient consultation' },
  ];
  const todayKey = clinicDateKey('Asia/Kathmandu', new Date());
  let scheduled = 0;
  for (let offset = 1; offset <= 21 && scheduled < plans.length; offset += 1) {
    const dateKey = addDaysToDateKey(todayKey, offset);
    const dayOfWeek = weekdayForDateKey(dateKey);
    const block = await prisma.doctorAvailability.findFirst({
      where: { clinicId, doctorId, dayOfWeek, isActive: true },
      orderBy: { startTime: 'asc' },
    });
    if (!block) continue;
    const plan = plans[scheduled];
    const scheduledStart = clinicLocalDateTimeToUtc(dateKey, plan.time, 'Asia/Kathmandu');
    const scheduledEnd = new Date(scheduledStart.getTime() + 15 * 60_000);
    const blockStartMinutes = block.startTime.getUTCHours() * 60 + block.startTime.getUTCMinutes();
    const blockEndMinutes = block.endTime.getUTCHours() * 60 + block.endTime.getUTCMinutes();
    const startMinutes = Number(plan.time.slice(0, 2)) * 60 + Number(plan.time.slice(3, 5));
    if (startMinutes < blockStartMinutes || startMinutes + 15 > blockEndMinutes) continue;
    await prisma.appointment.create({
      data: {
        id: crypto.randomUUID(),
        clinicId,
        patientId: patients[plan.patientIndex].id,
        doctorId,
        departmentId: service.departmentId,
        serviceId: service.id,
        scheduledStart,
        scheduledEnd,
        status: plan.status,
        reason: plan.reason,
        createdById,
        version: 1,
      },
    });
    scheduled += 1;
  }
}

async function main() {
  console.log('Seeding synthetic demo data (clearly labelled demo, not real patients).');

  const clinicA = await ensureClinic({
    slug: 'demo-lalitpur-clinic',
    name: 'Demo Lalitpur Clinic (Synthetic)',
    displayName: 'Demo Lalitpur Clinic — Synthetic Demo',
    email: 'lalitpur@demo.opdflow.local',
    address: 'Demo Chowk, Lalitpur (synthetic demo address)',
  });
  const clinicB = await ensureClinic({
    slug: 'demo-pokhara-clinic',
    name: 'Demo Pokhara Clinic (Synthetic)',
    displayName: 'Demo Pokhara Clinic — Synthetic Demo',
    email: 'pokhara@demo.opdflow.local',
    address: 'Demo Lakeside, Pokhara (synthetic demo address)',
  });

  const clinicASetup = await ensureClinicSetup(clinicA.id);
  await ensureClinicSetup(clinicB.id);

  const superAdmin = await ensureUser({
    email: 'superadmin@demo.opdflow.local',
    name: 'Demo Super Admin (Synthetic)',
    platformRole: 'SUPER_ADMIN',
  });
  const clinicAdmin = await ensureUser({
    email: 'admin@demo.opdflow.local',
    name: 'Demo Clinic Admin (Synthetic)',
  });
  const doctorUser = await ensureUser({
    email: 'doctor@demo.opdflow.local',
    name: 'Dr. Demo Sharma (Synthetic)',
  });
  const receptionist = await ensureUser({
    email: 'reception@demo.opdflow.local',
    name: 'Demo Receptionist (Synthetic)',
  });

  const adminMembershipA = await ensureMembership({
    userId: clinicAdmin.id,
    clinicId: clinicA.id,
    role: 'CLINIC_ADMIN',
    title: 'Clinic Manager',
    displayName: 'Demo Clinic Admin (Synthetic)',
    isPrimary: true,
  });
  await ensureMembership({
    userId: clinicAdmin.id,
    clinicId: clinicB.id,
    role: 'CLINIC_ADMIN',
    title: 'Clinic Manager',
    displayName: 'Demo Clinic Admin (Synthetic)',
  });
  const doctorMembershipA = await ensureMembership({
    userId: doctorUser.id,
    clinicId: clinicA.id,
    role: 'DOCTOR',
    title: 'General Physician',
    displayName: 'Dr. Demo Sharma (Synthetic)',
  });
  await ensureMembership({
    userId: receptionist.id,
    clinicId: clinicA.id,
    role: 'RECEPTIONIST',
    title: 'Front Desk',
    displayName: 'Demo Receptionist (Synthetic)',
  });

  const doctorProfileA = await ensureDoctorProfile(doctorMembershipA.id, clinicA.id);

  const demoPatients = await ensureDemoPatients(clinicA.id, clinicAdmin.id);
  await ensureDemoAppointments({
    clinicId: clinicA.id,
    doctorId: doctorProfileA.id,
    patients: demoPatients,
    createdById: clinicAdmin.id,
    service: clinicASetup.service,
  });

  await prisma.userPreference.upsert({
    where: { userId: clinicAdmin.id },
    update: {},
    create: { userId: clinicAdmin.id, activeClinicId: clinicA.id },
  });
  await prisma.userPreference.upsert({
    where: { userId: doctorUser.id },
    update: {},
    create: { userId: doctorUser.id, activeClinicId: clinicA.id },
  });
  await prisma.userPreference.upsert({
    where: { userId: receptionist.id },
    update: {},
    create: { userId: receptionist.id, activeClinicId: clinicA.id },
  });

  console.log('Demo seed complete.');
  console.log('Synthetic demo accounts (development only):');
  console.log(`  SUPER_ADMIN:    superadmin@demo.opdflow.local / ${DEMO_PASSWORD}`);
  console.log(`  CLINIC_ADMIN:   admin@demo.opdflow.local / ${DEMO_PASSWORD}  (clinics: ${clinicA.slug}, ${clinicB.slug})`);
  console.log(`  DOCTOR:         doctor@demo.opdflow.local / ${DEMO_PASSWORD}`);
  console.log(`  RECEPTIONIST:   reception@demo.opdflow.local / ${DEMO_PASSWORD}`);
  console.log(
    `  synthetic demo patients: ${demoPatients.length} in ${clinicA.slug} (labelled "Synthetic Demo"), with future demo appointments`,
  );
  console.log(
    `  ids: superAdmin=${superAdmin.id} clinicAdmin=${clinicAdmin.id} membershipA=${adminMembershipA.id}`,
  );
}

try {
  await main();
} catch (error) {
  console.error('Seed failed:', error?.message || error);
  process.exitCode = 1;
} finally {
  await disconnectPrisma();
}
