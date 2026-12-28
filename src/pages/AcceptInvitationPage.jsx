import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ArrowLeft, LogOut } from 'lucide-react';
import { Button } from '../components/ui/Button.jsx';
import { ErrorState } from '../components/ui/ErrorState.jsx';
import { Field } from '../components/ui/Field.jsx';
import { Input } from '../components/ui/Input.jsx';
import { Spinner } from '../components/ui/Spinner.jsx';
import { AuthBanner, AuthFormError, AuthShell } from '../features/auth/AuthShell.jsx';
import { ME_QUERY_KEY, useMe } from '../features/auth/use-me.js';
import { acceptInvitation, fetchInvitationPreview, signOut } from '../features/auth/auth-api.js';
import { waitDurationText } from '../features/auth/navigation.js';
import { formatClinicDateTime, roleLabel } from '../lib/format.js';
import { useDocumentTitle } from '../lib/use-document-title.js';

const acceptSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, 'Enter your full name.')
      .max(120, 'Your name is too long.'),
    password: z
      .string()
      .min(12, 'Use at least 12 characters for your password.')
      .max(128, 'Your password is too long.'),
    confirmPassword: z.string().min(1, 'Confirm your password.'),
  })
  .refine((values) => values.password === values.confirmPassword, {
    message: 'Passwords do not match.',
    path: ['confirmPassword'],
  });

function mapAcceptError(error, setError) {
  const fieldDetails = Array.isArray(error.details)
    ? error.details.filter((detail) => detail.field === 'name' || detail.field === 'password')
    : [];
  for (const detail of fieldDetails) {
    setError(detail.field, { type: 'server', message: detail.message });
  }
  if (fieldDetails.length > 0 && fieldDetails.length >= (error.details?.length || 0)) {
    return null;
  }

  let message;
  if (error.code === 'SIGN_IN_REQUIRED') {
    message =
      'An OPDFlow account already exists for this email. Sign in with that account, then open the invitation link again.';
  } else if (error.code === 'EMAIL_MISMATCH') {
    message = 'This invitation belongs to a different email address. Sign in with the invited address to accept it.';
  } else if (error.code === 'CLINIC_SUSPENDED' || error.code === 'CLINIC_NOT_ACTIVE') {
    message = error.message;
  } else if (error.status === 429) {
    message = `Too many attempts. Wait ${waitDurationText(error.retryAfterSeconds || 900)} and try again.`;
  } else if (error.status === 0) {
    message = 'OPDFlow could not be reached. Check your connection and try again.';
  } else {
    message = error.message || 'The invitation could not be accepted. Try again.';
  }
  return { message, requestId: error.requestId, code: error.code };
}

function InvitationSummary({ invitation }) {
  return (
    <dl className="mt-5 grid gap-3 rounded-lg border border-border bg-surface-muted px-4 py-3">
      <div className="min-w-0">
        <dt className="text-label font-semibold text-text-muted">Clinic</dt>
        <dd className="mt-0.5 break-words text-body-sm font-semibold text-text">{invitation.clinicDisplayName}</dd>
      </div>
      <div className="min-w-0">
        <dt className="text-label font-semibold text-text-muted">Role</dt>
        <dd className="mt-0.5 break-words text-body-sm font-medium text-text">
          {roleLabel(invitation.role)}
          {invitation.title ? <span className="text-text-muted"> · {invitation.title}</span> : null}
        </dd>
      </div>
      <div className="min-w-0">
        <dt className="text-label font-semibold text-text-muted">Invited email</dt>
        <dd className="mt-0.5 break-words text-body-sm font-medium text-text">{invitation.email}</dd>
      </div>
      <div className="min-w-0">
        <dt className="text-label font-semibold text-text-muted">Invitation expires</dt>
        <dd className="tabular mt-0.5 text-body-sm font-medium text-text">
          {formatClinicDateTime(new Date(invitation.expiresAt), invitation.clinicTimezone)}
        </dd>
      </div>
    </dl>
  );
}

function previewErrorTitle(error) {
  if (error.status === 429) return 'Too many requests';
  if (error.status === 410) return 'Invitation no longer available';
  if (error.status === 404 || error.status === 400) return 'Invitation not valid';
  if (error.status === 403) return 'Clinic unavailable';
  return 'Could not check this invitation';
}

