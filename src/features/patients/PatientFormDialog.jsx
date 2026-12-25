// unmistakable-disable-file UNM-29: Field renders the Label htmlFor and clones id onto each child input.
import { useRef, useState } from 'react';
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
import { Textarea } from '../../components/ui/Textarea.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import { actionErrorMessage, toFieldErrors } from '../../lib/form-errors.js';
import { canEditPatientAllergies, canSeePatientAllergies } from '../../lib/roles.js';
import { createPatient, updatePatient } from './patients-api.js';

function initialForm(patient) {
  return {
    fullName: patient?.fullName || '',
    phone: patient?.phone || '',
    dateOfBirth: patient?.dateOfBirth || '',
    gender: patient?.gender || '',
    address: patient?.address || '',
    allergiesSummary: patient?.allergiesSummary || '',
  };
}

function buildCreateBody(form, role) {
  const body = {
    fullName: form.fullName.trim(),
    phone: form.phone.trim(),
    dateOfBirth: form.dateOfBirth || null,
    gender: form.gender || null,
    address: form.address.trim() || null,
  };
  if (canEditPatientAllergies(role)) {
    body.allergiesSummary = form.allergiesSummary.trim() || null;
  }
  return body;
}

function buildUpdateBody(form, patient, role) {
  const body = {};
  const trimmedName = form.fullName.trim();
  if (trimmedName !== (patient.fullName || '')) body.fullName = trimmedName;
  const trimmedPhone = form.phone.trim();
  if (trimmedPhone !== (patient.phone || '')) body.phone = trimmedPhone;
  const dob = form.dateOfBirth || '';
  if (dob !== (patient.dateOfBirth || '')) body.dateOfBirth = dob || null;
  const gender = form.gender || '';
  if (gender !== (patient.gender || '')) body.gender = gender || null;
  const address = form.address.trim();
  if (address !== (patient.address || '')) body.address = address || null;
  if (canEditPatientAllergies(role)) {
    const allergies = form.allergiesSummary.trim();
    if (allergies !== (patient.allergiesSummary || '')) body.allergiesSummary = allergies || null;
  }
  body.expectedVersion = patient.version;
  return body;
}

