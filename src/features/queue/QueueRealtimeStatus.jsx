import { Badge } from '../../components/ui/Badge.jsx';
import { REALTIME_STATUS } from '../../lib/realtime-registry.js';

const STATUS_META = {
  [REALTIME_STATUS.LIVE]: {
    label: 'Live',
    tone: 'success',
    note: 'Queue events arrive automatically.',
  },
  [REALTIME_STATUS.RECONNECTING]: {
    label: 'Reconnecting',
    tone: 'warning',
    note: 'Polling the queue while the live connection reconnects.',
  },
  [REALTIME_STATUS.OFFLINE]: {
    label: 'Offline',
    tone: 'neutral',
    note: 'Polling the queue while live updates are unavailable.',
  },
};

const STANDBY_META = {
  label: 'Standby',
  tone: 'neutral',
  note: 'Polling the queue while other channels use the connection limit.',
};

/**
 * Quiet connection strip for the queue board. "Live" only shows after the
 * private channel reports SUBSCRIBED; every other state says polling is active.
 */
export function QueueRealtimeStatus({ status, pollingSeconds, standby = false }) {
  const standbyActive = Boolean(standby) && status !== REALTIME_STATUS.LIVE;
  const meta = standbyActive ? STANDBY_META : STATUS_META[status] || STATUS_META[REALTIME_STATUS.OFFLINE];
  const seconds = Math.max(1, Math.round(pollingSeconds));
  const pollingNote =
    status === REALTIME_STATUS.LIVE
      ? meta.note
      : `${meta.note} Refreshes every ${seconds} seconds.`;

  return (
    <div role="status" aria-live="polite" className="flex flex-wrap items-center gap-2">
      <Badge tone={meta.tone}>{meta.label}</Badge>
      <span className="text-label text-text-muted">{pollingNote}</span>
    </div>
  );
}
