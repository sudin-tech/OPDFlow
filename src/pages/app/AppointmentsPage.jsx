import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { Card, CardContent } from '../../components/ui/Card.jsx';
import { EmptyState } from '../../components/ui/EmptyState.jsx';
import { ErrorState } from '../../components/ui/ErrorState.jsx';
import { Input } from '../../components/ui/Input.jsx';
import { NativeSelect } from '../../components/ui/NativeSelect.jsx';
import { PageHeader } from '../../components/ui/PageHeader.jsx';
import { SkeletonText } from '../../components/ui/Skeleton.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import { useMe } from '../../features/auth/use-me.js';
import { AppointmentDetailDialog } from '../../features/appointments/AppointmentDetailDialog.jsx';
import { DayAgenda, WeekBoard } from '../../features/appointments/AppointmentsCalendar.jsx';
import {
  APPOINTMENT_STATUS_OPTIONS,
  appointmentStatusLabel,
} from '../../features/appointments/appointment-labels.js';
import {
  fetchAppointmentDoctors,
  fetchAppointments,
  updateAppointment,
} from '../../features/appointments/appointments-api.js';
import { BookingDialog } from '../../features/appointments/BookingDialog.jsx';
import { CancelDialog } from '../../features/appointments/CancelDialog.jsx';
import { CheckInDialog } from '../../features/appointments/CheckInDialog.jsx';
import { RescheduleDialog } from '../../features/appointments/RescheduleDialog.jsx';
import { addDaysToDateKey, formatDateKey, startOfWeekDateKey, toDateKey, weekDateKeys } from '../../lib/clinic-date.js';
import { cn } from '../../lib/cn.js';
import { actionErrorMessage } from '../../lib/form-errors.js';
import { canManageAppointments, canReadAppointments } from '../../lib/roles.js';
import { useClock } from '../../lib/use-clock.js';
import { useDocumentTitle } from '../../lib/use-document-title.js';

const VIEW_BUTTON_BASE =
  'inline-flex min-h-11 items-center justify-center rounded-sm px-3 text-label font-semibold outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 md:min-h-9';

function statusSuccessTitle(status) {
  if (status === 'CONFIRMED') return 'Appointment confirmed';
  if (status === 'NO_SHOW') return 'Appointment marked no-show';
  if (status === 'COMPLETED') return 'Appointment completed';
  return `Appointment marked ${appointmentStatusLabel(status).toLowerCase()}`;
}

function ToolbarLabel({ htmlFor, children }) {
  return (
    <label htmlFor={htmlFor} className="text-label font-semibold text-text-muted">
      {children}
    </label>
  );
}

