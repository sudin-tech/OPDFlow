import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '../../components/ui/Button.jsx';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/Dialog.jsx';
import { Field } from '../../components/ui/Field.jsx';
import { Textarea } from '../../components/ui/Textarea.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import { actionErrorMessage, toFieldErrors } from '../../lib/form-errors.js';
import { formatClinicDateTime } from '../../lib/format.js';
import { cancelAppointment } from './appointments-api.js';

function CancelForm({ clinicId, timeZone, appointment, onClose }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [reason, setReason] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState(null);

  const mutation = useMutation({
    mutationFn: (body) => cancelAppointment(appointment.id, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['appointments', clinicId] });
      queryClient.invalidateQueries({ queryKey: ['appointment-slots', clinicId] });
      queryClient.invalidateQueries({ queryKey: ['patient', clinicId] });
      queryClient.invalidateQueries({ queryKey: ['patient-timeline', clinicId] });
      toast({
        title: 'Appointment cancelled',
        description: `${appointment.patient?.fullName || 'Patient'}'s appointment on ${formatClinicDateTime(
          new Date(appointment.scheduledStart),
          timeZone,
        )} was cancelled and the slot is open again.`,
        tone: 'success',
      });
      onClose();
    },
    onError: (error) => {
      setFieldErrors(toFieldErrors(error));
      setFormError(actionErrorMessage(error, 'The appointment could not be cancelled.'));
      if (
        error?.code === 'VERSION_CONFLICT' ||
        error?.code === 'APPOINTMENT_ALREADY_CANCELLED' ||
        error?.code === 'INVALID_STATUS_TRANSITION'
      ) {
        queryClient.invalidateQueries({ queryKey: ['appointments', clinicId] });
        queryClient.invalidateQueries({ queryKey: ['appointment-slots', clinicId] });
      }
    },
  });

  const pending = mutation.isPending;

  function handleSubmit(event) {
    event.preventDefault();
    if (pending) return;
    setFormError(null);
    const trimmed = reason.trim();
    if (!trimmed) {
      setFieldErrors({ cancelReason: 'Add a reason for cancelling this appointment.' });
      return;
    }
    setFieldErrors({});
    mutation.mutate({ cancelReason: trimmed, expectedVersion: appointment.version });
  }

  return (
    <form className="mt-4 flex flex-col gap-4" onSubmit={handleSubmit} noValidate>
      <div className="rounded-md border border-border bg-surface-muted px-3 py-2">
        <p className="break-words text-body-sm font-semibold text-text">
          {appointment.patient?.fullName || 'Patient'}
          {appointment.patient?.patientCode ? ` (${appointment.patient.patientCode})` : ''}
        </p>
        <p className="tabular mt-0.5 text-label text-text-muted">
          {formatClinicDateTime(new Date(appointment.scheduledStart), timeZone)} with {appointment.doctorName}
          {appointment.serviceName ? ` | ${appointment.serviceName}` : ''}
        </p>
      </div>

      {formError ? (
        <div
          role="alert"
          className="rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong"
        >
          {formError}
        </div>
      ) : null}

      <Field
        id="cancel-reason"
        label="Reason for cancellation"
        required
        error={fieldErrors.cancelReason}
        helper="Required. The reason is saved with the appointment and in the clinic audit log."
      >
        <Textarea
          rows={3}
          value={reason}
          onChange={(event) => {
            setReason(event.target.value);
            if (fieldErrors.cancelReason) setFieldErrors({});
          }}
          disabled={pending}
          maxLength={500}
          placeholder="e.g. Patient called to reschedule next week"
        />
      </Field>

      <p className="text-body-sm text-text-muted">
        Cancelling frees the doctor&apos;s slot for other patients. The appointment history stays on the patient
        record.
      </p>

      <DialogFooter>
        <Button variant="secondary" onClick={onClose} disabled={pending}>
          Keep appointment
        </Button>
        <Button type="submit" variant="danger" loading={pending}>
          {pending ? 'Cancelling…' : 'Cancel appointment'}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function CancelDialog({ open, onOpenChange, clinicId, timeZone, appointment }) {
  return (
    <Dialog open={open} onOpenChange={(next) => (open ? onOpenChange(next) : null)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Cancel appointment</DialogTitle>
          <DialogDescription>
            Only scheduled and confirmed appointments can be cancelled. Add a reason so the front desk and
            clinician understand what happened.
          </DialogDescription>
        </DialogHeader>
        {open && appointment ? (
          <CancelForm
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
