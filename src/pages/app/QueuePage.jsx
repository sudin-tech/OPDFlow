import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CalendarDays, Plus, RotateCw } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card.jsx';
import { EmptyState } from '../../components/ui/EmptyState.jsx';
import { ErrorState } from '../../components/ui/ErrorState.jsx';
import { NativeSelect } from '../../components/ui/NativeSelect.jsx';
import { PageHeader } from '../../components/ui/PageHeader.jsx';
import { Skeleton } from '../../components/ui/Skeleton.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import { useMe } from '../../features/auth/use-me.js';
import { fetchAppointmentDoctors } from '../../features/appointments/appointments-api.js';
import { QueueBoardList, QueueBoardSkeleton } from '../../features/queue/QueueBoardList.jsx';
import { QueueDetailDialog } from '../../features/queue/QueueDetailDialog.jsx';
import {
  AllocateDialog,
  CancelDialog,
  PriorityDialog,
  ReenterDialog,
  SkipDialog,
} from '../../features/queue/QueueActionDialogs.jsx';
import { QueueRealtimeStatus } from '../../features/queue/QueueRealtimeStatus.jsx';
import { WalkInDialog } from '../../features/queue/WalkInDialog.jsx';
import {
  callQueueEntry,
  completeQueueEntry,
  fetchQueue,
  fetchQueueCounters,
  startQueueEntry,
} from '../../features/queue/queue-api.js';
import { QUEUE_REALTIME_EVENTS, QUEUE_STATUS_FILTERS, queueStatusLabel } from '../../features/queue/queue-labels.js';
import { formatDateKey, toDateKey } from '../../lib/clinic-date.js';
import { actionErrorMessage } from '../../lib/form-errors.js';
import { formatClinicDate, formatClinicTime, roleLabel } from '../../lib/format.js';
import { canManageQueue, canReadQueue } from '../../lib/roles.js';
import { REALTIME_STATUS } from '../../lib/realtime-registry.js';
import { useRealtimeChannel, realtimePollingInterval } from '../../lib/use-realtime-channel.js';
import { useClock } from '../../lib/use-clock.js';
import { useDocumentTitle } from '../../lib/use-document-title.js';

const QUEUE_POLL_MS = 8_000;
const COUNTERS_POLL_MS = 15_000;
const WAIT_TICK_MS = 10_000;

const TRANSITION_TITLES = {
  call: 'Patient called',
  start: 'Consultation started',
  complete: 'Consultation completed',
};
const TRANSITION_FAILURE_TITLES = {
  call: 'Patient could not be called',
  start: 'Consultation could not be started',
  complete: 'Consultation could not be completed',
};
const TRANSITION_VERBS = {
  call: 'called',
  start: 'started',
  complete: 'completed',
};

function StatTile({ label, value, note, loading = false }) {
  return (
    <div className="min-w-28 flex-1">
      <dt className="text-label font-semibold text-text-muted">{label}</dt>
      <dd className="mt-1">
        {loading ? (
          <Skeleton className="h-7 w-12" />
        ) : (
          <span className="tabular block text-title font-semibold leading-none text-text">{value}</span>
        )}
        {note ? <span className="mt-1 block text-label text-text-muted">{note}</span> : null}
      </dd>
    </div>
  );
}

