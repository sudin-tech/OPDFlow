// unmistakable-disable-file UNM-29: Field renders the Label htmlFor and clones id onto each child control.
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Upload } from 'lucide-react';
import { Badge } from '../../components/ui/Badge.jsx';
import { Button } from '../../components/ui/Button.jsx';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/Dialog.jsx';
import { ErrorState } from '../../components/ui/ErrorState.jsx';
import { Field } from '../../components/ui/Field.jsx';
import { Input } from '../../components/ui/Input.jsx';
import { NativeSelect } from '../../components/ui/NativeSelect.jsx';
import { SkeletonText } from '../../components/ui/Skeleton.jsx';
import { Textarea } from '../../components/ui/Textarea.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import { actionErrorMessage, toFieldErrors } from '../../lib/form-errors.js';
import { formatClinicDateTime } from '../../lib/format.js';
import { canChangeLabStatus, canRecordLabResults } from '../../lib/roles.js';
import { realtimePollingInterval } from '../../lib/use-realtime-channel.js';
import { DocumentUploadDialog } from '../documents/DocumentUploadDialog.jsx';
import { fetchDocuments } from '../documents/documents-api.js';
import { documentKindLabel, labOrderStatusLabel, labPriorityLabel } from '../patients/patient-utils.js';
import { fetchLabOrder, saveLabResult, updateLabOrderStatus } from './lab-api.js';
import {
  LAB_STATUS_TONES,
  allLabItemsCompleted,
  canCancelLabOrder,
  labItemStatusTone,
  labPriorityTone,
  nextLabStatus,
  nextLabStatusActionLabel,
  pendingLabItems,
} from './lab-utils.js';

const LAB_DETAIL_POLL_MS = 15_000;

