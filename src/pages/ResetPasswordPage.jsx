import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ArrowLeft } from 'lucide-react';
import { Button } from '../components/ui/Button.jsx';
import { Field } from '../components/ui/Field.jsx';
import { Input } from '../components/ui/Input.jsx';
import { ErrorState } from '../components/ui/ErrorState.jsx';
import { AuthFormError, AuthShell } from '../features/auth/AuthShell.jsx';
import { resetPassword } from '../features/auth/auth-api.js';
import { waitDurationText } from '../features/auth/navigation.js';
import { useDocumentTitle } from '../lib/use-document-title.js';

const resetSchema = z
  .object({
    password: z
      .string()
      .min(12, 'Use at least 12 characters for your password.')
      .max(128, 'Your password is too long.'),
    confirmPassword: z.string().min(1, 'Confirm your new password.'),
  })
  .refine((values) => values.password === values.confirmPassword, {
    message: 'Passwords do not match.',
    path: ['confirmPassword'],
  });

function resetErrorMessage(error) {
  if (error.code === 'INVALID_TOKEN' || error.status === 400) {
    return 'This reset link is invalid or has expired. Request a new link to continue.';
  }
  if (error.status === 429) {
    return `Too many reset attempts. Wait ${waitDurationText(error.retryAfterSeconds || 300)} and try again.`;
  }
  if (error.status === 0) {
    return 'OPDFlow could not be reached. Check your connection and try again.';
  }
  return error.message || 'The password could not be updated. Try again.';
}

export function ResetPasswordPage() {
  useDocumentTitle('Reset password');
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const token = (searchParams.get('token') || '').trim();
  const [formError, setFormError] = useState(null);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(resetSchema),
    defaultValues: { password: '', confirmPassword: '' },
  });

  async function onSubmit(values) {
    setFormError(null);
    try {
      await resetPassword({ token, newPassword: values.password });
      navigate('/login?reset=1', { replace: true });
    } catch (error) {
      if (error.code === 'PASSWORD_TOO_SHORT') {
        setError('password', { type: 'server', message: 'Use at least 12 characters for your password.' });
        return;
      }
      if (error.code === 'PASSWORD_TOO_LONG') {
        setError('password', { type: 'server', message: 'Your password is too long.' });
        return;
      }
      setFormError({ message: resetErrorMessage(error), requestId: error?.requestId });
    }
  }

  if (!token) {
    return (
      <AuthShell
        title="Reset password"
        description="Choose a new password for your OPDFlow account."
        footer={
          <Link
            to="/login"
            className="inline-flex min-h-11 items-center gap-2 rounded-md text-body-sm font-medium text-text-muted hover:text-text"
          >
            <ArrowLeft aria-hidden="true" className="size-4" />
            Back to sign in
          </Link>
        }
      >
        <div className="mt-5">
          <ErrorState
            title="Reset link incomplete"
            description="This page needs the full reset link from your email. Request a new link if you no longer have it."
          />
          <Button asChild variant="secondary" size="lg" className="mt-4 w-full">
            <Link to="/forgot-password">Request a new link</Link>
          </Button>
        </div>
      </AuthShell>
    );
  }

  const linkIsInvalid = formError?.message?.includes('invalid or has expired');

  return (
    <AuthShell
      title="Reset password"
      description="Choose a new password for your OPDFlow account. Signing in elsewhere will be required after the reset."
      footer={
        <Link
          to="/login"
          className="inline-flex min-h-11 items-center gap-2 rounded-md text-body-sm font-medium text-text-muted hover:text-text"
        >
          <ArrowLeft aria-hidden="true" className="size-4" />
          Back to sign in
        </Link>
      }
    >
      <AuthFormError error={formError} />
      {linkIsInvalid ? (
        <Button asChild variant="secondary" size="lg" className="mt-3 w-full">
          <Link to="/forgot-password">Request a new link</Link>
        </Button>
      ) : (
        <form className="mt-5 flex flex-col gap-4" onSubmit={handleSubmit(onSubmit)} noValidate>
          <Field
            id="reset-password"
            label="New password"
            required
            helper="At least 12 characters."
            error={errors.password?.message}
          >
            {/* unmistakable-disable UNM-29: Field renders the label with htmlFor="reset-password" around this input. */}
            <Input
              type="password"
              autoComplete="new-password"
              disabled={isSubmitting}
              {...register('password')}
            />
          </Field>
          <Field
            id="reset-confirm-password"
            label="Confirm new password"
            required
            error={errors.confirmPassword?.message}
          >
            {/* unmistakable-disable UNM-29: Field renders the label with htmlFor="reset-confirm-password" around this input. */}
            <Input
              type="password"
              autoComplete="new-password"
              disabled={isSubmitting}
              {...register('confirmPassword')}
            />
          </Field>
          <Button type="submit" size="lg" loading={isSubmitting} className="w-full">
            {isSubmitting ? 'Updating password…' : 'Update password'}
          </Button>
        </form>
      )}
    </AuthShell>
  );
}