function QueueBoardCard({ activeClinic, role, data, now, todayKey }) {
  const clinicId = activeClinic.id;
  const timeZone = activeClinic.timezone || 'Asia/Kathmandu';
  const ownDoctorId = role === 'DOCTOR' ? activeClinic.doctorId || null : null;
  const canRead = canReadQueue(role);
  const canManage = canManageQueue(role);
  const canQuery =
    Boolean(clinicId) &&
    canRead &&
    activeClinic.membershipStatus === 'ACTIVE' &&
    activeClinic.status === 'ACTIVE';

  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [statusFilter, setStatusFilter] = useState('');
  const [doctorFilter, setDoctorFilter] = useState('');
  const [walkInOpen, setWalkInOpen] = useState(false);
  const [detailId, setDetailId] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [manualRefreshing, setManualRefreshing] = useState(false);

  const realtimeStatus = useRealtimeChannel(canQuery ? `clinic:${clinicId}:queue` : null, {
    events: QUEUE_REALTIME_EVENTS,
    queryKeys: [
      ['queue', clinicId],
      ['queue-counters', clinicId],
      ['queue-entry', clinicId],
      ['queue-estimate', clinicId],
      ['appointments', clinicId],
      ['patient', clinicId],
      ['patient-timeline', clinicId],
    ],
    enabled: canQuery,
  });
  const live = realtimeStatus === REALTIME_STATUS.LIVE;
  const polling = !live;

  const doctorsQuery = useQuery({
    queryKey: ['appointment-doctors', clinicId],
    queryFn: fetchAppointmentDoctors,
    enabled: canQuery && role !== 'DOCTOR',
  });
  const doctors = useMemo(
    () => (doctorsQuery.data?.doctors || []).filter((doctor) => doctor.isActive !== false),
    [doctorsQuery.data],
  );
  const selectedDoctorMissing =
    Boolean(doctorFilter) && doctorsQuery.isSuccess && !doctors.some((doctor) => doctor.id === doctorFilter);
  const effectiveDoctorFilter = selectedDoctorMissing ? '' : doctorFilter;

  const queueQuery = useQuery({
    queryKey: ['queue', clinicId, todayKey, effectiveDoctorFilter, statusFilter],
    queryFn: () =>
      fetchQueue({
        date: todayKey,
        status: statusFilter || undefined,
        doctorId: role === 'DOCTOR' ? undefined : effectiveDoctorFilter || undefined,
      }),
    enabled: canQuery,
    refetchInterval: realtimePollingInterval(realtimeStatus, QUEUE_POLL_MS),
    refetchIntervalInBackground: false,
  });

  const countersQuery = useQuery({
    queryKey: ['queue-counters', clinicId, todayKey],
    queryFn: () => fetchQueueCounters({ date: todayKey }),
    enabled: canQuery,
    refetchInterval: realtimePollingInterval(realtimeStatus, COUNTERS_POLL_MS),
    refetchIntervalInBackground: false,
  });

  const entries = queueQuery.data?.entries || [];
  const counts = queueQuery.data?.counts || null;
  const generatedAt = queueQuery.data?.generatedAt || null;
  const generatedAtMs = generatedAt ? new Date(generatedAt).getTime() : Number.NaN;
  const nowMs = now.getTime();
  const effectiveGeneratedAt =
    Number.isFinite(generatedAtMs) && generatedAtMs <= nowMs + 5_000 ? generatedAt : now.toISOString();
  const lastLoadedLabel = Number.isFinite(generatedAtMs)
    ? formatClinicTime(new Date(generatedAtMs), timeZone)
    : null;

  const doctorNameById = new Map();
  for (const doctor of doctors) doctorNameById.set(doctor.id, doctor.name);
  for (const entry of entries) {
    if (entry.doctor?.id && entry.doctor?.name) doctorNameById.set(entry.doctor.id, entry.doctor.name);
  }
  if (ownDoctorId && data?.user?.name) doctorNameById.set(ownDoctorId, data.user.name);
  function doctorLabel(doctorId) {
    if (!doctorId) return 'Unassigned';
    return doctorNameById.get(doctorId) || `Doctor ${String(doctorId).slice(0, 8)}`;
  }

  function invalidateQueueData() {
    queryClient.invalidateQueries({ queryKey: ['queue', clinicId] });
    queryClient.invalidateQueries({ queryKey: ['queue-counters', clinicId] });
    queryClient.invalidateQueries({ queryKey: ['queue-entry', clinicId] });
    queryClient.invalidateQueries({ queryKey: ['queue-estimate', clinicId] });
    queryClient.invalidateQueries({ queryKey: ['appointments', clinicId] });
    queryClient.invalidateQueries({ queryKey: ['patient-timeline', clinicId] });
  }

  async function handleManualRefresh() {
    if (manualRefreshing) return;
    setManualRefreshing(true);
    try {
      await Promise.all([queueQuery.refetch(), countersQuery.refetch()]);
    } finally {
      setManualRefreshing(false);
    }
  }

  const transitionMutation = useMutation({
    mutationFn: ({ id, action, expectedVersion }) => {
      const body = { expectedVersion };
      if (action === 'call') return callQueueEntry(id, body);
      if (action === 'start') return startQueueEntry(id, body);
      return completeQueueEntry(id, body);
    },
    onSuccess: (response, variables) => {
      invalidateQueueData();
      const entry = response?.entry || {};
      const doctorName =
        entry.doctor?.name && variables.action !== 'complete' ? ` Assigned to ${entry.doctor.name}.` : '';
      toast({
        title: TRANSITION_TITLES[variables.action],
        description: `Token ${variables.tokenNumber ?? entry.tokenNumber ?? ''} was ${TRANSITION_VERBS[variables.action]}.${doctorName}`,
        tone: 'success',
      });
    },
    onError: (error, variables) => {
      const stale =
        error?.code === 'VERSION_CONFLICT' ||
        error?.code === 'INVALID_STATUS_TRANSITION' ||
        error?.code === 'FORBIDDEN' ||
        error?.status === 404;
      if (stale) invalidateQueueData();
      const baseMessage = actionErrorMessage(
        error,
        `Token ${variables.tokenNumber ?? ''} could not be ${TRANSITION_VERBS[variables.action]}.`,
      );
      toast({
        title: TRANSITION_FAILURE_TITLES[variables.action],
        description: stale
          ? `${baseMessage} The queue has been refreshed with the latest state.`
          : baseMessage,
        tone: 'danger',
      });
    },
  });

  const pendingVariables = transitionMutation.isPending ? transitionMutation.variables : null;
  const pendingEntryId = pendingVariables?.id || null;
  const pendingAction = pendingVariables?.action || null;

  function handlePrimary(action, entry) {
    if (transitionMutation.isPending) return;
    transitionMutation.mutate({
      id: entry.id,
      action,
      expectedVersion: entry.version,
      tokenNumber: entry.tokenNumber,
    });
  }

  function handleOpenDialog(type, entry) {
    setDialog({ type, entryId: entry.id });
  }

  function closeDialog() {
    setDialog(null);
  }

  const dialogEntry = dialog ? entries.find((entry) => entry.id === dialog.entryId) || null : null;
  const allocateOpen = dialog?.type === 'allocate' && Boolean(dialogEntry);
  const skipOpen = dialog?.type === 'skip' && Boolean(dialogEntry);
  const cancelOpen = dialog?.type === 'cancel' && Boolean(dialogEntry);
  const priorityOpen = dialog?.type === 'priority' && Boolean(dialogEntry);
  const reenterOpen = dialog?.type === 'reenter' && Boolean(dialogEntry);

  const filtersActive = Boolean(statusFilter || effectiveDoctorFilter);
  const byStatus = counts?.byStatus || {};
  const emptyFilterLabel = statusFilter ? queueStatusLabel(statusFilter).toLowerCase() : 'active';
  const pendingQueueInitial = queueQuery.isPending;
  const showBlockingError = queueQuery.isError && !queueQuery.data;
  const showStaleAlert = queueQuery.isError && Boolean(queueQuery.data);
  const showDirectoryError = doctorsQuery.isError && role !== 'DOCTOR';
  const selectedDoctorName = doctors.find((doctor) => doctor.id === effectiveDoctorFilter)?.name || null;

  // If the selected doctor leaves the active directory, fall back to all doctors
  // rather than leaving a filter the user cannot see in the select.
  function handleDoctorFilterChange(value) {
    setDoctorFilter(value);
  }

  function clearFilters() {
    setStatusFilter('');
    setDoctorFilter('');
  }

  const emptyState = filtersActive ? (
    <EmptyState
      title={`No ${emptyFilterLabel} queue entries today`}
      description={
        statusFilter
          ? `No ${queueStatusLabel(statusFilter).toLowerCase()} entries have been recorded for ${activeClinic.displayName} today. Change the status filter to see the rest of the day's queue.`
          : `No queue entries assigned to ${selectedDoctorName || 'the selected doctor'} are in today's ${emptyFilterLabel} queue. Clear the filter to see the full board.`
      }
      action={
        <Button variant="secondary" onClick={clearFilters}>
          Clear filters
        </Button>
      }
    />
  ) : (
    <EmptyState
      title="No patients in the queue yet"
      description={
        canManage
          ? `Today's queue is empty. Add a walk-in to issue the first token, or check in a booked appointment from Appointments. Entries are ordered by priority and waiting time.`
          : `No patients are waiting at ${activeClinic.displayName} today. Patients appear here as soon as reception adds a walk-in or checks in an appointment.`
      }
      action={
        canManage ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => setWalkInOpen(true)}>
              <Plus aria-hidden="true" className="size-4" />
              Add walk-in
            </Button>
            <Button asChild variant="secondary">
              <Link to="/app/appointments">
                <CalendarDays aria-hidden="true" className="size-4" />
                Appointments and check-in
              </Link>
            </Button>
          </div>
        ) : null
      }
    />
  );

  return (
    <>
      <div className="flex flex-col gap-6">
        <PageHeader
          title="Queue"
          context={`${activeClinic.displayName} | ${formatDateKey(todayKey, {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
            year: 'numeric',
          })} | ${roleLabel(role)}`}
          actions={
            canManage ? (
              <>
                <Button asChild variant="secondary">
                  <Link to="/app/appointments">
                    <CalendarDays aria-hidden="true" className="size-4" />
                    Check in appointment
                  </Link>
                </Button>
                <Button onClick={() => setWalkInOpen(true)}>
                  <Plus aria-hidden="true" className="size-4" />
                  Add walk-in
                </Button>
              </>
            ) : null
          }
        >
          {role === 'DOCTOR' ? (
            <p className="mt-1 max-w-prose text-body-sm text-text-muted">
              Doctor view: you can call and start unassigned patients or patients assigned to you, and complete
              your own consultations. Manual assignment is limited to your own profile.
            </p>
          ) : null}
        </PageHeader>

        <Card>
          <CardContent className="flex flex-col gap-5">
            <div className="flex flex-wrap items-start justify-between gap-5">
              <dl className="flex min-w-0 flex-1 flex-wrap gap-x-8 gap-y-4">
                <StatTile
                  label="Waiting & called"
                  loading={pendingQueueInitial}
                  value={counts?.waiting ?? 0}
                  note={counts ? `${byStatus.WAITING ?? 0} waiting, ${byStatus.CALLED ?? 0} called` : null}
                />
                <StatTile
                  label="In consultation"
                  loading={pendingQueueInitial}
                  value={counts?.inConsultation ?? 0}
                />
                <StatTile
                  label="Completed"
                  loading={pendingQueueInitial}
                  value={byStatus.COMPLETED ?? 0}
                />
                <StatTile
                  label="Skipped"
                  loading={pendingQueueInitial}
                  value={byStatus.SKIPPED ?? 0}
                  note={
                    (byStatus.CANCELLED ?? 0) > 0 ? `${byStatus.CANCELLED} cancelled` : null
                  }
                />
              </dl>

              <div className="flex min-w-0 flex-col gap-2 sm:items-end">
                <QueueRealtimeStatus status={canQuery ? realtimeStatus : REALTIME_STATUS.OFFLINE} pollingSeconds={QUEUE_POLL_MS / 1000} />
                <div className="flex flex-wrap items-center gap-2 text-label text-text-muted">
                  {countersQuery.isPending ? (
                    <Skeleton className="h-4 w-44" />
                  ) : countersQuery.isError ? (
                    <>
                      <span>Token counter could not be loaded.</span>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => countersQuery.refetch()}
                        loading={countersQuery.isFetching}
                      >
                        Retry
                      </Button>
                    </>
                  ) : (
                    <span className="tabular">
                      Last token issued{' '}
                      <strong className="font-semibold text-text">
                        {countersQuery.data?.lastIssuedTokenNumber ?? 0}
                      </strong>
                      {' | '}Next token{' '}
                      <strong className="font-semibold text-text">
                        {countersQuery.data?.nextTokenNumber ?? 1}
                      </strong>
                    </span>
                  )}
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="min-w-0">
              <CardTitle>Queue order</CardTitle>
              <p className="mt-1 text-body-sm text-text-muted">
                Ordered by effective score: priority base plus waiting-time aging. Ties keep the earliest arrival.
              </p>
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={handleManualRefresh}
              loading={manualRefreshing}
              aria-label="Refresh queue now"
            >
              {manualRefreshing ? null : <RotateCw aria-hidden="true" className="size-4" />}
              Refresh
            </Button>
          </CardHeader>

          <CardContent className="flex flex-col gap-4">
            <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="queue-status-filter" className="text-label font-semibold text-text-muted">
                  Status
                </label>
                <NativeSelect
                  id="queue-status-filter"
                  value={statusFilter}
                  onChange={(event) => setStatusFilter(event.target.value)}
                  className="w-full sm:w-48"
                  disabled={!canQuery}
                >
                  {QUEUE_STATUS_FILTERS.map((option) => (
                    <option key={option.value || 'active'} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </NativeSelect>
              </div>

              {role !== 'DOCTOR' ? (
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="queue-doctor-filter" className="text-label font-semibold text-text-muted">
                    Doctor
                  </label>
                  <NativeSelect
                    id="queue-doctor-filter"
                    value={effectiveDoctorFilter}
                    onChange={(event) => handleDoctorFilterChange(event.target.value)}
                    className="w-full sm:w-60"
                    disabled={!canQuery || doctorsQuery.isPending}
                  >
                    <option value="">
                      {doctorsQuery.isPending ? 'Loading doctors...' : 'All doctors'}
                    </option>
                    {doctors.map((doctor) => (
                      <option key={doctor.id} value={doctor.id}>
                        {doctor.name}
                        {doctor.specialty ? ` - ${doctor.specialty}` : ''}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
              ) : null}

              {filtersActive ? (
                <Button variant="ghost" size="sm" onClick={clearFilters}>
                  Clear filters
                </Button>
              ) : null}

              <p role="status" aria-live="polite" className="tabular ml-auto text-label text-text-muted">
                {queueQuery.data
                  ? `${entries.length} ${entries.length === 1 ? 'entry' : 'entries'} shown`
                  : null}
              </p>
            </div>

            {showDirectoryError && !selectedDoctorMissing ? (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning bg-warning-tint px-3 py-2 text-body-sm text-text"
              >
                <span>
                  Doctors could not be loaded for filtering and allocation.{' '}
                  {actionErrorMessage(doctorsQuery.error, 'Try again.')}
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => doctorsQuery.refetch()}
                  loading={doctorsQuery.isFetching}
                >
                  Retry
                </Button>
              </div>
            ) : null}

            {showStaleAlert ? (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning bg-warning-tint px-3 py-2 text-body-sm text-text"
              >
                <span>
                  The queue could not refresh.{' '}
                  {actionErrorMessage(queueQuery.error, 'Check your connection and try again.')}
                  {lastLoadedLabel ? ` Showing the queue loaded at ${lastLoadedLabel}.` : ''}
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={handleManualRefresh}
                  loading={manualRefreshing}
                >
                  Retry
                </Button>
              </div>
            ) : null}

            {showBlockingError ? (
              <ErrorState
                title="Could not load the queue"
                description={actionErrorMessage(queueQuery.error, 'The queue could not be loaded.')}
                requestId={queueQuery.error?.requestId}
                onRetry={() => queueQuery.refetch()}
                retrying={queueQuery.isFetching}
              />
            ) : queueQuery.isPending ? (
              <QueueBoardSkeleton />
            ) : entries.length === 0 ? (
              emptyState
            ) : (
              <QueueBoardList
                entries={entries}
                generatedAt={effectiveGeneratedAt}
                nowMs={nowMs}
                timeZone={timeZone}
                role={role}
                ownDoctorId={ownDoctorId}
                canManage={canManage}
                pendingEntryId={pendingEntryId}
                pendingAction={pendingAction}
                onPrimary={handlePrimary}
                onOpenDialog={handleOpenDialog}
                onOpenDetail={setDetailId}
              />
            )}

            {queueQuery.data && generatedAt ? (
              <p className="tabular text-label text-text-muted">
                Queue snapshot from {formatClinicTime(new Date(generatedAt), timeZone)} ({timeZone}). Wait times
                update from the clinic clock.
              </p>
            ) : null}
          </CardContent>
        </Card>
      </div>

      {canManage ? (
        <WalkInDialog
          open={walkInOpen}
          onOpenChange={setWalkInOpen}
          clinicId={clinicId}
          timeZone={timeZone}
          doctors={doctors}
          doctorsLoading={doctorsQuery.isPending}
          doctorsError={doctorsQuery.isError}
          doctorsErrorMessage={actionErrorMessage(doctorsQuery.error, 'Doctors could not be loaded.')}
          onRetryDoctors={() => doctorsQuery.refetch()}
          onCreated={() => invalidateQueueData()}
        />
      ) : null}

      <QueueDetailDialog
        open={Boolean(detailId)}
        onClose={() => setDetailId(null)}
        entryId={detailId}
        clinicId={clinicId}
        timeZone={timeZone}
        polling={polling}
        doctorLabel={doctorLabel}
      />

      <SkipDialog
        open={skipOpen}
        onOpenChange={(next) => (next ? null : closeDialog())}
        entry={dialogEntry}
        timeZone={timeZone}
        onChanged={invalidateQueueData}
      />

      <CancelDialog
        open={cancelOpen}
        onOpenChange={(next) => (next ? null : closeDialog())}
        entry={dialogEntry}
        timeZone={timeZone}
        onChanged={invalidateQueueData}
      />

      <PriorityDialog
        open={priorityOpen}
        onOpenChange={(next) => (next ? null : closeDialog())}
        entry={dialogEntry}
        timeZone={timeZone}
        onChanged={invalidateQueueData}
      />

      <AllocateDialog
        open={allocateOpen}
        onOpenChange={(next) => (next ? null : closeDialog())}
        entry={dialogEntry}
        timeZone={timeZone}
        role={role}
        ownDoctorId={ownDoctorId}
        doctors={doctors}
        doctorsLoading={doctorsQuery.isPending}
        doctorsError={doctorsQuery.isError}
        doctorsErrorMessage={actionErrorMessage(doctorsQuery.error, 'Doctors could not be loaded.')}
        onRetryDoctors={() => doctorsQuery.refetch()}
        doctorLabel={doctorLabel}
        onChanged={invalidateQueueData}
      />

      <ReenterDialog
        open={reenterOpen}
        onOpenChange={(next) => (next ? null : closeDialog())}
        entry={dialogEntry}
        timeZone={timeZone}
        onChanged={invalidateQueueData}
      />
    </>
  );
}

export function QueuePage() {
  useDocumentTitle('Queue');
  const { data } = useMe();
  const activeClinic = data?.activeClinic || null;
  const role = activeClinic?.role || null;
  const timeZone = activeClinic?.timezone || 'Asia/Kathmandu';
  const now = useClock(WAIT_TICK_MS);
  const todayKey = toDateKey(now, timeZone);

  if (!activeClinic) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Queue" context="No active clinic is attached to this account." />
        <EmptyState
          title="No active clinic"
          description="The queue belongs to an active clinic membership. Ask a clinic administrator for an invitation, or choose an active clinic from the clinic switcher."
        />
      </div>
    );
  }

  const canRead = canReadQueue(role);
  const blockedReason =
    activeClinic.membershipStatus !== 'ACTIVE'
      ? 'Your membership at this clinic is not active. Ask a clinic administrator or switch to another clinic from the clinic switcher.'
      : activeClinic.status === 'SUSPENDED'
        ? 'This clinic is suspended. Queue access resumes when the clinic is reactivated.'
        : activeClinic.status !== 'ACTIVE'
          ? 'This clinic is still onboarding, so the queue is not available yet.'
          : null;

  if (!canRead) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Queue" context={`${activeClinic.displayName} | ${formatClinicDate(now, timeZone)}`} />
        <EmptyState
          title="The queue board is not available for this role"
          description="Queue access is limited to clinic admins, doctors, nurses, and receptionists. Your role can keep using the parts of OPDFlow assigned to it."
        />
      </div>
    );
  }

  if (blockedReason) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Queue" context={`${activeClinic.displayName} | ${formatClinicDate(now, timeZone)}`} />
        <div
          role="alert"
          className="flex items-start gap-3 rounded-lg border border-warning bg-warning-tint px-4 py-3 text-body-sm text-text"
        >
          <AlertTriangle aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-warning-strong" strokeWidth={1.75} />
          <div>
            <p className="font-semibold text-text">Queue access is unavailable</p>
            <p className="mt-0.5 text-text">{blockedReason}</p>
          </div>
        </div>
      </div>
    );
  }

  return <QueueBoardCard activeClinic={activeClinic} role={role} data={data} now={now} todayKey={todayKey} />;
}
