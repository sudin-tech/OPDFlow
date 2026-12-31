import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Plus, RefreshCw } from 'lucide-react';
import { Badge } from '../../components/ui/Badge.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card.jsx';
import { EmptyState } from '../../components/ui/EmptyState.jsx';
import { ErrorState } from '../../components/ui/ErrorState.jsx';
import { NativeSelect } from '../../components/ui/NativeSelect.jsx';
import { PageHeader } from '../../components/ui/PageHeader.jsx';
import { SkeletonText } from '../../components/ui/Skeleton.jsx';
import { useMe } from '../../features/auth/use-me.js';
import { fetchAppointmentDoctors } from '../../features/appointments/appointments-api.js';
import { ConsultationRealtimeStatus } from '../../features/consultations/ConsultationRealtimeStatus.jsx';
import { StartConsultationDialog } from '../../features/consultations/StartConsultationDialog.jsx';
import {
  CONSULTATION_REALTIME_EVENTS,
  CONSULTATION_STATUS_FILTERS,
  combineRealtimeStatus,
  consultationStatusLabel,
  consultationStatusTone,
} from '../../features/consultations/consultation-utils.js';
import { fetchConsultations } from '../../features/consultations/consultations-api.js';
import { formatDateKey, toDateKey } from '../../lib/clinic-date.js';
import { actionErrorMessage } from '../../lib/form-errors.js';
import { formatClinicDate, formatClinicDateTime, formatClinicTime } from '../../lib/format.js';
import { canReadClinical, canWriteClinical } from '../../lib/roles.js';
import { realtimePollingInterval, useRealtimeTopicState } from '../../lib/use-realtime-channel.js';
import { useClock } from '../../lib/use-clock.js';
import { useDocumentTitle } from '../../lib/use-document-title.js';

const CONSULTATION_POLL_MS = 8_000;

