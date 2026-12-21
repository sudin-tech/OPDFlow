import { Spinner } from '../ui/Spinner.jsx';

/** Minimal fallback while a route chunk loads. */
export function RouteFallback() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-bg px-4" role="status" aria-live="polite">
      <span className="flex items-center gap-3 text-body-sm text-text-muted">
        <Spinner label="Loading page" />
        Loading page
      </span>
    </div>
  );
}
