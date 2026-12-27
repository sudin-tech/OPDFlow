import { useQuery } from '@tanstack/react-query';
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
import { FlowRail } from '../../components/ui/FlowRail.jsx';
import { SkeletonText } from '../../components/ui/Skeleton.jsx';
import { actionErrorMessage } from '../../lib/form-errors.js';
import { formatClinicDateTime, formatClinicTime } from '../../lib/format.js';
import { AllocationExplanation } from './AllocationExplanation.jsx';
import { fetchQueueEntry, fetchQueueEstimate } from './queue-api.js';
import {
  allocationMethodLabel,
  allocationReasonLabel,
  describeScore,
  formatWaitDuration,
  queueEventLabel,
  queuePriorityLabel,
  queuePriorityTone,
  queueStatusLabel,
  queueStatusTone,
  skipReasonLabel,
} from './queue-labels.js';

const EVENT_SOURCE_LABELS = {
  APPOINTMENT: 'Checked in from an appointment',
  WALK_IN: 'Walk-in registration',
  EXISTING_PATIENT: 'Added from the patient record',
};

const ESTIMATE_BASIS_LABELS = {
  service: 'Service consultations',
  doctor: 'Doctor consultations',
  clinic: 'Clinic consultations',
};

function shortTime(value, timeZone) {
  return value ? formatClinicTime(new Date(value), timeZone) : null;
}

function buildJourney(entry, timeZone) {
  const registered = {
    key: 'registered',
    label: 'Registered',
    timestamp: shortTime(entry.createdAt, timeZone),
  };
  const waiting = {
    key: 'waiting',
    label: 'Waiting',
    timestamp: shortTime(entry.waitingSince, timeZone),
  };
  const called = { key: 'called', label: 'Called', timestamp: shortTime(entry.calledAt, timeZone) };
  const consult = { key: 'consult', label: 'Consult', timestamp: shortTime(entry.startedAt, timeZone) };
  const done = { key: 'done', label: 'Done', timestamp: shortTime(entry.completedAt, timeZone) };

  if (entry.status === 'WAITING') {
    return [
      { ...registered, state: 'completed' },
      { ...waiting, state: 'current' },
      { ...called, state: 'upcoming' },
      { ...consult, state: 'upcoming' },
      { ...done, state: 'upcoming' },
    ];
  }
  if (entry.status === 'CALLED') {
    return [
      { ...registered, state: 'completed' },
      { ...waiting, state: 'completed' },
      { ...called, state: 'current' },
      { ...consult, state: 'upcoming' },
      { ...done, state: 'upcoming' },
    ];
  }
  if (entry.status === 'IN_CONSULTATION') {
    return [
      { ...registered, state: 'completed' },
      { ...waiting, state: 'completed' },
      { ...called, state: 'completed' },
      { ...consult, state: 'current' },
      { ...done, state: 'upcoming' },
    ];
  }
  if (entry.status === 'COMPLETED') {
    return [registered, waiting, called, consult, done].map((stage) => ({
      ...stage,
      state: 'completed',
    }));
  }
  const terminalLabel = entry.status === 'SKIPPED' ? 'Skipped' : 'Cancelled';
  const terminalTimestamp =
    entry.status === 'SKIPPED'
      ? shortTime(entry.skippedAt, timeZone)
      : shortTime(entry.cancelledAt, timeZone);
  return [
    { ...registered, state: 'completed' },
    { ...waiting, state: 'completed' },
    { ...called, state: entry.calledAt ? 'completed' : 'upcoming' },
    {
      key: entry.status === 'SKIPPED' ? 'skipped' : 'cancelled',
      label: terminalLabel,
      timestamp: terminalTimestamp,
      state: 'current',
    },
  ];
}

function describeEvent(event, entry, doctorLabel) {
  const meta = event.metadata || {};
  switch (event.type) {
    case 'created':
      return meta.source ? EVENT_SOURCE_LABELS[meta.source] || meta.source : null;
    case 'allocated': {
      const method = allocationMethodLabel(meta.method);
      const doctorPart = meta.doctorId ? ` to ${doctorLabel(meta.doctorId)}` : '';
      const previousPart = meta.previousDoctorId
        ? ` (previous doctor ${doctorLabel(meta.previousDoctorId)})`
        : '';
      return `${method}${doctorPart}${previousPart}`;
    }
    case 'allocation_skipped':
      return meta.message || (meta.reason ? allocationReasonLabel(meta.reason) : 'No eligible doctor available');
    case 'priority_changed':
      return `${queuePriorityLabel(meta.fromPriority)} to ${queuePriorityLabel(meta.toPriority)}${
        meta.reason ? `: ${meta.reason}` : ''
      }`;
    case 'skipped':
      return meta.reasonCode ? skipReasonLabel(meta.reasonCode) : null;
    case 'cancelled':
      return entry.cancelReason ? `Reason: ${entry.cancelReason}` : null;
    case 'reentered':
      return meta.carriedWaitSeconds
        ? `Carried forward ${formatWaitDuration(meta.carriedWaitSeconds)} of waiting credit`
        : null;
    case 'reentry_linked':
      return 'Patient was skipped on this entry and re-entered later.';
    case 'called':
    case 'started':
    case 'completed':
      return meta.doctorId
        ? `Doctor: ${doctorLabel(meta.doctorId)}${meta.selfAssigned ? ' (self-assigned)' : ''}`
        : null;
    default:
      return null;
  }
}

