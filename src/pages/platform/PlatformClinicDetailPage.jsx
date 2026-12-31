// unmistakable-disable-file UNM-29: Field renders the Label htmlFor and clones id onto each child input.
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  ExternalLink,
  MailPlus,
  Play,
  RefreshCw,
  ShieldAlert,
  UserX,
} from 'lucide-react';
import { Link, useParams } from 'react-router';
import { Badge } from '../../components/ui/Badge.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card.jsx';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/Dialog.jsx';
import { EmptyState } from '../../components/ui/EmptyState.jsx';
import { ErrorState } from '../../components/ui/ErrorState.jsx';
import { Field } from '../../components/ui/Field.jsx';
import { Input } from '../../components/ui/Input.jsx';
import { NativeSelect } from '../../components/ui/NativeSelect.jsx';
import { PageHeader } from '../../components/ui/PageHeader.jsx';
import { SkeletonText } from '../../components/ui/Skeleton.jsx';
import { Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow } from '../../components/ui/Table.jsx';
import { Textarea } from '../../components/ui/Textarea.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import {
  fetchPlatformClinic,
  inviteClinicAdmin,
  reactivatePlatformClinic,
  resendPlatformInvitation,
  revokePlatformInvitation,
  suspendPlatformClinic,
  updatePlatformClinic,
} from '../../features/platform/platform-api.js';
import {
  INVITATION_STATUS_LABELS,
  INVITATION_STATUS_TONES,
  ONBOARDING_STEPS,
  ONBOARDING_STEP_HINTS,
  ONBOARDING_STEP_LABELS,
  STATUS_TONES,
} from '../../features/platform/platform-labels.js';
import { actionErrorMessage, toFieldErrors } from '../../lib/form-errors.js';
import {
  clinicStatusLabel,
  formatClinicDate,
  formatClinicDateTime,
  roleLabel,
} from '../../lib/format.js';

