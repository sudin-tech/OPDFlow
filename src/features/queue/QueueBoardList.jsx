import { Eye } from 'lucide-react';
import { Badge } from '../../components/ui/Badge.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Skeleton } from '../../components/ui/Skeleton.jsx';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from '../../components/ui/Table.jsx';
import { formatClinicTime } from '../../lib/format.js';
import { QueueRowActions } from './QueueRowActions.jsx';
import {
  describeScore,
  displayedWaitSeconds,
  formatWaitDuration,
  queuePriorityLabel,
  queuePriorityTone,
  queueStatusLabel,
  queueStatusTone,
} from './queue-labels.js';

function TokenCell({ entry }) {
  return (
    <span className="inline-flex min-w-12 flex-col items-center rounded-md border border-border bg-surface px-2 py-1 leading-none">
      <span className="text-label font-semibold text-text-muted">Token</span>
      <span className="tabular mt-0.5 text-section font-bold text-text">{entry.tokenNumber}</span>
    </span>
  );
}

function PatientIdentity({ entry, onOpenDetail }) {
  const name = entry.patient?.fullName || 'Patient';
  const meta = [entry.patient?.patientCode, entry.patient?.phone].filter(Boolean).join(' | ');
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        onOpenDetail(entry.id);
      }}
      className="flex min-h-11 min-w-0 flex-col items-start justify-center rounded-sm text-left outline-none hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
      aria-label={`Open details for token ${entry.tokenNumber}, ${name}`}
    >
      <span className="max-w-full break-words text-body-sm font-semibold text-text">{name}</span>
      {meta ? <span className="tabular max-w-full break-words text-label font-normal text-text-muted">{meta}</span> : null}
    </button>
  );
}

function PriorityCell({ entry }) {
  return (
    <div className="flex flex-col items-start gap-0.5">
      <Badge tone={queuePriorityTone(entry.priority)}>{queuePriorityLabel(entry.priority)}</Badge>
      <span className="tabular text-label text-text-muted" title={describeScore(entry)}>
        Score {Number(entry.score || 0).toFixed(1)}
      </span>
    </div>
  );
}

function WaitCell({ entry, generatedAt, nowMs, timeZone }) {
  const seconds = displayedWaitSeconds(entry, generatedAt, nowMs);
  return (
    <div className="flex flex-col gap-0.5">
      <span className="tabular text-body-sm font-semibold text-text">{formatWaitDuration(seconds)}</span>
      <span className="tabular text-label text-text-muted">
        Since {formatClinicTime(new Date(entry.waitingSince), timeZone)}
      </span>
      {entry.carriedWaitSeconds > 0 ? (
        <span className="text-label text-text-muted">
          Includes {formatWaitDuration(entry.carriedWaitSeconds)} carried
        </span>
      ) : null}
    </div>
  );
}

function DoctorCell({ entry }) {
  const doctorName = entry.doctor?.name || null;
  const scope = [entry.departmentName, entry.serviceName].filter(Boolean).join(' | ');
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span
        className={
          doctorName
            ? 'break-words text-body-sm text-text'
            : 'text-body-sm font-semibold text-warning-strong'
        }
      >
        {doctorName || 'Unassigned'}
      </span>
      {scope ? <span className="break-words text-label text-text-muted">{scope}</span> : null}
    </div>
  );
}

function StageCell({ entry }) {
  return (
    <div className="flex flex-col items-start gap-0.5">
      <Badge tone={queueStatusTone(entry.status)}>{queueStatusLabel(entry.status)}</Badge>
      {entry.reentryOfId ? <span className="text-label text-text-muted">Re-entered today</span> : null}
    </div>
  );
}

function RowActions({
  entry,
  role,
  ownDoctorId,
  canManage,
  busy,
  pendingAction,
  onPrimary,
  onOpenDialog,
  onOpenDetail,
}) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <Button
        variant="ghost"
        size="sm"
        onClick={() => onOpenDetail(entry.id)}
        aria-label={`Details for token ${entry.tokenNumber}`}
      >
        <Eye aria-hidden="true" className="size-4" />
        Details
      </Button>
      <QueueRowActions
        entry={entry}
        role={role}
        ownDoctorId={ownDoctorId}
        canManage={canManage}
        busy={busy}
        pendingAction={pendingAction}
        onPrimary={onPrimary}
        onOpenDialog={onOpenDialog}
      />
    </div>
  );
}

