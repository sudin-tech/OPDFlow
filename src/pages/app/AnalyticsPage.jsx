import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Download } from 'lucide-react';
import { Badge } from '../../components/ui/Badge.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card.jsx';
import { EmptyState } from '../../components/ui/EmptyState.jsx';
import { ErrorState } from '../../components/ui/ErrorState.jsx';
import { Field } from '../../components/ui/Field.jsx';
import { Input } from '../../components/ui/Input.jsx';
import { NativeSelect } from '../../components/ui/NativeSelect.jsx';
import { PageHeader } from '../../components/ui/PageHeader.jsx';
import { Skeleton, SkeletonText } from '../../components/ui/Skeleton.jsx';
import { Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow } from '../../components/ui/Table.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import { useMe } from '../../features/auth/use-me.js';
import {
  downloadAnalyticsCsv,
  fetchAnalyticsDoctors,
  fetchAnalyticsForecast,
  fetchAnalyticsOverview,
  fetchAnalyticsQueue,
  fetchAnalyticsServices,
} from '../../features/analytics/analytics-api.js';
import {
  DailyTrendChart,
  ForecastChart,
  QueueByHourChart,
} from '../../features/analytics/charts.jsx';
import { addDaysToDateKey, formatDateKey, isValidDateKey, toDateKey } from '../../lib/clinic-date.js';
import { cn } from '../../lib/cn.js';
import { actionErrorMessage } from '../../lib/form-errors.js';
import { formatClinicDate } from '../../lib/format.js';
import { canExportAnalytics, canReadAnalytics } from '../../lib/roles.js';
import { useDocumentTitle } from '../../lib/use-document-title.js';
import { formatWaitDuration } from '../../features/queue/queue-labels.js';

const MAX_RANGE_DAYS = 366;
const DEFAULT_RANGE_DAYS = 7;
const FORECAST_DAYS_OPTIONS = [7, 14, 30];

const QUEUE_PRIORITY_ORDER = ['EMERGENCY', 'HIGH', 'NORMAL'];

function daysBetweenKeys(fromKey, toKey) {
  return Math.round(
    (new Date(`${toKey}T00:00:00.000Z`).getTime() - new Date(`${fromKey}T00:00:00.000Z`).getTime()) /
      86_400_000,
  );
}

function percentLabel(rate) {
  if (rate === null || rate === undefined || !Number.isFinite(Number(rate))) return 'Not available';
  const percent = Number(rate) * 100;
  return `${percent % 1 === 0 ? percent.toFixed(0) : percent.toFixed(1)}%`;
}

function waitLabel(seconds) {
  if (seconds === null || seconds === undefined || !Number.isFinite(Number(seconds))) return 'Not available';
  return formatWaitDuration(seconds);
}

function forecastMethodLabel(method) {
  if (method === 'holt') return 'Holt trend smoothing';
  if (method === 'ses') return 'simple exponential smoothing';
  return 'deterministic smoothing';
}

function MetricTile({ label, value, note, loading = false }) {
  return (
    <div className="min-w-0">
      <dt className="text-label font-semibold text-text-muted">{label}</dt>
      <dd className="mt-1">
        {loading ? (
          <Skeleton className="h-7 w-16" />
        ) : (
          <span className="tabular block text-title font-semibold leading-none text-text">{value}</span>
        )}
        {note ? <span className="mt-1 block text-label text-text-muted">{note}</span> : null}
      </dd>
    </div>
  );
}

function SectionLoading({ label }) {
  return (
    <div role="status" aria-live="polite" className="flex flex-col gap-3">
      <span className="sr-only">{label}</span>
      <SkeletonText lines={4} />
      <Skeleton className="h-40 w-full" />
    </div>
  );
}

function QueryError({ title, error, onRetry, retrying }) {
  return (
    <ErrorState
      title={title}
      description={actionErrorMessage(error)}
      requestId={error?.requestId}
      onRetry={onRetry}
      retrying={retrying}
    />
  );
}

