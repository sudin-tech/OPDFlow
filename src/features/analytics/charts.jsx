import { Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow } from '../../components/ui/Table.jsx';
import { formatDateKey } from '../../lib/clinic-date.js';
import { cn } from '../../lib/cn.js';
import { formatWaitDuration } from '../queue/queue-labels.js';

const CHART_WIDTH = 720;
const CHART_HEIGHT = 260;
const MARGIN = { top: 18, right: 132, bottom: 38, left: 48 };

const SERIES_COLORS = [
  { stroke: 'stroke-brand-600', fill: 'fill-brand-600', bg: 'bg-brand-600', border: 'border-brand-600' },
  { stroke: 'stroke-info', fill: 'fill-info', bg: 'bg-info', border: 'border-info' },
  { stroke: 'stroke-warning', fill: 'fill-warning', bg: 'bg-warning', border: 'border-warning' },
  { stroke: 'stroke-success', fill: 'fill-success', bg: 'bg-success', border: 'border-success' },
  { stroke: 'stroke-brand-700', fill: 'fill-brand-700', bg: 'bg-brand-700', border: 'border-brand-700' },
  { stroke: 'stroke-text-muted', fill: 'fill-text-muted', bg: 'bg-text-muted', border: 'border-text-muted' },
];

function niceMax(value) {
  if (!Number.isFinite(value) || value <= 0) return 4;
  const rawStep = value / 4;
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const residue = rawStep / magnitude;
  const step = (residue <= 1 ? 1 : residue <= 2 ? 2 : residue <= 5 ? 5 : 10) * magnitude;
  return step * 4;
}

function axisTicks(maxValue, count = 4) {
  const max = niceMax(maxValue);
  return Array.from({ length: count + 1 }, (_, index) => ({
    value: (max / count) * (count - index),
    y: 0,
    max,
  }));
}

function compactNumber(value) {
  const numeric = Number(value) || 0;
  if (Math.abs(numeric) >= 1_000_000) return `${(numeric / 1_000_000).toFixed(1)}M`;
  if (Math.abs(numeric) >= 10_000) return `${Math.round(numeric / 1000)}k`;
  return String(Math.round(numeric * 10) / 10);
}

function shortDate(dateKey) {
  if (!dateKey) return '';
  return formatDateKey(dateKey, { day: 'numeric', month: 'short' });
}

function formatForecastValue(value, unit) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return 'Not available';
  if (unit === 'seconds') return formatWaitDuration(value);
  const numeric = Number(value);
  return `${numeric.toFixed(numeric % 1 === 0 ? 0 : 1)} ${numeric === 1 ? 'visit' : 'visits'}`;
}

function forecastAxisLabel(value, unit) {
  if (unit === 'seconds') {
    if (value <= 0) return '0';
    if (value >= 3600) return `${(value / 3600).toFixed(1)}h`;
    if (value >= 60) return `${Math.round(value / 60)}m`;
    return `${Math.round(value)}s`;
  }
  return compactNumber(value);
}

function spreadLabels(items, top, bottom, minGap) {
  if (items.length === 0) return items;
  const sorted = [...items].sort((a, b) => a.y - b.y);
  for (let index = 0; index < sorted.length; index += 1) {
    const min = index === 0 ? top : sorted[index - 1].labelY + minGap;
    sorted[index].labelY = Math.max(sorted[index].y, min);
  }
  const last = sorted[sorted.length - 1];
  if (last.labelY > bottom) {
    last.labelY = bottom;
    for (let index = sorted.length - 2; index >= 0; index -= 1) {
      sorted[index].labelY = Math.min(sorted[index].labelY, sorted[index + 1].labelY - minGap);
    }
  }
  return sorted;
}

