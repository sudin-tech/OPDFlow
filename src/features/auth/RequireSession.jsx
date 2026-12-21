import { Link } from 'react-router';
import { Button } from '../../components/ui/Button.jsx';
import { BrandMark } from '../../components/ui/BrandMark.jsx';
import { ErrorState } from '../../components/ui/ErrorState.jsx';
import { Spinner } from '../../components/ui/Spinner.jsx';
import { useMe } from './use-me.js';

/** Gate the app shell behind a real session. Unauthenticated users get a clear path to sign in. */
export function RequireSession({ children }) {
  const me = useMe();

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