function ResultForm({
  order,
  item,
  clinicId,
  timeZone,
  reports,
  reportsLoading,
  reportsError,
  onUploadReport,
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [value, setValue] = useState('');
  const [unit, setUnit] = useState('');
  const [summary, setSummary] = useState('');
  const [reportId, setReportId] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState(null);

  const mutation = useMutation({
    mutationFn: (body) => saveLabResult(order.id, item.id, body),
    onSuccess: (data) => {
      if (data?.labOrder) {
        queryClient.setQueryData(['lab-order', clinicId, order.id], data);
      }
      queryClient.invalidateQueries({ queryKey: ['lab-orders', clinicId] });
      queryClient.invalidateQueries({ queryKey: ['lab-order', clinicId, order.id] });
      queryClient.invalidateQueries({ queryKey: ['patient-timeline', clinicId] });
      toast({
        title: 'Lab result saved',
        description: `${item.testName} is marked completed.`,
        tone: 'success',
      });
    },
    onError: (error) => {
      setFieldErrors(toFieldErrors(error));
      setFormError(actionErrorMessage(error, 'The result could not be saved. Try again.'));
      if (error?.code === 'LAB_ITEM_ALREADY_COMPLETED' || error?.code === 'VERSION_CONFLICT') {
        queryClient.invalidateQueries({ queryKey: ['lab-order', clinicId, order.id] });
      }
    },
  });

  function handleSubmit(event) {
    event.preventDefault();
    if (mutation.isPending) return;
    setFormError(null);
    const trimmedValue = value.trim();
    const trimmedUnit = unit.trim();
    const trimmedSummary = summary.trim();
    const errors = {};
    if (!trimmedValue && !trimmedUnit && !trimmedSummary) {
      errors.resultValue = 'Enter a result value or summary.';
    }
    if (trimmedValue.length > 200) errors.resultValue = 'Use at most 200 characters.';
    if (trimmedUnit.length > 60) errors.resultUnit = 'Use at most 60 characters.';
    if (trimmedSummary.length > 1000) errors.resultSummary = 'Use at most 1000 characters.';
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      setFormError('Enter at least one result field.');
      return;
    }
    mutation.mutate({
      ...(trimmedValue ? { resultValue: trimmedValue } : {}),
      ...(trimmedUnit ? { resultUnit: trimmedUnit } : {}),
      ...(trimmedSummary ? { resultSummary: trimmedSummary } : {}),
      ...(reportId ? { reportDocumentId: reportId } : {}),
    });
  }

  const reportsList = reports || [];
  const busy = mutation.isPending;

  return (
    <form
      className="mt-2 flex flex-col gap-3 rounded-md border border-border bg-surface-muted/40 p-3"
      onSubmit={handleSubmit}
      noValidate
      aria-label={`Result for ${item.testName}`}
    >
      {formError ? (
        <div
          role="alert"
          className="rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong"
        >
          {formError}
        </div>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id={`result-value-${item.id}`} label="Value" error={fieldErrors.resultValue}>
          <Input
            value={value}
            onChange={(event) => setValue(event.target.value)}
            maxLength={200}
            placeholder="e.g. 13.6"
            disabled={busy}
          />
        </Field>
        <Field id={`result-unit-${item.id}`} label="Unit" error={fieldErrors.resultUnit}>
          <Input
            value={unit}
            onChange={(event) => setUnit(event.target.value)}
            maxLength={60}
            placeholder="e.g. g/dL"
            disabled={busy}
          />
        </Field>
      </div>
      <Field id={`result-summary-${item.id}`} label="Summary" error={fieldErrors.resultSummary}>
        <Textarea
          rows={2}
          value={summary}
          onChange={(event) => setSummary(event.target.value)}
          maxLength={1000}
          placeholder="Optional narrative result or reference note"
          disabled={busy}
        />
      </Field>
      <Field
        id={`result-report-${item.id}`}
        label="Report document"
        helper={
          reportsLoading
            ? 'Loading ready lab reports'
            : 'Optional. Only ready lab reports for this patient can be attached.'
        }
        error={fieldErrors.reportDocumentId}
      >
        <NativeSelect value={reportId} onChange={(event) => setReportId(event.target.value)} disabled={busy}>
          <option value="">No report attached</option>
          {reportsList.map((report) => (
            <option key={report.id} value={report.id}>
              {report.title || documentKindLabel(report.kind)} (
              {formatClinicDateTime(new Date(report.createdAt), timeZone)})
            </option>
          ))}
        </NativeSelect>
      </Field>
      {reportsError ? (
        <p role="alert" className="text-label text-danger-strong">
          {actionErrorMessage(reportsError, 'Ready lab reports could not be loaded.')}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button type="button" variant="secondary" size="sm" onClick={onUploadReport} disabled={busy}>
          <Upload aria-hidden="true" className="size-4" />
          Upload report
        </Button>
        <Button type="submit" size="sm" loading={busy}>
          Save result
        </Button>
      </div>
    </form>
  );
}

function OrderDetailBody({ order, clinicId, role, timeZone, realtimeStatus, onClose }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [cancelOpen, setCancelOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);

  const canRecord = canRecordLabResults(role);
  const canStatus = canChangeLabStatus(role);
  const reportsQuery = useQuery({
    queryKey: ['documents', clinicId, 'lab-reports', order.patientId],
    queryFn: () => fetchDocuments({ patientId: order.patientId, kind: 'LAB_REPORT', status: 'READY', limit: 100 }),
    enabled: canRecord && order.status === 'PROCESSING',
    refetchInterval: realtimePollingInterval(realtimeStatus, LAB_DETAIL_POLL_MS),
    refetchIntervalInBackground: false,
  });

  const statusMutation = useMutation({
    mutationFn: (nextStatus) =>
      updateLabOrderStatus(order.id, { status: nextStatus, expectedVersion: order.version }),
    onSuccess: (data, nextStatus) => {
      if (data?.labOrder) {
        queryClient.setQueryData(['lab-order', clinicId, order.id], data);
      }
      queryClient.invalidateQueries({ queryKey: ['lab-orders', clinicId] });
      queryClient.invalidateQueries({ queryKey: ['lab-order', clinicId, order.id] });
      queryClient.invalidateQueries({ queryKey: ['patient-timeline', clinicId] });
      setCancelOpen(false);
      toast({
        title: 'Lab order updated',
        description: `Status is now ${labOrderStatusLabel(nextStatus)}.`,
        tone: 'success',
      });
    },
    onError: (error) => {
      setCancelOpen(false);
      queryClient.invalidateQueries({ queryKey: ['lab-order', clinicId, order.id] });
      queryClient.invalidateQueries({ queryKey: ['lab-orders', clinicId] });
      toast({
        title: 'Lab order could not be updated',
        description: actionErrorMessage(error, 'The status change could not be saved. Refresh and try again.'),
        tone: 'danger',
      });
    },
  });

  const nextStatus = nextLabStatus(order.status);
  const nextLabel = nextLabStatusActionLabel(order.status);
  const pending = pendingLabItems(order);
  const resultReadyBlocked = nextStatus === 'RESULT_READY' && !allLabItemsCompleted(order);
  const canAdvance = canStatus && Boolean(nextStatus) && !resultReadyBlocked;
  const canCancel = canStatus && canCancelLabOrder(order);
  const busy = statusMutation.isPending;

  return (
    <div className="mt-4 flex flex-col gap-4">
      <dl className="grid gap-x-6 gap-y-3 rounded-md border border-border p-4 sm:grid-cols-2">
        <div>
          <dt className="text-label font-semibold text-text-muted">Patient</dt>
          <dd className="mt-0.5 text-body-sm text-text">
            {order.patient?.fullName || 'Patient not recorded'}
            {order.patient?.patientCode ? (
              <span className="tabular block text-label text-text-muted">{order.patient.patientCode}</span>
            ) : null}
          </dd>
        </div>
        <div>
          <dt className="text-label font-semibold text-text-muted">Status</dt>
          <dd className="mt-0.5 flex flex-wrap items-center gap-2">
            <Badge tone={LAB_STATUS_TONES[order.status] || 'neutral'}>{labOrderStatusLabel(order.status)}</Badge>
            <Badge tone={labPriorityTone(order.priority)}>{labPriorityLabel(order.priority)} priority</Badge>
          </dd>
        </div>
        <div>
          <dt className="text-label font-semibold text-text-muted">Ordered</dt>
          <dd className="tabular mt-0.5 text-body-sm text-text">
            {formatClinicDateTime(new Date(order.orderedAt), timeZone)}
          </dd>
        </div>
        <div>
          <dt className="text-label font-semibold text-text-muted">Completed</dt>
          <dd className="tabular mt-0.5 text-body-sm text-text">
            {order.completedAt ? formatClinicDateTime(new Date(order.completedAt), timeZone) : 'Not completed'}
          </dd>
        </div>
        {order.notes ? (
          <div className="sm:col-span-2">
            <dt className="text-label font-semibold text-text-muted">Notes</dt>
            <dd className="mt-0.5 whitespace-pre-wrap break-words text-body-sm text-text">{order.notes}</dd>
          </div>
        ) : null}
      </dl>

      <section aria-label="Lab order tests" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-body-sm font-semibold text-text">Tests</h3>
          <span className="tabular text-label text-text-muted">
            {pending.length} pending | {order.items?.length || 0} total
          </span>
        </div>
        <ul className="flex flex-col gap-3">
          {(order.items || []).map((item) => {
            const showResultForm =
              canRecord && order.status === 'PROCESSING' && item.status === 'PENDING';
            return (
              <li key={item.id} className="rounded-md border border-border px-4 py-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <p className="min-w-0 break-words text-body-sm font-semibold text-text">{item.testName}</p>
                  <Badge tone={labItemStatusTone(item.status)}>
                    {item.status === 'COMPLETED'
                      ? 'Completed'
                      : item.status === 'CANCELLED'
                        ? 'Cancelled'
                        : 'Pending'}
                  </Badge>
                </div>
                {item.status === 'COMPLETED' ? (
                  <div className="mt-2 flex flex-col gap-1">
                    {item.resultValue || item.resultUnit ? (
                      <p className="tabular text-body-sm text-text">
                        {[item.resultValue, item.resultUnit].filter(Boolean).join(' ')}
                      </p>
                    ) : null}
                    {item.resultSummary ? (
                      <p className="whitespace-pre-wrap break-words text-body-sm text-text-muted">
                        {item.resultSummary}
                      </p>
                    ) : null}
                    {!item.resultValue && !item.resultUnit && !item.resultSummary ? (
                      <p className="text-label text-text-muted">Result saved without a value.</p>
                    ) : null}
                  </div>
                ) : null}
                {showResultForm ? (
                  <ResultForm
                    key={item.id}
                    order={order}
                    item={item}
                    clinicId={clinicId}
                    timeZone={timeZone}
                    reports={reportsQuery.data?.documents || []}
                    reportsLoading={reportsQuery.isPending}
                    reportsError={reportsQuery.error}
                    onUploadReport={() => setUploadOpen(true)}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>

      {order.status === 'PROCESSING' && canStatus && resultReadyBlocked ? (
        <p className="text-label text-text-muted">
          Save a result for every pending test before marking the order result ready.
        </p>
      ) : null}

      {order.status === 'PROCESSING' && canRecord && pending.length > 0 && nextStatus ? (
        <p className="text-label text-text-muted">
          Results can be recorded only while the order is processing. Mark the order result ready once every test is
          complete.
        </p>
      ) : null}

      <Dialog
        open={cancelOpen}
        onOpenChange={(open) => {
          if (!busy) setCancelOpen(open);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancel lab order</DialogTitle>
            <DialogDescription>
              Cancel this ordered lab request? Only newly ordered requests can be cancelled; this marks the order and
              all its tests as cancelled.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setCancelOpen(false)} disabled={busy}>
              Keep order
            </Button>
            <Button
              variant="danger"
              onClick={() => statusMutation.mutate('CANCELLED')}
              loading={busy}
            >
              Cancel lab order
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {order.patient?.id ? (
        <DocumentUploadDialog
          open={uploadOpen}
          onOpenChange={setUploadOpen}
          clinicId={clinicId}
          patientId={order.patient.id}
          role={role}
          labOrderId={order.id}
          defaultKind="LAB_REPORT"
          onUploaded={() => {
            queryClient.invalidateQueries({
              queryKey: ['documents', clinicId, 'lab-reports', order.patientId],
            });
          }}
        />
      ) : null}

      <DialogFooter>
        <Button variant="secondary" onClick={onClose} disabled={busy}>
          Close
        </Button>
        {canCancel ? (
          <Button variant="danger" onClick={() => setCancelOpen(true)} disabled={busy}>
            Cancel order
          </Button>
        ) : null}
        {canStatus && nextStatus ? (
          <Button
            onClick={() => statusMutation.mutate(nextStatus)}
            loading={busy}
            disabled={!canAdvance}
          >
            {nextLabel}
          </Button>
        ) : null}
      </DialogFooter>
    </div>
  );
}

export function LabOrderDetailDialog({
  open,
  onOpenChange,
  clinicId,
  role,
  orderId,
  timeZone,
  realtimeStatus,
}) {
  const orderQuery = useQuery({
    queryKey: ['lab-order', clinicId, orderId],
    queryFn: () => fetchLabOrder(orderId),
    enabled: open && Boolean(orderId),
    refetchInterval: realtimePollingInterval(realtimeStatus, LAB_DETAIL_POLL_MS),
    refetchIntervalInBackground: false,
  });

  const order = orderQuery.data?.labOrder || null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Lab order details</DialogTitle>
          <DialogDescription>
            Track status, record results, and attach a ready lab report to this order.
          </DialogDescription>
        </DialogHeader>
        {orderQuery.isPending ? (
          <div role="status" aria-live="polite" className="mt-4 flex flex-col gap-3">
            <span className="sr-only">Loading lab order</span>
            <SkeletonText lines={3} />
            <SkeletonText lines={4} />
          </div>
        ) : orderQuery.isError ? (
          <div className="mt-4">
            <ErrorState
              title="Could not load this lab order"
              description={actionErrorMessage(orderQuery.error, 'The lab order could not be loaded.')}
              requestId={orderQuery.error?.requestId}
              onRetry={() => orderQuery.refetch()}
              retrying={orderQuery.isFetching}
            />
          </div>
        ) : order ? (
          <OrderDetailBody
            key={`${order.id}:${order.version}`}
            order={order}
            clinicId={clinicId}
            role={role}
            timeZone={timeZone}
            realtimeStatus={realtimeStatus}
            onClose={() => onOpenChange(false)}
          />
        ) : (
          <p className="mt-4 text-body-sm text-text-muted">This lab order is not available.</p>
        )}
      </DialogContent>
    </Dialog>
  );
}
