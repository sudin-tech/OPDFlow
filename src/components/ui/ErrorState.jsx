import { Button } from './Button.jsx';

export function ErrorState({
  title = 'Something went wrong',
  description,
  onRetry,
  retryLabel = 'Try again',
  requestId,
  retrying = false,
}) {
  return (
    <div role="alert" className="rounded-lg border border-danger bg-danger-tint px-5 py-4">
      <p className="text-section font-semibold text-text">{title}</p>
      {description ? <p className="mt-1 text-body-sm text-text">{description}</p> : null}
      {requestId ? <p className="tabular mt-2 text-label text-text-muted">Request ID: {requestId}</p> : null}
      {onRetry ? (
        <Button variant="secondary" size="sm" className="mt-4" onClick={onRetry} loading={retrying}>
          {retryLabel}
        </Button>
      ) : null}
    </div>
  );
}
