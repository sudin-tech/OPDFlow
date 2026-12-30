import { Badge } from '../ui/Badge.jsx';
import { REALTIME_STATUS } from '../../lib/realtime-registry.js';

const STATUS_TONES = Object.freeze({
  [REALTIME_STATUS.LIVE]: { label: 'Live', tone: 'success' },
  [REALTIME_STATUS.RECONNECTING]: { label: 'Reconnecting', tone: 'warning' },
  [REALTIME_STATUS.OFFLINE]: { label: 'Offline', tone: 'neutral' },
});

/**
 * Quiet connection strip reused across live surfaces. "Live" only shows after
 * the private channel reports SUBSCRIBED; every other state says polling is on.
 */
export function RealtimeStatusStrip({ status, pollingSeconds, subject = 'updates' }) {
  const meta = STATUS_TONES[status] || STATUS_TONES[REALTIME_STATUS.OFFLINE];
  const seconds = Math.max(1, Math.round(pollingSeconds));
  const note =
    status === REALTIME_STATUS.LIVE
      ? `${subject} arrive automatically.`
      : `${subject} refresh every ${seconds} seconds while live updates are unavailable.`;

  return (
    <div role="status" aria-live="polite" className="flex flex-wrap items-center gap-2">
      <Badge tone={meta.tone}>{meta.label}</Badge>
      <span className="text-label text-text-muted">{note}</span>
    </div>
  );
}
