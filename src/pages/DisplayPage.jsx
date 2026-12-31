import { Link, useParams } from 'react-router';
import { Logo } from '../components/ui/Logo.jsx';
import { FlowRail } from '../components/ui/FlowRail.jsx';
import { Spinner } from '../components/ui/Spinner.jsx';
import { TokenNumber } from '../components/ui/TokenBadge.jsx';
import { useDisplay } from '../features/display/use-display.js';
import { DISPLAY_CONNECTION, resolveDisplayConnection } from '../features/display/display-connection.js';
import { formatClinicDate, formatClinicTime } from '../lib/format.js';
import { useClock } from '../lib/use-clock.js';
import { useDocumentTitle } from '../lib/use-document-title.js';

const DISPLAY_STAGES = [
  { key: 'checked-in', label: 'Arrived' },
  { key: 'waiting', label: 'Waiting' },
  { key: 'called', label: 'Called' },
  { key: 'in-consultation', label: 'Consult' },
  { key: 'completed', label: 'Done' },
];

const STATUS_STAGE_INDEX = {
  WAITING: 1,
  CALLED: 2,
  IN_CONSULTATION: 3,
  COMPLETED: 4,
};

function stagesForStatus(status) {
  const currentIndex = STATUS_STAGE_INDEX[status] ?? 1;
  return DISPLAY_STAGES.map((stage, index) => ({
    ...stage,
    state: index < currentIndex ? 'completed' : index === currentIndex ? 'current' : 'upcoming',
  }));
}

const STATUS_LABELS = {
  WAITING: 'Waiting',
  CALLED: 'Called',
  IN_CONSULTATION: 'In consultation',
  COMPLETED: 'Completed',
};

const CONNECTION_DOT_CLASS = Object.freeze({
  [DISPLAY_CONNECTION.LIVE]: 'bg-display-accent',
  [DISPLAY_CONNECTION.POLLING]: 'bg-display-secondary',
  [DISPLAY_CONNECTION.RECONNECTING]: 'bg-display-warning',
  [DISPLAY_CONNECTION.OFFLINE]: 'bg-display-danger',
});

function priorityLabel(priority) {
  if (priority === 'EMERGENCY') return 'Emergency';
  if (priority === 'HIGH') return 'High';
  return null;
}

