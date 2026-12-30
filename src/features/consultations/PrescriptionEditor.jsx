// unmistakable-disable-file UNM-29: Field renders the Label htmlFor and clones id onto each child input.
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card.jsx';
import { ErrorState } from '../../components/ui/ErrorState.jsx';
import { Field } from '../../components/ui/Field.jsx';
import { Input } from '../../components/ui/Input.jsx';
import { SkeletonText } from '../../components/ui/Skeleton.jsx';
import { Textarea } from '../../components/ui/Textarea.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import { actionErrorMessage, toFieldErrors } from '../../lib/form-errors.js';
import { fetchPrescription, savePrescription } from './consultations-api.js';

let rxRowSeq = 0;

function nextRowId() {
  rxRowSeq += 1;
  return `rx-row-${rxRowSeq}`;
}

function emptyItem() {
  return {
    id: nextRowId(),
    medicationName: '',
    dose: '',
    route: '',
    frequency: '',
    duration: '',
    instructions: '',
  };
}

function rowsFromPrescription(prescription) {
  if (!prescription?.items?.length) return [emptyItem()];
  return prescription.items.map((item) => ({
    id: nextRowId(),
    medicationName: item.medicationName || '',
    dose: item.dose || '',
    route: item.route || '',
    frequency: item.frequency || '',
    duration: item.duration || '',
    instructions: item.instructions || '',
  }));
}

function snapshotPrescription(notes, rows) {
  return JSON.stringify({
    notes: (notes || '').trim(),
    items: rows.map((row) => ({
      medicationName: row.medicationName.trim(),
      dose: row.dose.trim(),
      route: row.route.trim(),
      frequency: row.frequency.trim(),
      duration: row.duration.trim(),
      instructions: row.instructions.trim(),
    })),
  });
}

