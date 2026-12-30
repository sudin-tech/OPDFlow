// unmistakable-disable-file UNM-29: Field renders the Label htmlFor and clones id onto each child input.
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { Badge } from '../../components/ui/Badge.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card.jsx';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/Dialog.jsx';
import { EmptyState } from '../../components/ui/EmptyState.jsx';
import { ErrorState } from '../../components/ui/ErrorState.jsx';
import { Field } from '../../components/ui/Field.jsx';
import { Input } from '../../components/ui/Input.jsx';
import { NativeSelect } from '../../components/ui/NativeSelect.jsx';
import { SkeletonText } from '../../components/ui/Skeleton.jsx';
import { Textarea } from '../../components/ui/Textarea.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import { actionErrorMessage, toFieldErrors } from '../../lib/form-errors.js';
import { formatClinicDateTime } from '../../lib/format.js';
import { fetchPatientTimeline } from '../patients/patients-api.js';
import { cancelLabOrder, createLabOrder } from './consultations-api.js';
import {
  LAB_PRIORITY_OPTIONS,
  labOrderStatusLabel,
  labOrderStatusTone,
  labPriorityLabel,
  labPriorityTone,
} from './consultation-utils.js';

let testRowSeq = 0;

function newTestRow() {
  testRowSeq += 1;
  return { id: `lab-test-${testRowSeq}`, testName: '' };
}

function LabOrderForm({ consultationId, clinicId, onCreated }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [rows, setRows] = useState(() => [newTestRow()]);
  const [priority, setPriority] = useState('NORMAL');
  const [notes, setNotes] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState(null);

  function clearError(key) {
    if (!fieldErrors[key]) return;
    setFieldErrors((current) => {
      const next = { ...current };
      delete next[key];
      return next;
    });
  }

  function updateRow(id, value) {
    setRows((current) => current.map((row) => (row.id === id ? { ...row, testName: value } : row)));
    clearError(`items.${id}.testName`);
  }

  function addRow() {
    if (rows.length >= 30) return;
    setRows((current) => [...current, newTestRow()]);
  }

  function removeRow(id) {
    setRows((current) => (current.length > 1 ? current.filter((row) => row.id !== id) : current));
  }

  const mutation = useMutation({
    mutationFn: (body) => createLabOrder(consultationId, body),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['patient-timeline', clinicId] });
      queryClient.invalidateQueries({ queryKey: ['consultation', clinicId, consultationId] });
      queryClient.invalidateQueries({ queryKey: ['consultations', clinicId] });
      toast({
        title: 'Lab order created',
        description: data?.labOrder?.items?.length
          ? `${data.labOrder.items.length} test${data.labOrder.items.length === 1 ? '' : 's'} ordered (${labPriorityLabel(data.labOrder.priority)} priority).`
          : 'The lab order was created.',
        tone: 'success',
      });
      setRows([newTestRow()]);
      setPriority('NORMAL');
      setNotes('');
      setFieldErrors({});
      setFormError(null);
      onCreated?.(data?.labOrder);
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
      setFormError(actionErrorMessage(error, 'The lab order could not be created.'));
    },
  });

  function handleSubmit(event) {
    event.preventDefault();
    if (mutation.isPending) return;
    setFormError(null);
    const errors = {};
    const items = [];
    rows.forEach((row) => {
      const name = row.testName.trim();
      if (!name) {
        errors[`items.${row.id}.testName`] = 'Enter a test name.';
        return;
      }
      if (name.length > 160) {
        errors[`items.${row.id}.testName`] = 'Use at most 160 characters.';
        return;
      }
      items.push({ testName: name });
    });
    if (rows.length > 30) errors.items = 'Add at most 30 lab tests.';
    if (notes.trim().length > 1000) errors.notes = 'Use at most 1000 characters.';
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      setFormError('Check the highlighted lab order fields and try again.');
      return;
    }
    mutation.mutate({
      priority,
      notes: notes.trim() || null,
      items,
    });
  }

  return (
    <form className="flex flex-col gap-4 rounded-md border border-border px-4 py-4" onSubmit={handleSubmit} noValidate>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-body font-semibold text-text">New lab order</h3>
        <Button type="button" variant="secondary" size="sm" onClick={addRow} disabled={rows.length >= 30}>
          <Plus aria-hidden="true" className="size-4" />
          Add test
        </Button>
      </div>

      {formError ? (
        <div
          role="alert"
          className="rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong"
        >
          {formError}
        </div>
      ) : null}

      <div className="flex flex-col gap-3">
        {rows.map((row, index) => (
          <div key={row.id} className="flex flex-wrap items-end gap-2">
            <Field
              id={`lab-test-${row.id}`}
              label={`Lab test ${index + 1}`}
              required
              error={fieldErrors[`items.${row.id}.testName`]}
              className="min-w-0 flex-1"
            >
              <Input
                id={`lab-test-${row.id}`}
                value={row.testName}
                onChange={(event) => updateRow(row.id, event.target.value)}
                maxLength={160}
                placeholder="e.g. Complete blood count"
                disabled={mutation.isPending}
              />
            </Field>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => removeRow(row.id)}
              disabled={rows.length <= 1 || mutation.isPending}
              aria-label={`Remove lab test ${index + 1}`}
              className="mb-0.5"
            >
              <Trash2 aria-hidden="true" className="size-4" />
            </Button>
          </div>
        ))}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="lab-order-priority" label="Priority" error={fieldErrors.priority}>
          <NativeSelect
            id="lab-order-priority"
            value={priority}
            onChange={(event) => setPriority(event.target.value)}
            disabled={mutation.isPending}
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
            id="lab-order-notes"
            rows={2}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            maxLength={1000}
            placeholder="Optional instructions for the lab"
            disabled={mutation.isPending}
          />
        </Field>
      </div>

      <div className="flex justify-end">
        <Button type="submit" loading={mutation.isPending}>
          Create lab order
        </Button>
      </div>
    </form>
  );
}