function PatientForm({ clinicId, role, patient, todayKey, onClose }) {
  const isEdit = Boolean(patient);
  const allergiesVisible = canSeePatientAllergies(role);
  const allergiesEditable = canEditPatientAllergies(role);
  const otherFieldsEditable = !isEdit || role !== 'DOCTOR';

  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [form, setForm] = useState(() => initialForm(patient));
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const idemKeyRef = useRef(null);
  const formId = isEdit ? `patient-edit-${patient.id}` : 'patient-create';

  function setField(name, value) {
    setForm((current) => ({ ...current, [name]: value }));
    idemKeyRef.current = null;
    if (fieldErrors[name]) {
      setFieldErrors((current) => {
        const next = { ...current };
        delete next[name];
        return next;
      });
    }
  }

  function invalidatePatient(id) {
    queryClient.invalidateQueries({ queryKey: ['patients', clinicId] });
    queryClient.invalidateQueries({ queryKey: ['patient', clinicId] });
    queryClient.invalidateQueries({ queryKey: ['patient-timeline', clinicId] });
    if (id) {
      queryClient.invalidateQueries({ queryKey: ['patient', clinicId, id] });
    }
  }

  const createMutation = useMutation({
    mutationFn: ({ body, key }) => createPatient(body, key),
    onSuccess: (data) => {
      invalidatePatient(data?.patient?.id);
      toast({
        title: 'Patient registered',
        description: data?.patient?.patientCode
          ? `${data.patient.fullName} was assigned patient code ${data.patient.patientCode}.`
          : 'The patient record was created.',
        tone: 'success',
      });
      onClose();
    },
    onError: (error) => {
      setFieldErrors(toFieldErrors(error));
      setFormError(actionErrorMessage(error, 'The patient could not be registered.'));
    },
  });

  const updateMutation = useMutation({
    mutationFn: (body) => updatePatient(patient.id, body),
    onSuccess: (data) => {
      invalidatePatient(patient.id);
      toast({
        title: role === 'DOCTOR' ? 'Allergy summary updated' : 'Patient record updated',
        description: data?.patient?.fullName
          ? `${data.patient.fullName} was saved.`
          : 'The changes were saved.',
        tone: 'success',
      });
      onClose();
    },
    onError: (error) => {
      setFieldErrors(toFieldErrors(error));
      setFormError(actionErrorMessage(error, 'The patient record could not be updated.'));
      if (error?.code === 'VERSION_CONFLICT') {
        queryClient.invalidateQueries({ queryKey: ['patient', clinicId, patient.id] });
        queryClient.invalidateQueries({ queryKey: ['patients', clinicId] });
      }
      if (error?.code === 'NOT_FOUND' || error?.status === 404) {
        queryClient.invalidateQueries({ queryKey: ['patients', clinicId] });
      }
    },
  });

  const pending = createMutation.isPending || updateMutation.isPending;

  function handleSubmit(event) {
    event.preventDefault();
    if (pending) return;
    setFormError(null);
    setFieldErrors({});

    if (isEdit) {
      const body = buildUpdateBody(form, patient, role);
      if (Object.keys(body).length === 1) {
        setFormError('No changes to save. Update a field first.');
        return;
      }
      updateMutation.mutate(body);
      return;
    }

    const errors = {};
    if (!form.fullName.trim()) errors.fullName = 'Enter the patient’s full name.';
    if (!form.phone.trim()) errors.phone = 'Enter a phone number.';
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      setFormError('Check the highlighted fields and try again.');
      return;
    }
    if (!idemKeyRef.current) {
      idemKeyRef.current =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `patient-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    }
    createMutation.mutate({
      body: buildCreateBody(form, role),
      key: idemKeyRef.current,
    });
  }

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

      {isEdit && role === 'DOCTOR' ? (
        <p className="rounded-md border border-border bg-surface-muted px-3 py-2 text-body-sm text-text-muted">
          Doctors can update the allergy summary for patients in their panel. Ask reception or nursing to correct
          the patient’s name, phone number, or other details.
        </p>
      ) : null}

      {otherFieldsEditable ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            id={`${formId}-fullName`}
            label="Full name"
            required
            error={fieldErrors.fullName}
            className="sm:col-span-2"
          >
            <Input
              value={form.fullName}
              onChange={(event) => setField('fullName', event.target.value)}
              disabled={pending}
              placeholder="e.g. Sita Gurung"
              maxLength={120}
              autoComplete="off"
            />
          </Field>
          <Field
            id={`${formId}-phone`}
            label="Phone number"
            required
            error={fieldErrors.phone}
            helper="Use the number the clinic can reach the patient on."
          >
            <Input
              type="tel"
              value={form.phone}
              onChange={(event) => setField('phone', event.target.value)}
              disabled={pending}
              placeholder="e.g. 9800000000"
              maxLength={30}
              autoComplete="tel"
            />
          </Field>
          <Field
            id={`${formId}-dateOfBirth`}
            label="Date of birth"
            error={fieldErrors.dateOfBirth}
            helper="Optional. Used to avoid confusing patients with similar names."
          >
            <Input
              type="date"
              value={form.dateOfBirth}
              max={todayKey}
              onChange={(event) => setField('dateOfBirth', event.target.value)}
              disabled={pending}
              autoComplete="bday"
            />
          </Field>
          <Field id={`${formId}-gender`} label="Gender" error={fieldErrors.gender}>
            <NativeSelect
              value={form.gender}
              onChange={(event) => setField('gender', event.target.value)}
              disabled={pending}
            >
              <option value="">Not recorded</option>
              <option value="FEMALE">Female</option>
              <option value="MALE">Male</option>
              <option value="OTHER">Other</option>
            </NativeSelect>
          </Field>
          <Field
            id={`${formId}-address`}
            label="Address"
            error={fieldErrors.address}
            className="sm:col-span-2"
          >
            <Textarea
              rows={2}
              value={form.address}
              onChange={(event) => setField('address', event.target.value)}
              disabled={pending}
              placeholder="e.g. Lakeside, Pokhara"
              maxLength={240}
              autoComplete="street-address"
            />
          </Field>
        </div>
      ) : null}

      {allergiesVisible && allergiesEditable ? (
        <Field
          id={`${formId}-allergies`}
          label="Allergy summary"
          error={fieldErrors.allergiesSummary}
          helper="Optional. Record known allergies or reactions. Leave empty when none are known."
        >
          <Textarea
            rows={2}
            value={form.allergiesSummary}
            onChange={(event) => setField('allergiesSummary', event.target.value)}
            disabled={pending}
            placeholder="e.g. Penicillin, dust"
            maxLength={500}
          />
        </Field>
      ) : (
        <p className="rounded-md border border-border bg-surface-muted px-3 py-2 text-body-sm text-text-muted">
          {isEdit
            ? 'Allergy information is not shown or edited on reception accounts. A doctor, nurse, or clinic admin can update it.'
            : 'Allergy notes are recorded by a doctor, nurse, or clinic admin. You can register the patient without them.'}
        </p>
      )}

      <DialogFooter>
        <Button variant="secondary" onClick={onClose} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" loading={pending}>
          {pending
            ? isEdit
              ? 'Saving…'
              : 'Registering…'
            : isEdit
              ? role === 'DOCTOR'
                ? 'Save allergy summary'
                : 'Save changes'
              : 'Register patient'}
        </Button>
      </DialogFooter>
    </form>
  );
}

/**
 * Create or edit a patient. The form mounts fresh each time the dialog opens,
 * so it always starts from the current record without effect-driven resets.
 */
export function PatientFormDialog({ open, onOpenChange, clinicId, role, patient, todayKey }) {
  const isEdit = Boolean(patient);
  return (
    <Dialog open={open} onOpenChange={(next) => (open ? onOpenChange(next) : null)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{isEdit ? 'Edit patient' : 'Register patient'}</DialogTitle>
          <DialogDescription>
            {isEdit
              ? patient
                ? `Update the record for ${patient.fullName} (${patient.patientCode}).`
                : ''
              : 'Register a patient once, then book appointments and check them in under the same record.'}
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <PatientForm
            key={patient?.id || 'new-patient'}
            clinicId={clinicId}
            role={role}
            patient={patient || null}
            todayKey={todayKey}
            onClose={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
