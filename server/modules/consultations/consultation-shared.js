import crypto from 'node:crypto';
import { writeAuditLog } from '../../lib/audit.js';
import { loadDoctorDisplayNames } from '../../lib/directory.js';
import { conflict, forbidden } from '../../lib/errors.js';
import {
  clinicTopic,
  doctorTopic,
  enqueueRealtimeEvent,
} from '../../lib/realtime-publish.js';

export function normalizeId(value) {
  return typeof value === 'string' ? value.toLowerCase() : null;
}

export function iso(value) {
  return value ? new Date(value).toISOString() : null;
}

export function dateOnly(value) {
  return value ? new Date(value).toISOString().slice(0, 10) : null;
}

export function requireDoctorId(tenant) {
  const doctorId = normalizeId(tenant.doctorId);
  if (!doctorId) {
    throw forbidden(
      'DOCTOR_PROFILE_REQUIRED',
      'Your account does not have a doctor profile in this clinic.',
    );
  }
  return doctorId;
}

export const consultationInclude = {
  patient: {
    select: {
      id: true,
      patientCode: true,
      fullName: true,
      phone: true,
      dateOfBirth: true,
      gender: true,
      allergiesSummary: true,
      address: true,
    },
  },
  appointment: {
    select: { id: true, scheduledStart: true, scheduledEnd: true, status: true },
  },
  queueEntry: {
    select: { id: true, tokenNumber: true, status: true },
  },
};

