import { Link } from 'react-router';
import { Badge } from '../../components/ui/Badge.jsx';
import { Button } from '../../components/ui/Button.jsx';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/Dialog.jsx';
import { formatClinicDate, formatClinicDateTime, formatClinicTime } from '../../lib/format.js';
import { AppointmentActions } from './AppointmentActions.jsx';
import { appointmentStatusLabel, appointmentStatusTone } from './appointment-labels.js';

function Detail({ label, children }) {
  return (
    <div className="min-w-0">
      <dt className="text-label font-semibold text-text-muted">{label}</dt>
      <dd className="mt-0.5 break-words text-body-sm text-text">{children}</dd>
    </div>
  );
}

export function AppointmentDetailDialog({
  open,
  onClose,
  appointment,
  timeZone,
  role,
  busy = false,
  pendingStatus = null,
  onStatus,
  onCheckIn,
  onReschedule,
  onCancel,
}) {
  const zone = timeZone || 'Asia/Kathmandu';
  return (
    <Dialog open={open} onOpenChange={(next) => (open && !next ? onClose() : null)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Appointment details</DialogTitle>
          <DialogDescription>
            {appointment
              ? `${appointment.patient?.fullName || 'Patient'}${
                  appointment.patient?.patientCode ? ` (${appointment.patient.patientCode})` : ''
                } with ${appointment.doctorName}`
              : ''}
          </DialogDescription>
        </DialogHeader>

        {open && appointment ? (
          <div className="mt-4 flex flex-col gap-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Badge tone={appointmentStatusTone(appointment.status)}>
                {appointmentStatusLabel(appointment.status)}
              </Badge>
              {appointment.queueEntry ? (
                <span className="tabular text-label font-semibold text-text">
                  Queue token {appointment.queueEntry.tokenNumber}
                </span>
              ) : (
                <span className="text-label text-text-muted">Not in the queue</span>
              )}
            </div>

            <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
              <Detail label="Date">
                <span className="tabular">
                  {formatClinicDate(new Date(appointment.scheduledStart), zone)}
                </span>
              </Detail>
              <Detail label="Time">
                <span className="tabular">
                  {formatClinicTime(new Date(appointment.scheduledStart), zone)} to{' '}
                  {formatClinicTime(new Date(appointment.scheduledEnd), zone)}
                </span>
              </Detail>
              <Detail label="Doctor">{appointment.doctorName}</Detail>
              <Detail label="Service">
                {appointment.serviceName || 'Doctor default consultation length'}
                {appointment.departmentName ? ` | ${appointment.departmentName}` : ''}
              </Detail>
              <Detail label="Patient">
                <Link
                  to={`/app/patients/${appointment.patientId}`}
                  onClick={onClose}
                  className="font-semibold text-brand-700 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
                >
                  Open patient record
                </Link>
                {appointment.patient?.phone ? (
                  <span className="tabular block text-label text-text-muted">{appointment.patient.phone}</span>
                ) : null}
              </Detail>
              <Detail label="Reason for visit">{appointment.reason || 'No reason recorded'}</Detail>
              <Detail label="Cancel reason">{appointment.cancelReason || 'Not cancelled'}</Detail>
              <Detail label="Checked in at">
                <span className="tabular">
                  {appointment.checkedInAt
                    ? formatClinicDateTime(new Date(appointment.checkedInAt), zone)
                    : 'Not checked in yet'}
                </span>
              </Detail>
              <Detail label="Completed at">
                <span className="tabular">
                  {appointment.completedAt
                    ? formatClinicDateTime(new Date(appointment.completedAt), zone)
                    : 'Not completed yet'}
                </span>
              </Detail>
              {appointment.cancelledAt ? (
                <Detail label="Cancelled at">
                  <span className="tabular">
                    {formatClinicDateTime(new Date(appointment.cancelledAt), zone)}
                  </span>
                </Detail>
              ) : null}
            </dl>

            <section aria-label="Appointment actions" className="flex flex-col gap-2 border-t border-border pt-4">
              <h3 className="text-body-sm font-semibold text-text">Actions</h3>
              <AppointmentActions
                appointment={appointment}
                role={role}
                busy={busy}
                pendingStatus={pendingStatus}
                onStatus={onStatus}
                onCheckIn={onCheckIn}
                onReschedule={onReschedule}
                onCancel={onCancel}
              />
            </section>

            <DialogFooter className="mt-1">
              <Button variant="secondary" onClick={onClose}>
                Close
              </Button>
            </DialogFooter>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