function ConsultationListCard({ activeClinic, role, todayKey }) {
  const clinicId = activeClinic.id;
  const timeZone = activeClinic.timezone || 'Asia/Kathmandu';
  const navigate = useNavigate();
  const [dateKey, setDateKey] = useState(todayKey);
  const [statusFilter, setStatusFilter] = useState('');
  const [doctorFilter, setDoctorFilter] = useState('');
  const [startOpen, setStartOpen] = useState(false);

  const canQuery =
    Boolean(clinicId) &&
    activeClinic.membershipStatus === 'ACTIVE' &&
    activeClinic.status === 'ACTIVE';
  const canStart = canWriteClinical(role);
  const doctorId = role === 'DOCTOR' ? activeClinic.doctorId || null : null;

  const clinical = useRealtimeTopicState(canQuery ? `clinic:${clinicId}:clinical` : null, {
    events: CONSULTATION_REALTIME_EVENTS,
    queryKeys: [
      ['consultations', clinicId],
      ['consultation', clinicId],
      ['patient-timeline', clinicId],
    ],
    enabled: canQuery,
  });
  const doctor = useRealtimeTopicState(
    canQuery && role === 'DOCTOR' && doctorId ? `clinic:${clinicId}:doctor:${doctorId}` : null,
    {
      events: CONSULTATION_REALTIME_EVENTS,
      queryKeys: [
        ['consultations', clinicId],
        ['consultation', clinicId],
        ['patient-timeline', clinicId],
      ],
      enabled: canQuery && role === 'DOCTOR' && Boolean(doctorId),
    },
  );
  const realtimeStatus =
    role === 'DOCTOR'
      ? combineRealtimeStatus([clinical.status, doctor.status])
      : clinical.status;
  const realtimeStandby = role === 'DOCTOR' ? clinical.standby || doctor.standby : clinical.standby;

  const doctorsQuery = useQuery({
    queryKey: ['appointment-doctors', clinicId],
    queryFn: fetchAppointmentDoctors,
    enabled: canQuery && role === 'NURSE',
  });
  const doctors = useMemo(
    () => (doctorsQuery.data?.doctors || []).filter((doctor) => doctor.isActive !== false),
    [doctorsQuery.data],
  );
  const selectedDoctorMissing =
    Boolean(doctorFilter) && doctorsQuery.isSuccess && !doctors.some((doctor) => doctor.id === doctorFilter);
  const effectiveDoctorFilter = selectedDoctorMissing ? '' : doctorFilter;

  const consultationsQuery = useQuery({
    queryKey: ['consultations', clinicId, dateKey, effectiveDoctorFilter, statusFilter],
    queryFn: () =>
      fetchConsultations({
        date: dateKey || undefined,
        status: statusFilter || undefined,
        doctorId: role === 'NURSE' ? effectiveDoctorFilter || undefined : undefined,
      }),
    enabled: canQuery,
    refetchInterval: realtimePollingInterval(realtimeStatus, CONSULTATION_POLL_MS),
    refetchIntervalInBackground: false,
  });

  const consultations = consultationsQuery.data?.consultations || [];
  const filtersActive = dateKey !== todayKey || Boolean(statusFilter || effectiveDoctorFilter);

  function clearFilters() {
    setDateKey(todayKey);
    setStatusFilter('');
    setDoctorFilter('');
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Consultations"
        context={`${activeClinic.displayName} | ${formatClinicDate(new Date(`${todayKey}T00:00:00.000Z`), 'UTC')}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => consultationsQuery.refetch()}
              loading={consultationsQuery.isFetching && !consultationsQuery.isPending}
            >
              <RefreshCw aria-hidden="true" className="size-4" />
              Refresh
            </Button>
            {canStart ? (
              <Button onClick={() => setStartOpen(true)}>
                <Plus aria-hidden="true" className="size-4" />
                Start consultation
              </Button>
            ) : null}
          </div>
        }
      />

      <Card>
        <CardHeader>
          <CardTitle>Consultation schedule</CardTitle>
          <ConsultationRealtimeStatus
            status={realtimeStatus}
            standby={realtimeStandby}
            pollingSeconds={CONSULTATION_POLL_MS / 1000}
          />
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="consultation-date-filter" className="text-label font-semibold text-text-muted">
                Date
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="consultation-date-filter"
                  type="date"
                  value={dateKey}
                  onChange={(event) => setDateKey(event.target.value)}
                  className="min-h-11 rounded-md border border-border bg-surface px-3 text-body-sm text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 md:min-h-10"
                  disabled={!canQuery}
                />
                {dateKey !== todayKey ? (
                  <Button variant="ghost" size="sm" onClick={() => setDateKey(todayKey)}>
                    Today
                  </Button>
                ) : null}
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="consultation-status-filter" className="text-label font-semibold text-text-muted">
                Status
              </label>
              <NativeSelect
                id="consultation-status-filter"
                value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value)}
                className="w-full sm:w-48"
                disabled={!canQuery}
              >
                {CONSULTATION_STATUS_FILTERS.map((option) => (
                  <option key={option.value || 'all'} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </NativeSelect>
            </div>

            {role === 'NURSE' ? (
              <div className="flex flex-col gap-1.5">
                <label htmlFor="consultation-doctor-filter" className="text-label font-semibold text-text-muted">
                  Doctor
                </label>
                <NativeSelect
                  id="consultation-doctor-filter"
                  value={effectiveDoctorFilter}
                  onChange={(event) => setDoctorFilter(event.target.value)}
                  className="w-full sm:w-60"
                  disabled={!canQuery || doctorsQuery.isPending}
                >
                  <option value="">{doctorsQuery.isPending ? 'Loading doctors...' : 'All doctors'}</option>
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

            <p
              role="status"
              aria-live="polite"
              className="tabular self-center text-label text-text-muted sm:ml-auto"
            >
              {consultationsQuery.data
                ? `${consultations.length} ${consultations.length === 1 ? 'consultation' : 'consultations'} shown`
                : null}
            </p>
          </div>

          {role === 'NURSE' && doctorsQuery.isError ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning bg-warning-tint px-3 py-2 text-body-sm text-text"
            >
              <span>
                Doctors could not be loaded for filtering.{' '}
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

          {consultationsQuery.isError && !consultationsQuery.data ? (
            <ErrorState
              title="Could not load consultations"
              description={actionErrorMessage(
                consultationsQuery.error,
                'The consultation list could not be loaded.',
              )}
              requestId={consultationsQuery.error?.requestId}
              onRetry={() => consultationsQuery.refetch()}
              retrying={consultationsQuery.isFetching}
            />
          ) : consultationsQuery.isPending ? (
            <div
              role="status"
              aria-live="polite"
              className="flex flex-col gap-3 rounded-md border border-border px-4 py-4"
            >
              <span className="sr-only">Loading consultations</span>
              <SkeletonText lines={3} />
              <SkeletonText lines={3} />
            </div>
          ) : consultations.length === 0 ? (
            <EmptyState
              variant="plain"
              title="No consultations found"
              description={
                canStart
                  ? 'Start a consultation for a patient directly, or begin one from a called queue entry or checked-in appointment.'
                  : 'No consultations match these filters for the selected date. Adjust the date or filters to see other visits.'
              }
            />
          ) : (
            <ul className="flex flex-col gap-3">
              {consultations.map((consultation) => (
                <li
                  key={consultation.id}
                  className="rounded-md border border-border px-4 py-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="break-words text-body-sm font-semibold text-text">
                        {consultation.patient?.fullName || 'Patient'}
                      </p>
                      <p className="tabular mt-0.5 text-label text-text-muted">
                        {[
                          consultation.patient?.patientCode,
                          consultation.patient?.phone,
                          consultation.queueEntry?.tokenNumber
                            ? `Token ${consultation.queueEntry.tokenNumber}`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(' | ')}
                      </p>
                      <p className="mt-1 text-label text-text-muted">
                        {consultation.doctor?.name || 'Doctor'} | Started{' '}
                        {formatClinicDateTime(new Date(consultation.startedAt), timeZone)}
                        {consultation.completedAt
                          ? ` | Completed ${formatClinicTime(new Date(consultation.completedAt), timeZone)}`
                          : ''}
                      </p>
                      {consultation.chiefComplaint ? (
                        <p className="mt-1 break-words text-body-sm text-text">
                          <span className="font-semibold">Chief complaint:</span> {consultation.chiefComplaint}
                        </p>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={consultationStatusTone(consultation.status)}>
                        {consultationStatusLabel(consultation.status)}
                      </Badge>
                      <Button asChild variant="secondary" size="sm">
                        <Link
                          to={`/app/consultations/${consultation.id}`}
                          aria-label={`Open consultation for ${consultation.patient?.fullName || 'patient'}`}
                        >
                          Open workspace
                        </Link>
                      </Button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {canStart ? (
        <StartConsultationDialog
          open={startOpen}
          onOpenChange={setStartOpen}
          clinicId={clinicId}
          onStarted={(consultation) => {
            if (consultation?.id) navigate(`/app/consultations/${consultation.id}`);
          }}
        />
      ) : null}
    </div>
  );
}

export function ConsultationsPage() {
  useDocumentTitle('Consultations');
  const { data } = useMe();
  const activeClinic = data?.activeClinic || null;
  const role = activeClinic?.role || null;
  const timeZone = activeClinic?.timezone || 'Asia/Kathmandu';
  const now = useClock(60_000);
  const todayKey = toDateKey(now, timeZone);

  if (!activeClinic) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Consultations" context="No active clinic is attached to this account." />
        <EmptyState
          title="No active clinic"
          description="Consultations belong to an active clinic membership. Ask a clinic administrator for an invitation, or choose an active clinic from the clinic switcher."
        />
      </div>
    );
  }

  if (!canReadClinical(role)) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader
          title="Consultations"
          context={`${activeClinic.displayName} | ${formatDateKey(todayKey)}`}
        />
        <EmptyState
          title="Clinical workspace is limited to doctors and nurses"
          description="Clinical records are visible only to doctors and nurses. Reception, lab, and administrative roles keep using the queue, appointments, and patient directory."
        />
      </div>
    );
  }

  const blockedReason =
    activeClinic.membershipStatus !== 'ACTIVE'
      ? 'Your membership at this clinic is not active. Ask a clinic administrator or switch to another clinic from the clinic switcher.'
      : activeClinic.status === 'SUSPENDED'
        ? 'This clinic is suspended. Consultation access resumes when the clinic is reactivated.'
        : activeClinic.status !== 'ACTIVE'
          ? 'This clinic is still onboarding, so consultations are not available yet.'
          : null;

  if (blockedReason) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader
          title="Consultations"
          context={`${activeClinic.displayName} | ${formatDateKey(todayKey)}`}
        />
        <div
          role="alert"
          className="flex items-start gap-3 rounded-lg border border-warning bg-warning-tint px-4 py-3 text-body-sm text-text"
        >
          <AlertTriangle
            aria-hidden="true"
            className="mt-0.5 size-5 shrink-0 text-warning-strong"
            strokeWidth={1.75}
          />
          <div>
            <p className="font-semibold text-text">Consultation access is unavailable</p>
            <p className="mt-0.5 text-text">{blockedReason}</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <ConsultationListCard
      key={activeClinic.id}
      activeClinic={activeClinic}
      role={role}
      todayKey={todayKey}
    />
  );
}