function PrescriptionForm({ clinicId, consultationId, prescription }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [notes, setNotes] = useState(prescription?.notes || '');
  const [rows, setRows] = useState(() => rowsFromPrescription(prescription));
  const [baseline, setBaseline] = useState(() => snapshotPrescription(prescription?.notes || '', rows));
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState(null);

  const dirty = snapshotPrescription(notes, rows) !== baseline;
  const queryKey = ['prescription', clinicId, consultationId];

  function clearError(key) {
    if (!fieldErrors[key]) return;
    setFieldErrors((current) => {
      const next = { ...current };
      delete next[key];
      return next;
    });
  }

  function updateRow(id, field, value) {
    setRows((current) => current.map((row) => (row.id === id ? { ...row, [field]: value } : row)));
    clearError(`items.${id}.${field}`);
  }

  function addRow() {
    if (rows.length >= 50) return;
    setRows((current) => [...current, emptyItem()]);
  }

  function removeRow(id) {
    setRows((current) => (current.length > 1 ? current.filter((row) => row.id !== id) : current));
  }

  const saveMutation = useMutation({
    mutationFn: (body) => savePrescription(consultationId, body),
    onSuccess: (data) => {
      queryClient.setQueryData(queryKey, { prescription: data?.prescription || null });
      queryClient.invalidateQueries({ queryKey: ['patient-timeline', clinicId] });
      toast({
        title: prescription ? 'Prescription amended' : 'Prescription saved',
        description: data?.prescription?.items?.length
          ? `${data.prescription.items.length} medication${data.prescription.items.length === 1 ? '' : 's'} saved.`
          : 'The prescription was saved.',
        tone: 'success',
      });
    },
    onError: (error) => {
      const serverErrors = toFieldErrors(error);
      const mapped = {};
      for (const [field, message] of Object.entries(serverErrors)) {
        const match = /^items\.(\d+)\.(.+)$/.exec(field);
        if (match) {
          const row = rows[Number(match[1])];
          if (row) mapped[`items.${row.id}.${match[2]}`] = message;
        } else {
          mapped[field] = message;
        }
      }
      setFieldErrors(mapped);
      setFormError(actionErrorMessage(error, 'The prescription could not be saved.'));
      if (error?.code === 'VERSION_CONFLICT') {
        queryClient.invalidateQueries({ queryKey });
      }
    },
  });

  function handleSubmit(event) {
    event.preventDefault();
    if (saveMutation.isPending) return;
    setFormError(null);
    const errors = {};
    for (const row of rows) {
      if (!row.medicationName.trim()) errors[`items.${row.id}.medicationName`] = 'Enter the medication name.';
      if (!row.dose.trim()) errors[`items.${row.id}.dose`] = 'Enter a dose.';
      if (!row.route.trim()) errors[`items.${row.id}.route`] = 'Enter a route.';
      if (!row.frequency.trim()) errors[`items.${row.id}.frequency`] = 'Enter a frequency.';
      if (!row.duration.trim()) errors[`items.${row.id}.duration`] = 'Enter a duration.';
      if (row.instructions.trim().length > 500) {
        errors[`items.${row.id}.instructions`] = 'Use at most 500 characters.';
      }
    }
    if (notes.trim().length > 2000) errors.notes = 'Use at most 2000 characters.';
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      setFormError('Check the highlighted prescription fields and try again.');
      return;
    }
    const body = {
      expectedVersion: prescription ? prescription.version : 0,
      notes: notes.trim() || null,
      items: rows.map((row) => ({
        medicationName: row.medicationName.trim(),
        dose: row.dose.trim(),
        route: row.route.trim(),
        frequency: row.frequency.trim(),
        duration: row.duration.trim(),
        instructions: row.instructions.trim() || null,
      })),
    };
    saveMutation.mutate(body, {
      onSuccess: (data) => {
        const saved = data?.prescription;
        setBaseline(snapshotPrescription(saved?.notes || '', rowsFromPrescription(saved)));
        // The parent keys this form by prescription version; update local state
        // immediately so the dirty flag clears before the remount lands.
        setNotes(saved?.notes || '');
        setRows(rowsFromPrescription(saved));
      },
    });
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={handleSubmit} noValidate>
      {formError ? (
        <div
          role="alert"
          className="rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong"
        >
          {formError}
          {fieldErrors.expectedVersion ? ` ${fieldErrors.expectedVersion}` : ''}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-body-sm text-text-muted">
          {prescription
            ? `Version ${prescription.version} saved. Amend medications and save to update.`
            : 'No prescription recorded yet. Add at least one medication to save.'}
        </p>
        <Button type="button" variant="secondary" size="sm" onClick={addRow} disabled={rows.length >= 50}>
          <Plus aria-hidden="true" className="size-4" />
          Add medication
        </Button>
      </div>

      <ol className="flex flex-col gap-4">
        {rows.map((row, index) => (
          <li key={row.id} className="rounded-md border border-border px-4 py-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-body-sm font-semibold text-text">Medication {index + 1}</p>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => removeRow(row.id)}
                disabled={rows.length <= 1 || saveMutation.isPending}
                aria-label={`Remove medication ${index + 1}`}
              >
                <Trash2 aria-hidden="true" className="size-4" />
                Remove
              </Button>
            </div>
            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              <Field
                id={`rx-${row.id}-name`}
                label={`Medication ${index + 1} name`}
                required
                error={fieldErrors[`items.${row.id}.medicationName`]}
                className="sm:col-span-2"
              >
                <Input
                  id={`rx-${row.id}-name`}
                  value={row.medicationName}
                  onChange={(event) => updateRow(row.id, 'medicationName', event.target.value)}
                  maxLength={160}
                  disabled={saveMutation.isPending}
                />
              </Field>
              <Field
                id={`rx-${row.id}-dose`}
                label={`Medication ${index + 1} dose`}
                required
                error={fieldErrors[`items.${row.id}.dose`]}
              >
                <Input
                  id={`rx-${row.id}-dose`}
                  value={row.dose}
                  onChange={(event) => updateRow(row.id, 'dose', event.target.value)}
                  maxLength={120}
                  placeholder="e.g. 500 mg"
                  disabled={saveMutation.isPending}
                />
              </Field>
              <Field
                id={`rx-${row.id}-route`}
                label={`Medication ${index + 1} route`}
                required
                error={fieldErrors[`items.${row.id}.route`]}
              >
                <Input
                  id={`rx-${row.id}-route`}
                  value={row.route}
                  onChange={(event) => updateRow(row.id, 'route', event.target.value)}
                  maxLength={80}
                  placeholder="e.g. Oral"
                  disabled={saveMutation.isPending}
                />
              </Field>
              <Field
                id={`rx-${row.id}-frequency`}
                label={`Medication ${index + 1} frequency`}
                required
                error={fieldErrors[`items.${row.id}.frequency`]}
              >
                <Input
                  id={`rx-${row.id}-frequency`}
                  value={row.frequency}
                  onChange={(event) => updateRow(row.id, 'frequency', event.target.value)}
                  maxLength={120}
                  placeholder="e.g. Twice daily"
                  disabled={saveMutation.isPending}
                />
              </Field>
              <Field
                id={`rx-${row.id}-duration`}
                label={`Medication ${index + 1} duration`}
                required
                error={fieldErrors[`items.${row.id}.duration`]}
              >
                <Input
                  id={`rx-${row.id}-duration`}
                  value={row.duration}
                  onChange={(event) => updateRow(row.id, 'duration', event.target.value)}
                  maxLength={120}
                  placeholder="e.g. 5 days"
                  disabled={saveMutation.isPending}
                />
              </Field>
              <Field
                id={`rx-${row.id}-instructions`}
                label={`Medication ${index + 1} instructions`}
                error={fieldErrors[`items.${row.id}.instructions`]}
                className="sm:col-span-2"
              >
                <Textarea
                  id={`rx-${row.id}-instructions`}
                  rows={2}
                  value={row.instructions}
                  onChange={(event) => updateRow(row.id, 'instructions', event.target.value)}
                  maxLength={500}
                  placeholder="Optional instructions for the patient"
                  disabled={saveMutation.isPending}
                />
              </Field>
            </div>
          </li>
        ))}
      </ol>

      <Field id="rx-notes" label="Prescription notes" error={fieldErrors.notes}>
        <Textarea
          id="rx-notes"
          rows={2}
          value={notes}
          onChange={(event) => {
            setNotes(event.target.value);
            clearError('notes');
          }}
          maxLength={2000}
          disabled={saveMutation.isPending}
        />
      </Field>

      <div className="flex flex-wrap items-center justify-end gap-3">
        {dirty ? <span className="text-label text-text-muted">Unsaved prescription changes</span> : null}
        <Button type="submit" loading={saveMutation.isPending} disabled={!dirty}>
          {prescription ? 'Save prescription' : 'Save prescription'}
        </Button>
      </div>
    </form>
  );
}

export function PrescriptionEditor({ clinicId, consultationId }) {
  const queryKey = ['prescription', clinicId, consultationId];
  const query = useQuery({
    queryKey,
    queryFn: () => fetchPrescription(consultationId),
  });

  const prescription = query.data?.prescription || null;
  const formKey = `${consultationId}:${prescription?.version ?? 0}`;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Prescription</CardTitle>
      </CardHeader>
      <CardContent>
        {query.isPending ? (
          <div role="status" aria-live="polite" className="flex flex-col gap-3">
            <span className="sr-only">Loading prescription</span>
            <SkeletonText lines={4} />
          </div>
        ) : query.isError ? (
          <ErrorState
            title="Could not load the prescription"
            description={actionErrorMessage(query.error, 'The prescription could not be loaded.')}
            requestId={query.error?.requestId}
            onRetry={() => query.refetch()}
            retrying={query.isFetching}
          />
        ) : (
          <PrescriptionForm key={formKey} clinicId={clinicId} consultationId={consultationId} prescription={prescription} />
        )}
      </CardContent>
    </Card>
  );
}
