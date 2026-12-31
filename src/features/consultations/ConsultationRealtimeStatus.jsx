import { Badge } from '../../components/ui/Badge.jsx';
import { REALTIME_STATUS } from '../../lib/realtime-registry.js';

const STATUS_META = {
  [REALTIME_STATUS.LIVE]: {
    label: 'Live',
    tone: 'success',
    note: 'Consultation events arrive automatically.',
  },
  [REALTIME_STATUS.RECONNECTING]: {
    label: 'Reconnecting',
    tone: 'warning',
    note: 'Polling consultations while the live connection reconnects.',
  },
  [REALTIME_STATUS.OFFLINE]: {
    label: 'Offline',
    tone: 'neutral',
    note: 'Polling consultations while live updates are unavailable.',
  },
};

const STANDBY_META = {
  label: 'Standby',
  tone: 'neutral',
  note: 'Polling consultations while other channels use the connection limit.',
};

/**
 * Connection strip for clinical surfaces. "Live" only appears once every
 * required private channel reports SUBSCRIBED; otherwise polling is active.
 */
export function ConsultationRealtimeStatus({ status, pollingSeconds, standby = false }) {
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
