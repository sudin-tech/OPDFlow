import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '../../components/ui/Button.jsx';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card.jsx';
import { ErrorState } from '../../components/ui/ErrorState.jsx';
import { Input } from '../../components/ui/Input.jsx';
import { SkeletonText } from '../../components/ui/Skeleton.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import { actionErrorMessage, toFieldErrors } from '../../lib/form-errors.js';
import { weekdayLabel } from '../../lib/format.js';
import { fetchClinicHours, updateClinicHours } from './clinic-api.js';

function HoursEditor({ initialHours, hoursKey }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [hours, setHours] = useState(initialHours);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);

  const saveMutation = useMutation({
    mutationFn: (nextHours) => updateClinicHours(nextHours),
    onSuccess: (result) => {
      setErrors({});
      setFormError(null);
      setHours(result.hours);
      queryClient.setQueryData(hoursKey, result);
      toast({ title: 'Opening hours saved', tone: 'success' });
    },
    onError: (error) => {
      const fieldErrors = toFieldErrors(error);
      setErrors(fieldErrors);
      setFormError(actionErrorMessage(error, 'Opening hours could not be saved.'));
    },
  });

  function updateDay(dayOfWeek, patch) {
    setHours((current) =>
      current.map((day) => (day.dayOfWeek === dayOfWeek ? { ...day, ...patch } : day)),
    );
  }

  function handleSubmit(event) {
    event.preventDefault();
    setErrors({});
    setFormError(null);
    for (const day of hours) {
      if (!day.isClosed && day.opensAt >= day.closesAt) {
        setErrors({ [`hours.${day.dayOfWeek}.closesAt`]: 'Closing time must be after opening time.' });
        setFormError(`${weekdayLabel(day.dayOfWeek)} closing time must be after opening time.`);
        return;
      }
    }
    const sorted = [...hours].sort((a, b) => a.dayOfWeek - b.dayOfWeek);
    saveMutation.mutate(sorted);
  }

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Opening hours</CardTitle>
          <p className="mt-1 text-body-sm text-text-muted">
            Clinic hours are recorded per weekday. Mark a day closed when the clinic does not run OPD.
          </p>
        </div>
      </CardHeader>
      <CardContent>
        {formError ? (
          <div role="alert" className="mb-4 rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong">
            {formError}
          </div>
        ) : null}
        <form className="flex flex-col gap-4" onSubmit={handleSubmit} noValidate>
          <div className="flex flex-col divide-y divide-border rounded-lg border border-border">
            {[...hours]
              .sort((a, b) => a.dayOfWeek - b.dayOfWeek)
              .map((day) => (
                <div
                  key={day.dayOfWeek}
                  className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3"
                >
                  <span className="w-24 shrink-0 text-body-sm font-semibold text-text">
                    {weekdayLabel(day.dayOfWeek)}
                  </span>
                  <label className="inline-flex min-h-11 items-center gap-2 text-body-sm text-text">
                    <input
                      type="checkbox"
                      checked={day.isClosed}
                      onChange={(event) => updateDay(day.dayOfWeek, { isClosed: event.target.checked })}
                      disabled={saveMutation.isPending}
                      className="size-4 rounded-sm border-border text-brand-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
                    />
                    Closed
                  </label>
                  <div className="flex flex-1 flex-wrap items-center gap-2">
                    <label className="flex items-center gap-2 text-body-sm text-text-muted">
                      <span className="sr-only">{weekdayLabel(day.dayOfWeek)} opens at</span>
                      <Input
                        type="time"
                        aria-label={`${weekdayLabel(day.dayOfWeek)} opens at`}
                        value={day.opensAt}
                        onChange={(event) => updateDay(day.dayOfWeek, { opensAt: event.target.value })}
                        disabled={day.isClosed || saveMutation.isPending}
                        className="w-32"
                      />
                    </label>
                    <span aria-hidden="true" className="text-text-muted">
                      to
                    </span>
                    <label className="flex items-center gap-2 text-body-sm text-text-muted">
                      <span className="sr-only">{weekdayLabel(day.dayOfWeek)} closes at</span>
                      <Input
                        type="time"
                        aria-label={`${weekdayLabel(day.dayOfWeek)} closes at`}
                        value={day.closesAt}
                        onChange={(event) => updateDay(day.dayOfWeek, { closesAt: event.target.value })}
                        disabled={day.isClosed || saveMutation.isPending}
                        className="w-32"
                      />
                    </label>
                  </div>
                  {errors[`hours.${day.dayOfWeek}.closesAt`] ? (
                    <p role="alert" className="basis-full text-body-sm font-medium text-danger-strong">
                      {errors[`hours.${day.dayOfWeek}.closesAt`]}
                    </p>
                  ) : null}
                </div>
              ))}
          </div>
          <div>
            <Button type="submit" loading={saveMutation.isPending}>
              {saveMutation.isPending ? 'Saving…' : 'Save opening hours'}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

export function SettingsHours({ clinicId }) {
  const hoursKey = ['clinic', clinicId, 'hours'];
  const query = useQuery({ queryKey: hoursKey, queryFn: fetchClinicHours });

  if (query.isPending) {
    return (
      <div role="status" aria-live="polite" className="flex flex-col gap-3">
        <span className="sr-only">Loading opening hours</span>
        <SkeletonText lines={6} />
      </div>
    );
  }

  if (query.isError) {
    return (
      <ErrorState
        title="Could not load opening hours"
        description={actionErrorMessage(query.error)}
        requestId={query.error?.requestId}
        onRetry={() => query.refetch()}
        retrying={query.isFetching}
      />
    );
  }

  return (
    <HoursEditor
      key={clinicId}
      hoursKey={hoursKey}
      initialHours={query.data.hours}
    />
  );
}
