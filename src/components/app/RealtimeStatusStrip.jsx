import { Badge } from '../ui/Badge.jsx';
import { REALTIME_STATUS } from '../../lib/realtime-registry.js';

const STATUS_TONES = Object.freeze({
  [REALTIME_STATUS.LIVE]: { label: 'Live', tone: 'success' },
  [REALTIME_STATUS.RECONNECTING]: { label: 'Reconnecting', tone: 'warning' },
  [REALTIME_STATUS.OFFLINE]: { label: 'Offline', tone: 'neutral' },
});

const STANDBY_TONE = Object.freeze({ label: 'Standby', tone: 'neutral' });

/**
 * Quiet connection strip reused across live surfaces. "Live" only shows after
 * the private channel reports SUBSCRIBED; every other state says polling is on.
 * When the tab is at its active channel limit, the strip names the standby state
 * so staff know why this surface is refreshing instead of updating live.
 */
export function RealtimeStatusStrip({ status, pollingSeconds, subject = 'updates', standby = false }) {
  const seconds = Math.max(1, Math.round(pollingSeconds));
  const standbyActive = Boolean(standby) && status !== REALTIME_STATUS.LIVE;
  const meta = standbyActive ? STANDBY_TONE : STATUS_TONES[status] || STATUS_TONES[REALTIME_STATUS.OFFLINE];
  let note;
  if (standbyActive) {
    note = `Live updates are paused while other channels use the connection limit. ${subject} refresh every ${seconds} seconds.`;
  } else if (status === REALTIME_STATUS.LIVE) {
    note = `${subject} arrive automatically.`;
  } else {
    note = `${subject} refresh every ${seconds} seconds while live updates are unavailable.`;
  }

  return (
    <div role="status" aria-live="polite" className="flex flex-wrap items-center gap-2">
      <Badge tone={meta.tone}>{meta.label}</Badge>
      <span className="text-label text-text-muted">{note}</span>
    </div>
  );
}