export function serializeConsultation(row, doctorNames = new Map()) {
  return {
    id: row.id,
    clinicId: row.clinicId,
    patientId: row.patientId,
    patient: row.patient
      ? {
          id: row.patient.id,
          patientCode: row.patient.patientCode,
          fullName: row.patient.fullName,
          phone: row.patient.phone,
          dateOfBirth: dateOnly(row.patient.dateOfBirth),
          gender: row.patient.gender ?? null,
          allergiesSummary: row.patient.allergiesSummary ?? null,
          address: row.patient.address ?? null,
        }
      : { id: row.patientId },
    doctorId: row.doctorId,
    doctor: {
      id: row.doctorId,
      name: doctorNames.get(row.doctorId)?.name || 'Doctor',
    },
    appointmentId: row.appointmentId ?? null,
    appointment: row.appointment
      ? {
          id: row.appointment.id,
          scheduledStart: iso(row.appointment.scheduledStart),
          scheduledEnd: iso(row.appointment.scheduledEnd),
          status: row.appointment.status,
        }
      : null,
    queueEntryId: row.queueEntryId ?? null,
    queueEntry: row.queueEntry
      ? {
          id: row.queueEntry.id,
          tokenNumber: row.queueEntry.tokenNumber,
          status: row.queueEntry.status,
        }
      : null,
    status: row.status,
    chiefComplaint: row.chiefComplaint ?? null,
    vitals: row.vitals ?? null,
    notes: row.notes ?? null,
    diagnosis: row.diagnosis ?? null,
    followUpAt: iso(row.followUpAt),
    followUpNote: row.followUpNote ?? null,
    startedAt: iso(row.startedAt),
    completedAt: iso(row.completedAt),
    createdById: row.createdById,
    updatedById: row.updatedById,
    version: Number(row.version),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

export async function serializeConsultationRow(clinicId, row) {
  const doctorNames = await loadDoctorDisplayNames(clinicId, [row.doctorId]);
  return serializeConsultation(row, doctorNames);
}

export async function serializeConsultationRows(clinicId, rows) {
  const doctorNames = await loadDoctorDisplayNames(
    clinicId,
    rows.map((row) => row.doctorId),
  );
  return rows.map((row) => serializeConsultation(row, doctorNames));
}

export async function enqueueConsultationEvent(
  tx,
  { clinicId, type, consultation, occurredAt, doctorIds = [] },
) {
  const data = {
    doctorId: consultation.doctorId,
    appointmentId: consultation.appointmentId ?? null,
    queueEntryId: consultation.queueEntryId ?? null,
    status: consultation.status,
  };
  const version = Number(consultation.version) || 1;
  const rows = [
    await enqueueRealtimeEvent(tx, {
      topic: clinicTopic(clinicId, 'clinical'),
      type,
      clinicId,
      entityId: consultation.id,
      entityVersion: version,
      data,
      occurredAt,
    }),
  ];
  const targets = [...new Set([consultation.doctorId, ...doctorIds].filter(Boolean))];
  for (const doctorId of targets) {
    rows.push(
      await enqueueRealtimeEvent(tx, {
        topic: doctorTopic(clinicId, doctorId),
        type,
        clinicId,
        entityId: consultation.id,
        entityVersion: version,
        data,
        occurredAt,
      }),
    );
  }
  return rows;
}

/**
 * Move an appointment status with optimistic versioning, audit, and realtime
 * rows queued on the caller's transaction. Returns the updated status/version
 * or null when the appointment no longer exists in the tenant.
 */
export async function transitionAppointmentStatus(tx, {
  tenant,
  appointment,
  nextStatus,
  now,
  events,
}) {
  if (!appointment) return null;
  if (appointment.status === nextStatus) return appointment;
  const changed = await tx.appointment.updateMany({
    where: {
      id: appointment.id,
      clinicId: tenant.clinicId,
      version: appointment.version,
    },
    data: {
      status: nextStatus,
      ...(nextStatus === 'COMPLETED' ? { completedAt: now } : {}),
      version: { increment: 1 },
    },
  });
  if (changed.count !== 1) {
    throw conflict(
      'VERSION_CONFLICT',
      'This appointment was updated by someone else. Refresh and try again.',
    );
  }
  const newVersion = appointment.version + 1;
  await writeAuditLog(
    {
      clinicId: tenant.clinicId,
      actorUserId: tenant.userId,
      action: 'appointment.status_changed',
      entityType: 'Appointment',
      entityId: appointment.id,
      metadata: { fromStatus: appointment.status, toStatus: nextStatus },
    },
    tx,
  );
  const data = {
    doctorId: appointment.doctorId,
    scheduledStart: iso(appointment.scheduledStart),
    scheduledEnd: iso(appointment.scheduledEnd),
    status: nextStatus,
  };
  events.push(
    await enqueueRealtimeEvent(tx, {
      topic: clinicTopic(tenant.clinicId, 'appointments'),
      type: 'appointment.updated',
      clinicId: tenant.clinicId,
      entityId: appointment.id,
      entityVersion: newVersion,
      data,
      occurredAt: now,
    }),
  );
  events.push(
    await enqueueRealtimeEvent(tx, {
      topic: doctorTopic(tenant.clinicId, appointment.doctorId),
      type: 'appointment.updated',
      clinicId: tenant.clinicId,
      entityId: appointment.id,
      entityVersion: newVersion,
      data,
      occurredAt: now,
    }),
  );
  return { ...appointment, status: nextStatus, version: newVersion };
}

/**
 * Doctor-driven queue start hook: create the linked consultation if absent and
 * move a CHECKED_IN linked appointment into IN_CONSULTATION. Audit and realtime
 * rows are queued on the caller's transaction.
 */
export async function startConsultationForQueueEntry(tx, {
  tenant,
  queueRow,
  now,
  events,
  initialFields = {},
}) {
  const existing = await tx.consultation.findUnique({
    where: { queueEntryId: queueRow.id },
    include: consultationInclude,
  });
  if (existing) return existing;

  const doctorId = requireDoctorId(tenant);
  const created = await tx.consultation.create({
    data: {
      id: crypto.randomUUID(),
      clinicId: tenant.clinicId,
      patientId: queueRow.patientId,
      doctorId,
      appointmentId: queueRow.appointmentId ?? null,
      queueEntryId: queueRow.id,
      status: 'IN_PROGRESS',
      chiefComplaint: initialFields.chiefComplaint ?? null,
      vitals: initialFields.vitals ?? undefined,
      createdById: tenant.userId,
      updatedById: tenant.userId,
      version: 1,
    },
  });
  await writeAuditLog(
    {
      clinicId: tenant.clinicId,
      actorUserId: tenant.userId,
      action: 'consultation.started',
      entityType: 'Consultation',
      entityId: created.id,
      metadata: {
        doctorId,
        appointmentId: created.appointmentId ?? null,
        queueEntryId: queueRow.id,
        status: 'IN_PROGRESS',
      },
    },
    tx,
  );
  events.push(
    ...(await enqueueConsultationEvent(tx, {
      clinicId: tenant.clinicId,
      type: 'consultation.started',
      consultation: created,
      occurredAt: now,
    })),
  );

  if (created.appointmentId) {
    const appointment = await tx.appointment.findFirst({
      where: { id: created.appointmentId, clinicId: tenant.clinicId },
      select: {
        id: true,
        doctorId: true,
        scheduledStart: true,
        scheduledEnd: true,
        status: true,
        version: true,
      },
    });
    if (appointment?.status === 'CHECKED_IN') {
      await transitionAppointmentStatus(tx, {
        tenant,
        appointment,
        nextStatus: 'IN_CONSULTATION',
        now,
        events,
      });
    }
  }

  return tx.consultation.findUnique({
    where: { id: created.id },
    include: consultationInclude,
  });
}

/**
 * Queue completion hook: auto-complete the linked IN_PROGRESS consultation for
 * nurses and the owning doctor (clinic admins are blocked earlier because RLS
 * does not allow them to update consultations).
 */
export async function completeLinkedConsultationForQueue(tx, {
  tenant,
  queueEntryId,
  now,
  events,
}) {
  const existing = await tx.consultation.findUnique({
    where: { queueEntryId },
    include: consultationInclude,
  });
  if (!existing) return null;
  if (existing.status !== 'IN_PROGRESS') return existing;

  const changed = await tx.consultation.updateMany({
    where: {
      id: existing.id,
      clinicId: tenant.clinicId,
      version: existing.version,
    },
    data: {
      status: 'COMPLETED',
      completedAt: now,
      updatedById: tenant.userId,
      version: { increment: 1 },
    },
  });
  if (changed.count !== 1) {
    throw conflict(
      'VERSION_CONFLICT',
      'This consultation was updated by someone else. Refresh and try again.',
    );
  }
  const updated = {
    ...existing,
    status: 'COMPLETED',
    completedAt: now,
    updatedById: tenant.userId,
    version: existing.version + 1,
  };
  await writeAuditLog(
    {
      clinicId: tenant.clinicId,
      actorUserId: tenant.userId,
      action: 'consultation.completed',
      entityType: 'Consultation',
      entityId: existing.id,
      metadata: {
        doctorId: existing.doctorId,
        appointmentId: existing.appointmentId ?? null,
        queueEntryId,
        status: 'COMPLETED',
      },
    },
    tx,
  );
  events.push(
    ...(await enqueueConsultationEvent(tx, {
      clinicId: tenant.clinicId,
      type: 'consultation.completed',
      consultation: updated,
      occurredAt: now,
    })),
  );
  return updated;
}
