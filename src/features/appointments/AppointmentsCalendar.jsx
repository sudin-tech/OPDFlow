import { Link } from 'react-router';
import { Badge } from '../../components/ui/Badge.jsx';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from '../../components/ui/Table.jsx';
import { toDateKey } from '../../lib/clinic-date.js';
import { formatClinicTime } from '../../lib/format.js';
import { AppointmentActions } from './AppointmentActions.jsx';
import { appointmentStatusLabel, appointmentStatusTone } from './appointment-labels.js';

function visitLabel(appointment) {
  return (
    appointment.serviceName ||
    (appointment.departmentName ? appointment.departmentName : 'Doctor default consultation length')
  );
}

function DayActions({
  appointment,
  role,
  busyAppointmentId,
  pendingStatus,
  onStatus,
  onCheckIn,
  onReschedule,
  onCancel,
}) {
  const busy = appointment.id === busyAppointmentId;
  return (
    <AppointmentActions
      appointment={appointment}
      role={role}
      busy={busy}
      pendingStatus={busy ? pendingStatus : null}
      onStatus={onStatus}
      onCheckIn={onCheckIn}
      onReschedule={onReschedule}
      onCancel={onCancel}
    />
  );
}

/** Accessible day agenda: a table on desktop and stacked cards on mobile. */
export function DayAgenda({
  appointments,
  timeZone,
  role,
  busyAppointmentId,
  pendingStatus,
  onStatus,
  onCheckIn,
  onReschedule,
  onCancel,
}) {
  const actionProps = {
    role,
    busyAppointmentId,
    pendingStatus,
    onStatus,
    onCheckIn,
    onReschedule,
    onCancel,
  };

  return (
    <>
      <div className="hidden md:block">
        <Table caption="Appointments for the selected day">
          <TableHead>
            <TableRow>
              <TableHeaderCell>Time</TableHeaderCell>
              <TableHeaderCell>Patient</TableHeaderCell>
              <TableHeaderCell>Doctor and visit</TableHeaderCell>
              <TableHeaderCell>Status</TableHeaderCell>
              <TableHeaderCell className="text-right">Actions</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {appointments.map((appointment) => (
              <TableRow key={appointment.id} className="align-top">
                <TableCell className="whitespace-nowrap align-top">
                  <p className="tabular font-semibold text-text">
                    {formatClinicTime(new Date(appointment.scheduledStart), timeZone)}
                  </p>
                  <p className="tabular text-label text-text-muted">
                    to {formatClinicTime(new Date(appointment.scheduledEnd), timeZone)}
                  </p>
                </TableCell>
                <TableCell className="align-top">
                  <Link
                    to={`/app/patients/${appointment.patientId}`}
                    className="break-words font-semibold text-brand-700 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
                  >
                    {appointment.patient?.fullName || 'Patient'}
                  </Link>
                  <p className="tabular mt-0.5 text-label text-text-muted">
                    {appointment.patient?.patientCode || 'No code'}
                  </p>
                  {appointment.patient?.phone ? (
                    <p className="tabular text-label text-text-muted">{appointment.patient.phone}</p>
                  ) : null}
                </TableCell>
                <TableCell className="align-top">
                  <p className="text-text">{appointment.doctorName}</p>
                  <p className="mt-0.5 text-label text-text-muted">
                    {visitLabel(appointment)}
                    {appointment.serviceName && appointment.departmentName
                      ? ` | ${appointment.departmentName}`
                      : ''}
                  </p>
                  {appointment.reason ? (
                    <p className="mt-1 break-words text-label text-text">{appointment.reason}</p>
                  ) : null}
                </TableCell>
                <TableCell className="align-top">
                  <Badge tone={appointmentStatusTone(appointment.status)}>
                    {appointmentStatusLabel(appointment.status)}
                  </Badge>
                  {appointment.queueEntry ? (
                    <p className="tabular mt-1 text-label font-semibold text-text">
                      Token {appointment.queueEntry.tokenNumber}
                    </p>
                  ) : null}
                </TableCell>
                <TableCell className="align-top">
                  <div className="flex min-w-56 justify-end">
                    <DayActions appointment={appointment} {...actionProps} />
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <ul className="divide-y divide-border md:hidden">
        {appointments.map((appointment) => (
          <li key={appointment.id} className="flex flex-col gap-3 px-4 py-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <p className="tabular text-body-sm font-semibold text-text">
                {formatClinicTime(new Date(appointment.scheduledStart), timeZone)} to{' '}
                {formatClinicTime(new Date(appointment.scheduledEnd), timeZone)}
              </p>
              <Badge tone={appointmentStatusTone(appointment.status)}>
                {appointmentStatusLabel(appointment.status)}
              </Badge>
            </div>
            <div className="min-w-0">
              <Link
                to={`/app/patients/${appointment.patientId}`}
                className="inline-flex min-h-11 items-center break-words text-body-sm font-semibold text-brand-700 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
              >
                {appointment.patient?.fullName || 'Patient'}
              </Link>
              <p className="tabular text-label text-text-muted">
                {appointment.patient?.patientCode || 'No code'}
                {appointment.patient?.phone ? ` | ${appointment.patient.phone}` : ''}
              </p>
            </div>
            <div className="min-w-0">
              <p className="text-body-sm text-text">{appointment.doctorName}</p>
              <p className="mt-0.5 text-label text-text-muted">
                {visitLabel(appointment)}
                {appointment.serviceName && appointment.departmentName
                  ? ` | ${appointment.departmentName}`
                  : ''}
              </p>
              {appointment.reason ? (
                <p className="mt-1 break-words text-label text-text">{appointment.reason}</p>
              ) : null}
              {appointment.queueEntry ? (
                <p className="tabular mt-1 text-label font-semibold text-text">
                  Token {appointment.queueEntry.tokenNumber}
                </p>
              ) : null}
            </div>
            <DayActions appointment={appointment} {...actionProps} />
          </li>
        ))}
      </ul>
    </>
  );
}

/** Seven-day overview with compact appointment chips that open the detail dialog. */
export function WeekBoard({ days, appointments, timeZone, todayKey, onOpenAppointment }) {
  const byDay = new Map(days.map((day) => [day, []]));
  for (const appointment of appointments) {
    const key = toDateKey(new Date(appointment.scheduledStart), timeZone);
    if (byDay.has(key)) byDay.get(key).push(appointment);
  }

  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
      {days.map((day) => {
        const items = byDay.get(day) || [];
        const isToday = day === todayKey;
        return (
          <section
            key={day}
            aria-label={`${formatLongDay(day)}${isToday ? ', today' : ''}`}
            className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-surface p-3"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-body-sm font-semibold text-text">{shortWeekday(day)}</h3>
                <p className="tabular text-label text-text-muted">{shortDayMonth(day)}</p>
              </div>
              {isToday ? <Badge tone="brand">Today</Badge> : null}
            </div>
            <p className="tabular text-label text-text-muted">
              {items.length} {items.length === 1 ? 'appointment' : 'appointments'}
            </p>
            {items.length === 0 ? (
              <p className="rounded-md border border-dashed border-border px-2.5 py-3 text-label text-text-muted">
                No appointments
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {items.map((appointment) => (
                  <li key={appointment.id}>
                    <button
                      type="button"
                      onClick={() => onOpenAppointment(appointment)}
                      className="flex min-h-11 w-full flex-col items-start gap-1 rounded-md border border-border bg-surface px-2.5 py-2 text-left outline-none hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
                    >
                      <span className="tabular text-label font-semibold text-text">
                        {formatClinicTime(new Date(appointment.scheduledStart), timeZone)}
                      </span>
                      <span className="break-words text-label font-semibold text-brand-700">
                        {appointment.patient?.fullName || 'Patient'}
                      </span>
                      <span className="break-words text-label text-text-muted">{appointment.doctorName}</span>
                      <Badge tone={appointmentStatusTone(appointment.status)}>
                        {appointmentStatusLabel(appointment.status)}
                      </Badge>
                      {appointment.queueEntry ? (
                        <span className="tabular text-label text-text-muted">
                          Token {appointment.queueEntry.tokenNumber}
                        </span>
                      ) : null}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}

const WEEKDAY_FORMATTER = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short' });
const DAY_MONTH_FORMATTER = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  day: 'numeric',
  month: 'short',
});
const LONG_DAY_FORMATTER = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
});

function dayAsUtc(dayKey) {
  return new Date(`${dayKey}T00:00:00.000Z`);
}

function shortWeekday(dayKey) {
  return WEEKDAY_FORMATTER.format(dayAsUtc(dayKey));
}

function shortDayMonth(dayKey) {
  return DAY_MONTH_FORMATTER.format(dayAsUtc(dayKey));
}

function formatLongDay(dayKey) {
  return LONG_DAY_FORMATTER.format(dayAsUtc(dayKey));
}