/** Desktop table plus mobile stacked cards for the ordered queue board. */
export function QueueBoardList({
  entries,
  generatedAt,
  nowMs,
  timeZone,
  role,
  ownDoctorId,
  canManage,
  pendingEntryId,
  pendingAction,
  onPrimary,
  onOpenDialog,
  onOpenDetail,
}) {
  return (
    <>
      <div className="hidden md:block">
        <Table caption="Today's queue ordered by effective priority score">
          <TableHead>
            <TableRow>
              <TableHeaderCell className="w-20">Token</TableHeaderCell>
              <TableHeaderCell>Patient</TableHeaderCell>
              <TableHeaderCell>Priority</TableHeaderCell>
              <TableHeaderCell>Stage</TableHeaderCell>
              <TableHeaderCell>Wait</TableHeaderCell>
              <TableHeaderCell>Doctor</TableHeaderCell>
              <TableHeaderCell className="text-right">Actions</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {entries.map((entry) => {
              const busy = pendingEntryId === entry.id;
              return (
                <TableRow
                  key={entry.id}
                  tabIndex={0}
                  onClick={(event) => {
                    if (event.target.closest?.('button, a, [role="menu"]')) return;
                    onOpenDetail(entry.id);
                  }}
                  onKeyDown={(event) => {
                    if (event.target !== event.currentTarget) return;
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      onOpenDetail(entry.id);
                    }
                  }}
                  className="cursor-pointer align-top outline-none hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand-600"
                >
                  <TableCell className="whitespace-nowrap align-middle">
                    <TokenCell entry={entry} />
                  </TableCell>
                  <TableCell className="min-w-40 align-middle">
                    <PatientIdentity entry={entry} onOpenDetail={onOpenDetail} />
                  </TableCell>
                  <TableCell className="align-middle">
                    <PriorityCell entry={entry} />
                  </TableCell>
                  <TableCell className="align-middle">
                    <StageCell entry={entry} />
                  </TableCell>
                  <TableCell className="whitespace-nowrap align-middle">
                    <WaitCell entry={entry} generatedAt={generatedAt} nowMs={nowMs} timeZone={timeZone} />
                  </TableCell>
                  <TableCell className="min-w-36 align-middle">
                    <DoctorCell entry={entry} />
                  </TableCell>
                  <TableCell className="text-right align-middle">
                    <RowActions
                      entry={entry}
                      role={role}
                      ownDoctorId={ownDoctorId}
                      canManage={canManage}
                      busy={busy}
                      pendingAction={busy ? pendingAction : null}
                      onPrimary={onPrimary}
                      onOpenDialog={onOpenDialog}
                      onOpenDetail={onOpenDetail}
                    />
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>

      <ul className="flex flex-col divide-y divide-border md:hidden" aria-label="Today's queue">
        {entries.map((entry) => {
          const busy = pendingEntryId === entry.id;
          const patientName = entry.patient?.fullName || 'Patient';
          const meta = [entry.patient?.patientCode, entry.patient?.phone].filter(Boolean).join(' | ');
          return (
            <li key={entry.id} className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <TokenCell entry={entry} />
                  <div className="min-w-0">
                    <p className="break-words text-body-sm font-semibold text-text">{patientName}</p>
                    {meta ? <p className="tabular break-words text-label text-text-muted">{meta}</p> : null}
                  </div>
                </div>
                <StageCell entry={entry} />
              </div>

              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-label">
                <div className="min-w-0">
                  <dt className="font-semibold text-text-muted">Priority</dt>
                  <dd className="mt-1">
                    <PriorityCell entry={entry} />
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="font-semibold text-text-muted">Wait</dt>
                  <dd className="mt-1">
                    <WaitCell entry={entry} generatedAt={generatedAt} nowMs={nowMs} timeZone={timeZone} />
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="font-semibold text-text-muted">Doctor</dt>
                  <dd className="mt-1">
                    <DoctorCell entry={entry} />
                  </dd>
                </div>
              </dl>

              <div className="flex flex-wrap items-center justify-end gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => onOpenDetail(entry.id)}
                  aria-label={`Details for token ${entry.tokenNumber}`}
                >
                  <Eye aria-hidden="true" className="size-4" />
                  Details
                </Button>
                <QueueRowActions
                  entry={entry}
                  role={role}
                  ownDoctorId={ownDoctorId}
                  canManage={canManage}
                  busy={busy}
                  pendingAction={busy ? pendingAction : null}
                  onPrimary={onPrimary}
                  onOpenDialog={onOpenDialog}
                />
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}

export function QueueBoardSkeleton() {
  return (
    <div role="status" aria-live="polite" className="flex flex-col gap-4 p-4">
      <span className="sr-only">Loading today&apos;s queue</span>
      {Array.from({ length: 5 }, (_, index) => (
        <div key={index} className="flex items-center gap-4">
          <Skeleton className="size-12 shrink-0" />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Skeleton className="h-3.5 w-1/3" />
            <Skeleton className="h-3 w-1/4" />
          </div>
          <Skeleton className="hidden h-6 w-20 shrink-0 sm:block" />
          <Skeleton className="hidden h-6 w-24 shrink-0 md:block" />
          <Skeleton className="h-8 w-20 shrink-0" />
        </div>
      ))}
    </div>
  );
}