function WaitEstimateSection({ estimateQuery, timeZone }) {
  const estimate = estimateQuery.data?.estimate || null;
  return (
    <section aria-labelledby="queue-estimate-heading" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="queue-estimate-heading" className="text-body-sm font-semibold text-text">
          Waiting-time estimate
        </h3>
        <Badge tone="info">Estimate</Badge>
      </div>
      {estimateQuery.isPending ? (
        <div role="status" aria-live="polite" className="rounded-md border border-border bg-surface-muted px-3 py-3">
          <span className="sr-only">Loading waiting-time estimate</span>
          <SkeletonText lines={2} />
        </div>
      ) : estimateQuery.isError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong"
        >
          <span>
            {actionErrorMessage(estimateQuery.error, 'The waiting-time estimate could not be loaded.')}
          </span>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => estimateQuery.refetch()}
            loading={estimateQuery.isFetching}
          >
            Retry
          </Button>
        </div>
      ) : estimate?.available ? (
        <div className="flex flex-col gap-2 rounded-md border border-border bg-surface-muted px-3 py-3">
          <p className="tabular text-section font-semibold text-text">
            {estimate.lowMinutes} to {estimate.highMinutes} min
          </p>
          <p className="text-body-sm text-text">{estimate.message}</p>
          <dl className="grid gap-x-6 gap-y-2 text-label sm:grid-cols-2">
            <div>
              <dt className="font-semibold text-text-muted">Basis</dt>
              <dd className="mt-0.5 text-body-sm text-text">
                {ESTIMATE_BASIS_LABELS[estimate.basis] || 'Clinic consultations'}
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-text-muted">Median consultation</dt>
              <dd className="tabular mt-0.5 text-body-sm text-text">
                {estimate.medianConsultationMinutes} min
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-text-muted">Samples</dt>
              <dd className="tabular mt-0.5 text-body-sm text-text">
                {estimate.sampleSize} of {estimate.completedConsidered} recent completed consultations
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-text-muted">Queue position</dt>
              <dd className="tabular mt-0.5 text-body-sm text-text">
                {estimate.queuePosition} ({estimate.waitingAhead} waiting ahead)
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-text-muted">Active queue doctors</dt>
              <dd className="tabular mt-0.5 text-body-sm text-text">{estimate.activeDoctors}</dd>
            </div>
            {estimate.generatedAt ? (
              <div>
                <dt className="font-semibold text-text-muted">Calculated at</dt>
                <dd className="tabular mt-0.5 text-body-sm text-text">
                  {formatClinicTime(new Date(estimate.generatedAt), timeZone)}
                </dd>
              </div>
            ) : null}
          </dl>
        </div>
      ) : (
        <p className="rounded-md border border-dashed border-border bg-surface px-3 py-3 text-body-sm text-text-muted">
          {estimate?.message || 'Not enough consultation history to estimate'}
        </p>
      )}
    </section>
  );
}