function previewErrorDescription(error) {
  if (error.status === 429) {
    return `Wait ${waitDurationText(error.retryAfterSeconds || 60)} before checking this invitation again.`;
  }
  if (error.status === 0) {
    return 'OPDFlow could not be reached. Check your connection and try again. Nothing was changed.';
  }
  return error.message || 'This invitation link could not be checked. Ask your clinic administrator for help.';
}

export function AcceptInvitationPage() {
  useDocumentTitle('Accept invitation');
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const token = (searchParams.get('token') || '').trim();
  const [actionError, setActionError] = useState(null);

  const me = useMe();

  const preview = useQuery({
    queryKey: ['invitation-preview', token],
    queryFn: () => fetchInvitationPreview(token),
    enabled: Boolean(token),
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });

  const acceptMutation = useMutation({
    mutationFn: (payload) => acceptInvitation(payload),
    onSuccess: async (result) => {
      setActionError(null);
      if (result.signedIn) {
        await queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
        navigate('/app', { replace: true });
      } else {
        navigate('/login?next=%2Fapp&invited=1', { replace: true });
      }
    },
  });

  const signOutMutation = useMutation({
    mutationFn: signOut,
    onSuccess: async () => {
      setActionError(null);
      await queryClient.resetQueries({ queryKey: ME_QUERY_KEY });
    },
  });

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(acceptSchema),
    defaultValues: { name: '', password: '', confirmPassword: '' },
  });

  const footer = (
    <Link
      to="/login"
      className="inline-flex min-h-11 items-center gap-2 rounded-md text-body-sm font-medium text-text-muted hover:text-text"
    >
      <ArrowLeft aria-hidden="true" className="size-4" />
      Back to sign in
    </Link>
  );

  if (!token) {
    return (
      <AuthShell title="Accept invitation" description="Review your clinic invitation before accepting." footer={footer}>
        <div className="mt-5">
          <ErrorState
            title="Invitation link incomplete"
            description="This link is missing its invitation token. Open the full link from your invitation email or message."
          />
        </div>
      </AuthShell>
    );
  }

  if (preview.isPending) {
    return (
      <AuthShell title="Accept invitation" description="Review your clinic invitation before accepting." footer={footer}>
        <p role="status" className="mt-5 flex items-center gap-2 text-body-sm text-text-muted">
          <Spinner size="sm" label="Checking invitation" />
          Checking invitation…
        </p>
      </AuthShell>
    );
  }

  if (preview.isError) {
    const error = preview.error;
    const transient = error.status === 0 || error.status === 429 || error.status >= 500;
    return (
      <AuthShell title="Accept invitation" description="Review your clinic invitation before accepting." footer={footer}>
        <div className="mt-5">
          <ErrorState
            title={previewErrorTitle(error)}
            description={previewErrorDescription(error)}
            requestId={error.requestId}
            onRetry={transient ? () => preview.refetch() : undefined}
            retrying={preview.isFetching}
          />
          {error.status === 410 || error.status === 404 ? (
            <Button asChild variant="secondary" size="lg" className="mt-4 w-full">
              <Link to="/login">Go to sign in</Link>
            </Button>
          ) : null}
        </div>
      </AuthShell>
    );
  }

  const invitation = preview.data.invitation;
  const signedInEmail = me.data?.user?.email || null;
  const signedInMatches =
    Boolean(signedInEmail) && signedInEmail.toLowerCase() === invitation.email.toLowerCase();
  const signInHref = `/login?next=${encodeURIComponent(`/accept-invitation?token=${encodeURIComponent(token)}`)}`;

  async function onSubmit(values) {
    setActionError(null);
    try {
      await acceptMutation.mutateAsync({
        token,
        name: values.name.trim(),
        password: values.password,
      });
    } catch (error) {
      const mapped = mapAcceptError(error, setError);
      if (mapped) setActionError(mapped);
    }
  }

  async function handleJoinExisting() {
    setActionError(null);
    try {
      await acceptMutation.mutateAsync({ token });
    } catch (error) {
      const mapped = mapAcceptError(error, setError);
      if (mapped) setActionError(mapped);
    }
  }

  const showSignInShortcut =
    actionError?.code === 'SIGN_IN_REQUIRED' || actionError?.code === 'EMAIL_MISMATCH';

  return (
    <AuthShell title="Accept invitation" description="Review your clinic invitation before accepting." footer={footer}>
      <InvitationSummary invitation={invitation} />
      <AuthFormError error={actionError} />

      {me.isPending ? (
        <p role="status" className="mt-4 flex items-center gap-2 text-body-sm text-text-muted">
          <Spinner size="sm" label="Checking session" />
          Checking your session…
        </p>
      ) : null}

      {me.isError && me.error.status !== 401 ? (
        <div className="mt-4">
          <AuthBanner tone="warning">
            OPDFlow could not confirm whether you are already signed in. If you have an account for this email, sign in
            first before accepting.
          </AuthBanner>
        </div>
      ) : null}

      {me.isSuccess && signedInEmail && !signedInMatches ? (
        <div className="mt-5 flex flex-col gap-3">
          <AuthBanner tone="warning">
            You are signed in as {signedInEmail}, but this invitation was sent to {invitation.email}. Sign out and open
            this invitation link again with the invited account.
          </AuthBanner>
          <Button
            type="button"
            variant="secondary"
            size="lg"
            loading={signOutMutation.isPending}
            onClick={() => signOutMutation.mutate()}
          >
            <LogOut aria-hidden="true" className="size-4" />
            Sign out
          </Button>
        </div>
      ) : null}

      {me.isSuccess && signedInMatches ? (
        <div className="mt-5 flex flex-col gap-3">
          <p className="text-body-sm text-text-muted">
            You are signed in as {signedInEmail}. Accepting adds {invitation.clinicDisplayName} to your account and makes
            it your active clinic.
          </p>
          <Button
            type="button"
            size="lg"
            loading={acceptMutation.isPending}
            onClick={handleJoinExisting}
            className="w-full"
          >
            {acceptMutation.isPending ? 'Joining clinic…' : `Join ${invitation.clinicDisplayName}`}
          </Button>
        </div>
      ) : null}

      {!me.isPending && !me.isSuccess ? (
        <div className="mt-5 flex flex-col gap-4">
          <p className="text-body-sm text-text-muted">
            New to OPDFlow? Create your account for {invitation.email}. Already have an account for this email?{' '}
            <Link to={signInHref} className="font-medium text-brand-700 underline underline-offset-2 hover:text-brand-800">
              Sign in first
            </Link>
            .
          </p>
          {showSignInShortcut ? (
            <Button asChild variant="secondary" size="lg">
              <Link to={signInHref}>Sign in to accept</Link>
            </Button>
          ) : null}
          <form className="flex flex-col gap-4" onSubmit={handleSubmit(onSubmit)} noValidate>
            <Field id="accept-name" label="Full name" required error={errors.name?.message}>
              {/* unmistakable-disable UNM-29: Field renders the label with htmlFor="accept-name" around this input. */}
              <Input
                type="text"
                autoComplete="name"
                placeholder="Your full name"
                disabled={acceptMutation.isPending}
                {...register('name')}
              />
            </Field>
            <Field
              id="accept-password"
              label="Password"
              required
              helper="At least 12 characters."
              error={errors.password?.message}
            >
              {/* unmistakable-disable UNM-29: Field renders the label with htmlFor="accept-password" around this input. */}
              <Input
                type="password"
                autoComplete="new-password"
                disabled={acceptMutation.isPending}
                {...register('password')}
              />
            </Field>
            <Field
              id="accept-confirm-password"
              label="Confirm password"
              required
              error={errors.confirmPassword?.message}
            >
              {/* unmistakable-disable UNM-29: Field renders the label with htmlFor="accept-confirm-password" around this input. */}
              <Input
                type="password"
                autoComplete="new-password"
                disabled={acceptMutation.isPending}
                {...register('confirmPassword')}
              />
            </Field>
            <Button type="submit" size="lg" loading={acceptMutation.isPending} className="w-full">
              {acceptMutation.isPending ? 'Creating account…' : 'Create account and accept'}
            </Button>
          </form>
        </div>
      ) : null}
    </AuthShell>
  );
}