function PriorityChip({ priority }) {
  const label = priorityLabel(priority);
  if (!label) return null;
  const emergency = priority === 'EMERGENCY';
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-sm border px-2 py-1 text-label font-semibold ${
        emergency ? 'border-display-danger text-display-danger' : 'border-display-warning text-display-warning'
      }`}
    >
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      {label}
    </span>
  );
}

function DisplayClock({ timeZone }) {
  const now = useClock(1000);
  return (
    <div className="text-right">
      <p className="tabular text-display-sm font-bold leading-none text-display-text">
        {formatClinicTime(now, timeZone)}
      </p>
      <p className="tabular mt-1.5 text-body-sm font-medium text-display-secondary">
        {formatClinicDate(now, timeZone)}
      </p>
    </div>
  );
}

function DisplayErrorLayout({ title, children }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-display px-6 py-12 text-center">
      <Logo variant="dark" size={32} />
      <h1 className="mt-8 max-w-[720px] text-display-sm font-bold text-display-text">{title}</h1>
      <div className="mt-4 max-w-[560px] text-body text-display-secondary">{children}</div>
    </main>
  );
}

export function DisplayPage() {
  const { clinicSlug } = useParams();
  const display = useDisplay(clinicSlug);
  const data = display.data;
  const timeZone = data?.clinic?.timezone || 'Asia/Kathmandu';

  useDocumentTitle(data?.clinic?.displayName ? `${data.clinic.displayName} waiting-room display` : 'Waiting-room display');

  if (display.isPending) {
    return (
      <main
        className="flex min-h-dvh flex-col items-center justify-center gap-5 bg-display px-6 py-12 text-center"
        role="status"
        aria-live="polite"
      >
        <Logo variant="dark" size={32} />
        <span className="flex items-center gap-2 text-body text-display-secondary">
          <Spinner size="sm" />
          Connecting to the waiting-room display…
        </span>
      </main>
    );
  }

  if (display.isError && !data) {
    if (display.error?.status === 404) {
      return (
        <DisplayErrorLayout title="Display not available">
          <p>This waiting-room display could not be found or is not active. Check the address with clinic staff.</p>
          <p className="mt-6">
            <Link to="/" className="text-display-accent underline underline-offset-4">
              Go to OPDFlow
            </Link>
          </p>
        </DisplayErrorLayout>
      );
    }

    return (
      <DisplayErrorLayout title="Waiting-room display offline">
        <p>
          OPDFlow cannot be reached right now. This screen retries every 5 seconds and will show tokens again when the
          connection returns.
        </p>
        <p className="mt-6 inline-flex items-center gap-2 text-label font-semibold text-display-secondary" role="status">
          <Spinner size="sm" />
          Reconnecting
        </p>
      </DisplayErrorLayout>
    );
  }

  if (!data) return null;

  const primary = data.current[0] || null;
  const otherCurrent = data.current.slice(1);
  const updatedAt = display.dataUpdatedAt ? formatClinicTime(new Date(display.dataUpdatedAt), timeZone) : null;
  const connection = resolveDisplayConnection({
    liveEligible: display.liveEligible,
    realtimeStatus: display.realtimeStatus,
    isError: display.isError,
    updatedAt,
  });

  return (
    <div className="flex min-h-dvh flex-col bg-display text-display-text">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-display-accent/20 px-6 py-5 sm:px-10 lg:px-14">
        <div className="min-w-0">
          <Logo variant="dark" size={32} />
          <h1 className="mt-3 break-words font-display text-display-sm font-bold text-display-text">
            {data.clinic.displayName}
          </h1>
        </div>
        <div className="flex items-center gap-5">
          <div className="hidden text-right sm:block">
            <p className="text-label font-semibold text-display-secondary">Clinic time</p>
            <p className="mt-0.5 text-label text-display-secondary/80">{timeZone}</p>
          </div>
          <DisplayClock timeZone={timeZone} />
        </div>
      </header>

      <main className="mx-auto grid w-full max-w-[1600px] flex-1 gap-6 px-6 py-6 sm:px-10 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] lg:gap-8 lg:px-14 lg:py-8">
        <section
          aria-labelledby="now-serving-heading"
          aria-live="polite"
          className="flex min-w-0 flex-col rounded-xl border border-display-accent/30 bg-display-panel p-6 sm:p-10"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="now-serving-heading" className="text-body-sm font-semibold text-display-secondary">
              Now serving
            </h2>
            {primary ? (
              <span className="text-label font-semibold text-display-secondary">
                {STATUS_LABELS[primary.status] || primary.status}
              </span>
            ) : null}
          </div>

          {primary ? (
            <>
              <div className="mt-8">
                <FlowRail
                  stages={stagesForStatus(primary.status)}
                  tone="display"
                  ariaLabel={`Token ${primary.tokenNumber} journey`}
                />
              </div>

              <div className="mt-10 flex flex-1 flex-col justify-center">
                <p className="text-section font-semibold text-display-secondary">Token</p>
                <div className="mt-2 flex flex-wrap items-end gap-x-6 gap-y-3">
                  <TokenNumber number={primary.tokenNumber} />
                  <div className="flex flex-col gap-2 pb-2">
                    <PriorityChip priority={primary.priority} />
                    {primary.roomLabel ? (
                      <p className="max-w-[420px] break-words text-title font-semibold text-display-text">
                        {primary.roomLabel}
                      </p>
                    ) : null}
                    {primary.doctorLabel ? (
                      <p className="max-w-[420px] break-words text-body font-medium text-display-secondary">
                        {primary.doctorLabel}
                      </p>
                    ) : null}
                  </div>
                </div>

                <div className="mt-8 flex flex-wrap gap-x-8 gap-y-2 text-body-sm font-medium text-display-secondary">
                  {primary.calledAt ? (
                    <span className="tabular">Called {formatClinicTime(new Date(primary.calledAt), timeZone)}</span>
                  ) : null}
                  {primary.startedAt ? (
                    <span className="tabular">
                      Started {formatClinicTime(new Date(primary.startedAt), timeZone)}
                    </span>
                  ) : null}
                </div>
              </div>

              {otherCurrent.length > 0 ? (
                <div className="mt-8 border-t border-display-accent/20 pt-5">
                  <h3 className="text-label font-semibold text-display-secondary">Also being served</h3>
                  <ul className="mt-3 flex flex-wrap gap-3">
                    {otherCurrent.map((entry) => (
                      <li
                        key={`${entry.tokenNumber}-${entry.status}`}
                        className="flex items-center gap-3 rounded-md border border-display-accent/30 px-3 py-2"
                      >
                        <span className="tabular text-section font-bold text-display-text">{entry.tokenNumber}</span>
                        <span className="text-body-sm font-medium text-display-secondary">
                          {entry.roomLabel || STATUS_LABELS[entry.status] || entry.status}
                        </span>
                        <PriorityChip priority={entry.priority} />
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </>
          ) : (
            <div className="flex flex-1 flex-col justify-center py-16">
              <p className="text-display-sm font-bold text-display-text">No token is being called right now.</p>
              <p className="mt-3 max-w-[560px] text-body text-display-secondary">
                The next patient will appear here as soon as reception calls a token.
              </p>
            </div>
          )}
        </section>

        <section
          aria-labelledby="upcoming-heading"
          className="flex min-w-0 flex-col rounded-xl border border-display-accent/20 bg-display-panel p-6 sm:p-8"
        >
          <div className="flex items-center justify-between gap-3">
            <h2 id="upcoming-heading" className="text-section font-semibold text-display-text">
              Upcoming tokens
            </h2>
            <span className="tabular text-label font-semibold text-display-secondary">
              {data.upcoming.length} waiting
            </span>
          </div>

          {data.upcoming.length > 0 ? (
            <ol className="mt-5 flex flex-col">
              {data.upcoming.map((entry, index) => (
                <li
                  key={`${entry.tokenNumber}-${entry.priority}`}
                  className={`flex items-center justify-between gap-4 py-4 ${
                    index === 0 ? '' : 'border-t border-display-accent/20'
                  }`}
                >
                  <div className="flex items-baseline gap-3">
                    <span className="text-label font-semibold text-display-secondary">Token</span>
                    <span className="tabular text-4xl font-bold leading-none text-display-text sm:text-5xl">
                      {entry.tokenNumber}
                    </span>
                  </div>
                  <PriorityChip priority={entry.priority} />
                </li>
              ))}
            </ol>
          ) : (
            <div className="flex flex-1 flex-col justify-center py-10">
              <p className="text-section font-semibold text-display-text">No upcoming tokens.</p>
              <p className="mt-2 text-body-sm text-display-secondary">
                Tokens appear here as patients check in at reception.
              </p>
            </div>
          )}
        </section>
      </main>

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-display-accent/20 px-6 py-4 text-label text-display-secondary sm:px-10 lg:px-14">
        <span className="inline-flex flex-wrap items-center gap-2" role="status" aria-live="polite">
          <span
            aria-hidden="true"
            className={`size-1.5 rounded-full ${CONNECTION_DOT_CLASS[connection.state] || 'bg-display-secondary'}`}
          />
          <span className="font-semibold text-display-text">{connection.indicator}</span>
          <span>{connection.note}</span>
        </span>
        <span>No patient names are shown on this display.</span>
      </footer>
    </div>
  );
}
