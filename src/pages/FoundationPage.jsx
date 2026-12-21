import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../lib/api.js';

function HealthStatus() {
  const health = useQuery({
    queryKey: ['health'],
    queryFn: () => apiFetch('/api/health'),
    retry: 0,
  });

  if (health.isPending) {
    return (
      <div role="status" aria-live="polite" className="rounded-lg border border-border bg-surface-muted p-6">
        <p className="text-body-sm text-text-muted">Checking the API and database connection…</p>
      </div>
    );
  }

  if (health.isError) {
    return (
      <div role="alert" className="rounded-lg border border-danger bg-danger-tint p-6">
        <p className="text-section font-semibold text-text">Connection check failed</p>
        <p className="mt-1 text-body-sm text-text">{health.error.message}</p>
        {health.error.requestId ? (
          <p className="tabular mt-2 text-label text-text-muted">Request ID: {health.error.requestId}</p>
        ) : null}
        <button
          type="button"
          onClick={() => health.refetch()}
          disabled={health.isFetching}
          className="mt-4 inline-flex min-h-11 items-center rounded-md bg-brand-600 px-4 text-label font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
        >
          {health.isFetching ? 'Retrying…' : 'Retry connection check'}
        </button>
      </div>
    );
  }

  const data = health.data;
  const ok = data.status === 'ok' && data.db === 'up';
  return (
    <div
      role="status"
      aria-live="polite"
      className={`rounded-lg border p-6 ${
        ok ? 'border-success bg-success-tint' : 'border-warning bg-warning-tint'
      }`}
    >
      <p className="text-section font-semibold text-text">
        {ok ? 'API healthy — database connected' : 'API reachable — database unavailable'}
      </p>
      <dl className="mt-4 grid grid-cols-2 gap-4 text-body-sm sm:max-w-sm">
        <div>
          <dt className="text-label text-text-muted">API</dt>
          <dd className="tabular mt-1 font-semibold text-text">{data.status === 'ok' ? 'Healthy' : 'Degraded'}</dd>
        </div>
        <div>
          <dt className="text-label text-text-muted">Database</dt>
          <dd className="tabular mt-1 font-semibold text-text">{data.db === 'up' ? 'Connected' : 'Unavailable'}</dd>
        </div>
      </dl>
    </div>
  );
}

export function FoundationPage() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col justify-center px-4 py-12 sm:px-6">
      <header>
        <p className="font-display text-display-sm font-bold tracking-tight text-brand-700">OPDFlow</p>
        <h1 className="mt-6 font-display text-3xl font-bold leading-tight text-text sm:text-4xl">
          Foundation is running
        </h1>
        <p className="mt-3 max-w-prose text-body text-text-muted">
          This is the foundational project screen. Authentication, clinic workflows, queue management, and clinical
          records are delivered in the next phases.
        </p>
      </header>
      <section aria-label="Service status" className="mt-8">
        <HealthStatus />
      </section>
    </main>
  );
}