function CancelOrderDialog({ open, onOpenChange, onConfirm, pending }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Cancel lab order</DialogTitle>
          <DialogDescription>
            Cancel this ordered lab request? Only newly ordered requests can be cancelled; this marks the order and
            all its tests as cancelled.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={pending}>
            Keep order
          </Button>
          <Button variant="danger" onClick={() => onConfirm?.()} loading={pending}>
            Cancel lab order
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function LabOrdersPanel({ clinicId, consultationId, patientId, canCreate, timeZone }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [cancelTarget, setCancelTarget] = useState(null);

  const timelineQuery = useQuery({
    queryKey: ['patient-timeline', clinicId, patientId],
    queryFn: () => fetchPatientTimeline(patientId),
  });

  const orders = (timelineQuery.data?.timeline?.labOrders || []).filter(
    (order) => order.consultationId === consultationId,
  );

  const cancelMutation = useMutation({
    mutationFn: (order) => cancelLabOrder(consultationId, order.id, { expectedVersion: order.version }),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['patient-timeline', clinicId] });
      queryClient.invalidateQueries({ queryKey: ['consultation', clinicId, consultationId] });
      queryClient.invalidateQueries({ queryKey: ['consultations', clinicId] });
      setCancelTarget(null);
      toast({
        title: 'Lab order cancelled',
        description: data?.labOrder?.items?.length
          ? `${data.labOrder.items.length} test${data.labOrder.items.length === 1 ? '' : 's'} cancelled.`
          : 'The lab order was cancelled.',
        tone: 'success',
      });
    },
    onError: (error) => {
      if (
        error?.code === 'VERSION_CONFLICT' ||
        error?.code === 'INVALID_STATUS_TRANSITION' ||
        error?.status === 404
      ) {
        queryClient.invalidateQueries({ queryKey: ['patient-timeline', clinicId] });
      }
      toast({
        title: 'Lab order could not be cancelled',
        description: actionErrorMessage(error, 'The lab order could not be cancelled. Refresh and try again.'),
        tone: 'danger',
      });
    },
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Lab orders</CardTitle>
        <span className="tabular text-label text-text-muted">{orders.length} on this consultation</span>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {canCreate ? (
          <LabOrderForm consultationId={consultationId} clinicId={clinicId} />
        ) : null}

        {timelineQuery.isPending ? (
          <div role="status" aria-live="polite" className="flex flex-col gap-3">
            <span className="sr-only">Loading lab orders</span>
            <SkeletonText lines={3} />
          </div>
        ) : timelineQuery.isError ? (
          <ErrorState
            title="Could not load lab orders"
            description={actionErrorMessage(timelineQuery.error, 'Lab orders could not be loaded.')}
            requestId={timelineQuery.error?.requestId}
            onRetry={() => timelineQuery.refetch()}
            retrying={timelineQuery.isFetching}
          />
        ) : orders.length === 0 ? (
          <EmptyState
            variant="plain"
            title="No lab orders on this consultation"
            description={
              canCreate
                ? 'Add tests above to request laboratory work for this visit.'
                : 'Lab requests added by the doctor appear here as they move through the lab.'
            }
          />
        ) : (
          <ul className="flex flex-col gap-3">
            {orders.map((order) => (
              <li key={order.id} className="rounded-md border border-border px-4 py-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="tabular text-body-sm font-semibold text-text">
                      Ordered {formatClinicDateTime(new Date(order.orderedAt), timeZone)}
                    </p>
                    <p className="mt-0.5 text-label text-text-muted">
                      {order.completedAt
                        ? `Completed ${formatClinicDateTime(new Date(order.completedAt), timeZone)}`
                        : 'Awaiting lab processing'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={labPriorityTone(order.priority)}>{labPriorityLabel(order.priority)} priority</Badge>
                    <Badge tone={labOrderStatusTone(order.status)}>{labOrderStatusLabel(order.status)}</Badge>
                  </div>
                </div>
                <ul className="mt-3 divide-y divide-border border-t border-border">
                  {order.items?.map((item) => (
                    <li key={item.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
                      <div className="min-w-0">
                        <p className="text-body-sm font-medium text-text">{item.testName}</p>
                        {item.resultSummary || item.resultValue || item.resultUnit ? (
                          <p className="tabular mt-0.5 break-words text-label text-text-muted">
                            {[
                              item.resultValue
                                ? `${item.resultValue}${item.resultUnit ? ` ${item.resultUnit}` : ''}`
                                : null,
                              item.resultSummary,
                            ]
                              .filter(Boolean)
                              .join(' | ')}
                          </p>
                        ) : (
                          <p className="mt-0.5 text-label text-text-muted">No result recorded yet.</p>
                        )}
                      </div>
                      <Badge
                        tone={
                          item.status === 'CANCELLED'
                            ? 'neutral'
                            : item.status === 'COMPLETED'
                              ? 'success'
                              : 'warning'
                        }
                      >
                        {item.status === 'CANCELLED'
                          ? 'Cancelled'
                          : item.status === 'COMPLETED'
                            ? 'Completed'
                            : 'Pending'}
                      </Badge>
                    </li>
                  ))}
                </ul>
                {canCreate && order.status === 'ORDERED' ? (
                  <div className="mt-3 flex justify-end border-t border-border pt-3">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setCancelTarget(order)}
                    >
                      Cancel order
                    </Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </CardContent>

      <CancelOrderDialog
        open={Boolean(cancelTarget)}
        onOpenChange={(open) => {
          if (!open && !cancelMutation.isPending) setCancelTarget(null);
        }}
        onConfirm={() => {
          if (cancelTarget) cancelMutation.mutate(cancelTarget);
        }}
        pending={cancelMutation.isPending}
      />
    </Card>
  );
}
