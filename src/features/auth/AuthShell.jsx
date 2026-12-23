import { Link } from 'react-router';
import { ArrowLeft } from 'lucide-react';
import { BrandMark } from '../../components/ui/BrandMark.jsx';

/**
 * Centred 400px auth card shared by sign-in, invitation, forgot-password, and
 * reset-password pages (DESIGN.md §8.2). One clear task per page.
 */
export function AuthShell({ title, description, children, footer, headingId = 'auth-heading' }) {
  return (
    <div className="flex min-h-dvh flex-col bg-bg">
      <header className="mx-auto flex w-full max-w-[400px] items-center justify-between px-4 pt-6">
        <Link to="/" aria-label="OPDFlow home" className="rounded-sm">
          <BrandMark />
        </Link>
      </header>

      <main className="mx-auto flex w-full max-w-[400px] flex-1 flex-col justify-center px-4 py-10">
        <section
          aria-labelledby={headingId}
          className="rounded-xl border border-border bg-surface p-6 sm:p-7"
        >
          <h1 id={headingId} className="text-title font-semibold text-text">
            {title}
          </h1>
          {description ? <p className="mt-1 text-body-sm text-text-muted">{description}</p> : null}
          {children}
        </section>

        {footer ? (
          <div className="mt-5">{footer}</div>
        ) : (
          <div className="mt-5">
            <Link
              to="/"
              className="inline-flex min-h-11 items-center gap-2 rounded-md text-body-sm font-medium text-text-muted hover:text-text"
            >
              <ArrowLeft aria-hidden="true" className="size-4" />
              Back to home
            </Link>
          </div>
        )}
      </main>
    </div>
  );
}

export function AuthBanner({ tone = 'neutral', children }) {
  const tones = {
    neutral: 'border-border bg-surface-muted text-text',
    success: 'border-success bg-success-tint text-text',
    warning: 'border-warning bg-warning-tint text-text',
    danger: 'border-danger bg-danger-tint text-text',
  };
  return (
    <div role="status" className={`rounded-md border px-3 py-2 text-body-sm ${tones[tone] || tones.neutral}`}>
      {children}
    </div>
  );
}

export function AuthFormError({ error }) {
  if (!error) return null;
  return (
    <div
      role="alert"
      aria-live="assertive"
      className="mt-4 rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong"
    >
      <p>{error.message}</p>
      {error.requestId ? (
        <p className="tabular mt-1 text-label text-text-muted">Request ID: {error.requestId}</p>
      ) : null}
    </div>
  );
}
