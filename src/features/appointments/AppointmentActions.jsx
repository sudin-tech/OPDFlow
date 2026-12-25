import { CalendarClock, Check, CheckCheck, LogIn, UserX, X } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { canManageAppointments } from '../../lib/roles.js';
import {
  STATUS_ACTION_LABELS,
  availableStatusActions,
  canCancelStatus,
  canCheckInStatus,
  canRescheduleStatus,
} from './appointment-labels.js';

const STATUS_ICONS = {
  CONFIRMED: Check,
  NO_SHOW: UserX,
  COMPLETED: CheckCheck,
};

const STATUS_ARIA_VERBS = {
  CONFIRMED: 'Confirm appointment for',
  NO_SHOW: 'Mark no-show for',
  COMPLETED: 'Mark completed for',
};

/**
 * Role-aware appointment actions. Staff (clinic admin, nurse, receptionist)
 * manage the front-desk lifecycle; doctors can only move the status of their
 * own appointments. The API re-checks every rule.
 */
export function AppointmentActions({
  appointment,
  role,
  busy = false,
  pendingStatus = null,
  onStatus,
  onCheckIn,
  onReschedule,
  onCancel,
}) {
  const canManage = canManageAppointments(role);
  const canChangeStatus = canManage || role === 'DOCTOR';
  const patientName = appointment.patient?.fullName || 'this patient';
  const statusActions = canChangeStatus ? availableStatusActions(appointment.status) : [];
  const primaryStatusActions = statusActions.filter((status) => status !== 'NO_SHOW');
  const secondaryStatusActions = statusActions.filter((status) => status === 'NO_SHOW');
  const showCheckIn = canManage && canCheckInStatus(appointment.status);
  const showReschedule = canManage && canRescheduleStatus(appointment.status);
  const showCancel = canManage && canCancelStatus(appointment.status);

  const hasAny =
    primaryStatusActions.length > 0 ||
    secondaryStatusActions.length > 0 ||
    showCheckIn ||
    showReschedule ||
    showCancel;

  if (!hasAny) {
    return (
      <span className="text-label text-text-muted">
        No actions available while this appointment is {appointment.status.toLowerCase().replaceAll('_', ' ')}.
      </span>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {primaryStatusActions.map((status) => {
        const Icon = STATUS_ICONS[status] || Check;
        return (
          <Button
            key={status}
            size="sm"
            variant="primary"
            disabled={busy}
            loading={pendingStatus === status}
            aria-label={`${STATUS_ARIA_VERBS[status] || STATUS_ACTION_LABELS[status]} ${patientName}`}
            onClick={() => onStatus(appointment, status)}
          >
            {pendingStatus === status ? null : <Icon aria-hidden="true" className="size-4" />}
            {STATUS_ACTION_LABELS[status]}
          </Button>
        );
      })}

      {showCheckIn ? (
        <Button
          size="sm"
          variant="primary"
          disabled={busy}
          aria-label={`Check in ${patientName}`}
          onClick={() => onCheckIn(appointment)}
        >
          <LogIn aria-hidden="true" className="size-4" />
          Check in
        </Button>
      ) : null}

      {showReschedule ? (
        <Button
          size="sm"
          variant="secondary"
          disabled={busy}
          aria-label={`Reschedule appointment for ${patientName}`}
          onClick={() => onReschedule(appointment)}
        >
          <CalendarClock aria-hidden="true" className="size-4" />
          Reschedule
        </Button>
      ) : null}

      {showCancel ? (
        <Button
          size="sm"
          variant="secondary"
          disabled={busy}
          aria-label={`Cancel appointment for ${patientName}`}
          onClick={() => onCancel(appointment)}
        >
          <X aria-hidden="true" className="size-4" />
          Cancel
        </Button>
      ) : null}

      {secondaryStatusActions.map((status) => {
        const Icon = STATUS_ICONS[status] || UserX;
        return (
          <Button
            key={status}
            size="sm"
            variant="secondary"
            disabled={busy}
            loading={pendingStatus === status}
            aria-label={`${STATUS_ARIA_VERBS[status] || STATUS_ACTION_LABELS[status]} ${patientName}`}
            onClick={() => onStatus(appointment, status)}
          >
            {pendingStatus === status ? null : <Icon aria-hidden="true" className="size-4" />}
            {STATUS_ACTION_LABELS[status]}
          </Button>
        );
      })}
    </div>
  );
}