export function ChartLegend({ items, className }) {
  return (
    <ul className={cn('flex flex-wrap items-center gap-x-4 gap-y-2 text-label text-text-muted', className)}>
      {items.map((item) => (
        <li key={item.label} className="flex items-center gap-2">
          {item.kind === 'line' ? (
            <span aria-hidden="true" className="inline-flex w-6 items-center">
              <span
                className={cn(
                  item.dashed
                    ? cn('block h-0 w-full border-t-2 border-dashed', SERIES_COLORS[item.series ?? 0].border)
                    : cn('block h-0.5 w-full', SERIES_COLORS[item.series ?? 0].bg),
                )}
              />
            </span>
          ) : item.kind === 'bar' ? (
            <span
              aria-hidden="true"
              className={cn('block size-3 rounded-sm', SERIES_COLORS[item.series ?? 0].bg)}
            />
          ) : item.kind === 'divider' ? (
            <span aria-hidden="true" className="block h-4 border-l-2 border-dashed border-text-muted" />
          ) : null}
          <span>{item.label}</span>
        </li>
      ))}
    </ul>
  );
}

export function ChartTableToggle({ summary = 'View data table', children }) {
  return (
    <details className="group mt-4 border-t border-border pt-3">
      <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-sm px-1 text-label font-semibold text-brand-700 outline-none hover:text-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 md:min-h-8">
        <span className="group-open:hidden">{summary}</span>
        <span className="hidden group-open:inline">Hide data table</span>
      </summary>
      <div className="mt-2">{children}</div>
    </details>
  );
}

function XAxisLabels({ labels, y }) {
  return labels.map((label) => (
    <text
      key={`${label.x}-${label.text}`}
      x={label.x}
      y={y}
      textAnchor={label.anchor || 'middle'}
      fontSize="11"
      className="fill-text-muted"
    >
      {label.text}
    </text>
  ));
}

function YAxisGrid({ ticks, plotLeft, plotRight, plotBottom, plotHeight, max, format = compactNumber }) {
  return ticks.map((tick) => {
    const y = plotBottom - (tick.value / max) * plotHeight;
    return (
      <g key={tick.value}>
        <line
          x1={plotLeft}
          x2={plotRight}
          y1={y}
          y2={y}
          className={tick.value === 0 ? 'stroke-border' : 'stroke-border'}
          strokeWidth="1"
          strokeDasharray={tick.value === 0 ? undefined : '3 4'}
        />
        <text x={plotLeft - 8} y={y + 4} textAnchor="end" fontSize="11" className="fill-text-muted">
          {format(tick.value)}
        </text>
      </g>
    );
  });
}

const DAILY_SERIES = [
  { key: 'appointments', label: 'Appointments', series: 0 },
  { key: 'queueEntries', label: 'Queue entries', series: 1 },
  { key: 'consultations', label: 'Consultations', series: 2 },
];

/**
 * Hand-built accessible SVG line chart for the daily activity series. Every
 * series has a direct end label, the legend names the series in text, and a
 * table equivalent carries the exact values.
 */
