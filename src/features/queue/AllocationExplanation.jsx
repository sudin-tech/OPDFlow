import { Badge } from '../../components/ui/Badge.jsx';
import { formatClinicDateTime } from '../../lib/format.js';
import {
  allocationMethodLabel,
  allocationReasonLabel,
  formatLoadScore,
  formatMinuteOfDay,
} from './queue-labels.js';

function defaultDoctorLabel(id) {
  return id ? `Doctor ${String(id).slice(0, 8)}` : 'Unassigned';
}

function countLine(counts) {
  if (!counts) return null;
  const waiting = counts.waitingCount ?? 0;
  const inConsultation = counts.inConsultationCount ?? 0;
  const upcoming = counts.upcomingAppointmentsNextHour ?? 0;
  const active = counts.activeCount ?? waiting + inConsultation;
  return `${waiting} waiting, ${inConsultation} in consultation, ${upcoming} upcoming appointment${
    upcoming === 1 ? '' : 's'
  } in the next hour (${active} active)`;
}

/**
 * Human-readable rendering of the stored doctor allocation explanation. The
 * raw JSONB document stays on the allocation row for audit; this presents the
 * inputs, weights, candidates, and outcome without inventing data.
 */
export function AllocationExplanation({ allocation, doctorLabel = defaultDoctorLabel, timeZone = 'Asia/Kathmandu' }) {
  if (!allocation) {
    return (
      <p className="rounded-md border border-dashed border-border bg-surface px-3 py-3 text-body-sm text-text-muted">
        No doctor allocation is recorded for this entry. It stays in the waiting queue until a doctor is
        allocated automatically or manually.
      </p>
    );
  }

  const explanation =
    allocation.explanation && typeof allocation.explanation === 'object' ? allocation.explanation : null;
  const method = allocation.method || explanation?.method || 'AUTO';
  const chosenDoctorId = explanation?.chosenDoctorId || allocation.doctorId;
  const candidates = Array.isArray(explanation?.candidates) ? explanation.candidates : [];
  const manualLoad = explanation?.doctorLoad || null;
  const weights = explanation?.weights || null;

  return (
    <div className="flex flex-col gap-3 rounded-md border border-border bg-surface-muted px-3 py-3">
      <dl className="grid gap-x-6 gap-y-2 text-label sm:grid-cols-2">
        <div className="min-w-0">
          <dt className="font-semibold text-text-muted">Allocation method</dt>
          <dd className="mt-0.5 text-body-sm text-text">{allocationMethodLabel(method)}</dd>
        </div>
        <div className="min-w-0">
          <dt className="font-semibold text-text-muted">Doctor</dt>
          <dd className="mt-0.5 break-words text-body-sm text-text">{doctorLabel(chosenDoctorId)}</dd>
        </div>
        <div className="min-w-0">
          <dt className="font-semibold text-text-muted">Load score at allocation</dt>
          <dd className="tabular mt-0.5 text-body-sm text-text">{formatLoadScore(allocation.loadScore)}</dd>
        </div>
        <div className="min-w-0">
          <dt className="font-semibold text-text-muted">Allocated at</dt>
          <dd className="tabular mt-0.5 text-body-sm text-text">
            {allocation.allocatedAt ? formatClinicDateTime(new Date(allocation.allocatedAt), timeZone) : 'Unknown'}
          </dd>
        </div>
        {allocation.overrideReason ? (
          <div className="min-w-0 sm:col-span-2">
            <dt className="font-semibold text-text-muted">Override reason</dt>
            <dd className="mt-0.5 break-words text-body-sm text-text">{allocation.overrideReason}</dd>
          </div>
        ) : null}
      </dl>

      {explanation?.note ? <p className="text-body-sm text-text">{explanation.note}</p> : null}

      {manualLoad ? (
        <p className="text-body-sm text-text-muted">
          Doctor load at assignment: {countLine(manualLoad.counts)} = load{' '}
          <span className="tabular font-semibold text-text">{formatLoadScore(manualLoad.loadScore)}</span>.
        </p>
      ) : null}

      {explanation?.decision === 'NO_ELIGIBLE_DOCTOR' ? (
        <div role="status" className="rounded-sm border border-warning bg-warning-tint px-3 py-2 text-body-sm text-text">
          <p className="font-semibold">No eligible doctor was available</p>
          <p className="mt-0.5">{explanation.message || 'The entry stays in the waiting queue.'}</p>
          {explanation.reason ? (
            <p className="mt-1 text-label text-text-muted">Reason: {allocationReasonLabel(explanation.reason)}</p>
          ) : null}
        </div>
      ) : null}

      {candidates.length > 0 ? (
        <div>
          <p className="text-label font-semibold text-text-muted">Candidates considered</p>
          <ul className="mt-1.5 flex flex-col divide-y divide-border rounded-sm border border-border bg-surface">
            {candidates.map((candidate) => (
              <li key={candidate.doctorId} className="flex flex-col gap-1 px-3 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="break-words text-body-sm font-semibold text-text">
                    {doctorLabel(candidate.doctorId)}
                  </span>
                  <Badge tone={candidate.eligible ? 'success' : 'neutral'}>
                    {candidate.eligible ? 'Eligible' : 'Not eligible'}
                  </Badge>
                </div>
                <p className="tabular text-label text-text-muted">
                  Load {formatLoadScore(candidate.loadScore)}
                  {candidate.availabilityStartMinutes !== null &&
                  candidate.availabilityStartMinutes !== undefined
                    ? ` | available from ${formatMinuteOfDay(candidate.availabilityStartMinutes)}`
                    : ' | no active window in 60 min'}
                </p>
                {candidate.counts ? <p className="text-label text-text-muted">{countLine(candidate.counts)}</p> : null}
                {!candidate.eligible && candidate.reasons?.length > 0 ? (
                  <p className="text-label text-text-muted">
                    Why not: {allocationReasonLabel(candidate.reasons.join(','))}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <p className="text-label text-text-muted">
        Load formula: waiting × {weights?.waitingCount ?? 1} + in consultation ×{' '}
        {weights?.inConsultationCount ?? 1.5} + upcoming appointments in the next hour ×{' '}
        {weights?.upcomingAppointmentsNextHour ?? 0.5}. Capacity:{' '}
        {explanation?.capacity?.maxActiveQueuePerDoctor ?? 12} active entries per doctor; allocation window{' '}
        {explanation?.availabilityWindowMinutes ?? 60} minutes.
      </p>
    </div>
  );
}
