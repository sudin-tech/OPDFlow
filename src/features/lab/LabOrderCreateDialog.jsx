// unmistakable-disable-file UNM-29: Field renders the Label htmlFor and clones id onto each child control.
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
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
import { actionErrorMessage, toFieldErrors } from '../../lib/form-errors.js';
import { fetchPatients } from '../patients/patients-api.js';
import { labPriorityLabel } from '../patients/patient-utils.js';
import { createLabOrder, fetchLabTests } from './lab-api.js';
import { LAB_PRIORITY_OPTIONS } from './lab-utils.js';

let customRowSeq = 0;
function newCustomRow() {
  customRowSeq += 1;
  return { id: `custom-${customRowSeq}`, testName: '' };
}

function CreateOrderForm({ clinicId, onCreated, onClose }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [patientId, setPatientId] = useState('');
  const [priority, setPriority] = useState('NORMAL');
  const [notes, setNotes] = useState('');
  const [selectedIds, setSelectedIds] = useState([]);
  const [customRows, setCustomRows] = useState([]);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState(null);

  const testsQuery = useQuery({
    queryKey: ['lab-tests', clinicId, 'active'],
    queryFn: () => fetchLabTests(),
  });

  const patientsQuery = useQuery({
    queryKey: ['lab-order-patients', clinicId],
    queryFn: () => fetchPatients({ limit: 50 }),
  });

  const tests = (testsQuery.data?.tests || []).filter((test) => test.isActive);
  const patients = patientsQuery.data?.patients || [];

  function clearError(name) {
    setFieldErrors((current) => {
      if (!current[name]) return current;
      const next = { ...current };
      delete next[name];
      return next;
    });
  }

  function toggleTest(id) {
    setSelectedIds((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id],
    );
    clearError('items');
  }

  function updateCustomRow(id, value) {
    setCustomRows((current) => current.map((row) => (row.id === id ? { ...row, testName: value } : row)));
    clearError(`custom.${id}`);
    clearError('items');
  }

  function addCustomRow() {
    if (selectedIds.length + customRows.length >= 30) return;
    setCustomRows((current) => [...current, newCustomRow()]);
  }

  function removeCustomRow(id) {
    setCustomRows((current) => current.filter((row) => row.id !== id));
    clearError(`custom.${id}`);
  }

  const mutation = useMutation({
    mutationFn: (body) => createLabOrder(body),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['lab-orders', clinicId] });
      queryClient.invalidateQueries({ queryKey: ['patient-timeline', clinicId] });
      toast({
        title: 'Lab order created',
        description: data?.labOrder?.items?.length
          ? `${data.labOrder.items.length} test${data.labOrder.items.length === 1 ? '' : 's'} ordered (${labPriorityLabel(data.labOrder.priority)} priority).`
          : 'The lab order was created.',
        tone: 'success',
      });
      onCreated?.(data?.labOrder);
      onClose();
    },
    onError: (error) => {
      const serverErrors = toFieldErrors(error);
      const mapped = {};
      for (const [field, message] of Object.entries(serverErrors)) {
        if (field === 'patientId' || field === 'priority' || field === 'notes' || field === 'items') {
          mapped[field] = message;
        }
      }
      setFieldErrors(mapped);
      setFormError(actionErrorMessage(error, 'The lab order could not be created.'));
    },
  });

  function handleSubmit(event) {
    event.preventDefault();
    if (mutation.isPending) return;
    setFormError(null);
    const errors = {};
    if (!patientId) errors.patientId = 'Choose a patient.';

    const items = [];
    for (const id of selectedIds) {
      if (tests.some((test) => test.id === id)) items.push({ labTestId: id });
    }
    customRows.forEach((row) => {
      const name = row.testName.trim();
      if (!name) {
        errors[`custom.${row.id}`] = 'Enter a test name or remove this row.';
        return;
      }
      if (name.length > 160) {
        errors[`custom.${row.id}`] = 'Use at most 160 characters.';
        return;
      }
      items.push({ testName: name });
    });
    if (items.length === 0) errors.items = 'Add at least one lab test.';
    if (items.length > 30) errors.items = 'Add at most 30 lab tests.';
    if (notes.trim().length > 1000) errors.notes = 'Use at most 1000 characters.';

    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      setFormError('Check the highlighted lab order fields and try again.');
      return;
    }

    mutation.mutate({
      patientId,
      priority,
      notes: notes.trim() || null,
      items,
    });
  }

  const busy = mutation.isPending;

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

      {patientsQuery.isPending ? (
        <div role="status" aria-live="polite">
          <span className="sr-only">Loading patients</span>
          <SkeletonText lines={2} />
        </div>
      ) : patientsQuery.isError ? (
        <p role="alert" className="text-body-sm text-danger-strong">
          {actionErrorMessage(patientsQuery.error, 'Patients could not be loaded.')}
        </p>
      ) : (
        <Field id="lab-order-patient" label="Patient" required error={fieldErrors.patientId}>
          <NativeSelect
            value={patientId}
            onChange={(event) => {
              setPatientId(event.target.value);
              clearError('patientId');
            }}
            disabled={busy}
          >
            <option value="">Select a patient</option>
            {patients.map((patient) => (
              <option key={patient.id} value={patient.id}>
                {patient.fullName} ({patient.patientCode})
              </option>
            ))}
          </NativeSelect>
        </Field>
      )}
      {patientsQuery.isSuccess && patients.length === 0 ? (
        <p className="text-label text-text-muted">
          No patients are available to order labs for. Patients appear here after an appointment, consultation, or
          queue visit linked to you.
        </p>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="lab-order-priority" label="Priority" error={fieldErrors.priority}>
          <NativeSelect
            value={priority}
            onChange={(event) => setPriority(event.target.value)}
            disabled={busy}
          >
            {LAB_PRIORITY_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {labPriorityLabel(option)}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field id="lab-order-notes" label="Notes" error={fieldErrors.notes}>
          <Textarea
            rows={2}
            value={notes}
            onChange={(event) => {
              setNotes(event.target.value);
              clearError('notes');
            }}
            maxLength={1000}
            placeholder="Optional instructions for the lab"
            disabled={busy}
          />
        </Field>
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="text-label font-semibold text-text">Catalog tests</legend>
        {fieldErrors.items ? (
          <p role="alert" className="text-body-sm text-danger-strong">
            {fieldErrors.items}
          </p>
        ) : null}
        {testsQuery.isPending ? (
          <div role="status" aria-live="polite">
            <span className="sr-only">Loading lab catalog</span>
            <SkeletonText lines={2} />
          </div>
        ) : testsQuery.isError ? (
          <p role="alert" className="text-body-sm text-danger-strong">
            {actionErrorMessage(testsQuery.error, 'The lab catalog could not be loaded.')}
          </p>
        ) : tests.length === 0 ? (
          <p className="text-body-sm text-text-muted">
            No active catalog tests yet. Add custom tests below or ask a lab technician to build the catalog.
          </p>
        ) : (
          <ul className="grid max-h-48 gap-1 overflow-y-auto rounded-md border border-border p-2 sm:grid-cols-2">
            {tests.map((test) => (
              <li key={test.id}>
                <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-sm px-2 py-1 text-body-sm text-text hover:bg-surface-muted md:min-h-9">
                  <input
                    type="checkbox"
                    className="size-4 accent-brand-700"
                    checked={selectedIds.includes(test.id)}
                    onChange={() => toggleTest(test.id)}
                    disabled={busy}
                  />
                  <span className="min-w-0 break-words">
                    {test.name} <span className="text-text-muted">({test.code})</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </fieldset>

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-label font-semibold text-text">Custom tests</h3>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={addCustomRow}
            disabled={busy || selectedIds.length + customRows.length >= 30}
          >
            <Plus aria-hidden="true" className="size-4" />
            Add custom test
          </Button>
        </div>
        {customRows.length === 0 ? (
          <p className="text-body-sm text-text-muted">No custom tests added.</p>
        ) : (
          customRows.map((row, index) => (
            <div key={row.id} className="flex flex-wrap items-end gap-2">
              <Field
                id={`lab-custom-test-${row.id}`}
                label={`Custom test ${index + 1}`}
                error={fieldErrors[`custom.${row.id}`]}
                className="min-w-0 flex-1"
              >
                <Input
                  value={row.testName}
                  onChange={(event) => updateCustomRow(row.id, event.target.value)}
                  maxLength={160}
                  placeholder="e.g. Vitamin D level"
                  disabled={busy}
                />
              </Field>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => removeCustomRow(row.id)}
                disabled={busy}
                aria-label={`Remove custom test ${index + 1}`}
                className="mb-0.5"
              >
                <Trash2 aria-hidden="true" className="size-4" />
              </Button>
            </div>
          ))
        )}
      </div>

      <DialogFooter>
        <Button variant="secondary" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" loading={busy}>
          Create lab order
        </Button>
      </DialogFooter>
    </form>
  );
}

export function LabOrderCreateDialog({ open, onOpenChange, clinicId, onCreated }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>New lab order</DialogTitle>
          <DialogDescription>
            Order catalog or custom tests for a patient. The lab collects the sample and records results against this
            order.
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <CreateOrderForm
            key={clinicId}
            clinicId={clinicId}
            onCreated={onCreated}
            onClose={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
