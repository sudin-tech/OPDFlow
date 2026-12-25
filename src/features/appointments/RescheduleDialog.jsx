// unmistakable-disable-file UNM-29: Field renders the Label htmlFor and clones id onto each child input.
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
import { Input } from '../../components/ui/Input.jsx';
import { NativeSelect } from '../../components/ui/NativeSelect.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import { toDateKey } from '../../lib/clinic-date.js';
import { actionErrorMessage, toFieldErrors } from '../../lib/form-errors.js';
import { formatClinicDateTime } from '../../lib/format.js';
import { updateAppointment } from './appointments-api.js';
import { SlotPicker } from './SlotPicker.jsx';

function RescheduleForm({ clinicId, timeZone, appointment, doctors, todayKey, onClose }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const currentStartIso = new Date(appointment.scheduledStart).toISOString();
  const currentDoctorKnown = doctors.some((doctor) => doctor.id === appointment.doctorId);

  const [doctorId, setDoctorId] = useState(appointment.doctorId);
  const [dateKey, setDateKey] = useState(() => toDateKey(new Date(appointment.scheduledStart), timeZone));
  const [selectedSlot, setSelectedSlot] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState(null);

  function clearError(name) {
    setFieldErrors((current) => {
      if (!current[name]) return current;
      const next = { ...current };
      delete next[name];
      return next;
    });
  }

  function handleFilterChange(patch) {
    if (patch.doctorId !== undefined) {
      setDoctorId(patch.doctorId);
      clearError('doctorId');
    }
    if (patch.dateKey !== undefined) {
      setDateKey(patch.dateKey);
      clearError('date');
    }
    setSelectedSlot(null);
    setFormError(null);
    clearError('scheduledStart');
  }

  const mutation = useMutation({
    mutationFn: (body) => updateAppointment(appointment.id, body),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['appointments', clinicId] });
      queryClient.invalidateQueries({ queryKey: ['appointment-slots', clinicId] });
      queryClient.invalidateQueries({ queryKey: ['patient', clinicId] });
      queryClient.invalidateQueries({ queryKey: ['patient-timeline', clinicId] });
      const updated = data?.appointment;
      toast({
        title: 'Appointment rescheduled',
        description: `${appointment.patient?.fullName || 'Patient'} is now booked for ${formatClinicDateTime(
          new Date(updated?.scheduledStart || selectedSlot.start),
          timeZone,
        )} with ${updated?.doctorName || 'the doctor'}.`,
        tone: 'success',
      });
      onClose();
    },
    onError: (error) => {
      setFieldErrors(toFieldErrors(error));
      setFormError(actionErrorMessage(error, 'The appointment could not be rescheduled.'));
      if (error?.code === 'APPOINTMENT_CONFLICT' || error?.code === 'SLOT_UNAVAILABLE') {
        queryClient.invalidateQueries({ queryKey: ['appointment-slots', clinicId] });
      }
      if (
        error?.code === 'VERSION_CONFLICT' ||
        error?.code === 'INVALID_STATUS_TRANSITION' ||
        error?.code === 'APPOINTMENT_CONFLICT'
      ) {
        queryClient.invalidateQueries({ queryKey: ['appointments', clinicId] });
      }
    },
  });

  const pending = mutation.isPending;

  function handleSubmit(event) {
    event.preventDefault();
    if (pending) return;
    setFormError(null);

    const errors = {};
    if (!doctorId) errors.doctorId = 'Choose a doctor.';
    if (!dateKey) errors.date = 'Choose a date.';
    if (!doctorId || !dateKey || !selectedSlot) {
      if (doctorId && dateKey && !selectedSlot) errors.scheduledStart = 'Choose a new available slot.';
      setFieldErrors(errors);
      setFormError('Check the highlighted fields and try again.');
      return;
    }

    const body = { expectedVersion: appointment.version };
    if (selectedSlot.start !== currentStartIso) body.scheduledStart = selectedSlot.start;
    if (doctorId !== appointment.doctorId) body.doctorId = doctorId;
    if (!body.scheduledStart && !body.doctorId) {
      setFieldErrors({ scheduledStart: 'Choose a different slot or doctor to reschedule this appointment.' });
      setFormError('This appointment already uses that doctor and time.');
      return;
    }
    setFieldErrors({});
    mutation.mutate(body);
  }

  return (
    <form className="mt-4 flex flex-col gap-4" onSubmit={handleSubmit} noValidate>
      <div className="rounded-md border border-border bg-surface-muted px-3 py-2">
        <p className="break-words text-body-sm font-semibold text-text">
          {appointment.patient?.fullName || 'Patient'}
          {appointment.patient?.patientCode ? ` (${appointment.patient.patientCode})` : ''}
        </p>
        <p className="tabular mt-0.5 text-label text-text-muted">
          Currently {formatClinicDateTime(new Date(appointment.scheduledStart), timeZone)} with{' '}
          {appointment.doctorName}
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

      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="reschedule-doctor" label="Doctor" required error={fieldErrors.doctorId}>
          <NativeSelect
            value={doctorId}
            onChange={(event) => handleFilterChange({ doctorId: event.target.value })}
            disabled={pending}
          >
            {!currentDoctorKnown ? (
              <option value={appointment.doctorId}>{appointment.doctorName} (not active)</option>
            ) : null}
            {doctors.map((doctor) => (
              <option key={doctor.id} value={doctor.id}>
                {doctor.name}
                {doctor.specialty ? ` - ${doctor.specialty}` : ''}
              </option>
            ))}
          </NativeSelect>
        </Field>

        <Field
          id="reschedule-date"
          label="Date"
          required
          error={fieldErrors.date}
          helper={`Clinic dates use ${timeZone}.`}
        >
          <Input
            type="date"
            value={dateKey}
            min={todayKey}
            onChange={(event) => handleFilterChange({ dateKey: event.target.value })}
            disabled={pending}
          />
        </Field>
      </div>

      <div className="flex flex-col gap-1.5">
        <p className="text-label font-semibold text-text">
          New slot <span className="font-normal text-text-muted">(required)</span>
        </p>
        <SlotPicker
          clinicId={clinicId}
          doctorId={doctorId}
          dateKey={dateKey}
          serviceId={appointment.serviceId || undefined}
          selectedStart={selectedSlot?.start || null}
          onSelect={(slot) => {
            setSelectedSlot(slot);
            setFormError(null);
            clearError('scheduledStart');
          }}
          noSlotsHelper="Choose another date or doctor to find an open slot for this appointment."
        />
        <p className="text-label text-text-muted">
          The current slot stays booked until you save the new slot. Available choices come from the doctor&apos;s
          active availability blocks.
        </p>
        {fieldErrors.scheduledStart ? (
          <p role="alert" className="text-body-sm font-medium text-danger-strong">
            {fieldErrors.scheduledStart}
          </p>
        ) : null}
      </div>

      <DialogFooter>
        <Button variant="secondary" onClick={onClose} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" loading={pending}>
          {pending ? 'Rescheduling…' : 'Save new slot'}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function RescheduleDialog({ open, onOpenChange, clinicId, timeZone, appointment, doctors, todayKey }) {
  return (
    <Dialog open={open} onOpenChange={(next) => (open ? onOpenChange(next) : null)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Reschedule appointment</DialogTitle>
          <DialogDescription>
            Move this appointment to another open slot or another active doctor. Scheduled and confirmed
            appointments can be rescheduled.
          </DialogDescription>
        </DialogHeader>
        {open && appointment ? (
          <RescheduleForm
            key={appointment.id}
            clinicId={clinicId}
            timeZone={timeZone}
            appointment={appointment}
            doctors={doctors}
            todayKey={todayKey}
            onClose={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