function AppointmentsBoard({ activeClinic, role }) {
  const clinicId = activeClinic.id;
  const timeZone = activeClinic.timezone || 'Asia/Kathmandu';
  const canManage = canManageAppointments(role);
  const now = useClock(60_000);
  const todayKey = toDateKey(now, timeZone);
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const [view, setView] = useState('day');
  const [dateKey, setDateKey] = useState(todayKey);
  const [doctorFilter, setDoctorFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [bookingOpen, setBookingOpen] = useState(false);
  const [detailId, setDetailId] = useState(null);
  const [checkInId, setCheckInId] = useState(null);
  const [rescheduleId, setRescheduleId] = useState(null);
  const [cancelId, setCancelId] = useState(null);

  const days = view === 'week' ? weekDateKeys(startOfWeekDateKey(dateKey)) : [dateKey];
  const from = days[0];
  const to = days[days.length - 1];

  const doctorsQuery = useQuery({
    queryKey: ['appointment-doctors', clinicId],
    queryFn: fetchAppointmentDoctors,
    enabled: canManage,
  });
  const doctors = doctorsQuery.data?.doctors || [];

  const appointmentsQuery = useQuery({
    queryKey: ['appointments', clinicId, from, to, doctorFilter, statusFilter],
    queryFn: () =>
      fetchAppointments({
        from,
        to,
        doctorId: doctorFilter || undefined,
        status: statusFilter || undefined,
        limit: 200,
      }),
    enabled: Boolean(clinicId && from && to),
  });

  const appointments = appointmentsQuery.data?.appointments || [];
  const displayTimeZone = appointmentsQuery.data?.range?.timezone || timeZone;

  const statusMutation = useMutation({
    mutationFn: ({ id, status, expectedVersion }) =>
      updateAppointment(id, { status, expectedVersion }),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['appointments', clinicId] });
      queryClient.invalidateQueries({ queryKey: ['patient', clinicId] });
      queryClient.invalidateQueries({ queryKey: ['patient-timeline', clinicId] });
      const appointment = data?.appointment;
      toast({
        title: statusSuccessTitle(appointment?.status),
        description: `${appointment?.patient?.fullName || 'The patient'} with ${
          appointment?.doctorName || 'the doctor'
        }.`,
        tone: 'success',
      });
    },
    onError: (error) => {
      toast({
        title: 'Appointment status was not changed',
        description: actionErrorMessage(error, 'The appointment could not be updated.'),
        tone: 'danger',
      });
      if (
        error?.code === 'VERSION_CONFLICT' ||
        error?.code === 'INVALID_STATUS_TRANSITION' ||
        error?.status === 404
      ) {
        queryClient.invalidateQueries({ queryKey: ['appointments', clinicId] });
      }
    },
  });

  const pendingVariables = statusMutation.isPending ? statusMutation.variables : null;
  const busyAppointmentId = pendingVariables?.id || null;
  const pendingStatus = pendingVariables?.status || null;

  function handleStatus(appointment, status) {
    if (statusMutation.isPending) return;
    statusMutation.mutate({ id: appointment.id, status, expectedVersion: appointment.version });
  }

  function appointmentById(id) {
    return appointments.find((appointment) => appointment.id === id) || null;
  }

  const detailAppointment = appointmentById(detailId);
  const checkInTarget = appointmentById(checkInId);
  const rescheduleTarget = appointmentById(rescheduleId);
  const cancelTarget = appointmentById(cancelId);

  function openCheckIn(appointment) {
    setDetailId(null);
    setCheckInId(appointment.id);
  }

  function openReschedule(appointment) {
    setDetailId(null);
    setRescheduleId(appointment.id);
  }

  function openCancel(appointment) {
    setDetailId(null);
    setCancelId(appointment.id);
  }

  function shiftPeriod(direction) {
    setDateKey(addDaysToDateKey(dateKey, (view === 'day' ? 1 : 7) * direction));
  }

  function clearFilters() {
    setDoctorFilter('');
    setStatusFilter('');
  }

  const filtersActive = Boolean(doctorFilter || statusFilter);
  const rangeLabel =
    view === 'day'
      ? formatDateKey(dateKey, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
      : `Week of ${formatDateKey(from, { day: 'numeric', month: 'short', year: 'numeric' })} to ${formatDateKey(
          to,
          { day: 'numeric', month: 'short', year: 'numeric' },
        )}`;

  const countLabel = appointmentsQuery.data
    ? `${appointments.length} ${appointments.length === 1 ? 'appointment' : 'appointments'} ${
        view === 'day' ? 'on this day' : 'this week'
      }`
    : 'Loading appointments…';

  const selectedDoctorMissing =
    doctorFilter && !doctorsQuery.isPending && !doctors.some((doctor) => doctor.id === doctorFilter);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Appointments"
        context={`${activeClinic.displayName} | ${
          role === 'DOCTOR' ? 'Your booked appointments' : 'Day and week calendar'
        }`}
        actions={
          canManage ? (
            <Button onClick={() => setBookingOpen(true)}>
              <Plus aria-hidden="true" className="size-4" />
              Book appointment
            </Button>
          ) : null
        }
      />

      <Card>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
            <div className="flex flex-col gap-1.5">
              <span className="text-label font-semibold text-text-muted" id="appointments-view-label">
                Calendar view
              </span>
              <div
                role="group"
                aria-labelledby="appointments-view-label"
                className="inline-flex w-fit items-center gap-1 rounded-md border border-border bg-surface-muted p-1"
              >
                <button
                  type="button"
                  aria-pressed={view === 'day'}
                  onClick={() => setView('day')}
                  className={cn(
                    VIEW_BUTTON_BASE,
                    view === 'day'
                      ? 'border border-border bg-surface text-text'
                      : 'text-text-muted hover:text-text',
                  )}
                >
                  Day
                </button>
                <button
                  type="button"
                  aria-pressed={view === 'week'}
                  onClick={() => setView('week')}
                  className={cn(
                    VIEW_BUTTON_BASE,
                    view === 'week'
                      ? 'border border-border bg-surface text-text'
                      : 'text-text-muted hover:text-text',
                  )}
                >
                  Week
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-end gap-2">
              <Button variant="secondary" onClick={() => shiftPeriod(-1)} aria-label={`Previous ${view}`}>
                <ChevronLeft aria-hidden="true" className="size-4" />
                Previous
              </Button>
              <Button
                variant="secondary"
                onClick={() => setDateKey(todayKey)}
                disabled={dateKey === todayKey}
              >
                Today
              </Button>
              <Button variant="secondary" onClick={() => shiftPeriod(1)} aria-label={`Next ${view}`}>
                Next
                <ChevronRight aria-hidden="true" className="size-4" />
              </Button>
            </div>

            <div className="flex flex-col gap-1.5">
              <ToolbarLabel htmlFor="appointments-date">
                {view === 'day' ? 'Date' : 'Week containing'}
              </ToolbarLabel>
              {/* unmistakable-disable UNM-29: ToolbarLabel renders the label htmlFor for this date input. */}
              <Input
                id="appointments-date"
                type="date"
                value={dateKey}
                onChange={(event) => {
                  if (event.target.value) setDateKey(event.target.value);
                }}
                className="w-full sm:w-44"
              />
            </div>

            {canManage ? (
              <div className="flex flex-col gap-1.5">
                <ToolbarLabel htmlFor="appointments-doctor">Doctor</ToolbarLabel>
                <NativeSelect
                  id="appointments-doctor"
                  value={doctorFilter}
                  onChange={(event) => setDoctorFilter(event.target.value)}
                  disabled={doctorsQuery.isPending}
                  className="w-full sm:w-56"
                >
                  <option value="">All doctors</option>
                  {selectedDoctorMissing ? (
                    <option value={doctorFilter}>Selected doctor (not active)</option>
                  ) : null}
                  {doctors.map((doctor) => (
                    <option key={doctor.id} value={doctor.id}>
                      {doctor.name}
                      {doctor.specialty ? ` - ${doctor.specialty}` : ''}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            ) : null}

            <div className="flex flex-col gap-1.5">
              <ToolbarLabel htmlFor="appointments-status">Status</ToolbarLabel>
              <NativeSelect
                id="appointments-status"
                value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value)}
                className="w-full sm:w-48"
              >
                <option value="">All statuses</option>
                {APPOINTMENT_STATUS_OPTIONS.map((status) => (
                  <option key={status} value={status}>
                    {appointmentStatusLabel(status)}
                  </option>
                ))}
              </NativeSelect>
            </div>

            {filtersActive ? (
              <Button variant="ghost" onClick={clearFilters} className="self-end">
                Clear filters
              </Button>
            ) : null}
          </div>

          {canManage && doctorsQuery.isError ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong"
            >
              <span>
                Doctors could not be loaded for filtering and booking.{' '}
                {actionErrorMessage(doctorsQuery.error, 'Try again.')}
              </span>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => doctorsQuery.refetch()}
                loading={doctorsQuery.isFetching}
              >
                Reload doctors
              </Button>
            </div>
          ) : null}

          {canManage && doctorsQuery.isSuccess && doctors.length === 0 ? (
            <p className="rounded-md border border-warning bg-warning-tint px-3 py-2 text-body-sm text-text">
              No active doctors are available in this clinic yet. Add a doctor or reactivate a doctor membership in
              Staff before booking appointments.
            </p>
          ) : null}
        </CardContent>
      </Card>

      <section aria-labelledby="appointments-range-heading" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 id="appointments-range-heading" className="text-section font-semibold text-text">
              {rangeLabel}
            </h2>
            <p className="mt-0.5 text-body-sm text-text-muted">
              {countLabel}
              {filtersActive ? ' matching the selected filters' : ''}
            </p>
          </div>
          {appointmentsQuery.isFetching && !appointmentsQuery.isPending ? (
            <p role="status" aria-live="polite" className="text-label text-text-muted">
              Refreshing appointments…
            </p>
          ) : null}
        </div>

        {appointmentsQuery.isPending ? (
          <div
            role="status"
            aria-live="polite"
            className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-5"
          >
            <span className="sr-only">Loading appointments</span>
            <SkeletonText lines={4} />
            <SkeletonText lines={4} />
            <SkeletonText lines={4} />
          </div>
        ) : appointmentsQuery.isError ? (
          <ErrorState
            title="Could not load appointments"
            description={actionErrorMessage(appointmentsQuery.error, 'The appointment calendar could not be loaded.')}
            requestId={appointmentsQuery.error?.requestId}
            onRetry={() => appointmentsQuery.refetch()}
            retrying={appointmentsQuery.isFetching}
          />
        ) : appointments.length === 0 ? (
          <EmptyState
            title={filtersActive ? 'No appointments match these filters' : 'No appointments booked'}
            description={
              filtersActive
                ? `No appointments in ${rangeLabel} match the selected doctor or status. Clear the filters or choose another date to see more.`
                : view === 'day'
                  ? `No appointments are booked for ${rangeLabel}. ${
                      canManage
                        ? 'Book a patient into an available doctor slot to see it on this calendar.'
                        : 'When patients are booked into your slots they will appear here.'
                    }`
                  : `No appointments are booked during ${rangeLabel}. ${
                      canManage
                        ? 'Book a patient or move to another week to see scheduled visits.'
                        : 'When patients are booked into your slots they will appear here.'
                    }`
            }
            action={
              filtersActive ? (
                <Button variant="secondary" onClick={clearFilters}>
                  Clear filters
                </Button>
              ) : canManage ? (
                <Button onClick={() => setBookingOpen(true)}>
                  <Plus aria-hidden="true" className="size-4" />
                  Book appointment
                </Button>
              ) : null
            }
          />
        ) : view === 'day' ? (
          <Card>
            <DayAgenda
              appointments={appointments}
              timeZone={displayTimeZone}
              role={role}
              busyAppointmentId={busyAppointmentId}
              pendingStatus={pendingStatus}
              onStatus={handleStatus}
              onCheckIn={openCheckIn}
              onReschedule={openReschedule}
              onCancel={openCancel}
            />
          </Card>
        ) : (
          <WeekBoard
            days={days}
            appointments={appointments}
            timeZone={displayTimeZone}
            todayKey={todayKey}
            onOpenAppointment={(appointment) => setDetailId(appointment.id)}
          />
        )}
      </section>

      {canManage ? (
        <>
          <BookingDialog
            open={bookingOpen}
            onOpenChange={setBookingOpen}
            clinicId={clinicId}
            timeZone={timeZone}
            doctors={doctors}
            doctorsLoading={doctorsQuery.isPending}
            doctorsError={doctorsQuery.isError}
            doctorsErrorMessage={actionErrorMessage(
              doctorsQuery.error,
              'Doctors could not be loaded. Try again before booking.',
            )}
            onRetryDoctors={() => doctorsQuery.refetch()}
            initialDateKey={dateKey}
            initialDoctorId={doctorFilter || ''}
            todayKey={todayKey}
            onBooked={(booked) => {
              if (booked?.scheduledStart) {
                setDateKey(toDateKey(new Date(booked.scheduledStart), timeZone));
              }
              setDoctorFilter('');
              setStatusFilter('');
            }}
          />
          <CheckInDialog
            open={Boolean(checkInTarget)}
            onOpenChange={(next) => {
              if (!next) setCheckInId(null);
            }}
            clinicId={clinicId}
            timeZone={timeZone}
            appointment={checkInTarget}
          />
          <RescheduleDialog
            open={Boolean(rescheduleTarget)}
            onOpenChange={(next) => {
              if (!next) setRescheduleId(null);
            }}
            clinicId={clinicId}
            timeZone={timeZone}
            appointment={rescheduleTarget}
            doctors={doctors}
            todayKey={todayKey}
          />
          <CancelDialog
            open={Boolean(cancelTarget)}
            onOpenChange={(next) => {
              if (!next) setCancelId(null);
            }}
            clinicId={clinicId}
            timeZone={timeZone}
            appointment={cancelTarget}
          />
        </>
      ) : null}

      <AppointmentDetailDialog
        open={Boolean(detailAppointment)}
        onClose={() => setDetailId(null)}
        appointment={detailAppointment}
        timeZone={displayTimeZone}
        role={role}
        busy={Boolean(detailAppointment) && busyAppointmentId === detailAppointment.id}
        pendingStatus={busyAppointmentId === detailAppointment?.id ? pendingStatus : null}
        onStatus={handleStatus}
        onCheckIn={openCheckIn}
        onReschedule={openReschedule}
        onCancel={openCancel}
      />
    </div>
  );
}

export function AppointmentsPage() {
  useDocumentTitle('Appointments');
  const { data } = useMe();
  const activeClinic = data?.activeClinic || null;
  const role = activeClinic?.role || null;

  if (!activeClinic || !canReadAppointments(role)) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Appointments" context="Appointment booking is available to clinic care teams." />
        <EmptyState
          title="Appointments are limited to clinic care teams"
          description="Clinic admins, doctors, nurses, and receptionists can view and manage appointments. Ask a clinic administrator if you need appointment access, or switch to a clinic where you hold one of those roles."
        />
      </div>
    );
  }

  if (role === 'DOCTOR' && !activeClinic.doctorId) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader
          title="Appointments"
          context={`${activeClinic.displayName} | Doctor calendar`}
        />
        <EmptyState
          title="No doctor profile is attached to your membership"
          description="Your clinic membership does not have a doctor profile yet, so your appointment calendar cannot be resolved. Ask a clinic administrator to update your role to Doctor, or re-accept an invitation with the Doctor role."
          action={
            <Button asChild variant="secondary">
              <Link to="/app/doctor">Open doctor settings</Link>
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <AppointmentsBoard
      key={activeClinic.id}
      activeClinic={activeClinic}
      role={role}
    />
  );
}
