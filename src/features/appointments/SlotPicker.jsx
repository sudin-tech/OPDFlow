import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { SkeletonText } from '../../components/ui/Skeleton.jsx';
import { formatDateKey } from '../../lib/clinic-date.js';
import { actionErrorMessage } from '../../lib/form-errors.js';
import { weekdayLabel } from '../../lib/format.js';
import { fetchAppointmentSlots } from './appointments-api.js';

function unavailableLabel(reason) {
  if (reason === 'BOOKED') return 'Booked';
  if (reason === 'PAST') return 'Past';
  return 'Unavailable';
}

/**
 * Fetches the server-generated slot grid for one doctor, date, and optional
 * service. Slots come from active availability blocks minus booked or past time.
 */
export function SlotPicker({ clinicId, doctorId, dateKey, serviceId, selectedStart, onSelect, noSlotsHelper }) {
  const query = useQuery({
    queryKey: ['appointment-slots', clinicId, doctorId, dateKey, serviceId || ''],
    queryFn: () => fetchAppointmentSlots({ doctorId, date: dateKey, serviceId: serviceId || undefined }),
    enabled: Boolean(clinicId && doctorId && dateKey),
    retry: false,
  });

  if (!doctorId || !dateKey) {
    return (
      <p className="rounded-md border border-dashed border-border bg-surface-muted px-3 py-3 text-body-sm text-text-muted">
        Choose a doctor and a date to see available appointment slots.
      </p>
    );
  }

  if (query.isPending) {
    return (
      <div role="status" aria-live="polite" className="flex flex-col gap-3 rounded-md border border-border p-4">
        <span className="sr-only">Loading available slots</span>
        <SkeletonText lines={2} />
        <div className="flex flex-wrap gap-2">
          <span className="h-11 w-20 rounded-md bg-surface-muted" aria-hidden="true" />
          <span className="h-11 w-20 rounded-md bg-surface-muted" aria-hidden="true" />
          <span className="h-11 w-20 rounded-md bg-surface-muted" aria-hidden="true" />
        </div>
      </div>
    );
  }

  if (query.isError) {
    return (
      <div
        role="alert"
        className="flex flex-col items-start gap-3 rounded-md border border-danger bg-danger-tint px-4 py-3 text-body-sm text-danger-strong"
      >
        <p>{actionErrorMessage(query.error, 'Available slots could not be loaded.')}</p>
        {query.error?.requestId ? (
          <p className="tabular text-label text-text-muted">Request ID: {query.error.requestId}</p>
        ) : null}
        <Button variant="secondary" size="sm" onClick={() => query.refetch()} loading={query.isFetching}>
          <RefreshCw aria-hidden="true" className="size-4" />
          Reload slots
        </Button>
      </div>
    );
  }

  const data = query.data;
  const slots = data?.slots || [];
  const availability = data?.availability || [];
  const availableCount = slots.filter((slot) => slot.available).length;

  if (availability.length === 0) {
    return (
      <div className="rounded-md border border-dashed border-border bg-surface-muted px-4 py-3">
        <p className="text-body-sm font-semibold text-text">
          {data.doctorName} has no active availability on {weekdayLabel(data.dayOfWeek)}.
        </p>
        <p className="mt-1 text-body-sm text-text-muted">
          {noSlotsHelper ||
            'Add or extend an availability block in Doctor settings, then choose this date again.'}
        </p>
      </div>
    );
  }

  if (slots.length === 0) {
    return (
      <div className="rounded-md border border-dashed border-border bg-surface-muted px-4 py-3">
        <p className="text-body-sm font-semibold text-text">
          No {data.durationMinutes}-minute slot fits the availability blocks on this date.
        </p>
        <p className="mt-1 text-body-sm text-text-muted">
          {noSlotsHelper || 'Try a shorter service or choose another date.'}
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3 rounded-md border border-border p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-body-sm font-semibold text-text">
          {data.doctorName} | {formatDateKey(data.date, { weekday: 'long', day: 'numeric', month: 'short' })}
        </p>
        <p className="tabular text-label text-text-muted">
          {data.durationMinutes} minutes per slot | times in {data.timezone}
        </p>
      </div>

      {availableCount === 0 ? (
        <p className="text-body-sm text-text-muted">
          Every slot on this date is already booked or in the past. Choose another date.
        </p>
      ) : (
        <p className="text-label text-text-muted">
          {availableCount} available {availableCount === 1 ? 'slot' : 'slots'}. Booked and past slots stay visible
          so you can see why they cannot be chosen.
        </p>
      )}

      <div role="group" aria-label="Appointment slots" className="flex flex-wrap gap-2">
        {slots.map((slot) => {
          const selected = Boolean(selectedStart) && selectedStart === slot.start;
          return (
            <button
              key={slot.start}
              type="button"
              aria-pressed={slot.available ? selected : undefined}
              disabled={!slot.available}
              onClick={() => onSelect(slot)}
              className={[
                'inline-flex min-h-11 flex-col items-center justify-center rounded-md border px-3 py-1.5 text-label outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600',
                slot.available
                  ? selected
                    ? 'border-brand-600 bg-brand-100 text-brand-700'
                    : 'border-border bg-surface text-text hover:bg-surface-muted'
                  : 'cursor-not-allowed border-border bg-surface-muted text-text-muted',
              ].join(' ')}
            >
              <span className="tabular font-semibold">
                {slot.startTime} to {slot.endTime}
              </span>
              {slot.available ? (
                <span className="text-label font-normal">{selected ? 'Selected' : 'Available'}</span>
              ) : (
                <span className="text-label font-normal">{unavailableLabel(slot.reason)}</span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
