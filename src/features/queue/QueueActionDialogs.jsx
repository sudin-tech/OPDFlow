import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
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
import { Field } from '../../components/ui/Field.jsx';
import { NativeSelect } from '../../components/ui/NativeSelect.jsx';
import { Textarea } from '../../components/ui/Textarea.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import { actionErrorMessage, toFieldErrors } from '../../lib/form-errors.js';
import { formatClinicDateTime } from '../../lib/format.js';
import { useClock } from '../../lib/use-clock.js';
import { AllocationExplanation } from './AllocationExplanation.jsx';
import {
  allocateQueueEntry,
  cancelQueueEntry,
  changeQueuePriority,
  reenterQueueEntry,
  skipQueueEntry,
} from './queue-api.js';
import {
  QUEUE_PRIORITY_LABELS,
  QUEUE_PRIORITY_OPTIONS,
  SKIP_REASON_OPTIONS,
  effectiveWaitSecondsAt,
  formatWaitDuration,
  queuePriorityLabel,
  queuePriorityTone,
  queueStatusLabel,
} from './queue-labels.js';

function FormErrorAlert({ message }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong"
    >
      {message}
    </div>
  );
}

function EntrySummary({ entry, timeZone }) {
  const patientName = entry.patient?.fullName || 'Patient';
  return (
    <div className="rounded-md border border-border bg-surface-muted px-3 py-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="break-words text-body-sm font-semibold text-text">
          Token {entry.tokenNumber} | {patientName}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={queuePriorityTone(entry.priority)}>{queuePriorityLabel(entry.priority)}</Badge>
          <Badge tone="neutral">{queueStatusLabel(entry.status)}</Badge>
        </div>
      </div>
      <p className="tabular mt-0.5 text-label text-text-muted">
        {entry.patient?.patientCode ? `${entry.patient.patientCode} | ` : ''}
        Waiting since {formatClinicDateTime(new Date(entry.waitingSince), timeZone)}
        {entry.doctor?.name ? ` | ${entry.doctor.name}` : ' | No doctor assigned'}
      </p>
    </div>
  );
}

function focusField(id) {
  if (typeof document === 'undefined') return;
  const element = document.getElementById(id);
  if (element) element.focus();
}

/* -------------------------------------------------------------------------- */
/* Skip                                                                       */
/* -------------------------------------------------------------------------- */

