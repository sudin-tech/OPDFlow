// unmistakable-disable-file UNM-29: Field renders the Label htmlFor and clones id onto each child input.
import { useDeferredValue, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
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
import { Field } from '../../components/ui/Field.jsx';
import { Input } from '../../components/ui/Input.jsx';
import { NativeSelect } from '../../components/ui/NativeSelect.jsx';
import { Textarea } from '../../components/ui/Textarea.jsx';
import { TokenBadge } from '../../components/ui/TokenBadge.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import { toDateKey } from '../../lib/clinic-date.js';
import { cn } from '../../lib/cn.js';
import { actionErrorMessage, toFieldErrors } from '../../lib/form-errors.js';
import { GENDER_LABELS, genderLabel } from '../patients/patient-utils.js';
import { fetchPatients } from '../patients/patients-api.js';
import { fetchClinicDepartments, fetchClinicServices } from '../clinic/clinic-api.js';
import { createQueueWalkIn } from './queue-api.js';
import {
  ALLOCATION_METHOD_LABELS,
  QUEUE_PRIORITY_LABELS,
  QUEUE_PRIORITY_OPTIONS,
  allocationReasonLabel,
  queuePriorityLabel,
  queueStatusLabel,
} from './queue-labels.js';

const SEGMENT_BUTTON_BASE =
  'inline-flex min-h-11 items-center justify-center rounded-sm px-3 text-label font-semibold outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 md:min-h-9';

const PHONE_PATTERN = /^[0-9+\-()\s]+$/;

function newIdempotencyKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `walk-in-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function focusField(id) {
  if (typeof document === 'undefined') return;
  const element = document.getElementById(id);
  if (element) element.focus();
}

function emptyPatientForm() {
  return { fullName: '', phone: '', dateOfBirth: '', gender: '', address: '' };
}

function WalkInResult({ result, onClose, onAddAnother }) {
  const entry = result?.entry || {};
  const decision = result?.allocationDecision || null;
  const patientName = result?.patient?.fullName || entry.patient?.fullName || 'Patient';
  const patientCode = result?.patient?.patientCode || entry.patient?.patientCode || null;
  const allocated = decision?.decision === 'ALLOCATED';
  const assignmentMethod = decision?.method || entry.allocation?.method || null;

  return (
    <div className="mt-4 flex flex-col gap-4">
      <div
        role="status"
        aria-live="polite"
        className="flex items-start gap-3 rounded-md border border-success bg-success-tint px-3 py-3"
      >
        <CheckCircle2 aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-success-strong" />
        <div className="min-w-0">
          <p className="text-body-sm font-semibold text-text">Walk-in added to the queue</p>
          <p className="mt-0.5 text-body-sm text-text">
            {patientName} received token {entry.tokenNumber}
            {entry.doctor?.name ? ` and is assigned to ${entry.doctor.name}` : ''}.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-4">
        <TokenBadge number={entry.tokenNumber ?? '-'} label="Queue token" size="md" />
        <dl className="grid gap-1 text-label">
          <div>
            <dt className="inline font-semibold text-text-muted">Patient: </dt>
            <dd className="inline text-text">
              {patientName}
              {patientCode ? ` (${patientCode})` : ''}
            </dd>
          </div>
          <div>
            <dt className="inline font-semibold text-text-muted">Priority: </dt>
            <dd className="inline text-text">{queuePriorityLabel(entry.priority)}</dd>
          </div>
          <div>
            <dt className="inline font-semibold text-text-muted">Status: </dt>
            <dd className="inline text-text">{queueStatusLabel(entry.status)}</dd>
          </div>
          {result?.createdPatient ? (
            <div>
              <dt className="inline font-semibold text-text-muted">Patient record: </dt>
              <dd className="inline text-text">New patient record created</dd>
            </div>
          ) : null}
        </dl>
      </div>

      {allocated ? (
        <div className="rounded-md border border-border bg-surface-muted px-3 py-2 text-body-sm text-text">
          <p className="font-semibold">{entry.doctor?.name || 'Doctor assigned'}</p>
          <p className="mt-0.5 text-label text-text-muted">
            {ALLOCATION_METHOD_LABELS[assignmentMethod] || 'Doctor allocation'}
            {entry.allocation?.overrideReason ? ` | Reason: ${entry.allocation.overrideReason}` : ''}
          </p>
          {decision?.message ? <p className="mt-1 text-text-muted">{decision.message}</p> : null}
        </div>
      ) : decision?.decision === 'NO_ELIGIBLE_DOCTOR' ? (
        <div
          role="status"
          className="rounded-md border border-warning bg-warning-tint px-3 py-2 text-body-sm text-text"
        >
          <p className="font-semibold">No eligible doctor was available</p>
          <p className="mt-0.5">
            {decision.message ||
              'The patient stays in the waiting queue until a doctor is allocated.'}
          </p>
          {decision.reason ? (
            <p className="mt-1 text-label text-text-muted">Reason: {allocationReasonLabel(decision.reason)}</p>
          ) : null}
          <p className="mt-1 text-label text-text-muted">
            The patient is in the queue as waiting and can be assigned a doctor manually from the queue board.
          </p>
        </div>
      ) : null}

      <p className="text-body-sm text-text-muted">
        The queue board now shows this token. Give the patient the token number and call them when their turn
        comes.
      </p>

      <DialogFooter>
        <Button variant="secondary" onClick={onAddAnother}>
          Add another walk-in
        </Button>
        <Button onClick={onClose}>Done</Button>
      </DialogFooter>
    </div>
  );
}

function WalkInPanel({
  clinicId,
  timeZone,
  doctors,
  doctorsLoading,
  doctorsError,
  doctorsErrorMessage,
  onRetryDoctors,
  onClose,
  onCreated,
}) {
  const { toast } = useToast();
  const todayKey = toDateKey(new Date(), timeZone);
  const idemKeyRef = useRef(null);
  const [result, setResult] = useState(null);
  const [mode, setMode] = useState('existing');
  const [search, setSearch] = useState('');
  const [selectedPatient, setSelectedPatient] = useState(null);
  const [patientForm, setPatientForm] = useState(emptyPatientForm);
  const [priority, setPriority] = useState('NORMAL');
  const [departmentId, setDepartmentId] = useState('');
  const [serviceId, setServiceId] = useState('');
  const [doctorId, setDoctorId] = useState('');
  const [overrideReason, setOverrideReason] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const deferredSearch = useDeferredValue(search.trim());

  const patientSearchQuery = useQuery({
    queryKey: ['patients', clinicId, 'queue-search', deferredSearch],
    queryFn: () => fetchPatients({ query: deferredSearch, limit: 8 }),
    enabled: mode === 'existing' && !selectedPatient && !result,
  });
  const patients = patientSearchQuery.data?.patients || [];

  const departmentsQuery = useQuery({
    queryKey: ['clinic-departments', clinicId],
    queryFn: fetchClinicDepartments,
    enabled: !result,
  });
  const servicesQuery = useQuery({
    queryKey: ['clinic-services', clinicId],
    queryFn: fetchClinicServices,
    enabled: !result,
  });
  const departments = useMemo(
    () => (departmentsQuery.data?.departments || []).filter((department) => department.isActive),
    [departmentsQuery.data],
  );
  const allServices = useMemo(
    () => (servicesQuery.data?.services || []).filter((service) => service.isActive),
    [servicesQuery.data],
  );
  const visibleServices = useMemo(
    () =>
      departmentId
        ? allServices.filter((service) => service.departmentId === departmentId)
        : allServices,
    [allServices, departmentId],
  );
  const directoryError = departmentsQuery.isError || servicesQuery.isError;
  const directoryLoading = departmentsQuery.isPending || servicesQuery.isPending;

  function clearError(name) {
    if (!fieldErrors[name]) return;
    setFieldErrors((current) => {
      const next = { ...current };
      delete next[name];
      return next;
    });
  }

  function resetIdem() {
    idemKeyRef.current = null;
  }

  function updatePatientField(name, value) {
    setPatientForm((current) => ({ ...current, [name]: value }));
    clearError(name);
    resetIdem();
  }

  function updateMode(next) {
    setMode(next);
    setFieldErrors({});
    setFormError(null);
    resetIdem();
  }

  function selectPatient(patient) {
    setSelectedPatient(patient);
    setFieldErrors({});
    resetIdem();
  }

  function resetForAnother() {
    idemKeyRef.current = null;
    setResult(null);
    setMode('existing');
    setSearch('');
    setSelectedPatient(null);
    setPatientForm(emptyPatientForm());
    setPriority('NORMAL');
    setDepartmentId('');
    setServiceId('');
    setDoctorId('');
    setOverrideReason('');
    setFieldErrors({});
    setFormError(null);
  }

  const mutation = useMutation({
    mutationFn: ({ payload, key }) => createQueueWalkIn(payload, key),
    onSuccess: (data) => {
      setResult(data);
      setFormError(null);
      onCreated(data);
      toast({
        title: 'Walk-in added to queue',
        description: `Token ${data?.entry?.tokenNumber ?? ''} issued for ${
          data?.patient?.fullName || 'the patient'
        }.`,
        tone: 'success',
      });
    },
    onError: (error) => {
      const serverErrors = toFieldErrors(error);
      const mapped = {};
      for (const [field, message] of Object.entries(serverErrors)) {
        const key = field.replace(/^patient\./, '');
        mapped[key === 'patientId' ? 'patient' : key] = message;
      }
      if (Object.keys(mapped).length > 0) setFieldErrors(mapped);
      setFormError(
        actionErrorMessage(
          error,
          'The walk-in could not be added to the queue. Check the details and try again.',
        ),
      );
    },
  });

  function validate() {
    const errors = {};
    if (mode === 'existing') {
      if (!selectedPatient) errors.patient = 'Choose a patient from the list, or register a new patient.';
    } else {
      if (!patientForm.fullName.trim()) errors.fullName = 'Enter the patient’s full name.';
      const phone = patientForm.phone.trim();
      if (!phone) {
        errors.phone = 'Enter the patient’s phone number.';
      } else if (phone.length < 5 || phone.length > 30 || !PHONE_PATTERN.test(phone)) {
        errors.phone = 'Use 5 to 30 characters: digits, spaces, +, - or parentheses only.';
      }
      if (patientForm.dateOfBirth && patientForm.dateOfBirth > todayKey) {
        errors.dateOfBirth = 'Date of birth cannot be in the future.';
      }
      if (patientForm.address.trim().length > 240) {
        errors.address = 'Use at most 240 characters.';
      }
    }
    if (doctorId && !overrideReason.trim()) {
      errors.overrideReason = 'Add a reason for assigning a doctor manually.';
    }
    return errors;
  }

  function focusFirstError(errors) {
    const order = [
      ['patient', 'walkin-patient-search'],
      ['fullName', 'walkin-full-name'],
      ['phone', 'walkin-phone'],
      ['dateOfBirth', 'walkin-dob'],
      ['address', 'walkin-address'],
      ['overrideReason', 'walkin-override-reason'],
    ];
    const match = order.find(([key]) => errors[key]);
    if (match) focusField(match[1]);
  }

  function buildPayload() {
    const payload = { priority };
    if (mode === 'existing') {
      payload.patientId = selectedPatient.id;
    } else {
      const patient = {
        fullName: patientForm.fullName.trim(),
        phone: patientForm.phone.trim(),
      };
      if (patientForm.dateOfBirth) patient.dateOfBirth = patientForm.dateOfBirth;
      if (patientForm.gender) patient.gender = patientForm.gender;
      if (patientForm.address.trim()) patient.address = patientForm.address.trim();
      payload.patient = patient;
    }
    if (departmentId) payload.departmentId = departmentId;
    if (serviceId) payload.serviceId = serviceId;
    if (doctorId) {
      payload.doctorId = doctorId;
      payload.overrideReason = overrideReason.trim();
    }
    return payload;
  }

  function handleSubmit(event) {
    event.preventDefault();
    if (mutation.isPending || result) return;
    const errors = validate();
    setFieldErrors(errors);
    setFormError(null);
    if (Object.keys(errors).length > 0) {
      focusFirstError(errors);
      return;
    }
    if (!idemKeyRef.current) idemKeyRef.current = newIdempotencyKey();
    mutation.mutate({ payload: buildPayload(), key: idemKeyRef.current });
  }

  if (result) {
    return <WalkInResult result={result} onClose={onClose} onAddAnother={resetForAnother} />;
  }

  return (
    <form className="mt-4 flex flex-col gap-4" onSubmit={handleSubmit} noValidate>
      <div className="flex flex-col gap-1.5">
        <span id="walkin-patient-mode-label" className="text-label font-semibold text-text-muted">
          Patient
        </span>
        <div
          role="group"
          aria-labelledby="walkin-patient-mode-label"
          className="inline-flex w-fit items-center gap-1 rounded-md border border-border bg-surface-muted p-1"
        >
          <button
            type="button"
            aria-pressed={mode === 'existing'}
            onClick={() => updateMode('existing')}
            className={cn(
              SEGMENT_BUTTON_BASE,
              mode === 'existing'
                ? 'border border-border bg-surface text-text'
                : 'text-text-muted hover:text-text',
            )}
          >
            Existing patient
          </button>
          <button
            type="button"
            aria-pressed={mode === 'new'}
            onClick={() => updateMode('new')}
            className={cn(
              SEGMENT_BUTTON_BASE,
              mode === 'new'
                ? 'border border-border bg-surface text-text'
                : 'text-text-muted hover:text-text',
            )}
          >
            New patient
          </button>
        </div>
      </div>

      {mode === 'existing' ? (
        selectedPatient ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-surface-muted px-3 py-2">
            <div className="min-w-0">
              <p className="break-words text-body-sm font-semibold text-text">{selectedPatient.fullName}</p>
              <p className="tabular mt-0.5 text-label text-text-muted">
                {selectedPatient.patientCode} | {selectedPatient.phone}
                {selectedPatient.gender ? ` | ${genderLabel(selectedPatient.gender)}` : ''}
              </p>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setSelectedPatient(null)}
              disabled={mutation.isPending}
            >
              Change patient
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <Field
              id="walkin-patient-search"
              label="Find patient"
              required
              error={fieldErrors.patient || fieldErrors.patientId}
              helper="Search by name, phone number, or patient code. Showing up to 8 matches."
            >
              <Input
                id="walkin-patient-search"
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Name, phone, or patient code"
                disabled={mutation.isPending}
              />
            </Field>
            <div className="rounded-md border border-border bg-surface">
              {patientSearchQuery.isPending ? (
                <p role="status" className="px-3 py-3 text-body-sm text-text-muted">
                  Loading patients…
                </p>
              ) : patientSearchQuery.isError ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-3 text-body-sm text-danger-strong"
                >
                  <span>{actionErrorMessage(patientSearchQuery.error, 'Patients could not be loaded.')}</span>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => patientSearchQuery.refetch()}
                    loading={patientSearchQuery.isFetching}
                  >
                    Retry
                  </Button>
                </div>
              ) : patients.length === 0 ? (
                <p className="px-3 py-3 text-body-sm text-text-muted">
                  No patients match this search. Register the patient with the New patient tab instead.
                </p>
              ) : (
                <>
                  <p className="border-b border-border px-3 py-2 text-label font-semibold text-text-muted">
                    {deferredSearch ? 'Matching patients' : 'Recent patients'}
                  </p>
                  <ul className="max-h-56 divide-y divide-border overflow-y-auto">
                    {patients.map((patient) => (
                      <li key={patient.id}>
                        <button
                          type="button"
                          onClick={() => selectPatient(patient)}
                          className="flex min-h-11 w-full flex-wrap items-center justify-between gap-2 px-3 py-2 text-left hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand-600"
                        >
                          <span className="min-w-0">
                            <span className="block break-words text-body-sm font-semibold text-text">
                              {patient.fullName}
                            </span>
                            <span className="tabular block text-label text-text-muted">
                              {patient.patientCode} | {patient.phone}
                            </span>
                          </span>
                          <span className="text-label font-semibold text-brand-700">Select</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          </div>
        )
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="walkin-full-name" label="Full name" required error={fieldErrors.fullName} className="sm:col-span-2">
            <Input
              id="walkin-full-name"
              value={patientForm.fullName}
              onChange={(event) => updatePatientField('fullName', event.target.value)}
              maxLength={120}
              autoComplete="off"
              disabled={mutation.isPending}
            />
          </Field>
          <Field
            id="walkin-phone"
            label="Phone number"
            required
            error={fieldErrors.phone}
            helper="5 to 30 characters: digits, spaces, +, - or parentheses."
          >
            <Input
              id="walkin-phone"
              type="tel"
              value={patientForm.phone}
              onChange={(event) => updatePatientField('phone', event.target.value)}
              maxLength={30}
              autoComplete="off"
              disabled={mutation.isPending}
            />
          </Field>
          <Field id="walkin-dob" label="Date of birth" error={fieldErrors.dateOfBirth} helper="Optional.">
            <Input
              id="walkin-dob"
              type="date"
              max={todayKey}
              value={patientForm.dateOfBirth}
              onChange={(event) => updatePatientField('dateOfBirth', event.target.value)}
              disabled={mutation.isPending}
            />
          </Field>
          <Field id="walkin-gender" label="Gender" helper="Optional.">
            <NativeSelect
              id="walkin-gender"
              value={patientForm.gender}
              onChange={(event) => updatePatientField('gender', event.target.value)}
              disabled={mutation.isPending}
            >
              <option value="">Not recorded</option>
              {Object.entries(GENDER_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field id="walkin-address" label="Address" error={fieldErrors.address} helper="Optional. Up to 240 characters.">
            <Input
              id="walkin-address"
              value={patientForm.address}
              onChange={(event) => updatePatientField('address', event.target.value)}
              maxLength={240}
              autoComplete="off"
              disabled={mutation.isPending}
            />
          </Field>
        </div>
      )}

      <div className="flex flex-col gap-3 border-t border-border pt-4">
        <p className="text-label font-semibold text-text-muted">Visit and allocation</p>
        {directoryError ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning bg-warning-tint px-3 py-2 text-body-sm text-text"
          >
            <span>
              Departments and services could not be loaded. You can still add the walk-in without them.
            </span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                departmentsQuery.refetch();
                servicesQuery.refetch();
              }}
            >
              Retry
            </Button>
          </div>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="walkin-priority" label="Priority" required error={fieldErrors.priority}>
            <NativeSelect
              id="walkin-priority"
              value={priority}
              onChange={(event) => {
                setPriority(event.target.value);
                clearError('priority');
                resetIdem();
              }}
              disabled={mutation.isPending}
            >
              {QUEUE_PRIORITY_OPTIONS.map((value) => (
                <option key={value} value={value}>
                  {QUEUE_PRIORITY_LABELS[value]}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field
            id="walkin-department"
            label="Department"
            error={fieldErrors.departmentId}
            helper="Optional. Helps match an eligible doctor."
          >
            <NativeSelect
              id="walkin-department"
              value={departmentId}
              onChange={(event) => {
                const nextDepartment = event.target.value;
                setDepartmentId(nextDepartment);
                if (
                  serviceId &&
                  nextDepartment &&
                  allServices.find((service) => service.id === serviceId)?.departmentId !== nextDepartment
                ) {
                  setServiceId('');
                }
                clearError('departmentId');
                resetIdem();
              }}
              disabled={mutation.isPending || directoryLoading}
            >
              <option value="">{directoryLoading ? 'Loading departments…' : 'Any department'}</option>
              {departments.map((department) => (
                <option key={department.id} value={department.id}>
                  {department.name}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field
            id="walkin-service"
            label="Service"
            error={fieldErrors.serviceId}
            helper={departmentId ? 'Optional. Services in the selected department.' : 'Optional. All active services.'}
          >
            <NativeSelect
              id="walkin-service"
              value={serviceId}
              onChange={(event) => {
                setServiceId(event.target.value);
                clearError('serviceId');
                resetIdem();
              }}
              disabled={mutation.isPending || directoryLoading}
            >
              <option value="">{directoryLoading ? 'Loading services…' : 'No specific service'}</option>
              {visibleServices.map((service) => (
                <option key={service.id} value={service.id}>
                  {service.name}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field
            id="walkin-doctor"
            label="Doctor"
            error={fieldErrors.doctorId}
            helper="Leave as automatic to allocate the eligible doctor with the lowest load."
          >
            {doctorsError ? (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong"
              >
                <span>{doctorsErrorMessage || 'Doctors could not be loaded.'}</span>
                <Button type="button" variant="secondary" size="sm" onClick={onRetryDoctors}>
                  Reload doctors
                </Button>
              </div>
            ) : (
              <NativeSelect
                id="walkin-doctor"
                value={doctorId}
                onChange={(event) => {
                  const nextDoctor = event.target.value;
                  setDoctorId(nextDoctor);
                  if (!nextDoctor) setOverrideReason('');
                  clearError('doctorId');
                  clearError('overrideReason');
                  resetIdem();
                }}
                disabled={mutation.isPending || doctorsLoading}
              >
                <option value="">
                  {doctorsLoading ? 'Loading doctors…' : 'Automatic allocation'}
                </option>
                {doctors.map((doctor) => (
                  <option key={doctor.id} value={doctor.id}>
                    {doctor.name}
                    {doctor.specialty ? ` - ${doctor.specialty}` : ''}
                    {doctor.isAcceptingQueue === false ? ' (not accepting queue)' : ''}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>
        </div>
        {doctorId ? (
          <Field
            id="walkin-override-reason"
            label="Override reason"
            required
            error={fieldErrors.overrideReason}
            helper="Required for a manual doctor assignment. It is stored on the manual allocation and in the audit log."
          >
            <Textarea
              id="walkin-override-reason"
              value={overrideReason}
              onChange={(event) => {
                setOverrideReason(event.target.value);
                clearError('overrideReason');
                resetIdem();
              }}
              maxLength={500}
              rows={2}
              disabled={mutation.isPending}
              placeholder="For example: Patient asked for this doctor"
            />
          </Field>
        ) : null}
      </div>

      {formError ? (
        <div
          role="alert"
          className="rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong"
        >
          {formError}
        </div>
      ) : null}

      <DialogFooter>
        <Button variant="secondary" onClick={onClose} disabled={mutation.isPending}>
          Cancel
        </Button>
        <Button type="submit" loading={mutation.isPending}>
          {mutation.isPending ? 'Adding walk-in…' : 'Add walk-in to queue'}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function WalkInDialog({
  open,
  onOpenChange,
  clinicId,
  timeZone,
  doctors,
  doctorsLoading,
  doctorsError,
  doctorsErrorMessage,
  onRetryDoctors,
  onCreated,
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => (open ? onOpenChange(next) : null)}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Add walk-in</DialogTitle>
          <DialogDescription>
            Register a walk-in patient for today&apos;s queue. OPDFlow issues the next token and either allocates
            an eligible doctor or leaves the patient waiting for manual assignment.
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <WalkInPanel
            clinicId={clinicId}
            timeZone={timeZone}
            doctors={doctors}
            doctorsLoading={doctorsLoading}
            doctorsError={doctorsError}
            doctorsErrorMessage={doctorsErrorMessage}
            onRetryDoctors={onRetryDoctors}
            onClose={() => onOpenChange(false)}
            onCreated={onCreated}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