export function DailyTrendChart({ daily, from, to, titleId = 'daily-trend-chart' }) {
  const rows = Array.isArray(daily) ? daily : [];
  const plotLeft = MARGIN.left;
  const plotRight = CHART_WIDTH - MARGIN.right;
  const plotTop = MARGIN.top;
  const plotBottom = CHART_HEIGHT - MARGIN.bottom;
  const plotHeight = plotBottom - plotTop;
  const plotWidth = plotRight - plotLeft;
  const maxValue = Math.max(
    1,
    ...rows.flatMap((row) => DAILY_SERIES.map((series) => Number(row[series.key]) || 0)),
  );
  const ticks = axisTicks(maxValue, 4);
  const max = ticks[0].max;
  const count = rows.length;
  const xFor = (index) =>
    count <= 1 ? plotLeft + plotWidth / 2 : plotLeft + (index / (count - 1)) * plotWidth;
  const yFor = (value) => plotBottom - (Math.max(0, Number(value) || 0) / max) * plotHeight;
  const labelIndexes = count <= 1 ? [0] : [...new Set([0, Math.floor((count - 1) / 2), count - 1])];
  const xLabels = labelIndexes.map((index) => ({
    x: xFor(index),
    text: shortDate(rows[index]?.date),
    anchor: count <= 1 ? 'middle' : index === 0 ? 'start' : index === count - 1 ? 'end' : 'middle',
  }));
  const endLabels = spreadLabels(
    DAILY_SERIES.map((series) => {
      const lastValue = Number(rows[count - 1]?.[series.key]) || 0;
      const token = SERIES_COLORS[series.series];
      return {
        key: series.key,
        series,
        color: token,
        value: lastValue,
        y: yFor(lastValue),
        labelY: yFor(lastValue),
        text: `${series.label} ${lastValue}`,
      };
    }),
    plotTop + 4,
    plotBottom,
    15,
  );

  return (
    <figure className="min-w-0">
      <ChartLegend
        items={DAILY_SERIES.map((series) => ({
          label: series.label,
          kind: 'line',
          series: series.series,
        }))}
      />
      <svg
        viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
        role="img"
        aria-labelledby={titleId}
        className="mt-2 h-auto w-full"
      >
        <title id={titleId}>
          Daily activity from {from || rows[0]?.date || 'start'} to {to || rows[count - 1]?.date || 'end'}:
          {' '}appointments, queue entries, and consultations
        </title>
        <desc>
          Line chart with one line per series. Exact daily counts are available in the data table below the chart.
        </desc>
        <YAxisGrid
          ticks={ticks}
          plotLeft={plotLeft}
          plotRight={plotRight}
          plotBottom={plotBottom}
          plotHeight={plotHeight}
          max={max}
        />
        <XAxisLabels labels={xLabels} y={plotBottom + 22} />
        {DAILY_SERIES.map((series) => {
          const token = SERIES_COLORS[series.series];
          const points = rows.map((row, index) => ({
            x: xFor(index),
            y: yFor(row[series.key]),
          }));
          return (
            <g key={series.key}>
              <polyline
                fill="none"
                strokeWidth="2.5"
                strokeLinejoin="round"
                strokeLinecap="round"
                className={token.stroke}
                points={points.map((point) => `${point.x},${point.y}`).join(' ')}
              />
              {count <= 14
                ? points.map((point, index) => (
                    <circle
                      key={index}
                      cx={point.x}
                      cy={point.y}
                      r="3"
                      className={token.fill}
                    />
                  ))
                : (
                    <circle
                      cx={points[points.length - 1]?.x ?? plotLeft}
                      cy={points[points.length - 1]?.y ?? plotBottom}
                      r="3.5"
                      className={token.fill}
                    />
                  )}
            </g>
          );
        })}
        {endLabels.map((label) => (
          <g key={label.key}>
            <line
              x1={plotRight + 2}
              x2={plotRight + 14}
              y1={label.y}
              y2={label.labelY}
              className={label.color.stroke}
              strokeWidth="1"
            />
            <text
              x={plotRight + 18}
              y={label.labelY + 4}
              fontSize="11"
              className={cn('font-semibold', label.color.fill)}
            >
              {label.text}
            </text>
          </g>
        ))}
      </svg>
      <ChartTableToggle>
        <Table caption="Daily activity totals">
          <TableHead>
            <TableRow>
              <TableHeaderCell>Date</TableHeaderCell>
              <TableHeaderCell className="text-right">Appointments</TableHeaderCell>
              <TableHeaderCell className="text-right">Queue entries</TableHeaderCell>
              <TableHeaderCell className="text-right">Consultations</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.date}>
                <TableCell className="tabular whitespace-nowrap">{row.date}</TableCell>
                <TableCell className="tabular text-right">{row.appointments}</TableCell>
                <TableCell className="tabular text-right">{row.queueEntries}</TableCell>
                <TableCell className="tabular text-right">{row.consultations}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </ChartTableToggle>
    </figure>
  );
}