function SkipPanel({ entry, timeZone, onClose, onChanged }) {
  const { toast } = useToast();
  const [reasonCode, setReasonCode] = useState('PATIENT_NOT_PRESENT');
  const [formError, setFormError] = useState(null);

  const mutation = useMutation({
    mutationFn: () => skipQueueEntry(entry.id, { reasonCode, expectedVersion: entry.version }),
    onSuccess: () => {
      onChanged();
      toast({
        title: 'Patient skipped',
        description: `Token ${entry.tokenNumber} was marked skipped. It can be re-entered on the same clinic day.`,
        tone: 'success',
      });
      onClose();
    },
    onError: (error) => {
      setFormError(actionErrorMessage(error, 'The patient could not be skipped.'));
      if (
        error?.code === 'VERSION_CONFLICT' ||
        error?.code === 'INVALID_STATUS_TRANSITION' ||
        error?.status === 404 ||
        error?.status === 403
      ) {
        onChanged();
      }
    },
  });

  return (
    <div className="mt-4 flex flex-col gap-4">
      <EntrySummary entry={entry} timeZone={timeZone} />
      <p className="text-body-sm text-text-muted">
        Skipping removes the entry from the active queue but keeps the waiting time already accumulated. If the
        patient returns later today, staff can re-enter the queue with that wait credit carried forward.
      </p>
      <FormErrorAlert message={formError} />
      <Field id="queue-skip-reason" label="Reason">
        <NativeSelect
          id="queue-skip-reason"
          value={reasonCode}
          onChange={(event) => setReasonCode(event.target.value)}
          disabled={mutation.isPending}
        >
          {SKIP_REASON_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <DialogFooter>
        <Button variant="secondary" onClick={onClose} disabled={mutation.isPending}>
          Go back
        </Button>
        <Button onClick={() => mutation.mutate()} loading={mutation.isPending}>
          {mutation.isPending ? 'Skipping…' : 'Skip patient'}
        </Button>
      </DialogFooter>
    </div>
  );
}

export function SkipDialog({ open, onOpenChange, entry, timeZone, onChanged }) {
  return (
    <Dialog open={open} onOpenChange={(next) => (open ? onOpenChange(next) : null)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Skip patient</DialogTitle>
          <DialogDescription>
            Mark this patient as skipped. They leave the active queue and can be re-entered once today.
          </DialogDescription>
        </DialogHeader>
        {open && entry ? (
          <SkipPanel
            key={entry.id}
            entry={entry}
            timeZone={timeZone}
            onClose={() => onOpenChange(false)}
            onChanged={onChanged}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* Cancel                                                                     */
/* -------------------------------------------------------------------------- */

function CancelPanel({ entry, timeZone, onClose, onChanged }) {
  const { toast } = useToast();
  const [cancelReason, setCancelReason] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState(null);

  const mutation = useMutation({
    mutationFn: (reason) =>
      cancelQueueEntry(entry.id, { cancelReason: reason, expectedVersion: entry.version }),
    onSuccess: () => {
      onChanged();
      toast({
        title: 'Queue entry cancelled',
        description: `Token ${entry.tokenNumber} was cancelled and removed from the active queue.`,
        tone: 'success',
      });
      onClose();
    },
    onError: (error) => {
      const serverFieldErrors = toFieldErrors(error);
      if (Object.keys(serverFieldErrors).length > 0) setFieldErrors(serverFieldErrors);
      setFormError(actionErrorMessage(error, 'The queue entry could not be cancelled.'));
      if (
        error?.code === 'VERSION_CONFLICT' ||
        error?.code === 'INVALID_STATUS_TRANSITION' ||
        error?.status === 404 ||
        error?.status === 403
      ) {
        onChanged();
      }
    },
  });

  function handleSubmit(event) {
    event.preventDefault();
    if (mutation.isPending) return;
    const trimmed = cancelReason.trim();
    if (!trimmed) {
      const errors = { cancelReason: 'Add a reason for cancelling this queue entry.' };
      setFieldErrors(errors);
      setFormError(null);
      focusField('queue-cancel-reason');
      return;
    }
    setFieldErrors({});
    setFormError(null);
    mutation.mutate(trimmed);
  }

  return (
    <form className="mt-4 flex flex-col gap-4" onSubmit={handleSubmit} noValidate>
      <EntrySummary entry={entry} timeZone={timeZone} />
      <div
        role="note"
        className="flex items-start gap-3 rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-text"
      >
        <AlertTriangle aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-danger-strong" strokeWidth={1.75} />
        <p>
          Cancelling removes token {entry.tokenNumber} from the active queue for good. If the patient returns, they
          need a new queue entry and a new token.
        </p>
      </div>
      <FormErrorAlert message={formError} />
      <Field
        id="queue-cancel-reason"
        label="Cancellation reason"
        required
        error={fieldErrors.cancelReason}
        helper="Recorded in the queue history and clinic audit log."
      >
        <Textarea
          id="queue-cancel-reason"
          value={cancelReason}
          onChange={(event) => setCancelReason(event.target.value)}
          maxLength={500}
          disabled={mutation.isPending}
          placeholder="For example: Patient left without being seen"
        />
      </Field>
      <DialogFooter>
        <Button variant="secondary" onClick={onClose} disabled={mutation.isPending}>
          Go back
        </Button>
        <Button type="submit" variant="danger" loading={mutation.isPending}>
          {mutation.isPending ? 'Cancelling…' : 'Cancel queue entry'}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function CancelDialog({ open, onOpenChange, entry, timeZone, onChanged }) {
  return (
    <Dialog open={open} onOpenChange={(next) => (open ? onOpenChange(next) : null)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Cancel queue entry</DialogTitle>
          <DialogDescription>
            Cancel this patient&apos;s queue entry with a recorded reason. This cannot be undone.
          </DialogDescription>
        </DialogHeader>
        {open && entry ? (
          <CancelPanel
            key={entry.id}
            entry={entry}
            timeZone={timeZone}
            onClose={() => onOpenChange(false)}
            onChanged={onChanged}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* Priority                                                                   */
/* -------------------------------------------------------------------------- */

function PriorityPanel({ entry, timeZone, onClose, onChanged }) {
  const { toast } = useToast();
  const [priority, setPriority] = useState('');
  const [reason, setReason] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const options = QUEUE_PRIORITY_OPTIONS.filter((option) => option !== entry.priority);

  const mutation = useMutation({
    mutationFn: ({ nextPriority, trimmedReason }) =>
      changeQueuePriority(entry.id, {
        priority: nextPriority,
        reason: trimmedReason,
        expectedVersion: entry.version,
      }),
    onSuccess: (data) => {
      onChanged();
      toast({
        title: 'Priority changed',
        description: `Token ${entry.tokenNumber} is now ${queuePriorityLabel(
          data?.entry?.priority || priority,
        )}.`,
        tone: 'success',
      });
      onClose();
    },
    onError: (error) => {
      const serverFieldErrors = toFieldErrors(error);
      if (Object.keys(serverFieldErrors).length > 0) setFieldErrors(serverFieldErrors);
      setFormError(actionErrorMessage(error, 'The priority could not be changed.'));
      if (
        error?.code === 'VERSION_CONFLICT' ||
        error?.code === 'INVALID_STATUS_TRANSITION' ||
        error?.code === 'PRIORITY_UNCHANGED' ||
        error?.status === 404 ||
        error?.status === 403
      ) {
        onChanged();
      }
    },
  });

  function handleSubmit(event) {
    event.preventDefault();
    if (mutation.isPending) return;
    const errors = {};
    if (!priority) errors.priority = 'Choose the new priority.';
    const trimmedReason = reason.trim();
    if (!trimmedReason) errors.reason = 'Add a reason for changing the priority.';
    setFieldErrors(errors);
    setFormError(null);
    if (Object.keys(errors).length > 0) {
      focusField(errors.priority ? 'queue-priority-value' : 'queue-priority-reason');
      return;
    }
    mutation.mutate({ nextPriority: priority, trimmedReason });
  }

  return (
    <form className="mt-4 flex flex-col gap-4" onSubmit={handleSubmit} noValidate>
      <EntrySummary entry={entry} timeZone={timeZone} />
      <p className="text-body-sm text-text-muted">
        Priority sets the score base used to order the queue: Normal 0, High 120, Emergency 240. Waiting time adds up
        to 120 points of aging on top of the base.
      </p>
      <FormErrorAlert message={formError} />
      <Field
        id="queue-priority-value"
        label="New priority"
        required
        error={fieldErrors.priority}
        helper={`Current priority: ${QUEUE_PRIORITY_LABELS[entry.priority] || entry.priority}.`}
      >
        <NativeSelect
          id="queue-priority-value"
          value={priority}
          onChange={(event) => setPriority(event.target.value)}
          disabled={mutation.isPending}
        >
          <option value="">Choose a priority</option>
          {options.map((option) => (
            <option key={option} value={option}>
              {QUEUE_PRIORITY_LABELS[option]}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field
        id="queue-priority-reason"
        label="Reason"
        required
        error={fieldErrors.reason}
        helper="Recorded in the queue history and clinic audit log."
      >
        <Textarea
          id="queue-priority-reason"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          maxLength={200}
          disabled={mutation.isPending}
          placeholder="For example: Patient reports worsening chest pain"
        />
      </Field>
      <DialogFooter>
        <Button variant="secondary" onClick={onClose} disabled={mutation.isPending}>
          Go back
        </Button>
        <Button type="submit" loading={mutation.isPending}>
          {mutation.isPending ? 'Updating priority…' : 'Change priority'}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function PriorityDialog({ open, onOpenChange, entry, timeZone, onChanged }) {
  return (
    <Dialog open={open} onOpenChange={(next) => (open ? onOpenChange(next) : null)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Change priority</DialogTitle>
          <DialogDescription>
            Raise or lower this patient&apos;s queue priority while they are waiting. The reason is recorded.
          </DialogDescription>
        </DialogHeader>
        {open && entry ? (
          <PriorityPanel
            key={`${entry.id}-${entry.version}`}
            entry={entry}
            timeZone={timeZone}
            onClose={() => onOpenChange(false)}
            onChanged={onChanged}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* Allocate doctor manually                                                   */
/* -------------------------------------------------------------------------- */

function AllocatePanel({
  entry,
  timeZone,
  role,
  ownDoctorId,
  doctors,
  doctorsLoading,
  doctorsError,
  doctorsErrorMessage,
  onRetryDoctors,
  doctorLabel,
  onClose,
  onChanged,
}) {
  const { toast } = useToast();
  const isDoctor = role === 'DOCTOR';
  const [doctorId, setDoctorId] = useState(isDoctor ? ownDoctorId || '' : '');
  const [overrideReason, setOverrideReason] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState(null);

  const mutation = useMutation({
    mutationFn: ({ targetDoctorId, trimmedReason }) =>
      allocateQueueEntry(entry.id, {
        doctorId: targetDoctorId,
        overrideReason: trimmedReason,
        expectedVersion: entry.version,
      }),
    onSuccess: (data) => {
      onChanged();
      const assignedName = data?.entry?.doctor?.name || doctorLabel(doctorId);
      toast({
        title: 'Doctor assigned',
        description: `Token ${entry.tokenNumber} was assigned to ${assignedName} with a recorded manual override.`,
        tone: 'success',
      });
      onClose();
    },
    onError: (error) => {
      const serverFieldErrors = toFieldErrors(error);
      if (Object.keys(serverFieldErrors).length > 0) setFieldErrors(serverFieldErrors);
      setFormError(actionErrorMessage(error, 'The doctor could not be assigned.'));
      if (
        error?.code === 'VERSION_CONFLICT' ||
        error?.code === 'INVALID_STATUS_TRANSITION' ||
        error?.code === 'DOCTOR_NOT_FOUND' ||
        error?.status === 404 ||
        error?.status === 403
      ) {
        onChanged();
      }
    },
  });

  function handleSubmit(event) {
    event.preventDefault();
    if (mutation.isPending) return;
    const errors = {};
    const targetDoctorId = isDoctor ? ownDoctorId || '' : doctorId;
    if (!targetDoctorId) errors.doctorId = 'Choose a doctor.';
    const trimmedReason = overrideReason.trim();
    if (!trimmedReason) errors.overrideReason = 'Add a reason for the manual allocation.';
    setFieldErrors(errors);
    setFormError(null);
    if (Object.keys(errors).length > 0) {
      focusField(errors.doctorId ? 'queue-allocate-doctor' : 'queue-allocate-reason');
      return;
    }
    mutation.mutate({ targetDoctorId, trimmedReason });
  }

  return (
    <form className="mt-4 flex flex-col gap-4" onSubmit={handleSubmit} noValidate>
      <EntrySummary entry={entry} timeZone={timeZone} />

      <div className="flex flex-col gap-2">
        <p className="text-label font-semibold text-text-muted">Current allocation</p>
        <AllocationExplanation
          allocation={entry.allocation}
          doctorLabel={doctorLabel}
          timeZone={timeZone}
        />
      </div>

      <FormErrorAlert message={formError} />

      {isDoctor ? (
        <div className="rounded-md border border-border bg-surface px-3 py-2 text-body-sm text-text">
          <p className="font-semibold">Assigning to yourself</p>
          <p className="mt-0.5 text-text-muted">
            {doctorLabel(ownDoctorId)} | Doctors can only allocate a queue entry to their own profile.
          </p>
        </div>
      ) : (
        <Field
          id="queue-allocate-doctor"
          label="Doctor"
          required
          error={fieldErrors.doctorId}
          helper="The doctor must be an active member of this clinic."
        >
          {doctorsError ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong"
            >
              <span>{doctorsErrorMessage || 'Doctors could not be loaded.'}</span>
              <Button variant="secondary" size="sm" onClick={onRetryDoctors}>
                Reload doctors
              </Button>
            </div>
          ) : (
            <NativeSelect
              id="queue-allocate-doctor"
              value={doctorId}
              onChange={(event) => setDoctorId(event.target.value)}
              disabled={mutation.isPending || doctorsLoading}
            >
              <option value="">{doctorsLoading ? 'Loading doctors…' : 'Choose a doctor'}</option>
              {doctors.map((doctor) => (
                <option key={doctor.id} value={doctor.id}>
                  {doctor.name}
                  {doctor.specialty ? ` - ${doctor.specialty}` : ''}
                  {doctor.isAcceptingQueue === false ? ' (not accepting queue)' : ''}
                </option>
              ))}
            </NativeSelect>
          )}
        </Field>
      )}

      <Field
        id="queue-allocate-reason"
        label="Override reason"
        required
        error={fieldErrors.overrideReason}
        helper="Manual assignment is recorded as MANUAL and replaces the active automatic allocation. The reason is stored on the allocation and in the audit log."
      >
        <Textarea
          id="queue-allocate-reason"
          value={overrideReason}
          onChange={(event) => setOverrideReason(event.target.value)}
          maxLength={500}
          disabled={mutation.isPending}
          placeholder="For example: Patient is a follow-up of this doctor"
        />
      </Field>

      <DialogFooter>
        <Button variant="secondary" onClick={onClose} disabled={mutation.isPending}>
          Go back
        </Button>
        <Button type="submit" loading={mutation.isPending}>
          {mutation.isPending ? 'Assigning…' : 'Assign doctor manually'}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function AllocateDialog({
  open,
  onOpenChange,
  entry,
  timeZone,
  role,
  ownDoctorId,
  doctors,
  doctorsLoading,
  doctorsError,
  doctorsErrorMessage,
  onRetryDoctors,
  doctorLabel,
  onChanged,
}) {
  const currentDoctor = entry?.doctor?.name || null;
  return (
    <Dialog open={open} onOpenChange={(next) => (open ? onOpenChange(next) : null)}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Assign doctor manually</DialogTitle>
          <DialogDescription>
            Override the automatic allocation for this queue entry. The current allocation explanation is shown
            below before you replace it.
            {currentDoctor ? ` Currently assigned to ${currentDoctor}.` : ' No doctor is currently assigned.'}
          </DialogDescription>
        </DialogHeader>
        {open && entry ? (
          <AllocatePanel
            key={`${entry.id}-${entry.version}`}
            entry={entry}
            timeZone={timeZone}
            role={role}
            ownDoctorId={ownDoctorId}
            doctors={doctors}
            doctorsLoading={doctorsLoading}
            doctorsError={doctorsError}
            doctorsErrorMessage={doctorsErrorMessage}
            onRetryDoctors={onRetryDoctors}
            doctorLabel={doctorLabel}
            onClose={() => onOpenChange(false)}
            onChanged={onChanged}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* Re-enter after skip                                                        */
/* -------------------------------------------------------------------------- */

function ReenterPanel({ entry, timeZone, onClose, onChanged }) {
  const { toast } = useToast();
  const now = useClock(30_000);
  const [formError, setFormError] = useState(null);
  const carriedSeconds = effectiveWaitSecondsAt(entry, now);

  const mutation = useMutation({
    mutationFn: () => reenterQueueEntry(entry.id, { expectedVersion: entry.version }),
    onSuccess: (data) => {
      onChanged();
      const newEntry = data?.entry || {};
      const doctorText = newEntry.doctor?.name ? ` Assigned to ${newEntry.doctor.name}.` : '';
      toast({
        title: 'Patient re-entered queue',
        description: `New token ${newEntry.tokenNumber ?? ''} issued for ${
          entry.patient?.fullName || 'the patient'
        }.${doctorText}`,
        tone: 'success',
      });
      onClose();
    },
    onError: (error) => {
      setFormError(actionErrorMessage(error, 'The patient could not be re-entered.'));
      if (
        error?.code === 'VERSION_CONFLICT' ||
        error?.code === 'INVALID_STATUS_TRANSITION' ||
        error?.code === 'REENTRY_DAY_CLOSED' ||
        error?.code === 'REENTRY_ALREADY_CREATED' ||
        error?.code === 'REENTRY_LIMIT_REACHED' ||
        error?.code === 'PATIENT_ALREADY_IN_QUEUE' ||
        error?.status === 404 ||
        error?.status === 403
      ) {
        onChanged();
      }
    },
  });

  return (
    <div className="mt-4 flex flex-col gap-4">
      <EntrySummary entry={entry} timeZone={timeZone} />
      <dl className="grid gap-x-6 gap-y-2 rounded-md border border-border bg-surface-muted px-3 py-2 text-label sm:grid-cols-2">
        <div>
          <dt className="font-semibold text-text-muted">Skipped at</dt>
          <dd className="tabular mt-0.5 text-body-sm text-text">
            {entry.skippedAt ? formatClinicDateTime(new Date(entry.skippedAt), timeZone) : 'Recorded'}
          </dd>
        </div>
        <div>
          <dt className="font-semibold text-text-muted">Waiting credit carried forward</dt>
          <dd className="tabular mt-0.5 text-body-sm text-text">
            {formatWaitDuration(carriedSeconds)}
            {entry.carriedWaitSeconds > 0
              ? ` (includes ${formatWaitDuration(entry.carriedWaitSeconds)} from earlier)`
              : ''}
          </dd>
        </div>
      </dl>
      <p className="text-body-sm text-text-muted">
        Re-entry creates a new queue entry with today&apos;s next token and the same priority. The previous doctor
        is kept if they are still active; otherwise OPDFlow allocates an eligible doctor automatically. A skipped
        entry can be re-entered once, and only on the same clinic day.
      </p>
      <FormErrorAlert message={formError} />
      <DialogFooter>
        <Button variant="secondary" onClick={onClose} disabled={mutation.isPending}>
          Go back
        </Button>
        <Button onClick={() => mutation.mutate()} loading={mutation.isPending}>
          {mutation.isPending ? 'Re-entering…' : 'Re-enter patient'}
        </Button>
      </DialogFooter>
    </div>
  );
}

export function ReenterDialog({ open, onOpenChange, entry, timeZone, onChanged }) {
  return (
    <Dialog open={open} onOpenChange={(next) => (open ? onOpenChange(next) : null)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Re-enter skipped patient</DialogTitle>
          <DialogDescription>
            Issue a new token for this skipped entry and carry forward the waiting time already accrued.
          </DialogDescription>
        </DialogHeader>
        {open && entry ? (
          <ReenterPanel
            key={entry.id}
            entry={entry}
            timeZone={timeZone}
            onClose={() => onOpenChange(false)}
            onChanged={onChanged}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
