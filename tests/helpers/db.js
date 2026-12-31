import crypto from 'node:crypto';
import { prisma } from '../../server/lib/prisma.js';
import { hashPassword } from '../../server/lib/password.js';
import { hashOpaqueToken } from '../../server/lib/tokens.js';

export async function resetDatabase() {
  const tables = await prisma.$queryRawUnsafe(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'",
  );
  const names = tables.map((row) => `"public"."${row.tablename}"`).join(', ');
  if (names) {
    await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${names} RESTART IDENTITY CASCADE`);
  }
  try {
    await prisma.$executeRawUnsafe('DELETE FROM realtime.messages');
  } catch {
    // The local shim may not be present in some setups; tests that need it will fail explicitly.
  }
}

export async function createUser({
  email,
  name = 'Test User',
  password = 'TestPassword!2026',
  platformRole = null,
}) {
  const user = await prisma.user.create({
    data: {
      id: crypto.randomUUID(),
      name,
      email,
      emailVerified: true,
      platformRole,
    },
  });
  const passwordHash = await hashPassword(password);
  await prisma.account.create({
    data: {
      id: crypto.randomUUID(),
      accountId: user.id,
      providerId: 'credential',
      userId: user.id,
      password: passwordHash,
    },
  });
  return user;
}

export async function createClinic({
  slug,
  name,
  displayName = name,
  status = 'ACTIVE',
  timezone = 'Asia/Kathmandu',
  currency = 'NPR',
}) {
  return prisma.clinic.create({
    data: {
      id: crypto.randomUUID(),
      slug,
      name,
      displayName,
      status,
      timezone,
      currency,
    },
  });
}

export async function addMembership({
  userId,
  clinicId,
  role,
  status = 'ACTIVE',
  title = null,
  displayName = 'Test Member',
  isPrimary = false,
  suspendedAt = null,
  revokedAt = null,
}) {
  return prisma.clinicMembership.create({
    data: {
      id: crypto.randomUUID(),
      userId,
      clinicId,
      role,
      status,
      title,
      displayName,
      isPrimary,
      suspendedAt,
      revokedAt,
    },
  });
}

export async function createDoctorProfile({
  clinicId,
  membershipId,
  specialty = 'General Practice',
  registrationNumber = `TEST-${crypto.randomUUID().slice(0, 8)}`,
  departmentId = null,
  consultationMinutes = 15,
  isAcceptingQueue = true,
}) {
  return prisma.doctorProfile.create({
    data: {
      id: crypto.randomUUID(),
      clinicId,
      membershipId,
      specialty,
      registrationNumber,
      departmentId,
      consultationMinutes,
      isAcceptingQueue,
    },
  });
}

export async function setActiveClinic(userId, clinicId) {
  return prisma.userPreference.upsert({
    where: { userId },
    update: { activeClinicId: clinicId },
    create: { userId, activeClinicId: clinicId },
  });
}

export async function createInvitation({
  clinicId,
  invitedById,
  email,
  role,
  title = null,
  token,
  expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
  acceptedAt = null,
  acceptedById = null,
  revokedAt = null,
}) {
  return prisma.clinicInvitation.create({
    data: {
      id: crypto.randomUUID(),
      clinicId,
      invitedById,
      email,
      role,
      title,
      tokenHash: hashOpaqueToken(token),
      expiresAt,
      acceptedAt,
      acceptedById,
      revokedAt,
    },
  });
}

export async function createPatient({ clinicId, createdById, patientCode, fullName, phone = '9800000000' }) {
  return prisma.patientProfile.create({
    data: {
      id: crypto.randomUUID(),
      clinicId,
      createdById,
      patientCode,
      fullName,
      phone,
    },
  });
}

export async function createAppointment({
  clinicId,
  patientId,
  doctorId,
  createdById,
  scheduledStart,
  scheduledEnd,
  status = 'SCHEDULED',
}) {
  return prisma.appointment.create({
    data: {
      id: crypto.randomUUID(),
      clinicId,
      patientId,
      doctorId,
      createdById,
      scheduledStart,
      scheduledEnd,
      status,
      version: 1,
    },
  });
}

export async function createConsultation({
  clinicId,
  patientId,
  doctorId,
  appointmentId = null,
  queueEntryId = null,
  createdById,
  status = 'IN_PROGRESS',
}) {
  return prisma.consultation.create({
    data: {
      id: crypto.randomUUID(),
      clinicId,
      patientId,
      doctorId,
      appointmentId,
      queueEntryId,
      createdById,
      updatedById: createdById,
      status,
    },
  });
}

export async function createQueueEntry({
  clinicId,
  patientId,
  createdById,
  tokenNumber = 1,
  status = 'WAITING',
  priority = 'NORMAL',
  assignedDoctorId = null,
  appointmentId = null,
  counterDate = new Date('2026-12-20T00:00:00.000Z'),
  waitingSince = new Date('2026-12-20T02:00:00.000Z'),
  version = 1,
  reentryOfId = null,
  departmentId = null,
  serviceId = null,
  carriedWaitSeconds = 0,
  calledAt = null,
  startedAt = null,
}) {
  return prisma.queueEntry.create({
    data: {
      id: crypto.randomUUID(),
      clinicId,
      patientId,
      createdById,
      tokenNumber,
      status,
      priority,
      assignedDoctorId,
      appointmentId,
      counterDate,
      waitingSince,
      version,
      reentryOfId,
      departmentId,
      serviceId,
      carriedWaitSeconds,
      calledAt,
      startedAt,
    },
  });
}

export async function createDepartment({ clinicId, name, code, description = null, isActive = true }) {
  return prisma.department.create({
    data: {
      id: crypto.randomUUID(),
      clinicId,
      name,
      code,
      description,
      isActive,
    },
  });
}

export async function createService({
  clinicId,
  departmentId = null,
  name,
  code,
  defaultDurationMinutes = 30,
  price = null,
  isActive = true,
}) {
  return prisma.service.create({
    data: {
      id: crypto.randomUUID(),
      clinicId,
      departmentId,
      name,
      code,
      defaultDurationMinutes,
      price,
      isActive,
    },
  });
}

export async function createDoctorAvailability({
  clinicId,
  doctorId,
  dayOfWeek = 1,
  startTime = new Date('1970-01-01T09:00:00.000Z'),
  endTime = new Date('1970-01-01T16:00:00.000Z'),
  slotMinutes = 15,
}) {
  return prisma.doctorAvailability.create({
    data: {
      id: crypto.randomUUID(),
      clinicId,
      doctorId,
      dayOfWeek,
      startTime,
      endTime,
      slotMinutes,
    },
  });
}

export async function createLabTest({ clinicId, name, code, isActive = true }) {
  return prisma.labTest.create({
    data: {
      id: crypto.randomUUID(),
      clinicId,
      name,
      code,
      isActive,
    },
  });
}

export async function createAuditLog({ clinicId, actorUserId = null, action = 'test.action' }) {
  return prisma.auditLog.create({
    data: {
      id: crypto.randomUUID(),
      clinicId,
      actorUserId,
      action,
    },
  });
}

