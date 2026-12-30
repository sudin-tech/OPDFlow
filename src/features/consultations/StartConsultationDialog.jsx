// unmistakable-disable-file UNM-29: Field renders the Label htmlFor and clones id onto each child input.
import { useDeferredValue, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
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
import { Textarea } from '../../components/ui/Textarea.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import { actionErrorMessage, toFieldErrors } from '../../lib/form-errors.js';
import { fetchPatients } from '../patients/patients-api.js';
import { genderLabel } from '../patients/patient-utils.js';
import { createConsultation } from './consultations-api.js';

function StartConsultationForm({ clinicId, onClose, onStarted }) {
  const { toast } = useToast();
  const [search, setSearch] = useState('');
  const [selectedPatient, setSelectedPatient] = useState(null);
  const [chiefComplaint, setChiefComplaint] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const deferredSearch = useDeferredValue(search.trim());

  const patientSearchQuery = useQuery({
    queryKey: ['patients', clinicId, 'consultation-search', deferredSearch],
    queryFn: () => fetchPatients({ query: deferredSearch, limit: 8 }),
    enabled: !selectedPatient,
  });
  const patients = patientSearchQuery.data?.patients || [];

  const mutation = useMutation({
    mutationFn: (body) => createConsultation(body),
    onSuccess: (data) => {
      const consultation = data?.consultation;
      toast({
        title: 'Consultation started',
        description: consultation?.patient?.fullName
          ? `Consultation for ${consultation.patient.fullName} is in progress.`
          : 'The consultation is in progress.',
        tone: 'success',
      });
      onStarted(consultation);
    },
    onError: (error) => {
      setFieldErrors(toFieldErrors(error));
      setFormError(actionErrorMessage(error, 'The consultation could not be started.'));
    },
  });

  function handleSubmit(event) {
    event.preventDefault();
    if (mutation.isPending) return;
    setFormError(null);
    setFieldErrors({});
    if (!selectedPatient) {
      setFieldErrors({ patientId: 'Choose a patient to start the consultation.' });
      setFormError('Choose a patient from the search results.');
      return;
    }
    const complaint = chiefComplaint.trim();
    const body = { patientId: selectedPatient.id };
    if (complaint) body.chiefComplaint = complaint;
    mutation.mutate(body);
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

      {selectedPatient ? (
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
            id="consultation-patient-search"
            label="Find patient"
            required
            error={fieldErrors.patientId || fieldErrors.patient}
            helper="Search by name, phone number, or patient code. Showing up to 8 matches."
          >
            <Input
              id="consultation-patient-search"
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
                No patients match this search. Register the patient first from the Patients directory.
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
                        onClick={() => setSelectedPatient(patient)}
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
      )}

      <Field
        id="consultation-chief-complaint"
        label="Chief complaint"
        error={fieldErrors.chiefComplaint}
        helper="Optional at start; you can add or edit it in the consultation workspace."
      >
        <Textarea
          id="consultation-chief-complaint"
          rows={3}
          value={chiefComplaint}
          onChange={(event) => setChiefComplaint(event.target.value)}
          maxLength={2000}
          disabled={mutation.isPending || !selectedPatient}
          placeholder="Short reason for today's visit"
        />
      </Field>

      <DialogFooter>
        <Button type="button" variant="secondary" onClick={onClose} disabled={mutation.isPending}>
          Cancel
        </Button>
        <Button type="submit" loading={mutation.isPending} disabled={!selectedPatient}>
          Start consultation
        </Button>
      </DialogFooter>
    </form>
  );
}

export function StartConsultationDialog({ open, onOpenChange, clinicId, onStarted }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Start consultation</DialogTitle>
          <DialogDescription>
            Choose an existing patient to begin a new consultation without a queue or appointment.
          </DialogDescription>
        </DialogHeader>
        <StartConsultationForm
          clinicId={clinicId}
          onClose={() => onOpenChange(false)}
          onStarted={(consultation) => {
            onOpenChange(false);
            onStarted(consultation);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