/**
 * Queue arrivals by clinic-local hour (0-23). Non-zero bars carry direct value
 * labels; zero hours stay visible as empty slots without invented values.
 */
export function QueueByHourChart({ byHour, titleId = 'queue-hour-chart' }) {
  const rows = Array.isArray(byHour) ? byHour : [];
  const hours = Array.from({ length: 24 }, (_, hour) => {
    const found = rows.find((row) => Number(row.hour) === hour);
    return { hour, entries: Number(found?.entries) || 0 };
  });
  const plotLeft = MARGIN.left;
  const plotRight = CHART_WIDTH - MARGIN.right + 96;
  const plotTop = MARGIN.top + 6;
  const plotBottom = CHART_HEIGHT - MARGIN.bottom;
  const plotHeight = plotBottom - plotTop;
  const plotWidth = plotRight - plotLeft;
  const maxValue = Math.max(1, ...hours.map((row) => row.entries));
  const ticks = axisTicks(maxValue, 4);
  const max = ticks[0].max;
  const slot = plotWidth / 24;
  const barWidth = Math.max(6, slot - 8);
  const xLabelHours = new Set([0, 3, 6, 9, 12, 15, 18, 21, 23]);
  const nonZero = hours.filter((row) => row.entries > 0).length;

  return (
    <figure className="min-w-0">
      <ChartLegend items={[{ label: 'Queue entries', kind: 'bar', series: 0 }]} />
      <svg
        viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
        role="img"
        aria-labelledby={titleId}
        className="mt-2 h-auto w-full"
      >
        <title id={titleId}>Queue entries by clinic-local hour of arrival</title>
        <desc>
          Bar chart with 24 hourly slots in clinic local time. Bars with entries show their count directly; exact
          counts are in the data table below the chart.
        </desc>
        <YAxisGrid
          ticks={ticks}
          plotLeft={plotLeft}
          plotRight={plotRight}
          plotBottom={plotBottom}
          plotHeight={plotHeight}
          max={max}
        />
        {hours.map((row, index) => {
          const x = plotLeft + index * slot + (slot - barWidth) / 2;
          const height = (row.entries / max) * plotHeight;
          const y = plotBottom - height;
          return (
            <g key={row.hour}>
              {row.entries > 0 ? (
                <>
                  <rect
                    x={x}
                    y={y}
                    width={barWidth}
                    height={height}
                    rx="3"
                    className="fill-brand-600"
                  />
                  <text
                    x={x + barWidth / 2}
                    y={y - 5}
                    textAnchor="middle"
                    fontSize="11"
                    className="fill-text font-semibold"
                  >
                    {row.entries}
                  </text>
                </>
              ) : (
                <rect
                  x={x}
                  y={plotBottom - 2}
                  width={barWidth}
                  height="2"
                  className="fill-surface-muted"
                />
              )}
            </g>
          );
        })}
        {hours.map((row, index) =>
          xLabelHours.has(row.hour) ? (
            <text
              key={`axis-${row.hour}`}
              x={plotLeft + index * slot + slot / 2}
              y={plotBottom + 22}
              textAnchor="middle"
              fontSize="11"
              className="fill-text-muted"
            >
              {String(row.hour).padStart(2, '0')}:00
            </text>
          ) : null,
        )}
      </svg>
      <p className="mt-1 text-label text-text-muted">
        Hours shown in clinic local time. {nonZero} of 24 hours have arrivals in this range.
      </p>
      <ChartTableToggle>
        <Table caption="Queue entries by hour">
          <TableHead>
            <TableRow>
              <TableHeaderCell>Hour</TableHeaderCell>
              <TableHeaderCell className="text-right">Queue entries</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {hours.map((row) => (
              <TableRow key={row.hour}>
                <TableCell className="tabular">{String(row.hour).padStart(2, '0')}:00</TableCell>
                <TableCell className="tabular text-right">{row.entries}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </ChartTableToggle>
    </figure>
  );
}

/**
 * Observed series plus forecast projection. Observed is a solid brand line,
 * projection is dashed and labelled, with a divider at the projection start.
 */
export function ForecastChart({ observed, projection, unit, metric, titleId = 'forecast-chart' }) {
  const observedRows = Array.isArray(observed) ? observed : [];
  const projectionRows = Array.isArray(projection) ? projection : [];
  const plotLeft = MARGIN.left;
  const plotRight = CHART_WIDTH - MARGIN.right;
  const plotTop = MARGIN.top + 6;
  const plotBottom = CHART_HEIGHT - MARGIN.bottom;
  const plotHeight = plotBottom - plotTop;
  const plotWidth = plotRight - plotLeft;
  const total = Math.max(1, observedRows.length + projectionRows.length);
  const maxValue = Math.max(
    0.1,
    ...observedRows.map((row) => Number(row.value) || 0),
    ...projectionRows.map((row) => Number(row.value) || 0),
  );
  const ticks = axisTicks(maxValue, 4);
  const max = ticks[0].max;
  const step = total > 1 ? plotWidth / (total - 1) : 0;
  const xFor = (index) => (total > 1 ? plotLeft + index * step : plotLeft + plotWidth / 2);
  const yFor = (value) => plotBottom - (Math.max(0, Number(value) || 0) / max) * plotHeight;

  const observedPoints = observedRows.map((row, index) => ({
    x: xFor(index),
    y: yFor(row.value),
    date: row.date,
    value: row.value,
  }));
  const projectionPoints = projectionRows.map((row, index) => ({
    x: xFor(observedRows.length + index),
    y: yFor(row.value),
    date: row.date,
    value: row.value,
  }));
  const projectionLine =
    observedPoints.length > 0 && projectionPoints.length > 0
      ? [observedPoints[observedPoints.length - 1], ...projectionPoints]
      : projectionPoints;
  const dividerX =
    observedPoints.length > 0 && projectionPoints.length > 0
      ? xFor(observedRows.length - 0.5)
      : null;
  const xLabels = [];
  if (observedRows.length > 0) {
    xLabels.push({ x: xFor(0), text: shortDate(observedRows[0].date), anchor: 'start' });
    if (observedRows.length > 2) {
      xLabels.push({
        x: xFor(observedRows.length - 1),
        text: shortDate(observedRows[observedRows.length - 1].date),
        anchor: 'middle',
      });
    }
  }
  if (projectionRows.length > 0) {
    const last = projectionRows[projectionRows.length - 1];
    xLabels.push({
      x: xFor(observedRows.length + projectionRows.length - 1),
      text: shortDate(last.date),
      anchor: 'end',
    });
  }
  const lastObserved = observedPoints[observedPoints.length - 1];
  const lastProjection = projectionPoints[projectionPoints.length - 1];
  const labelText = metric === 'wait_time' ? 'Median wait' : 'Visits';

  return (
    <figure className="min-w-0">
      <ChartLegend
        items={[
          { label: `${labelText} observed`, kind: 'line', series: 0 },
          { label: `${labelText} projection`, kind: 'line', series: 4, dashed: true },
          ...(dividerX !== null ? [{ label: 'Projection starts', kind: 'divider' }] : []),
        ]}
      />
      <svg
        viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
        role="img"
        aria-labelledby={titleId}
        className="mt-2 h-auto w-full"
      >
        <title id={titleId}>
          {labelText} observed and projected over {total} days
        </title>
        <desc>
          Solid line shows observed daily values with real activity. Dashed line shows the projection. Once it
          begins, no observed values are drawn. Exact values are in the data table below the chart.
        </desc>
        <YAxisGrid
          ticks={ticks}
          plotLeft={plotLeft}
          plotRight={plotRight}
          plotBottom={plotBottom}
          plotHeight={plotHeight}
          max={max}
          format={(value) => forecastAxisLabel(value, unit)}
        />
        <XAxisLabels labels={xLabels} y={plotBottom + 22} />
        {dividerX !== null ? (
          <g>
            <line
              x1={dividerX}
              x2={dividerX}
              y1={plotTop}
              y2={plotBottom}
              className="stroke-text-muted"
              strokeWidth="1.5"
              strokeDasharray="4 4"
            />
            <text
              x={Math.min(dividerX + 6, plotRight - 96)}
              y={plotTop + 12}
              fontSize="11"
              className="fill-text-muted"
            >
              Projection
            </text>
          </g>
        ) : null}
        {observedPoints.length > 0 ? (
          <g>
            <polyline
              fill="none"
              strokeWidth="2.5"
              strokeLinejoin="round"
              strokeLinecap="round"
              className="stroke-brand-600"
              points={observedPoints.map((point) => `${point.x},${point.y}`).join(' ')}
            />
            {observedPoints.length <= 31
              ? observedPoints.map((point) => (
                  <circle key={point.date} cx={point.x} cy={point.y} r="3" className="fill-brand-600" />
                ))
              : null}
          </g>
        ) : null}
        {projectionLine.length > 0 ? (
          <polyline
            fill="none"
            strokeWidth="2.5"
            strokeLinejoin="round"
            strokeLinecap="round"
            strokeDasharray="7 5"
            className="stroke-brand-700"
            points={projectionLine.map((point) => `${point.x},${point.y}`).join(' ')}
          />
        ) : null}
        {lastObserved ? (
          <>
            <line
              x1={lastObserved.x}
              x2={plotRight + 8}
              y1={lastObserved.y}
              y2={Math.max(plotTop + 4, lastObserved.y - 4)}
              className="stroke-brand-600"
              strokeWidth="1"
            />
            <text
              x={plotRight + 12}
              y={Math.max(plotTop + 8, lastObserved.y)}
              fontSize="11"
              className="fill-brand-600 font-semibold"
            >
              Observed {formatForecastValue(lastObserved.value, unit)}
            </text>
          </>
        ) : null}
        {lastProjection ? (
          <>
            <line
              x1={lastProjection.x}
              x2={plotRight + 8}
              y1={lastProjection.y}
              y2={Math.min(plotBottom, lastProjection.y + 4)}
              className="stroke-brand-700"
              strokeWidth="1"
            />
            <text
              x={plotRight + 12}
              y={Math.min(plotBottom, lastProjection.y + 8)}
              fontSize="11"
              className="fill-brand-700 font-semibold"
            >
              Projection {formatForecastValue(lastProjection.value, unit)}
            </text>
          </>
        ) : null}
      </svg>
      <ChartTableToggle>
        <Table caption="Observed and projected values">
          <TableHead>
            <TableRow>
              <TableHeaderCell>Date</TableHeaderCell>
              <TableHeaderCell>Series</TableHeaderCell>
              <TableHeaderCell className="text-right">{metric === 'wait_time' ? 'Median wait' : 'Visits'}</TableHeaderCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {observedRows.map((row) => (
              <TableRow key={`observed-${row.date}`}>
                <TableCell className="tabular whitespace-nowrap">{row.date}</TableCell>
                <TableCell>Observed</TableCell>
                <TableCell className="tabular text-right">{formatForecastValue(row.value, unit)}</TableCell>
              </TableRow>
            ))}
            {projectionRows.map((row) => (
              <TableRow key={`projection-${row.date}`}>
                <TableCell className="tabular whitespace-nowrap">{row.date}</TableCell>
                <TableCell>Projection</TableCell>
                <TableCell className="tabular text-right">{formatForecastValue(row.value, unit)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </ChartTableToggle>
    </figure>
  );
}
