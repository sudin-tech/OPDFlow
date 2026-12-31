import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../../lib/use-online-status.js';

/** Global connectivity banner shown inside authenticated shells while offline. */
export function OfflineBanner() {
  const online = useOnlineStatus();
  if (online) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-center justify-center gap-2 border-b border-warning bg-warning-tint px-4 py-2 text-center text-label font-medium text-text"
    >
      <WifiOff aria-hidden="true" className="size-4 shrink-0 text-warning-strong" />
      You are offline. Showing the last loaded data; changes will fail until the connection returns.
    </div>
  );
}