function DetailBody({ detail, detailQuery, estimateQuery, timeZone, doctorLabel }) {
  if (detailQuery.isPending) {
    return (
      <div role="status" aria-live="polite" className="mt-4 flex flex-col gap-4">
        <span className="sr-only">Loading queue entry details</span>
        <SkeletonText lines={4} />
        <SkeletonText lines={5} />
      </div>
    );
  }
  if (detailQuery.isError) {
    return (
      <div className="mt-4">
        <ErrorState
          title="Could not load queue entry details"
          description={actionErrorMessage(detailQuery.error, 'The queue entry could not be loaded.')}
          requestId={detailQuery.error?.requestId}
          onRetry={() => detailQuery.refetch()}
          retrying={detailQuery.isFetching}
        />
      </div>
    );
  }

  const entry = detail.entry;
  const stages = buildJourney(entry, timeZone);
  const events = detail.events || [];
  const allocations = detail.allocations || [];
  const historicalAllocations = allocations.filter((allocation) => allocation.releasedAt);
  const patientName = entry.patient?.fullName || 'Patient';

  return (
    <div className="mt-4 flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={queueStatusTone(entry.status)}>{queueStatusLabel(entry.status)}</Badge>
        <Badge tone={queuePriorityTone(entry.priority)}>{queuePriorityLabel(entry.priority)}</Badge>
        <span className="text-label text-text-muted">
          {entry.doctor?.name ? `Assigned to ${entry.doctor.name}` : 'No doctor assigned'}
        </span>
        {entry.departmentName || entry.serviceName ? (
          <span className="text-label text-text-muted">
            {[entry.departmentName, entry.serviceName].filter(Boolean).join(' | ')}
          </span>
        ) : null}
      </div>

      <section aria-labelledby="queue-journey-heading" className="flex flex-col gap-3">
        <h3 id="queue-journey-heading" className="text-body-sm font-semibold text-text">
          Patient journey
        </h3>
        <div className="hidden sm:block">
          <FlowRail
            stages={stages}
            ariaLabel={`Queue journey for token ${entry.tokenNumber}, ${patientName}`}
            tone="light"
          />
        </div>
        <div className="sm:hidden">
          <FlowRail
            stages={stages}
            ariaLabel={`Queue journey for token ${entry.tokenNumber}, ${patientName}`}
            tone="light"
            orientation="vertical"
          />
        </div>
      </section>

      <section aria-labelledby="queue-timing-heading" className="flex flex-col gap-2">
        <h3 id="queue-timing-heading" className="text-body-sm font-semibold text-text">
          Timing and score
        </h3>
        <dl className="grid gap-x-6 gap-y-2 rounded-md border border-border bg-surface-muted px-3 py-3 text-label sm:grid-cols-2">
          <div>
            <dt className="font-semibold text-text-muted">Waiting since</dt>
            <dd className="tabular mt-0.5 text-body-sm text-text">
              {formatClinicDateTime(new Date(entry.waitingSince), timeZone)}
            </dd>
          </div>
          <div>
            <dt className="font-semibold text-text-muted">Current wait</dt>
            <dd className="tabular mt-0.5 text-body-sm text-text">
              {formatWaitDuration(entry.waitSeconds)}
              {entry.carriedWaitSeconds > 0
                ? ` (includes ${formatWaitDuration(entry.carriedWaitSeconds)} carried credit)`
                : ''}
            </dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="font-semibold text-text-muted">Queue score</dt>
            <dd className="tabular mt-0.5 text-body-sm text-text">{describeScore(entry)}</dd>
          </div>
          {entry.calledAt ? (
            <div>
              <dt className="font-semibold text-text-muted">Called at</dt>
              <dd className="tabular mt-0.5 text-body-sm text-text">
                {formatClinicDateTime(new Date(entry.calledAt), timeZone)}
              </dd>
            </div>
          ) : null}
          {entry.startedAt ? (
            <div>
              <dt className="font-semibold text-text-muted">Consultation started</dt>
              <dd className="tabular mt-0.5 text-body-sm text-text">
                {formatClinicDateTime(new Date(entry.startedAt), timeZone)}
              </dd>
            </div>
          ) : null}
          {entry.completedAt ? (
            <div>
              <dt className="font-semibold text-text-muted">Completed at</dt>
              <dd className="tabular mt-0.5 text-body-sm text-text">
                {formatClinicDateTime(new Date(entry.completedAt), timeZone)}
              </dd>
            </div>
          ) : null}
          {entry.skippedAt ? (
            <div>
              <dt className="font-semibold text-text-muted">Skipped at</dt>
              <dd className="tabular mt-0.5 text-body-sm text-text">
                {formatClinicDateTime(new Date(entry.skippedAt), timeZone)}
              </dd>
            </div>
          ) : null}
          {entry.cancelledAt ? (
            <div>
              <dt className="font-semibold text-text-muted">Cancelled at</dt>
              <dd className="tabular mt-0.5 text-body-sm text-text">
                {formatClinicDateTime(new Date(entry.cancelledAt), timeZone)}
              </dd>
            </div>
          ) : null}
          {entry.cancelReason ? (
            <div className="sm:col-span-2">
              <dt className="font-semibold text-text-muted">Cancellation reason</dt>
              <dd className="mt-0.5 break-words text-body-sm text-text">{entry.cancelReason}</dd>
            </div>
          ) : null}
          {entry.reentryOfId ? (
            <div className="sm:col-span-2">
              <dt className="font-semibold text-text-muted">Re-entry</dt>
              <dd className="mt-0.5 text-body-sm text-text">
                Re-entered from an earlier skipped queue entry today. Carried wait credit:{' '}
                {formatWaitDuration(entry.carriedWaitSeconds)}.
              </dd>
            </div>
          ) : null}
        </dl>
      </section>

      <WaitEstimateSection estimateQuery={estimateQuery} timeZone={timeZone} />

      <section aria-labelledby="queue-allocation-heading" className="flex flex-col gap-2">
        <h3 id="queue-allocation-heading" className="text-body-sm font-semibold text-text">
          Doctor allocation
        </h3>
        <AllocationExplanation
          allocation={entry.allocation}
          doctorLabel={doctorLabel}
          timeZone={timeZone}
        />
        {historicalAllocations.length > 0 ? (
          <div>
            <h4 className="text-label font-semibold text-text-muted">Previous allocations</h4>
            <ul className="mt-1.5 flex flex-col divide-y divide-border rounded-md border border-border">
              {historicalAllocations.map((allocation) => (
                <li key={allocation.id} className="flex flex-col gap-0.5 px-3 py-2 text-label">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-body-sm font-semibold text-text">
                      {allocationMethodLabel(allocation.method)} | {doctorLabel(allocation.doctorId)}
                    </span>
                    <Badge tone="neutral">Released</Badge>
                  </div>
                  <p className="tabular text-text-muted">
                    Allocated {formatClinicDateTime(new Date(allocation.allocatedAt), timeZone)}
                    {allocation.releasedAt
                      ? ` | Released ${formatClinicDateTime(new Date(allocation.releasedAt), timeZone)}`
                      : ''}
                  </p>
                  {allocation.overrideReason ? (
                    <p className="break-words text-text-muted">Reason: {allocation.overrideReason}</p>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>

      <section aria-labelledby="queue-events-heading" className="flex flex-col gap-2">
        <h3 id="queue-events-heading" className="text-body-sm font-semibold text-text">
          Queue history
        </h3>
        {events.length === 0 ? (
          <p className="text-body-sm text-text-muted">No queue events are recorded for this entry yet.</p>
        ) : (
          <ol className="flex flex-col divide-y divide-border rounded-md border border-border">
            {events.map((event) => {
              const detailText = describeEvent(event, entry, doctorLabel);
              return (
                <li key={event.id} className="flex flex-col gap-0.5 px-3 py-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-body-sm font-semibold text-text">{queueEventLabel(event.type)}</span>
                    <span className="tabular text-label text-text-muted">
                      {formatClinicDateTime(new Date(event.createdAt), timeZone)}
                    </span>
                  </div>
                  {event.fromStatus && event.toStatus && event.fromStatus !== event.toStatus ? (
                    <p className="text-label text-text-muted">
                      {queueStatusLabel(event.fromStatus)} to {queueStatusLabel(event.toStatus)}
                    </p>
                  ) : null}
                  {detailText ? <p className="break-words text-label text-text-muted">{detailText}</p> : null}
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </div>
  );
}

export function QueueDetailDialog({
  open,
  onClose,
  entryId,
  clinicId,
  timeZone,
  polling = false,
  doctorLabel,
}) {
  const detailQuery = useQuery({
    queryKey: ['queue-entry', clinicId, entryId],
    queryFn: () => fetchQueueEntry(entryId),
    enabled: open && Boolean(entryId),
    refetchInterval: polling ? 8_000 : false,
    refetchIntervalInBackground: false,
  });
  const estimateQuery = useQuery({
    queryKey: ['queue-estimate', clinicId, entryId],
    queryFn: () => fetchQueueEstimate(entryId),
    enabled: open && Boolean(entryId),
    refetchInterval: polling ? 15_000 : false,
    refetchIntervalInBackground: false,
  });

  const detail = detailQuery.data || null;
  const entry = detail?.entry || null;
  const title = entry
    ? `Token ${entry.tokenNumber} | ${entry.patient?.fullName || 'Queue entry'}`
    : 'Queue entry details';
  const description = entry
    ? [
        entry.patient?.patientCode,
        entry.patient?.phone,
        entry.counterDate ? `Queue date ${entry.counterDate}` : null,
      ]
        .filter(Boolean)
        .join(' | ')
    : 'Loading queue entry details.';

  return (
    <Dialog open={open} onOpenChange={(next) => (open ? (next ? null : onClose()) : null)}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {open && entryId ? (
          <>
            <DetailBody
              key={entryId}
              detail={detail}
              detailQuery={detailQuery}
              estimateQuery={estimateQuery}
              timeZone={timeZone}
              doctorLabel={doctorLabel}
            />
            <DialogFooter>
              <Button variant="secondary" onClick={onClose}>
                Close
              </Button>
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
