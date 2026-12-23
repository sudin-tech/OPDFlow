import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ArrowLeft } from 'lucide-react';
import { Button } from '../components/ui/Button.jsx';
import { Field } from '../components/ui/Field.jsx';
import { Input } from '../components/ui/Input.jsx';
import { Spinner } from '../components/ui/Spinner.jsx';
import { BrandMark } from '../components/ui/BrandMark.jsx';
import { ME_QUERY_KEY, useMe } from '../features/auth/use-me.js';
import { signInWithEmail } from '../features/auth/auth-api.js';
import { SESSION_ACTIVE_KEY, safeNextPath, waitDurationText } from '../features/auth/navigation.js';
import { AuthBanner, AuthFormError } from '../features/auth/AuthShell.jsx';
import { useDocumentTitle } from '../lib/use-document-title.js';

const signInSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, 'Enter your email address.')
    .refine((value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value), 'Enter a valid email address.'),
  password: z.string().min(1, 'Enter your password.'),
});

function signInErrorMessage(error) {
  if (!error) return null;
  if (error.status === 429) {
    return `Too many sign-in attempts. Wait ${waitDurationText(error.retryAfterSeconds || 60)} and try again.`;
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
  const [searchParams] = useSearchParams();
  const me = useMe();
  const [formError, setFormError] = useState(null);

  const nextTarget = safeNextPath(searchParams.get('next'));
  const expired = searchParams.get('expired') === '1';
  const resetComplete = searchParams.get('reset') === '1';
  const invitationAccepted = searchParams.get('invited') === '1';

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(signInSchema),
    defaultValues: { email: '', password: '' },
  });

  useEffect(() => {
    if (expired) {
      try {
        window.sessionStorage.removeItem(SESSION_ACTIVE_KEY);
      } catch {
        // Storage can be unavailable in privacy modes; the route still works.
      }
    }
  }, [expired]);

  if (me.isSuccess) {
    return <Navigate to={nextTarget} replace />;
  }

  async function onSubmit(values) {
    setFormError(null);
    try {
      await signInWithEmail({ email: values.email.trim(), password: values.password });
      await queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
      navigate(nextTarget, { replace: true });
    } catch (error) {
      setFormError({ message: signInErrorMessage(error), requestId: error?.requestId });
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

          {expired ? (
            <div className="mt-4">
              <AuthBanner tone="warning">
                Your session has ended or this tab was signed out. Sign in again to continue where you left off.
              </AuthBanner>
            </div>
          ) : null}
          {resetComplete ? (
            <div className="mt-4">
              <AuthBanner tone="success">Password updated. Sign in with your new password.</AuthBanner>
            </div>
          ) : null}
          {invitationAccepted ? (
            <div className="mt-4">
              <AuthBanner tone="success">Your account is ready. Sign in to open your clinic.</AuthBanner>
            </div>
          ) : null}

          <AuthFormError error={formError} />

          <form className="mt-5 flex flex-col gap-4" onSubmit={handleSubmit(onSubmit)} noValidate>
            <Field id="sign-in-email" label="Email address" required error={errors.email?.message}>
              {/* unmistakable-disable UNM-29: Field renders the label with htmlFor="sign-in-email" around this input. */}
              <Input
                type="email"
                autoComplete="username"
                placeholder="name@clinic.org.np"
                disabled={isSubmitting}
                {...register('email')}
              />
            </Field>
            <Field id="sign-in-password" label="Password" required error={errors.password?.message}>
              {/* unmistakable-disable UNM-29: Field renders the label with htmlFor="sign-in-password" around this input. */}
              <Input
                type="password"
                autoComplete="current-password"
                disabled={isSubmitting}
                {...register('password')}
              />
            </Field>
            <div className="-mt-2 flex justify-end">
              <Link
                to="/forgot-password"
                className="inline-flex min-h-11 items-center rounded-md text-body-sm font-medium text-brand-700 underline underline-offset-2 hover:text-brand-600"
              >
                Forgot password?
              </Link>
            </div>
            <Button type="submit" size="lg" loading={isSubmitting} className="w-full">
              {isSubmitting ? 'Signing in…' : 'Sign in'}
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
