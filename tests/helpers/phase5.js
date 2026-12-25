import {
  addDaysToDateKey,
  clinicDateKey,
  clinicLocalDateTimeToUtc,
  weekdayForDateKey,
} from '../../server/lib/clinic-time.js';
import { prisma } from '../../server/lib/prisma.js';
import {
  addMembership,
  createClinic,
  createDoctorAvailability,
  createDoctorProfile,
  createUser,
  setActiveClinic,
} from './db.js';

export const PASSWORD = 'TestPassword!2026';

/**
 * Two active clinics with front-desk, doctor, nurse, lab, and admin members.
 * Doctor A1 and A2 (and B1) have a 09:00-10:00 15-minute availability block on
 * a future weekday so slot and booking tests never race the wall clock.
 */
export async function buildPhase5Fixtures() {
  const clinicA = await createClinic({
    slug: 'phase5-clinic-a',
    name: 'Phase 5 Clinic A',
    displayName: 'Phase 5 Clinic A',
  });
  const clinicB = await createClinic({
    slug: 'phase5-clinic-b',
    name: 'Phase 5 Clinic B',
    displayName: 'Phase 5 Clinic B',
  });

  async function addMember({ email, name, clinic, role, withDoctor = false, title = null }) {
    const user = await createUser({ email, name });
    const membership = await addMembership({
      userId: user.id,
      clinicId: clinic.id,
      role,
      title,
      displayName: name,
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
    return { user, membership, profile, email };
  }

  const adminA = await addMember({
    email: 'p5-admin-a@test.opdflow.local',
    name: 'Admin A',
    clinic: clinicA,
    role: 'CLINIC_ADMIN',
  });
  const doctorA1 = await addMember({
    email: 'p5-doctor-a1@test.opdflow.local',
    name: 'Dr Aayush Sharma',
    clinic: clinicA,
    role: 'DOCTOR',
    withDoctor: true,
  });
  const doctorA2 = await addMember({
    email: 'p5-doctor-a2@test.opdflow.local',
    name: 'Dr Bina Thapa',
    clinic: clinicA,
    role: 'DOCTOR',
    withDoctor: true,
  });
  const nurseA = await addMember({
    email: 'p5-nurse-a@test.opdflow.local',
    name: 'Nurse A',
    clinic: clinicA,
    role: 'NURSE',
  });
  const receptionA = await addMember({
    email: 'p5-reception-a@test.opdflow.local',
    name: 'Reception A',
    clinic: clinicA,
    role: 'RECEPTIONIST',
  });
  const labA = await addMember({
    email: 'p5-lab-a@test.opdflow.local',
    name: 'Lab A',
    clinic: clinicA,
    role: 'LAB_TECHNICIAN',
  });
  const adminB = await addMember({
    email: 'p5-admin-b@test.opdflow.local',
    name: 'Admin B',
    clinic: clinicB,
    role: 'CLINIC_ADMIN',
  });
  const doctorB1 = await addMember({
    email: 'p5-doctor-b1@test.opdflow.local',
    name: 'Dr Bikash Karki',
    clinic: clinicB,
    role: 'DOCTOR',
    withDoctor: true,
  });
  const receptionB = await addMember({
    email: 'p5-reception-b@test.opdflow.local',
    name: 'Reception B',
    clinic: clinicB,
    role: 'RECEPTIONIST',
  });

  const futureDateKey = addDaysToDateKey(clinicDateKey('Asia/Kathmandu'), 7);
  const futureDayOfWeek = weekdayForDateKey(futureDateKey);
  for (const doctor of [doctorA1, doctorA2]) {
    await createDoctorAvailability({
      clinicId: clinicA.id,
      doctorId: doctor.profile.id,
      dayOfWeek: futureDayOfWeek,
      startTime: new Date('1970-01-01T09:00:00.000Z'),
      endTime: new Date('1970-01-01T10:00:00.000Z'),
    });
  }
  await createDoctorAvailability({
    clinicId: clinicB.id,
    doctorId: doctorB1.profile.id,
    dayOfWeek: futureDayOfWeek,
    startTime: new Date('1970-01-01T09:00:00.000Z'),
    endTime: new Date('1970-01-01T10:00:00.000Z'),
  });

  const departmentA = await prisma.department.create({
    data: {
      clinicId: clinicA.id,
      name: 'General Medicine',
      code: 'GENMED',
      description: 'General outpatient consultation',
    },
  });
  const serviceA = await prisma.service.create({
    data: {
      clinicId: clinicA.id,
      departmentId: departmentA.id,
      name: 'General Consultation',
      code: 'GENCONS',
      defaultDurationMinutes: 15,
      price: '500.00',
    },
  });

  const departmentB = await prisma.department.create({
    data: {
      clinicId: clinicB.id,
      name: 'General Medicine',
      code: 'GENMED',
    },
  });
  const serviceB = await prisma.service.create({
    data: {
      clinicId: clinicB.id,
      departmentId: departmentB.id,
      name: 'General Consultation',
      code: 'GENCONS',
      defaultDurationMinutes: 15,
    },
  });

  function slotIso(dateKey, timeText) {
    return clinicLocalDateTimeToUtc(dateKey, timeText, 'Asia/Kathmandu').toISOString();
  }

  return {
    clinicA,
    clinicB,
    adminA,
    doctorA1,
    doctorA2,
    nurseA,
    receptionA,
    labA,
    adminB,
    doctorB1,
    receptionB,
    departmentA,
    serviceA,
    departmentB,
    serviceB,
    futureDateKey,
    futureDayOfWeek,
    slotIso,
  };
}
