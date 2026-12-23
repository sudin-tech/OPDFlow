import { useEffect } from 'react';
import { Link, Navigate, useLocation } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '../../components/ui/Button.jsx';
import { BrandMark } from '../../components/ui/BrandMark.jsx';
import { ErrorState } from '../../components/ui/ErrorState.jsx';
import { Spinner } from '../../components/ui/Spinner.jsx';
import { ME_QUERY_KEY, useMe } from './use-me.js';
import { SESSION_ACTIVE_KEY } from './navigation.js';

function isSessionActive() {
  try {
    return typeof window !== 'undefined' && window.sessionStorage.getItem(SESSION_ACTIVE_KEY) === '1';
  } catch {
    return false;
  }
}

function markSessionActive() {
  try {
    if (typeof window !== 'undefined') window.sessionStorage.setItem(SESSION_ACTIVE_KEY, '1');
  } catch {
    // Storage can be unavailable in privacy modes; guards still work.
  }
}

/** Gate the app shell behind a real session. Unauthenticated users get a clear path to sign in. */
export function RequireSession({ children }) {
  const me = useMe();
  const location = useLocation();
  const queryClient = useQueryClient();

  useEffect(() => {
    if (me.isSuccess) markSessionActive();
  }, [me.isSuccess]);

  useEffect(() => {
    function handleUnauthorized() {
      queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
    }
    window.addEventListener('opdflow:unauthorized', handleUnauthorized);
    return () => window.removeEventListener('opdflow:unauthorized', handleUnauthorized);
  }, [queryClient]);

  if (me.isPending) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-bg px-4" role="status" aria-live="polite">
        <BrandMark />
        <span className="flex items-center gap-2 text-body-sm text-text-muted">
          <Spinner size="sm" />
          Checking your session…
        </span>
      </div>
    );
  }

  if (me.isError) {
    if (me.error.status === 401) {
      if (isSessionActive()) {
        const next = `${location.pathname}${location.search}`;
        return <Navigate to={`/login?next=${encodeURIComponent(next)}&expired=1`} replace />;
      }

      return (
        <main id="main-content" className="flex min-h-dvh flex-col items-center justify-center bg-bg px-4 py-12">
          <div className="w-full max-w-[400px] rounded-xl border border-border bg-surface p-6 text-center sm:p-7">
            <BrandMark className="justify-center" />
            <h1 className="mt-6 text-title font-semibold text-text">Sign in to continue</h1>
            <p className="mt-2 text-body-sm text-text-muted">
              The clinic shell needs an active staff session. Sign in with the account your clinic administrator
              created for you.
            </p>
            <div className="mt-6 flex flex-col gap-2">
              <Button asChild size="lg">
                <Link to="/login">Sign in</Link>
              </Button>
              <Link
                to="/"
                className="inline-flex min-h-11 items-center justify-center rounded-md text-body-sm font-medium text-text-muted hover:text-text"
              >
                Back to home
              </Link>
            </div>
          </div>
        </main>
      );
    }

    return (
      <main id="main-content" className="flex min-h-dvh flex-col items-center justify-center bg-bg px-4 py-12">
        <div className="w-full max-w-[520px]">
          <BrandMark />
          <div className="mt-6">
            <ErrorState
              title="Could not load your session"
              description="OPDFlow could not reach the server to confirm your access. Nothing was changed."
              onRetry={() => me.refetch()}
              retrying={me.isFetching}
              requestId={me.error.requestId}
            />
          </div>
        </div>
      </main>
    );
  }

  return children;
}