function ClinicProfileCard({ clinic, detailKey }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [form, setForm] = useState({
    name: clinic.name || '',
    displayName: clinic.displayName || '',
    phone: clinic.phone || '',
    email: clinic.email || '',
    address: clinic.address || '',
    timezone: clinic.timezone || 'Asia/Kathmandu',
    currency: clinic.currency || 'NPR',
  });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);

  const saveMutation = useMutation({
    mutationFn: (body) => updatePlatformClinic(clinic.id, body),
    onSuccess: (result) => {
      setErrors({});
      setFormError(null);
      queryClient.setQueryData(detailKey, (current) =>
        current ? { ...current, clinic: { ...result.clinic, invitations: current.clinic.invitations } } : current,
      );
      queryClient.invalidateQueries({ queryKey: ['platform-clinics'] });
      queryClient.invalidateQueries({ queryKey: ['platform-metrics'] });
      queryClient.invalidateQueries({ queryKey: ['platform-audit'] });
      toast({ title: 'Clinic profile saved', tone: 'success' });
    },
    onError: (error) => {
      setErrors(toFieldErrors(error));
      setFormError(actionErrorMessage(error, 'The clinic profile could not be saved.'));
    },
  });

  function updateField(field, value) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  function handleSubmit(event) {
    event.preventDefault();
    setErrors({});
    setFormError(null);
    saveMutation.mutate({
      name: form.name.trim(),
      displayName: form.displayName.trim(),
      phone: form.phone.trim() || null,
      email: form.email.trim() || null,
      address: form.address.trim() || null,
      timezone: form.timezone.trim(),
      currency: form.currency.trim().toUpperCase(),
    });
  }

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Clinic profile</CardTitle>
          <p className="mt-1 text-body-sm text-text-muted">
            Metadata shown across the clinic workspace and public waiting-room display.
          </p>
        </div>
        <Badge tone={STATUS_TONES[clinic.status] || 'neutral'}>{clinicStatusLabel(clinic.status)}</Badge>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {formError ? (
          <div
            role="alert"
            className="rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong"
          >
            {formError}
          </div>
        ) : null}
        <form className="flex flex-col gap-4" onSubmit={handleSubmit} noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="platform-detail-name" label="Legal clinic name" required error={errors.name}>
              <Input
                value={form.name}
                onChange={(event) => updateField('name', event.target.value)}
                disabled={saveMutation.isPending}
              />
            </Field>
            <Field id="platform-detail-display-name" label="Display name" required error={errors.displayName}>
              <Input
                value={form.displayName}
                onChange={(event) => updateField('displayName', event.target.value)}
                disabled={saveMutation.isPending}
              />
            </Field>
            <Field id="platform-detail-slug" label="Slug" helper="Slug changes are not supported from this console.">
              <Input value={clinic.slug} disabled readOnly />
            </Field>
            <Field id="platform-detail-timezone" label="Timezone" required error={errors.timezone}>
              <Input
                value={form.timezone}
                onChange={(event) => updateField('timezone', event.target.value)}
                disabled={saveMutation.isPending}
              />
            </Field>
            <Field id="platform-detail-phone" label="Phone" error={errors.phone}>
              <Input
                type="tel"
                value={form.phone}
                onChange={(event) => updateField('phone', event.target.value)}
                disabled={saveMutation.isPending}
              />
            </Field>
            <Field id="platform-detail-email" label="Public email" error={errors.email}>
              <Input
                type="email"
                value={form.email}
                onChange={(event) => updateField('email', event.target.value)}
                disabled={saveMutation.isPending}
              />
            </Field>
            <Field id="platform-detail-currency" label="Currency" required error={errors.currency}>
              <Input
                value={form.currency}
                onChange={(event) => updateField('currency', event.target.value.toUpperCase())}
                disabled={saveMutation.isPending}
                maxLength={3}
              />
            </Field>
          </div>
          <Field id="platform-detail-address" label="Address" error={errors.address}>
            <Textarea
              rows={2}
              value={form.address}
              onChange={(event) => updateField('address', event.target.value)}
              disabled={saveMutation.isPending}
            />
          </Field>
          <div>
            <Button type="submit" loading={saveMutation.isPending}>
              {saveMutation.isPending ? 'Saving…' : 'Save clinic profile'}
            </Button>
          </div>
        </form>
        <dl className="grid gap-x-8 gap-y-3 border-t border-border pt-4 sm:grid-cols-2">
          <div className="min-w-0">
            <dt className="text-label font-semibold text-text-muted">Display path</dt>
            <dd className="tabular mt-0.5 break-all text-body-sm font-medium">
              <a
                href={`/display/${clinic.slug}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-sm text-brand-700 underline decoration-brand-600/40 underline-offset-2 hover:text-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
              >
                /display/{clinic.slug}
                <ExternalLink aria-hidden="true" className="size-3.5 shrink-0" />
              </a>
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-label font-semibold text-text-muted">Created</dt>
            <dd className="tabular mt-0.5 text-body-sm font-medium text-text">
              {formatClinicDateTime(new Date(clinic.createdAt), clinic.timezone)}
            </dd>
          </div>
          {clinic.suspendedAt ? (
            <div className="min-w-0">
              <dt className="text-label font-semibold text-text-muted">Suspended</dt>
              <dd className="tabular mt-0.5 text-body-sm font-medium text-text">
                {formatClinicDateTime(new Date(clinic.suspendedAt), clinic.timezone)}
              </dd>
            </div>
          ) : null}
        </dl>
      </CardContent>
    </Card>
  );
}

function OnboardingCard({ clinic, detailKey }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [stepValue, setStepValue] = useState(clinic.onboardingStep || 'PROFILE');
  const [error, setError] = useState(null);

  const saveMutation = useMutation({
    mutationFn: (onboardingStep) => updatePlatformClinic(clinic.id, { onboardingStep }),
    onSuccess: (result) => {
      setError(null);
      if (result.clinic.onboardingStep) setStepValue(result.clinic.onboardingStep);
      queryClient.setQueryData(detailKey, (current) =>
        current ? { ...current, clinic: { ...result.clinic, invitations: current.clinic.invitations } } : current,
      );
      queryClient.invalidateQueries({ queryKey: ['platform-clinics'] });
      queryClient.invalidateQueries({ queryKey: ['platform-metrics'] });
      queryClient.invalidateQueries({ queryKey: ['platform-audit'] });
      const activated = result.clinic.status === 'ACTIVE' && clinic.status === 'ONBOARDING';
      toast({
        title: activated ? 'Clinic activated' : 'Onboarding step saved',
        description: activated
          ? `${result.clinic.displayName} is now active. Active staff can use the clinic workspace.`
          : `Onboarding step set to ${ONBOARDING_STEP_LABELS[result.clinic.onboardingStep] || result.clinic.onboardingStep}.`,
        tone: 'success',
      });
    },
    onError: (mutationError) => {
      setError(actionErrorMessage(mutationError, 'The onboarding step could not be saved.'));
    },
  });

  if (clinic.status !== 'ONBOARDING') {
    return (
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Onboarding</CardTitle>
            <p className="mt-1 text-body-sm text-text-muted">
              Onboarding is complete. The clinic is {clinicStatusLabel(clinic.status).toLowerCase()}.
            </p>
          </div>
          <Badge tone="success">Complete</Badge>
        </CardHeader>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Onboarding</CardTitle>
          <p className="mt-1 text-body-sm text-text-muted">
            Track where the clinic is in onboarding. Choosing Complete activates the clinic.
          </p>
        </div>
        <Badge tone={STATUS_TONES.ONBOARDING}>Onboarding</Badge>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {error ? (
          <div
            role="alert"
            className="rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong"
          >
            {error}
          </div>
        ) : null}
        <div className="max-w-md">
          <label htmlFor="platform-onboarding-step" className="text-label font-semibold text-text-muted">
            Current step
          </label>
          <NativeSelect
            id="platform-onboarding-step"
            className="mt-1.5"
            value={stepValue}
            onChange={(event) => setStepValue(event.target.value)}
            disabled={saveMutation.isPending}
          >
            {ONBOARDING_STEPS.map((step) => (
              <option key={step} value={step}>
                {ONBOARDING_STEP_LABELS[step]}
              </option>
            ))}
          </NativeSelect>
          <p className="mt-2 text-body-sm text-text-muted">{ONBOARDING_STEP_HINTS[stepValue]}</p>
        </div>
        {stepValue === 'COMPLETE' && clinic.status === 'ONBOARDING' ? (
          <p className="rounded-md border border-warning bg-warning-tint px-3 py-2 text-body-sm text-text">
            Saving with Complete activates this clinic. Active staff memberships become usable, audit entries for
            <span className="font-semibold"> clinic.updated</span> and
            <span className="font-semibold"> clinic.activated</span> are written, and active members are notified.
          </p>
        ) : null}
        <div>
          <Button
            loading={saveMutation.isPending}
            onClick={() => {
              setError(null);
              saveMutation.mutate(stepValue);
            }}
          >
            {saveMutation.isPending ? 'Saving…' : 'Save onboarding step'}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function InviteAdminCard({ clinic, detailKey }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [form, setForm] = useState({ email: '', name: '', title: '' });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);

  const inviteMutation = useMutation({
    mutationFn: (body) => inviteClinicAdmin(clinic.id, body),
    onSuccess: (result) => {
      setForm({ email: '', name: '', title: '' });
      setErrors({});
      setFormError(null);
      queryClient.invalidateQueries({ queryKey: detailKey });
      queryClient.invalidateQueries({ queryKey: ['platform-clinics'] });
      queryClient.invalidateQueries({ queryKey: ['platform-metrics'] });
      queryClient.invalidateQueries({ queryKey: ['platform-audit'] });
      toast({
        title: 'Clinic admin invitation created',
        description: result?.emailQueued
          ? 'The invitation link was written to the development email outbox with a 7-day expiry.'
          : 'The invitation was saved, but the email could not be queued. Use Resend to try again.',
        tone: result?.emailQueued ? 'success' : 'warning',
      });
    },
    onError: (error) => {
      setErrors(toFieldErrors(error));
      setFormError(actionErrorMessage(error, 'The invitation could not be created.'));
    },
  });

  function handleSubmit(event) {
    event.preventDefault();
    setErrors({});
    setFormError(null);
    const payload = { email: form.email.trim() };
    if (form.name.trim()) payload.name = form.name.trim();
    if (form.title.trim()) payload.title = form.title.trim();
    inviteMutation.mutate(payload);
  }

  const suspended = clinic.status === 'SUSPENDED';

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Invite a clinic admin</CardTitle>
          <p className="mt-1 text-body-sm text-text-muted">
            Create a single-use invitation for the clinic administrator. It expires after 7 days.
          </p>
        </div>
        <MailPlus aria-hidden="true" className="size-5 text-text-muted" strokeWidth={1.75} />
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {suspended ? (
          <p className="rounded-md border border-warning bg-warning-tint px-3 py-2 text-body-sm text-text">
            This clinic is suspended. Reactivate the clinic before inviting a clinic admin.
          </p>
        ) : null}
        {formError ? (
          <div
            role="alert"
            className="rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong"
          >
            {formError}
          </div>
        ) : null}
        <form className="flex flex-col gap-4" onSubmit={handleSubmit} noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="platform-invite-email" label="Work email" required error={errors.email}>
              <Input
                type="email"
                value={form.email}
                onChange={(event) => setForm((current) => ({ ...current, email: event.target.value }))}
                disabled={inviteMutation.isPending || suspended}
                placeholder="admin@clinic.org.np"
                autoComplete="off"
              />
            </Field>
            <Field id="platform-invite-name" label="Name" error={errors.name}>
              <Input
                value={form.name}
                onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
                disabled={inviteMutation.isPending || suspended}
                placeholder="Full name"
                maxLength={120}
              />
            </Field>
            <Field id="platform-invite-title" label="Title" error={errors.title} className="sm:col-span-2">
              <Input
                value={form.title}
                onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))}
                disabled={inviteMutation.isPending || suspended}
                placeholder="Clinic administrator"
                maxLength={80}
              />
            </Field>
          </div>
          <p className="text-body-sm text-text-muted">
            Invitation emails go to the development outbox in this version. Invitation details are recorded in the
            platform audit log.
          </p>
          <div>
            <Button type="submit" loading={inviteMutation.isPending} disabled={suspended}>
              {inviteMutation.isPending ? 'Creating invitation…' : 'Create admin invitation'}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function InvitationsCard({ clinic, detailKey }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [revoking, setRevoking] = useState(null);
  const [revokeError, setRevokeError] = useState(null);

  function invalidateRelated() {
    queryClient.invalidateQueries({ queryKey: detailKey });
    queryClient.invalidateQueries({ queryKey: ['platform-clinics'] });
    queryClient.invalidateQueries({ queryKey: ['platform-metrics'] });
    queryClient.invalidateQueries({ queryKey: ['platform-audit'] });
  }

  const resendMutation = useMutation({
    mutationFn: (id) => resendPlatformInvitation(id),
    onSuccess: (result) => {
      invalidateRelated();
      toast({
        title: 'Invitation resent',
        description: result?.emailQueued
          ? 'A fresh link with a new 7-day expiry was written to the development outbox.'
          : 'A fresh link was created, but the email could not be queued. Try again.',
        tone: result?.emailQueued ? 'success' : 'warning',
      });
    },
    onError: (error) => {
      invalidateRelated();
      toast({
        title: 'Invitation could not be resent',
        description: actionErrorMessage(error),
        tone: 'danger',
      });
    },
  });

  const revokeMutation = useMutation({
    mutationFn: (id) => revokePlatformInvitation(id),
    onSuccess: () => {
      invalidateRelated();
      toast({ title: 'Invitation revoked', tone: 'success' });
      setRevoking(null);
      setRevokeError(null);
    },
    onError: (error) => {
      setRevokeError(actionErrorMessage(error, 'The invitation could not be revoked.'));
      invalidateRelated();
    },
  });

  const invitations = clinic.invitations || [];

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Invitations</CardTitle>
          <p className="mt-1 text-body-sm text-text-muted">
            Recent invitations for this clinic. Only metadata is shown; raw tokens never appear here.
          </p>
        </div>
        <span className="tabular text-label text-text-muted">{invitations.length} shown</span>
      </CardHeader>
      <CardContent className="p-0">
        {invitations.length === 0 ? (
          <div className="p-5">
            <EmptyState
              title="No invitations yet"
              description="Invite a clinic administrator above. The invitation appears here with its status and expiry until it is accepted, revoked, or expires."
            />
          </div>
        ) : (
          <>
            <div className="hidden md:block">
              <Table caption="Clinic admin invitations">
                <TableHead>
                  <TableRow>
                    <TableHeaderCell>Email</TableHeaderCell>
                    <TableHeaderCell>Role</TableHeaderCell>
                    <TableHeaderCell>Status</TableHeaderCell>
                    <TableHeaderCell>Created</TableHeaderCell>
                    <TableHeaderCell>Expires</TableHeaderCell>
                    <TableHeaderCell className="text-right">Actions</TableHeaderCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {invitations.map((invitation) => {
                    const actionable = invitation.status === 'PENDING' || invitation.status === 'EXPIRED';
                    return (
                      <TableRow key={invitation.id}>
                        <TableCell className="break-all font-semibold text-text">{invitation.email}</TableCell>
                        <TableCell>
                          {roleLabel(invitation.role)}
                          {invitation.title ? (
                            <span className="block text-label text-text-muted">{invitation.title}</span>
                          ) : null}
                        </TableCell>
                        <TableCell>
                          <Badge tone={INVITATION_STATUS_TONES[invitation.status] || 'neutral'}>
                            {INVITATION_STATUS_LABELS[invitation.status] || invitation.status}
                          </Badge>
                        </TableCell>
                        <TableCell className="tabular whitespace-nowrap">
                          {formatClinicDate(new Date(invitation.createdAt), clinic.timezone)}
                        </TableCell>
                        <TableCell className="tabular whitespace-nowrap">
                          {formatClinicDate(new Date(invitation.expiresAt), clinic.timezone)}
                        </TableCell>
                        <TableCell>
                          <div className="flex justify-end gap-2">
                            {actionable ? (
                              <>
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  loading={resendMutation.isPending && resendMutation.variables === invitation.id}
                                  disabled={resendMutation.isPending || revokeMutation.isPending}
                                  onClick={() => resendMutation.mutate(invitation.id)}
                                >
                                  <RefreshCw aria-hidden="true" className="size-4" />
                                  Resend
                                </Button>
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  disabled={resendMutation.isPending || revokeMutation.isPending}
                                  onClick={() => {
                                    setRevokeError(null);
                                    setRevoking(invitation);
                                  }}
                                >
                                  <UserX aria-hidden="true" className="size-4" />
                                  Revoke
                                </Button>
                              </>
                            ) : (
                              <span className="text-label text-text-muted">No actions</span>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
            <ul className="divide-y divide-border md:hidden">
              {invitations.map((invitation) => {
                const actionable = invitation.status === 'PENDING' || invitation.status === 'EXPIRED';
                return (
                  <li key={invitation.id} className="flex flex-col gap-2 px-4 py-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <p className="break-all font-semibold text-text">{invitation.email}</p>
                      <Badge tone={INVITATION_STATUS_TONES[invitation.status] || 'neutral'}>
                        {INVITATION_STATUS_LABELS[invitation.status] || invitation.status}
                      </Badge>
                    </div>
                    <p className="text-body-sm text-text-muted">
                      {roleLabel(invitation.role)}
                      {invitation.title ? ` | ${invitation.title}` : ''}
                    </p>
                    <p className="tabular text-label text-text-muted">
                      Created {formatClinicDate(new Date(invitation.createdAt), clinic.timezone)} · Expires{' '}
                      {formatClinicDate(new Date(invitation.expiresAt), clinic.timezone)}
                    </p>
                    {actionable ? (
                      <div className="mt-1 flex flex-wrap gap-2">
                        <Button
                          variant="secondary"
                          size="sm"
                          loading={resendMutation.isPending && resendMutation.variables === invitation.id}
                          disabled={resendMutation.isPending || revokeMutation.isPending}
                          onClick={() => resendMutation.mutate(invitation.id)}
                        >
                          <RefreshCw aria-hidden="true" className="size-4" />
                          Resend
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={resendMutation.isPending || revokeMutation.isPending}
                          onClick={() => {
                            setRevokeError(null);
                            setRevoking(invitation);
                          }}
                        >
                          <UserX aria-hidden="true" className="size-4" />
                          Revoke
                        </Button>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </CardContent>

      <Dialog open={Boolean(revoking)} onOpenChange={(open) => (!open ? setRevoking(null) : null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Revoke invitation</DialogTitle>
            <DialogDescription>
              {revoking
                ? `Revoke the invitation for ${revoking.email}? The invitation link stops working immediately.`
                : ''}
            </DialogDescription>
          </DialogHeader>
          {revokeError ? (
            <div
              role="alert"
              className="mt-4 rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong"
            >
              {revokeError}
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="secondary" onClick={() => setRevoking(null)} disabled={revokeMutation.isPending}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={revokeMutation.isPending}
              onClick={() => revoking && revokeMutation.mutate(revoking.id)}
            >
              {revokeMutation.isPending ? 'Revoking…' : 'Revoke invitation'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

export function PlatformClinicDetailPage() {
  const { id } = useParams();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const detailKey = ['platform-clinic', id];
  const [suspendOpen, setSuspendOpen] = useState(false);
  const [suspendConfirmText, setSuspendConfirmText] = useState('');
  const [suspendReason, setSuspendReason] = useState('');
  const [suspendError, setSuspendError] = useState(null);
  const [reactivateOpen, setReactivateOpen] = useState(false);
  const [reactivateError, setReactivateError] = useState(null);

  const query = useQuery({
    queryKey: detailKey,
    queryFn: () => fetchPlatformClinic(id),
    enabled: Boolean(id),
  });

  const suspendMutation = useMutation({
    mutationFn: (body) => suspendPlatformClinic(id, body),
    onSuccess: (result) => {
      queryClient.setQueryData(detailKey, result);
      queryClient.invalidateQueries({ queryKey: ['platform-clinics'] });
      queryClient.invalidateQueries({ queryKey: ['platform-metrics'] });
      queryClient.invalidateQueries({ queryKey: ['platform-audit'] });
      setSuspendOpen(false);
      setSuspendConfirmText('');
      setSuspendReason('');
      setSuspendError(null);
      toast({
        title: 'Clinic suspended',
        description: `${result.clinic.displayName} staff access and realtime token minting are blocked until reactivation.`,
        tone: 'success',
      });
    },
    onError: (error) => {
      setSuspendError(actionErrorMessage(error, 'The clinic could not be suspended.'));
    },
  });

  const reactivateMutation = useMutation({
    mutationFn: () => reactivatePlatformClinic(id),
    onSuccess: (result) => {
      queryClient.setQueryData(detailKey, result);
      queryClient.invalidateQueries({ queryKey: ['platform-clinics'] });
      queryClient.invalidateQueries({ queryKey: ['platform-metrics'] });
      queryClient.invalidateQueries({ queryKey: ['platform-audit'] });
      setReactivateOpen(false);
      setReactivateError(null);
      toast({
        title: 'Clinic reactivated',
        description: `${result.clinic.displayName} is active again and active staff can use the clinic workspace.`,
        tone: 'success',
      });
    },
    onError: (error) => {
      setReactivateError(actionErrorMessage(error, 'The clinic could not be reactivated.'));
    },
  });

  if (query.isPending) {
    return (
      <div className="flex flex-col gap-6" role="status" aria-live="polite">
        <span className="sr-only">Loading clinic record</span>
        <SkeletonText lines={3} />
        <SkeletonText lines={6} />
      </div>
    );
  }

  if (query.isError) {
    return (
      <div className="flex flex-col gap-6">
        <Link
          to="/platform"
          className="inline-flex min-h-11 w-fit items-center gap-2 rounded-md text-body-sm font-medium text-brand-700 hover:text-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
        >
          <ArrowLeft aria-hidden="true" className="size-4" />
          Back to clinics
        </Link>
        <ErrorState
          title={query.error?.status === 404 ? 'Clinic not found' : 'Could not load the clinic record'}
          description={
            query.error?.status === 404
              ? 'This clinic record does not exist or is no longer available.'
              : actionErrorMessage(query.error)
          }
          requestId={query.error?.requestId}
          onRetry={() => query.refetch()}
          retrying={query.isFetching}
        />
      </div>
    );
  }

  const clinic = query.data.clinic;
  const counts = clinic.counts || {};
  const isSuspended = clinic.status === 'SUSPENDED';
  const suspendConfirmMatches = suspendConfirmText.trim() === clinic.displayName;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link
          to="/platform"
          className="inline-flex min-h-11 items-center gap-2 rounded-md text-body-sm font-medium text-brand-700 hover:text-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
        >
          <ArrowLeft aria-hidden="true" className="size-4" />
          Back to clinics
        </Link>
      </div>

      <PageHeader
        title={clinic.displayName}
        context={`${clinic.name} · /${clinic.slug} · Created ${formatClinicDate(new Date(clinic.createdAt), clinic.timezone)}`}
        actions={
          <>
            <Button asChild variant="secondary">
              <Link to={`/platform/audit?clinicId=${clinic.id}`}>View audit</Link>
            </Button>
            {isSuspended ? (
              <Button
                onClick={() => {
                  setReactivateError(null);
                  setReactivateOpen(true);
                }}
              >
                <Play aria-hidden="true" className="size-4" />
                Reactivate clinic
              </Button>
            ) : (
              <Button
                variant="danger"
                onClick={() => {
                  setSuspendConfirmText('');
                  setSuspendReason('');
                  setSuspendError(null);
                  setSuspendOpen(true);
                }}
              >
                <ShieldAlert aria-hidden="true" className="size-4" />
                Suspend clinic
              </Button>
            )}
          </>
        }
      />

      {isSuspended ? (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-lg border border-danger bg-danger-tint px-4 py-3 text-body-sm text-text"
        >
          <AlertTriangle aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-danger-strong" strokeWidth={1.75} />
          <div>
            <p className="font-semibold text-text">Clinic suspended</p>
            <p className="mt-0.5 text-text">
              Staff API access and realtime token minting are blocked for every member of this clinic. Reactivate the
              clinic to restore access. Clinic data, memberships, and audit history remain intact.
            </p>
          </div>
        </div>
      ) : null}

      {clinic.status === 'ONBOARDING' ? (
        <div className="rounded-lg border border-info bg-info-tint px-4 py-3 text-body-sm text-text">
          This clinic is in onboarding. Invite a clinic admin below, then complete the onboarding steps to activate the
          clinic workspace.
        </div>
      ) : null}

      <section aria-label="Aggregate clinic counts" className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {[
          { label: 'Active staff', value: counts.activeMemberships ?? 0 },
          { label: 'Doctors', value: counts.doctors ?? 0 },
          { label: 'Pending invites', value: counts.pendingInvitations ?? 0 },
          { label: 'Appointments', value: counts.appointments ?? 0 },
          { label: 'Queue entries', value: counts.queueEntries ?? 0 },
        ].map((item) => (
          <div key={item.label} className="rounded-lg border border-border bg-surface px-4 py-3">
            <p className="text-label font-semibold text-text-muted">{item.label}</p>
            <p className="tabular mt-1 text-title font-semibold text-text">{item.value}</p>
          </div>
        ))}
      </section>
      <p className="-mt-3 text-label text-text-muted">
        Aggregate counts only. Platform pages never expose patient rows, consultations, or documents.
      </p>

      <div className="grid gap-6 xl:grid-cols-2">
        <ClinicProfileCard key={clinic.id} clinic={clinic} detailKey={detailKey} />
        <div className="flex flex-col gap-6">
          <OnboardingCard clinic={clinic} detailKey={detailKey} />
          <InviteAdminCard clinic={clinic} detailKey={detailKey} />
        </div>
      </div>

      <InvitationsCard clinic={clinic} detailKey={detailKey} />

      <Dialog
        open={suspendOpen}
        onOpenChange={(open) => {
          setSuspendOpen(open);
          if (!open && !suspendMutation.isPending) setSuspendError(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Suspend {clinic.displayName}</DialogTitle>
            <DialogDescription>
              Suspension is a serious action. Review exactly what will stop working before confirming.
            </DialogDescription>
          </DialogHeader>
          <div className="mt-4 flex flex-col gap-4">
            <div className="rounded-lg border border-danger bg-danger-tint px-4 py-3 text-body-sm text-text">
              <p className="font-semibold text-danger-strong">What stops working immediately</p>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                <li>All clinic staff API access for this clinic is blocked on the next request.</li>
                <li>Realtime token minting is refused for clinic sessions, and existing tokens expire within 5 minutes.</li>
                <li>New clinic-admin invitations are paused (suspending does not revoke existing invitations automatically).</li>
                <li>Clinic data, memberships, documents, and audit history remain stored and are not deleted.</li>
              </ul>
              <p className="mt-2">Reactivating the clinic restores active staff access and realtime sessions.</p>
            </div>

            {suspendError ? (
              <div
                role="alert"
                className="rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong"
              >
                {suspendError}
              </div>
            ) : null}

            <Field
              id="suspend-confirm-name"
              label={`Type "${clinic.displayName}" to confirm`}
              required
              helper="The Suspend button stays disabled until the clinic name matches exactly."
            >
              <Input
                value={suspendConfirmText}
                onChange={(event) => setSuspendConfirmText(event.target.value)}
                disabled={suspendMutation.isPending}
                autoComplete="off"
                placeholder={clinic.displayName}
              />
            </Field>
            <Field id="suspend-reason" label="Reason (optional)" helper="Stored in the platform audit log.">
              <Textarea
                rows={2}
                value={suspendReason}
                onChange={(event) => setSuspendReason(event.target.value)}
                disabled={suspendMutation.isPending}
                maxLength={300}
              />
            </Field>
          </div>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setSuspendOpen(false)} disabled={suspendMutation.isPending}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={suspendMutation.isPending}
              disabled={!suspendConfirmMatches}
              onClick={() =>
                suspendMutation.mutate({
                  confirm: true,
                  ...(suspendReason.trim() ? { reason: suspendReason.trim() } : {}),
                })
              }
            >
              {suspendMutation.isPending ? 'Suspending…' : 'Suspend clinic'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={reactivateOpen}
        onOpenChange={(open) => {
          setReactivateOpen(open);
          if (!open && !reactivateMutation.isPending) setReactivateError(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reactivate {clinic.displayName}</DialogTitle>
            <DialogDescription>
              Reactivating restores the clinic to Active, sets onboarding to complete, and allows active staff members to
              use the clinic workspace and mint realtime tokens again.
            </DialogDescription>
          </DialogHeader>
          {reactivateError ? (
            <div
              role="alert"
              className="mt-4 rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong"
            >
              {reactivateError}
            </div>
          ) : null}
          <DialogFooter>
            <Button
              variant="secondary"
              onClick={() => setReactivateOpen(false)}
              disabled={reactivateMutation.isPending}
            >
              Cancel
            </Button>
            <Button
              loading={reactivateMutation.isPending}
              onClick={() => reactivateMutation.mutate()}
            >
              {reactivateMutation.isPending ? 'Reactivating…' : 'Reactivate clinic'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
