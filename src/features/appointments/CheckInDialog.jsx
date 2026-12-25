import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2 } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/Dialog.jsx';
import { TokenBadge } from '../../components/ui/TokenBadge.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import { toDateKey } from '../../lib/clinic-date.js';
import { actionErrorMessage } from '../../lib/form-errors.js';
import { formatClinicDate, formatClinicDateTime } from '../../lib/format.js';
import { checkInAppointment } from './appointments-api.js';

function newIdempotencyKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `check-in-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function CheckInPanel({ clinicId, timeZone, appointment, onClose }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const idemKeyRef = useRef(null);
  const [result, setResult] = useState(null);
  const [formError, setFormError] = useState(null);

  const todayKey = toDateKey(new Date(), timeZone);
  const appointmentDayKey = toDateKey(new Date(appointment.scheduledStart), timeZone);
  const scheduledToday = appointmentDayKey === todayKey;

  const mutation = useMutation({
    mutationFn: (key) => checkInAppointment(appointment.id, { expectedVersion: appointment.version }, key),
    onSuccess: (data) => {
      setResult(data);
      setFormError(null);
      queryClient.invalidateQueries({ queryKey: ['appointments', clinicId] });
      queryClient.invalidateQueries({ queryKey: ['patient', clinicId] });
      queryClient.invalidateQueries({ queryKey: ['patient-timeline', clinicId] });
      toast({
        title: 'Patient checked in',
        description:
          data?.queueEntry?.tokenNumber !== undefined
            ? `Queue token ${data.queueEntry.tokenNumber} was issued for ${appointment.patient?.fullName || 'the patient'}.`
            : 'The patient was added to the queue.',
        tone: 'success',
      });
    },
    onError: (error) => {
      setFormError(actionErrorMessage(error, 'The patient could not be checked in.'));
      if (
        error?.code === 'PATIENT_ALREADY_IN_QUEUE' ||
        error?.code === 'APPOINTMENT_ALREADY_CHECKED_IN' ||
        error?.code === 'INVALID_STATUS_TRANSITION' ||
        error?.code === 'VERSION_CONFLICT' ||
        error?.status === 404
      ) {
        queryClient.invalidateQueries({ queryKey: ['appointments', clinicId] });
      }
    },
  });

  function handleCheckIn() {
    if (mutation.isPending || result) return;
    setFormError(null);
    if (!idemKeyRef.current) idemKeyRef.current = newIdempotencyKey();
    mutation.mutate(idemKeyRef.current);
  }

  if (result) {
    const entry = result.queueEntry || {};
    const doctorName = result.appointment?.doctorName || appointment.doctorName;
    return (
      <div className="mt-4 flex flex-col gap-4">
        <div
          role="status"
          aria-live="polite"
          className="flex items-start gap-3 rounded-md border border-success bg-success-tint px-3 py-3"
        >
          <CheckCircle2 aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-success-strong" />
          <div className="min-w-0">
            <p className="text-body-sm font-semibold text-text">Patient checked in</p>
            <p className="mt-0.5 text-body-sm text-text">
              {appointment.patient?.fullName || 'The patient'} is now in today&apos;s queue
              {doctorName ? ` for ${doctorName}` : ''}.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-4">
          <TokenBadge number={entry.tokenNumber ?? '-'} label="Queue token" size="md" />
          <dl className="grid gap-1 text-label">
            <div>
              <dt className="inline font-semibold text-text-muted">Queue date: </dt>
              <dd className="inline text-text">
                {entry.counterDate
                  ? formatClinicDate(new Date(`${entry.counterDate}T00:00:00.000Z`), 'UTC')
                  : 'Today'}
              </dd>
            </div>
            <div>
              <dt className="inline font-semibold text-text-muted">Status: </dt>
              <dd className="inline text-text">Waiting</dd>
            </div>
            <div>
              <dt className="inline font-semibold text-text-muted">Priority: </dt>
              <dd className="inline text-text">Normal</dd>
            </div>
          </dl>
        </div>

        <p className="text-body-sm text-text-muted">
          Give the patient this token number. The queue board and waiting-room display now show it. Check-in
          does not start the consultation.
        </p>

        <DialogFooter>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </div>
    );
  }

  return (
    <div className="mt-4 flex flex-col gap-4">
      <div className="rounded-md border border-border bg-surface-muted px-3 py-2">
        <p className="break-words text-body-sm font-semibold text-text">
          {appointment.patient?.fullName || 'Patient'}
          {appointment.patient?.patientCode ? ` (${appointment.patient.patientCode})` : ''}
        </p>
        <p className="tabular mt-0.5 text-label text-text-muted">
          {formatClinicDateTime(new Date(appointment.scheduledStart), timeZone)} with {appointment.doctorName}
          {appointment.serviceName ? ` | ${appointment.serviceName}` : ''}
        </p>
        {appointment.patient?.phone ? (
          <p className="tabular mt-0.5 text-label text-text-muted">Phone {appointment.patient.phone}</p>
        ) : null}
      </div>

      {!scheduledToday ? (
        <p className="rounded-md border border-warning bg-warning-tint px-3 py-2 text-body-sm text-text">
          This appointment is scheduled for a different day. Checking in still adds the patient to today&apos;s
          queue and issues the next token for today.
        </p>
      ) : null}

      {formError ? (
        <div
          role="alert"
          className="rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong"
        >
          {formError}
        </div>
      ) : null}

      <p className="text-body-sm text-text-muted">
        Checking in changes the appointment to checked in and adds the patient to today&apos;s queue with the next
        token for this clinic. If the patient already has an active queue entry or this appointment was already
        checked in, OPDFlow will explain and keep the existing token.
      </p>

      <DialogFooter>
        <Button variant="secondary" onClick={onClose} disabled={mutation.isPending}>
          Cancel
        </Button>
        <Button onClick={handleCheckIn} loading={mutation.isPending}>
          {mutation.isPending ? 'Checking in…' : 'Check in patient'}
        </Button>
      </DialogFooter>
    </div>
  );
}

export function CheckInDialog({ open, onOpenChange, clinicId, timeZone, appointment }) {
  return (
    <Dialog open={open} onOpenChange={(next) => (open ? onOpenChange(next) : null)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Check in patient</DialogTitle>
          <DialogDescription>
            Confirm the patient is here, then issue a queue token. Only scheduled and confirmed appointments can
            be checked in.
          </DialogDescription>
        </DialogHeader>
        {open && appointment ? (
          <CheckInPanel
            key={appointment.id}
            clinicId={clinicId}
            timeZone={timeZone}
            appointment={appointment}
            onClose={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
