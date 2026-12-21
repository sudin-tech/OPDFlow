import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { Button } from '../components/ui/Button.jsx';
import { Field } from '../components/ui/Field.jsx';
import { Input } from '../components/ui/Input.jsx';
import { Spinner } from '../components/ui/Spinner.jsx';
import { BrandMark } from '../components/ui/BrandMark.jsx';
import { ME_QUERY_KEY, useMe } from '../features/auth/use-me.js';
import { signInWithEmail } from '../features/auth/sign-in.js';
import { useDocumentTitle } from '../lib/use-document-title.js';

function signInErrorMessage(error) {
  if (!error) return null;
  if (error.status === 429) {
    return 'Too many sign-in attempts. Wait a minute and try again.';
  }
  if (error.status === 401 || error.status === 400) {
    return 'The email or password is incorrect. Check both fields and try again.';
  }
  if (error.status === 403) {
    return 'This account cannot sign in. Ask your clinic administrator to check your access.';
  }
  if (error.status === 0) {
    return 'OPDFlow could not be reached. Check your connection and try again.';
  }
  return error.message || 'Sign-in failed. Try again.';
}

export function SignInPage() {
  useDocumentTitle('Sign in');
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const me = useMe();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  if (me.isSuccess) {
    return <Navigate to="/app" replace />;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    const errors = {};
    if (!email.trim()) errors.email = 'Enter your email address.';
    if (!password) errors.password = 'Enter your password.';
    setFieldErrors(errors);
    setFormError(null);
    if (Object.keys(errors).length > 0) {
      document.getElementById(errors.email ? 'sign-in-email' : 'sign-in-password')?.focus();
      return;
    }

    setSubmitting(true);
    try {
      await signInWithEmail({ email: email.trim(), password });
      await queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
      navigate('/app', { replace: true });
    } catch (error) {
      setFormError({ message: signInErrorMessage(error), requestId: error?.requestId });
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-dvh flex-col bg-bg">
      <header className="mx-auto flex w-full max-w-[400px] items-center justify-between px-4 pt-6">
        <Link to="/" aria-label="OPDFlow home" className="rounded-sm">
          <BrandMark />
        </Link>
      </header>

      <main className="mx-auto flex w-full max-w-[400px] flex-1 flex-col justify-center px-4 py-10">
        <section aria-labelledby="sign-in-heading" className="rounded-xl border border-border bg-surface p-6 sm:p-7">
          <h1 id="sign-in-heading" className="text-title font-semibold text-text">
            Sign in
          </h1>
          <p className="mt-1 text-body-sm text-text-muted">Use the account created for you by your clinic administrator.</p>

          {formError ? (
            <div
              role="alert"
              aria-live="assertive"
              className="mt-4 rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong"
            >
              <p>{formError.message}</p>
              {formError.requestId ? (
                <p className="tabular mt-1 text-label text-text-muted">Request ID: {formError.requestId}</p>
              ) : null}
            </div>
          ) : null}

          <form className="mt-5 flex flex-col gap-4" onSubmit={handleSubmit} noValidate>
            <Field id="sign-in-email" label="Email address" required error={fieldErrors.email}>
              {/* unmistakable-disable UNM-29: Field renders the label with htmlFor="sign-in-email" around this input. */}
              <Input
                id="sign-in-email"
                name="email"
                type="email"
                autoComplete="username"
                placeholder="name@clinic.org.np"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                disabled={submitting}
                aria-invalid={fieldErrors.email ? true : undefined}
              />
            </Field>
            <Field id="sign-in-password" label="Password" required error={fieldErrors.password}>
              {/* unmistakable-disable UNM-29: Field renders the label with htmlFor="sign-in-password" around this input. */}
              <Input
                id="sign-in-password"
                name="password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                disabled={submitting}
                aria-invalid={fieldErrors.password ? true : undefined}
              />
            </Field>
            <Button type="submit" size="lg" loading={submitting} className="mt-1 w-full">
              {submitting ? 'Signing in…' : 'Sign in'}
            </Button>
          </form>

          <p className="mt-4 text-body-sm text-text-muted">
            Accounts are invitation-only. If you need access, contact your clinic administrator.
          </p>
        </section>

        <div className="mt-5">
          <Link
            to="/"
            className="inline-flex min-h-11 items-center gap-2 rounded-md text-body-sm font-medium text-text-muted hover:text-text"
          >
            <ArrowLeft aria-hidden="true" className="size-4" />
            Back to home
          </Link>
        </div>
      </main>

      <footer className="mx-auto flex w-full max-w-[400px] items-center justify-center px-4 pb-6">
        {me.isPending ? (
          <span className="flex items-center gap-2 text-label text-text-muted">
            <Spinner size="sm" label="Checking session" />
            Checking session
          </span>
        ) : null}
      </footer>
    </div>
  );
}
