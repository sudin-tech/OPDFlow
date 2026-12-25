// unmistakable-disable-file UNM-29: Field renders the Label htmlFor and clones id onto each child input.
import { useDeferredValue, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Search, UserCheck } from 'lucide-react';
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
import { SkeletonText } from '../../components/ui/Skeleton.jsx';
import { Textarea } from '../../components/ui/Textarea.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import { fetchClinicServices } from '../clinic/clinic-api.js';
import { fetchPatients } from '../patients/patients-api.js';
import { formatDateKey } from '../../lib/clinic-date.js';
import { actionErrorMessage, toFieldErrors } from '../../lib/form-errors.js';
import { createAppointment } from './appointments-api.js';
import { SlotPicker } from './SlotPicker.jsx';

function newIdempotencyKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `appointment-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function BookingForm({
  clinicId,
  timeZone,
  doctors,
  doctorsLoading,
  doctorsError,
  doctorsErrorMessage,
  onRetryDoctors,
  initialDateKey,
  initialDoctorId,
  todayKey,
  onBooked,
  onClose,
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const idemKeyRef = useRef(null);

  const [patientQuery, setPatientQuery] = useState('');
  const [selectedPatient, setSelectedPatient] = useState(null);
  const [doctorId, setDoctorId] = useState(() => {
    if (initialDoctorId && doctors.some((doctor) => doctor.id === initialDoctorId)) return initialDoctorId;
    return doctors[0]?.id || '';
  });
  const [serviceId, setServiceId] = useState('');
  const [dateKey, setDateKey] = useState(() =>
    initialDateKey && initialDateKey >= todayKey ? initialDateKey : todayKey,
  );
  const [selectedSlot, setSelectedSlot] = useState(null);
  const [reason, setReason] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState(null);

  const deferredSearch = useDeferredValue(patientQuery.trim());
  const searchPending = deferredSearch !== patientQuery.trim();

  const patientSearchQuery = useQuery({
    queryKey: ['patient-picker', clinicId, deferredSearch],
    queryFn: () => fetchPatients({ query: deferredSearch, limit: 8 }),
    enabled: deferredSearch.length > 0 && !selectedPatient,
    retry: false,
  });

  const servicesQuery = useQuery({
    queryKey: ['clinic-services', clinicId],
    queryFn: fetchClinicServices,
    retry: false,
  });
  const activeServices = (servicesQuery.data?.services || []).filter((service) => service.isActive);
  const selectedService = activeServices.find((service) => service.id === serviceId) || null;
  const selectedDoctor = doctors.find((doctor) => doctor.id === doctorId) || null;

  function clearError(name) {
    setFieldErrors((current) => {
      if (!current[name]) return current;
      const next = { ...current };
      delete next[name];
      return next;
    });
  }

  function handlePatientQueryChange(value) {
    setPatientQuery(value);
    idemKeyRef.current = null;
    clearError('patientId');
  }

  function choosePatient(patient) {
    setSelectedPatient(patient);
    setPatientQuery('');
    setFormError(null);
    idemKeyRef.current = null;
    clearError('patientId');
  }

  function changePatient() {
    setSelectedPatient(null);
    setPatientQuery('');
    idemKeyRef.current = null;
  }

  function handleSlotFiltersChange(patch) {
    if (patch.doctorId !== undefined) setDoctorId(patch.doctorId);
    if (patch.serviceId !== undefined) setServiceId(patch.serviceId);
    if (patch.dateKey !== undefined) setDateKey(patch.dateKey);
    setSelectedSlot(null);
    setFormError(null);
    idemKeyRef.current = null;
    if (patch.doctorId !== undefined) clearError('doctorId');
    if (patch.serviceId !== undefined) clearError('serviceId');
    clearError('scheduledStart');
  }

  const createMutation = useMutation({
    mutationFn: ({ body, key }) => createAppointment(body, key),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['appointments', clinicId] });
      queryClient.invalidateQueries({ queryKey: ['patient', clinicId] });
      queryClient.invalidateQueries({ queryKey: ['patient-timeline', clinicId] });
      queryClient.invalidateQueries({ queryKey: ['appointment-slots', clinicId] });
      const appointment = data?.appointment;
      const when = formatDateKey(dateKey, { weekday: 'short', day: 'numeric', month: 'short' });
      toast({
        title: 'Appointment booked',
        description: `${selectedPatient?.fullName || 'Patient'} with ${
          appointment?.doctorName || selectedDoctor?.name || 'the doctor'
        } on ${when} at ${selectedSlot?.startTime || ''}.`,
        tone: 'success',
      });
      onBooked?.(appointment);
      onClose();
    },
    onError: (error) => {
      setFieldErrors(toFieldErrors(error));
      setFormError(actionErrorMessage(error, 'The appointment could not be booked.'));
      if (
        error?.code === 'APPOINTMENT_CONFLICT' ||
        error?.code === 'SLOT_UNAVAILABLE' ||
        error?.status === 409
      ) {
        queryClient.invalidateQueries({ queryKey: ['appointment-slots', clinicId] });
      }
      if (error?.code === 'NOT_FOUND' || error?.status === 404) {
        queryClient.invalidateQueries({ queryKey: ['patients', clinicId] });
      }
    },
  });

  function handleSubmit(event) {
    event.preventDefault();
    if (createMutation.isPending) return;
    setFormError(null);

    const errors = {};
    if (!selectedPatient) errors.patientId = 'Choose a registered patient for this appointment.';
    if (!doctorId) errors.doctorId = 'Choose a doctor.';
    if (!dateKey) errors.scheduledStart = 'Choose a date for the appointment.';
    else if (!selectedSlot) errors.scheduledStart = 'Choose an available slot.';
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      setFormError('Check the highlighted fields and try again.');
      return;
    }

    if (!idemKeyRef.current) idemKeyRef.current = newIdempotencyKey();
    const body = {
      patientId: selectedPatient.id,
      doctorId,
      serviceId: serviceId || null,
      departmentId: selectedService?.departmentId || null,
      scheduledStart: selectedSlot.start,
      reason: reason.trim() || null,
    };
    createMutation.mutate({ body, key: idemKeyRef.current });
  }

  if (doctorsLoading) {
    return (
      <div role="status" aria-live="polite" className="mt-4 flex flex-col gap-3">
        <span className="sr-only">Loading doctors</span>
        <SkeletonText lines={3} />
        <SkeletonText lines={2} />
      </div>
    );
  }

  if (doctorsError) {
    return (
      <div className="mt-4 flex flex-col gap-4">
        <div
          role="alert"
          className="rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong"
        >
          {doctorsErrorMessage || 'Doctors could not be loaded. Try again before booking.'}
        </div>
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button onClick={onRetryDoctors}>Try again</Button>
        </DialogFooter>
      </div>
    );
  }

  if (doctors.length === 0) {
    return (
      <div className="mt-4 flex flex-col gap-4">
        <div
          role="alert"
          className="rounded-md border border-warning bg-warning-tint px-3 py-2 text-body-sm text-text"
        >
          No active doctors are available in this clinic yet. Add a doctor or reactivate a doctor membership in
          Staff before booking appointments.
        </div>
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </div>
    );
  }

  const pending = createMutation.isPending;
  const results = patientSearchQuery.data?.patients || [];

  return (
    <form className="mt-4 flex flex-col gap-4" onSubmit={handleSubmit} noValidate>
      {formError ? (
        <div
          role="alert"
          className="rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong"
        >
          {formError}
        </div>
      ) : null}

      <div className="flex flex-col gap-1.5">
        <p className="text-label font-semibold text-text" id="booking-patient-label">
          Patient <span className="font-normal text-text-muted">(required)</span>
        </p>
        {selectedPatient ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-surface-muted px-3 py-2">
            <div className="min-w-0">
              <p className="flex items-center gap-2 break-words text-body-sm font-semibold text-text">
                <UserCheck aria-hidden="true" className="size-4 shrink-0 text-brand-700" />
                {selectedPatient.fullName}
              </p>
              <p className="tabular mt-0.5 text-label text-text-muted">
                {selectedPatient.patientCode} | {selectedPatient.phone}
              </p>
            </div>
            <Button variant="secondary" size="sm" onClick={changePatient} disabled={pending}>
              Change patient
            </Button>
          </div>
        ) : (
          <>
            <label htmlFor="booking-patient-search" className="sr-only">
              Search registered patients
            </label>
            <div className="relative">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-text-muted"
                strokeWidth={1.75}
              />
              <Input
                id="booking-patient-search"
                type="search"
                value={patientQuery}
                onChange={(event) => handlePatientQueryChange(event.target.value)}
                placeholder="Search by name, phone number, or patient code"
                className="pl-9"
                maxLength={120}
                autoComplete="off"
                aria-describedby="booking-patient-help"
                aria-invalid={fieldErrors.patientId ? true : undefined}
                disabled={pending}
              />
            </div>
            <p id="booking-patient-help" className="text-label text-text-muted">
              Search the clinic patient directory, then choose the matching patient.
            </p>
            {patientQuery.trim().length === 0 ? (
              <p className="text-body-sm text-text-muted">
                Start typing a patient name, phone number, or patient code to see matches.
              </p>
            ) : searchPending || patientSearchQuery.isPending ? (
              <p role="status" aria-live="polite" className="text-body-sm text-text-muted">
                Searching patients…
              </p>
            ) : patientSearchQuery.isError ? (
              <div
                role="alert"
                className="rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong"
              >
                {actionErrorMessage(patientSearchQuery.error, 'Patient search failed. Try again.')}
              </div>
            ) : results.length === 0 ? (
              <div className="flex flex-col items-start gap-2 rounded-md border border-border bg-surface-muted px-3 py-2">
                <p className="text-body-sm text-text">
                  No registered patient matches "{deferredSearch}". Register the patient first, then book the
                  appointment.
                </p>
                <Button asChild variant="secondary" size="sm">
                  <Link to="/app/patients" onClick={onClose}>
                    Open patients
                  </Link>
                </Button>
              </div>
            ) : (
              <ul
                aria-label="Patient search results"
                className="max-h-56 divide-y divide-border overflow-y-auto rounded-md border border-border"
              >
                {results.map((patient) => (
                  <li key={patient.id}>
                    <button
                      type="button"
                      onClick={() => choosePatient(patient)}
                      className="flex min-h-11 w-full flex-col items-start gap-0.5 px-3 py-2 text-left outline-none hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand-600"
                    >
                      <span className="break-words text-body-sm font-semibold text-text">
                        {patient.fullName}
                      </span>
                      <span className="tabular text-label text-text-muted">
                        {patient.patientCode} | {patient.phone}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        {fieldErrors.patientId ? (
          <p role="alert" className="text-body-sm font-medium text-danger-strong">
            {fieldErrors.patientId}
          </p>
        ) : null}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="booking-doctor" label="Doctor" required error={fieldErrors.doctorId}>
          <NativeSelect
            value={doctorId}
            onChange={(event) => handleSlotFiltersChange({ doctorId: event.target.value })}
            disabled={pending}
          >
            {doctors.map((doctor) => (
              <option key={doctor.id} value={doctor.id}>
                {doctor.name}
                {doctor.specialty ? ` - ${doctor.specialty}` : ''}
              </option>
            ))}
          </NativeSelect>
        </Field>

        <Field
          id="booking-service"
          label="Service"
          error={fieldErrors.serviceId || fieldErrors.departmentId}
          helper="Optional. The service sets the appointment length; otherwise the doctor's consultation length is used."
        >
          <NativeSelect
            value={serviceId}
            onChange={(event) => handleSlotFiltersChange({ serviceId: event.target.value })}
            disabled={pending}
          >
            <option value="">
              Doctor&apos;s default length
              {selectedDoctor ? ` (${selectedDoctor.consultationMinutes} minutes)` : ''}
            </option>
            {activeServices.map((service) => (
              <option key={service.id} value={service.id}>
                {service.name} ({service.defaultDurationMinutes} minutes)
              </option>
            ))}
          </NativeSelect>
        </Field>
      </div>
      {servicesQuery.isError ? (
        <p role="alert" className="text-body-sm text-text-muted">
          Services could not be loaded. You can still book using the doctor&apos;s default consultation length.
        </p>
      ) : null}

      <Field
        id="booking-date"
        label="Date"
        required
        error={fieldErrors.date}
        helper={`Clinic dates use ${timeZone}.`}
      >
        <Input
          type="date"
          value={dateKey}
          min={todayKey}
          onChange={(event) => handleSlotFiltersChange({ dateKey: event.target.value })}
          disabled={pending}
        />
      </Field>

      <div className="flex flex-col gap-1.5">
        <p className="text-label font-semibold text-text">
          Available slots <span className="font-normal text-text-muted">(required)</span>
        </p>
        <SlotPicker
          clinicId={clinicId}
          doctorId={doctorId}
          dateKey={dateKey}
          serviceId={serviceId || undefined}
          selectedStart={selectedSlot?.start || null}
          onSelect={(slot) => {
            setSelectedSlot(slot);
            setFormError(null);
            idemKeyRef.current = null;
            clearError('scheduledStart');
          }}
        />
        {fieldErrors.scheduledStart ? (
          <p role="alert" className="text-body-sm font-medium text-danger-strong">
            {fieldErrors.scheduledStart}
          </p>
        ) : null}
      </div>

      <Field
        id="booking-reason"
        label="Reason for visit"
        error={fieldErrors.reason}
        helper="Optional. Briefly note why the patient is booking, for example follow-up or new complaint."
      >
        <Textarea
          rows={2}
          value={reason}
          onChange={(event) => {
            setReason(event.target.value);
            idemKeyRef.current = null;
            clearError('reason');
          }}
          disabled={pending}
          maxLength={300}
          placeholder="e.g. Blood pressure follow-up"
        />
      </Field>

      <DialogFooter>
        <Button variant="secondary" onClick={onClose} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" loading={pending}>
          {pending ? 'Booking…' : 'Book appointment'}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function BookingDialog({
  open,
  onOpenChange,
  clinicId,
  timeZone,
  doctors,
  doctorsLoading = false,
  doctorsError = false,
  doctorsErrorMessage,
  onRetryDoctors,
  initialDateKey,
  initialDoctorId,
  todayKey,
  onBooked,
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => (open ? onOpenChange(next) : null)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Book appointment</DialogTitle>
          <DialogDescription>
            Book a patient into an open slot from the doctor&apos;s availability. The new appointment starts as
            scheduled.
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <BookingForm
            clinicId={clinicId}
            timeZone={timeZone}
            doctors={doctors}
            doctorsLoading={doctorsLoading}
            doctorsError={doctorsError}
            doctorsErrorMessage={doctorsErrorMessage}
            onRetryDoctors={onRetryDoctors}
            initialDateKey={initialDateKey}
            initialDoctorId={initialDoctorId}
            todayKey={todayKey}
            onBooked={onBooked}
            onClose={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