function RangeControls({ timeZone, draft, errors, onChange, onApply, onPreset }) {
  const todayKey = toDateKey(new Date(), timeZone);
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Date range</CardTitle>
          <p className="mt-1 text-body-sm text-text-muted">
            Clinic-local calendar dates in {timeZone}. Ranges are inclusive and limited to {MAX_RANGE_DAYS} days.
          </p>
        </div>
      </CardHeader>
      <CardContent>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            onApply();
          }}
          noValidate
        >
          <div className="grid gap-4 sm:grid-cols-2 lg:max-w-xl">
            <Field id="analytics-from" label="From" required error={errors.from}>
              <Input
                type="date"
                value={draft.from}
                max={todayKey}
                onChange={(event) => onChange({ ...draft, from: event.target.value })}
              />
            </Field>
            <Field id="analytics-to" label="To" required error={errors.to}>
              <Input
                type="date"
                value={draft.to}
                max={todayKey}
                onChange={(event) => onChange({ ...draft, to: event.target.value })}
              />
            </Field>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit">Apply range</Button>
            <Button type="button" variant="secondary" onClick={() => onPreset(DEFAULT_RANGE_DAYS)}>
              Last 7 days
            </Button>
            <Button type="button" variant="secondary" onClick={() => onPreset(30)}>
              Last 30 days
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function OverviewCard({ query }) {
  if (query.isPending) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Overview</CardTitle>
        </CardHeader>
        <CardContent>
          <SectionLoading label="Loading overview" />
        </CardContent>
      </Card>
    );
  }
  if (query.isError) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Overview</CardTitle>
        </CardHeader>
        <CardContent>
          <QueryError
            title="Could not load the overview"
            error={query.error}
            onRetry={() => query.refetch()}
            retrying={query.isFetching}
          />
        </CardContent>
      </Card>
    );
  }

  const data = query.data;
  const { appointments, queue, consultations } = data;
  const wait = queue.waitSeconds;
  const rangeLabel = `${formatDateKey(data.range.from)} to ${formatDateKey(data.range.to)}`;

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Overview</CardTitle>
          <p className="mt-1 text-body-sm text-text-muted">
            {rangeLabel} | Sample size: {data.sampleSize} records (appointments, queue entries, and consultations)
          </p>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        {data.sampleSize === 0 ? (
          <EmptyState
            variant="plain"
            title="No activity recorded in this range"
            description={`No appointments, queue entries, or consultations fall between ${data.range.from} and ${data.range.to} in clinic local time. Widen the date range or check another period.`}
          />
        ) : null}
        <dl className="grid gap-6 sm:grid-cols-2 xl:grid-cols-4">
          <MetricTile
            label="Appointments"
            value={appointments.total}
            note={`Completed ${appointments.byStatus.COMPLETED ?? 0} | Cancelled ${appointments.byStatus.CANCELLED ?? 0} | No show ${appointments.byStatus.NO_SHOW ?? 0}`}
          />
          <MetricTile
            label="Completion rate"
            value={percentLabel(appointments.completionRate)}
            note={`No-show rate ${percentLabel(appointments.noShowRate)}`}
          />
          <MetricTile
            label="Queue entries"
            value={queue.total}
            note={`Waiting ${queue.byStatus.WAITING ?? 0} | Completed ${queue.byStatus.COMPLETED ?? 0} | Skipped ${queue.byStatus.SKIPPED ?? 0}`}
          />
          <MetricTile
            label="Consultations"
            value={consultations.total}
            note={`Patients seen ${consultations.patientsSeen} | Completed ${consultations.completed} | Amended ${consultations.amended}`}
          />
        </dl>
        <div className="border-t border-border pt-5">
          <h3 className="text-body-sm font-semibold text-text">Waiting time for called queue entries</h3>
          {wait.sampleSize === 0 ? (
            <p className="mt-1 text-body-sm text-text-muted">
              No called queue entries in this range, so wait percentiles are not available.
            </p>
          ) : (
            <dl className="mt-3 grid gap-4 sm:grid-cols-3 lg:max-w-2xl">
              <MetricTile label="Median wait" value={waitLabel(wait.median)} note={`${wait.sampleSize} called entries`} />
              <MetricTile label="90th percentile" value={waitLabel(wait.p90)} />
              <MetricTile label="95th percentile" value={waitLabel(wait.p95)} />
            </dl>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function DailyActivityCard({ overviewQuery }) {
  const data = overviewQuery.data;
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Daily activity</CardTitle>
          {data ? (
            <p className="mt-1 text-body-sm text-text-muted">
              {formatDateKey(data.range.from)} to {formatDateKey(data.range.to)} ({data.range.timezone}) | Sample size:{' '}
              {data.sampleSize} records
            </p>
          ) : null}
        </div>
      </CardHeader>
      <CardContent>
        {overviewQuery.isPending ? (
          <SectionLoading label="Loading daily activity" />
        ) : overviewQuery.isError ? (
          <QueryError
            title="Could not load daily activity"
            error={overviewQuery.error}
            onRetry={() => overviewQuery.refetch()}
            retrying={overviewQuery.isFetching}
          />
        ) : data.sampleSize === 0 ? (
          <EmptyState
            variant="plain"
            title="No daily activity to chart"
            description="Charts appear once appointments, queue entries, or consultations exist in the selected clinic-local date range."
          />
        ) : (
          <DailyTrendChart daily={data.daily} from={data.range.from} to={data.range.to} />
        )}
      </CardContent>
    </Card>
  );
}

function QueueCard({ queueQuery }) {
  const data = queueQuery.data;
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Queue arrivals and wait times</CardTitle>
          {data ? (
            <p className="mt-1 text-body-sm text-text-muted">
              By queue entry waiting time in {data.range.timezone} | Sample size: {data.sampleSize} entries
            </p>
          ) : null}
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        {queueQuery.isPending ? (
          <SectionLoading label="Loading queue analytics" />
        ) : queueQuery.isError ? (
          <QueryError
            title="Could not load queue analytics"
            error={queueQuery.error}
            onRetry={() => queueQuery.refetch()}
            retrying={queueQuery.isFetching}
          />
        ) : data.sampleSize === 0 ? (
          <EmptyState
            variant="plain"
            title="No queue activity in this range"
            description="Hourly arrival charts and wait percentiles appear once queue entries exist for the selected dates."
          />
        ) : (
          <>
            <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <MetricTile label="Queue entries" value={data.entries.total} note={`Re-entries ${data.entries.reentries}`} />
              <MetricTile
                label="Skipped"
                value={data.entries.skipped}
                note={`Cancelled ${data.entries.cancelled}`}
              />
              <MetricTile
                label="Median wait"
                value={data.waitSeconds.sampleSize === 0 ? 'Not available' : waitLabel(data.waitSeconds.median)}
                note={`${data.waitSeconds.sampleSize} called entries`}
              />
              <MetricTile
                label="90th percentile wait"
                value={data.waitSeconds.sampleSize === 0 ? 'Not available' : waitLabel(data.waitSeconds.p90)}
              />
            </dl>
            <div className="flex flex-wrap gap-2">
              {QUEUE_PRIORITY_ORDER.map((priority) => (
                <Badge key={priority} tone={priority === 'EMERGENCY' ? 'danger' : priority === 'HIGH' ? 'warning' : 'neutral'}>
                  {priority === 'EMERGENCY' ? 'Emergency' : priority === 'HIGH' ? 'High' : 'Normal'}:{' '}
                  {data.entries.byPriority[priority] ?? 0}
                </Badge>
              ))}
            </div>
            <div>
              <h3 className="text-body-sm font-semibold text-text">Arrivals by hour</h3>
              <p className="mt-1 text-body-sm text-text-muted">
                {data.range.from} to {data.range.to} | {data.entries.total} queue entries
              </p>
              <div className="mt-3">
                <QueueByHourChart byHour={data.byHour} />
              </div>
            </div>
            <div>
              <h3 className="text-body-sm font-semibold text-text">Daily queue summary</h3>
              <div className="mt-3">
                <Table caption="Daily queue summary">
                  <TableHead>
                    <TableRow>
                      <TableHeaderCell>Date</TableHeaderCell>
                      <TableHeaderCell className="text-right">Entries</TableHeaderCell>
                      <TableHeaderCell className="text-right">Called</TableHeaderCell>
                      <TableHeaderCell className="text-right">Completed</TableHeaderCell>
                      <TableHeaderCell className="text-right">Skipped</TableHeaderCell>
                      <TableHeaderCell className="text-right">Median wait</TableHeaderCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {data.byDay.map((row) => (
                      <TableRow key={row.date}>
                        <TableCell className="tabular whitespace-nowrap">{row.date}</TableCell>
                        <TableCell className="tabular text-right">{row.entries}</TableCell>
                        <TableCell className="tabular text-right">{row.called}</TableCell>
                        <TableCell className="tabular text-right">{row.completed}</TableCell>
                        <TableCell className="tabular text-right">{row.skipped}</TableCell>
                        <TableCell className="tabular text-right">{waitLabel(row.waitMedianSeconds)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function DoctorsCard({ doctorsQuery }) {
  const data = doctorsQuery.data;
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Doctor activity</CardTitle>
          {data ? (
            <p className="mt-1 text-body-sm text-text-muted">
              Aggregate workload inputs only, no clinical content | Sample size: {data.sampleSize} records
            </p>
          ) : null}
        </div>
      </CardHeader>
      <CardContent>
        {doctorsQuery.isPending ? (
          <SectionLoading label="Loading doctor analytics" />
        ) : doctorsQuery.isError ? (
          <QueryError
            title="Could not load doctor analytics"
            error={doctorsQuery.error}
            onRetry={() => doctorsQuery.refetch()}
            retrying={doctorsQuery.isFetching}
          />
        ) : data.doctors.length === 0 ? (
          <EmptyState
            variant="plain"
            title="No doctor profiles in this clinic"
            description="Doctor workload rows appear once the clinic has doctor profiles and activity in the selected range."
          />
        ) : (
          <Table caption="Doctor workload aggregates">
            <TableHead>
              <TableRow>
                <TableHeaderCell>Doctor</TableHeaderCell>
                <TableHeaderCell className="text-right">Appointments</TableHeaderCell>
                <TableHeaderCell className="text-right">Completed</TableHeaderCell>
                <TableHeaderCell className="text-right">No show</TableHeaderCell>
                <TableHeaderCell className="text-right">Queue entries</TableHeaderCell>
                <TableHeaderCell className="text-right">Consultations</TableHeaderCell>
                <TableHeaderCell className="text-right">Allocations</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {data.doctors.map((row) => (
                <TableRow key={row.doctorId}>
                  <TableCell className="font-semibold text-text">{row.name}</TableCell>
                  <TableCell className="tabular text-right">{row.appointments}</TableCell>
                  <TableCell className="tabular text-right">{row.appointmentsCompleted}</TableCell>
                  <TableCell className="tabular text-right">{row.appointmentsNoShow}</TableCell>
                  <TableCell className="tabular text-right">{row.queueEntries}</TableCell>
                  <TableCell className="tabular text-right">{row.consultations}</TableCell>
                  <TableCell className="tabular text-right">
                    {row.allocations}
                    <span className="block text-label text-text-muted">
                      {row.allocationsAuto} auto, {row.allocationsManual} manual, {row.unreleasedAllocations} unreleased
                    </span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function moneyLabel(value, currency) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return 'No price set';
  return `${currency} ${Number(value).toFixed(2)}`;
}

function ServicesCard({ servicesQuery }) {
  const data = servicesQuery.data;
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Service mix</CardTitle>
          {data ? (
            <p className="mt-1 text-body-sm text-text-muted">
              Sample size: {data.sampleSize} appointments and queue entries | Currency: {data.currency}
            </p>
          ) : null}
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {servicesQuery.isPending ? (
          <SectionLoading label="Loading service analytics" />
        ) : servicesQuery.isError ? (
          <QueryError
            title="Could not load service analytics"
            error={servicesQuery.error}
            onRetry={() => servicesQuery.refetch()}
            retrying={servicesQuery.isFetching}
          />
        ) : data.services.length === 0 ? (
          <EmptyState
            variant="plain"
            title="No services configured"
            description="Service mix and list-price estimates appear once the clinic has services and activity in the selected range."
          />
        ) : (
          <>
            <Table caption="Service activity and list-price metadata">
              <TableHead>
                <TableRow>
                  <TableHeaderCell>Service</TableHeaderCell>
                  <TableHeaderCell>Department</TableHeaderCell>
                  <TableHeaderCell className="text-right">Appointments</TableHeaderCell>
                  <TableHeaderCell className="text-right">Queue entries</TableHeaderCell>
                  <TableHeaderCell className="text-right">Completed visits</TableHeaderCell>
                  <TableHeaderCell className="text-right">Current list price</TableHeaderCell>
                  <TableHeaderCell className="text-right">Estimated list value</TableHeaderCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {data.services.map((row) => (
                  <TableRow key={row.serviceId}>
                    <TableCell>
                      <span className="font-semibold text-text">{row.name}</span>
                      <span className="tabular block text-label text-text-muted">
                        {row.code}
                        {row.isActive ? '' : ' | inactive'}
                      </span>
                    </TableCell>
                    <TableCell>{row.departmentName || 'Unassigned'}</TableCell>
                    <TableCell className="tabular text-right">{row.appointments}</TableCell>
                    <TableCell className="tabular text-right">{row.queueEntries}</TableCell>
                    <TableCell className="tabular text-right">{row.completedVisits}</TableCell>
                    <TableCell className="tabular text-right">
                      {moneyLabel(row.price, data.currency)}
                    </TableCell>
                    <TableCell className="tabular text-right">
                      {moneyLabel(row.revenueMetadata.estimatedListValue, data.currency)}
                      {row.revenueMetadata.pricedVisits > 0 ? (
                        <span className="block text-label text-text-muted">
                          {row.revenueMetadata.pricedVisits} completed visits
                        </span>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <p className="text-body-sm text-text-muted">
              Estimated list value multiplies completed visits by the current service list price. It is not billed
              revenue or collected payment.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function ForecastCard({ clinicId }) {
  const [metric, setMetric] = useState('wait_time');
  const [days, setDays] = useState(7);
  const query = useQuery({
    queryKey: ['analytics', clinicId, 'forecast', metric, days],
    queryFn: () => fetchAnalyticsForecast({ metric, days }),
    enabled: Boolean(clinicId),
  });
  const data = query.data;
  const metricLabel = metric === 'wait_time' ? 'median wait time' : 'queue volume';
  const unitLabel = metric === 'wait_time' ? 'seconds' : 'queue entries';

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Forecast</CardTitle>
          <p className="mt-1 text-body-sm text-text-muted">
            Projection from the last 28 clinic-local days with real activity. This is a projection, not a guarantee.
          </p>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:max-w-xl">
          <Field id="forecast-metric" label="Metric">
            <NativeSelect value={metric} onChange={(event) => setMetric(event.target.value)}>
              <option value="wait_time">Median wait time</option>
              <option value="volume">Queue volume</option>
            </NativeSelect>
          </Field>
          <Field id="forecast-days" label="Projection horizon">
            <NativeSelect value={String(days)} onChange={(event) => setDays(Number(event.target.value))}>
              {FORECAST_DAYS_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {option} days
                </option>
              ))}
            </NativeSelect>
          </Field>
        </div>

        {query.isPending ? (
          <SectionLoading label="Loading forecast" />
        ) : query.isError ? (
          <QueryError
            title="Could not load the forecast"
            error={query.error}
            onRetry={() => query.refetch()}
            retrying={query.isFetching}
          />
        ) : !data.available ? (
          <div className="flex flex-col gap-3">
            <EmptyState
              variant="plain"
              title="Not enough observation days for a projection"
              description={`${metricLabel[0].toUpperCase()}${metricLabel.slice(1)} needs at least ${data.requiredObservations} days with real activity in the last 28 clinic-local days. This window has ${data.sampleSize} observation ${data.sampleSize === 1 ? 'day' : 'days'}. No projection is generated until the minimum is met.`}
            />
            <p className="text-body-sm text-text-muted">
              Observation window: {data.window.from || data.range.from} to {data.window.to || data.range.to} |{' '}
              {data.sampleSize} of {data.requiredObservations} observation days
            </p>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="info">Projection</Badge>
              <span className="text-body-sm text-text-muted">
                {metricLabel[0].toUpperCase()}
                {metricLabel.slice(1)} over {data.days} days | Method: {forecastMethodLabel(data.method)} | Based on{' '}
                {data.window.observations} observation days ({data.window.from} to {data.window.to}) | Unit: {unitLabel}
              </span>
            </div>
            <ForecastChart
              observed={data.observed}
              projection={data.projection}
              unit={data.unit}
              metric={data.metric}
            />
            <p className="text-body-sm text-text-muted">
              Projection starts after {data.range.to}. Observed points include only days with real activity; empty days are not filled with zeros.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function AnalyticsWorkspace({ activeClinic, role }) {
  const { toast } = useToast();
  const clinicId = activeClinic.id;
  const timeZone = activeClinic.timezone || 'Asia/Kathmandu';
  const todayKey = useMemo(() => toDateKey(new Date(), timeZone), [timeZone]);
  const defaultFrom = addDaysToDateKey(todayKey, -(DEFAULT_RANGE_DAYS - 1));
  const [applied, setApplied] = useState({ from: defaultFrom, to: todayKey });
  const [draft, setDraft] = useState({ from: defaultFrom, to: todayKey });
  const [errors, setErrors] = useState({});
  const [exporting, setExporting] = useState(false);
  const canExport = canExportAnalytics(role);
  const range = { from: applied.from, to: applied.to };

  const overviewQuery = useQuery({
    queryKey: ['analytics', clinicId, 'overview', range.from, range.to],
    queryFn: () => fetchAnalyticsOverview(range),
  });
  const queueQuery = useQuery({
    queryKey: ['analytics', clinicId, 'queue', range.from, range.to],
    queryFn: () => fetchAnalyticsQueue(range),
  });
  const doctorsQuery = useQuery({
    queryKey: ['analytics', clinicId, 'doctors', range.from, range.to],
    queryFn: () => fetchAnalyticsDoctors(range),
  });
  const servicesQuery = useQuery({
    queryKey: ['analytics', clinicId, 'services', range.from, range.to],
    queryFn: () => fetchAnalyticsServices(range),
  });

  const applyRange = (next = draft) => {
    const nextErrors = {};
    if (!isValidDateKey(next.from)) nextErrors.from = 'Choose a start date.';
    if (!isValidDateKey(next.to)) nextErrors.to = 'Choose an end date.';
    if (!nextErrors.from && !nextErrors.to) {
      if (next.from > next.to) {
        nextErrors.from = 'The start date must be on or before the end date.';
      } else if (daysBetweenKeys(next.from, next.to) > MAX_RANGE_DAYS - 1) {
        nextErrors.from = `Choose a range of ${MAX_RANGE_DAYS} days or less.`;
      }
    }
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length === 0) {
      setApplied({ from: next.from, to: next.to });
    }
  };

  const applyPreset = (days) => {
    const nextTo = toDateKey(new Date(), timeZone);
    const nextFrom = addDaysToDateKey(nextTo, -(days - 1));
    const next = { from: nextFrom, to: nextTo };
    setDraft(next);
    setErrors({});
    setApplied(next);
  };

  const handleExport = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const result = await downloadAnalyticsCsv(
        range,
        `opdflow-analytics-${range.from}-to-${range.to}.csv`,
      );
      toast({ title: 'Analytics CSV downloaded', description: result.filename, tone: 'success' });
    } catch (error) {
      toast({
        title: 'Export failed',
        description: actionErrorMessage(error, 'The analytics export could not be prepared.'),
        tone: 'danger',
      });
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Analytics"
        context={`${activeClinic.displayName} | ${formatDateKey(applied.from)} to ${formatDateKey(applied.to)} (${timeZone})`}
        actions={
          canExport ? (
            <Button variant="secondary" onClick={handleExport} loading={exporting}>
              <Download aria-hidden="true" className="size-4" strokeWidth={1.75} />
              Export CSV
            </Button>
          ) : (
            <span className="text-body-sm text-text-muted">Read-only role: CSV export is limited to clinic admins.</span>
          )
        }
      />

      <RangeControls
        timeZone={timeZone}
        draft={draft}
        errors={errors}
        onChange={(next) => {
          setDraft(next);
          if (Object.keys(errors).length > 0) setErrors({});
        }}
        onApply={() => applyRange()}
        onPreset={applyPreset}
      />

      <OverviewCard query={overviewQuery} />
      <DailyActivityCard overviewQuery={overviewQuery} />
      <QueueCard queueQuery={queueQuery} />
      <DoctorsCard doctorsQuery={doctorsQuery} />
      <ServicesCard servicesQuery={servicesQuery} />
      <ForecastCard clinicId={clinicId} />
    </div>
  );
}

export function AnalyticsPage() {
  useDocumentTitle('Analytics');
  const { data } = useMe();
  const activeClinic = data?.activeClinic || null;
  const role = activeClinic?.role || null;
  const timeZone = activeClinic?.timezone || 'Asia/Kathmandu';
  const now = new Date();

  if (!activeClinic) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Analytics" context="No active clinic is attached to this account." />
        <EmptyState
          title="No active clinic"
          description="Analytics belong to an active clinic membership. Ask a clinic administrator for an invitation, or choose an active clinic from the clinic switcher."
        />
      </div>
    );
  }

  if (!canReadAnalytics(role)) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Analytics" context={`${activeClinic.displayName} | ${formatClinicDate(now, timeZone)}`} />
        <EmptyState
          title="Analytics are not available for this role"
          description="Clinic-wide aggregate analytics are limited to clinic admins and doctors. Your role can keep using the parts of OPDFlow assigned to it."
        />
      </div>
    );
  }

  const blockedReason =
    activeClinic.membershipStatus !== 'ACTIVE'
      ? 'Your membership at this clinic is not active. Ask a clinic administrator or switch to another clinic from the clinic switcher.'
      : activeClinic.status === 'SUSPENDED'
        ? 'This clinic is suspended. Analytics resume when the clinic is reactivated.'
        : activeClinic.status !== 'ACTIVE'
          ? 'This clinic is still onboarding, so analytics are not available yet.'
          : null;

  if (blockedReason) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Analytics" context={`${activeClinic.displayName} | ${formatClinicDate(now, timeZone)}`} />
        <div
          role="alert"
          className={cn(
            'flex items-start gap-3 rounded-lg border border-warning bg-warning-tint px-4 py-3 text-body-sm text-text',
          )}
        >
          <AlertTriangle aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-warning-strong" strokeWidth={1.75} />
          <div>
            <p className="font-semibold text-text">Analytics access is unavailable</p>
            <p className="mt-0.5 text-text">{blockedReason}</p>
          </div>
        </div>
      </div>
    );
  }

  return <AnalyticsWorkspace activeClinic={activeClinic} role={role} />;
}
