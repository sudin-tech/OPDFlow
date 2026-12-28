import { useState } from 'react';
import { Link } from 'react-router';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ArrowLeft } from 'lucide-react';
import { Button } from '../components/ui/Button.jsx';
import { Field } from '../components/ui/Field.jsx';
import { Input } from '../components/ui/Input.jsx';
import { AuthBanner, AuthFormError, AuthShell } from '../features/auth/AuthShell.jsx';
import { requestPasswordReset } from '../features/auth/auth-api.js';
import { waitDurationText } from '../features/auth/navigation.js';
import { useDocumentTitle } from '../lib/use-document-title.js';

const forgotSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, 'Enter your email address.')
    .refine((value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value), 'Enter a valid email address.'),
});

function forgotErrorMessage(error) {
  if (error.status === 429) {
    return `Too many reset requests. Wait ${waitDurationText(error.retryAfterSeconds || 300)} and try again.`;
  }
  if (error.status === 0) {
    return 'OPDFlow could not be reached. Check your connection and try again.';
  }
  return error.message || 'The reset link could not be requested. Try again.';
}

export function ForgotPasswordPage() {
  useDocumentTitle('Forgot password');
  const [submittedEmail, setSubmittedEmail] = useState(null);
  const [formError, setFormError] = useState(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(forgotSchema),
    defaultValues: { email: '' },
  });

  async function onSubmit(values) {
    setFormError(null);
    try {
      await requestPasswordReset({ email: values.email.trim() });
      setSubmittedEmail(values.email.trim());
    } catch (error) {
      setFormError({ message: forgotErrorMessage(error), requestId: error?.requestId });
    }
  }

  return (
    <AuthShell
      title="Forgot password"
      description="Enter the email address on your OPDFlow account and we will send a link to choose a new password."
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
      {submittedEmail ? (
        <div className="mt-5 flex flex-col gap-4">
          <AuthBanner tone="success">
            If an account exists for {submittedEmail}, a reset link has been sent. The link expires in 30 minutes and
            can be used once.
          </AuthBanner>
          <p className="text-body-sm text-text-muted">
            In this local build, email is delivered to the development outbox configured on the server. Ask your clinic
            administrator if you do not receive the link.
          </p>
          <Button asChild variant="secondary" size="lg">
            <Link to="/login">Back to sign in</Link>
          </Button>
          <button
            type="button"
            className="inline-flex min-h-11 items-center justify-center rounded-md text-body-sm font-medium text-brand-700 underline underline-offset-2 hover:text-brand-800"
            onClick={() => {
              setSubmittedEmail(null);
              setFormError(null);
            }}
          >
            Use another email
          </button>
        </div>
      ) : (
        <>
          <AuthFormError error={formError} />
          <form className="mt-5 flex flex-col gap-4" onSubmit={handleSubmit(onSubmit)} noValidate>
            <Field id="forgot-email" label="Email address" required error={errors.email?.message}>
              {/* unmistakable-disable UNM-29: Field renders the label with htmlFor="forgot-email" around this input. */}
              <Input
                type="email"
                autoComplete="email"
                placeholder="name@clinic.org.np"
                disabled={isSubmitting}
                {...register('email')}
              />
            </Field>
            <Button type="submit" size="lg" loading={isSubmitting} className="w-full">
              {isSubmitting ? 'Sending reset link…' : 'Send reset link'}
            </Button>
          </form>
        </>
      )}
    </AuthShell>
  );
}
