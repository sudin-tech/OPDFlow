// unmistakable-disable-file UNM-29: Field renders the Label htmlFor and clones id onto each child input.
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Plus, RefreshCw, Search } from 'lucide-react';
import { Link, useNavigate } from 'react-router';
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
import { Skeleton, SkeletonText } from '../../components/ui/Skeleton.jsx';
import { Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow } from '../../components/ui/Table.jsx';
import { Textarea } from '../../components/ui/Textarea.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import {
  createPlatformClinic,
  fetchPlatformClinics,
  fetchPlatformMetrics,
} from '../../features/platform/platform-api.js';
import {
  ONBOARDING_STEP_LABELS,
  STATUS_TONES,
  slugifyClinicName,
} from '../../features/platform/platform-labels.js';
import { actionErrorMessage, toFieldErrors } from '../../lib/form-errors.js';
import { clinicStatusLabel, formatClinicDate } from '../../lib/format.js';

const EMPTY_FORM = {
  name: '',
  displayName: '',
  slug: '',
  phone: '',
  email: '',
  address: '',
  timezone: 'Asia/Kathmandu',
  currency: 'NPR',
};

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function buildPayload(form) {
  const payload = {
    name: form.name.trim(),
    displayName: form.displayName.trim(),
    slug: form.slug.trim().toLowerCase(),
    timezone: form.timezone.trim(),
    currency: form.currency.trim().toUpperCase(),
  };
  if (form.phone.trim()) payload.phone = form.phone.trim();
  if (form.email.trim()) payload.email = form.email.trim();
  if (form.address.trim()) payload.address = form.address.trim();
  return payload;
}

function MetricsStrip() {
  const query = useQuery({ queryKey: ['platform-metrics'], queryFn: () => fetchPlatformMetrics() });

  if (query.isPending) {
    return (
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5" role="status" aria-live="polite">
        <span className="sr-only">Loading platform activity totals</span>
        {Array.from({ length: 5 }, (_, index) => (
          <div key={index} className="rounded-lg border border-border bg-surface px-4 py-3">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="mt-2 h-6 w-12" />
          </div>
        ))}
      </div>
    );
  }

  if (query.isError) {
    return (
      <ErrorState
        title="Could not load platform activity"
        description={actionErrorMessage(query.error)}
        requestId={query.error?.requestId}
        onRetry={() => query.refetch()}
        retrying={query.isFetching}
      />
    );
  }

  const totals = query.data?.totals || {};
  const items = [
    { label: 'Clinics', value: totals.clinics ?? 0 },
    { label: 'Active clinics', value: totals.activeClinics ?? 0 },
    { label: 'Active staff', value: totals.activeMemberships ?? 0 },
    { label: 'Appointments (30d)', value: totals.appointments ?? 0 },
    { label: 'Queue entries (30d)', value: totals.queueEntries ?? 0 },
  ];

  return (
    <section aria-label="Platform activity totals" className="flex flex-col gap-2">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {items.map((item) => (
          <div key={item.label} className="rounded-lg border border-border bg-surface px-4 py-3">
            <p className="text-label font-semibold text-text-muted">{item.label}</p>
            <p className="tabular mt-1 text-title font-semibold text-text">{item.value}</p>
          </div>
        ))}
      </div>
      <p className="text-label text-text-muted">
        Aggregate counts from real activity in the last 30 days for appointments and queue entries, and current
        active totals. No patient-level rows are shown on platform pages.
      </p>
    </section>
  );
}

export function PlatformClinicsPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [statusFilter, setStatusFilter] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [wizardOpen, setWizardOpen] = useState(false);
  const [step, setStep] = useState('details');
  const [form, setForm] = useState(EMPTY_FORM);
  const [slugTouched, setSlugTouched] = useState(false);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);

  const listKey = ['platform-clinics', statusFilter, appliedSearch];
  const query = useQuery({
    queryKey: listKey,
    queryFn: () =>
      fetchPlatformClinics({
        status: statusFilter || undefined,
        q: appliedSearch || undefined,
      }),
    placeholderData: (previous) => previous,
  });

  const createMutation = useMutation({
    mutationFn: (payload) => createPlatformClinic(payload),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ['platform-clinics'] });
      queryClient.invalidateQueries({ queryKey: ['platform-metrics'] });
      setWizardOpen(false);
      setStep('details');
      setForm(EMPTY_FORM);
      setSlugTouched(false);
      setErrors({});
      setFormError(null);
      toast({
        title: 'Clinic created',
        description: `${result.clinic.displayName} is in Onboarding. Invite a clinic admin and complete onboarding steps next.`,
        tone: 'success',
      });
      navigate(`/platform/clinics/${result.clinic.id}`);
    },
    onError: (error) => {
      setErrors(toFieldErrors(error));
      setFormError(actionErrorMessage(error, 'The clinic could not be created.'));
      const fieldErrors = toFieldErrors(error);
      if (Object.keys(fieldErrors).length > 0) setStep('details');
    },
  });

  function openWizard() {
    setForm(EMPTY_FORM);
    setSlugTouched(false);
    setErrors({});
    setFormError(null);
    setStep('details');
    setWizardOpen(true);
  }

  function updateField(field, value) {
    setForm((current) => {
      const next = { ...current, [field]: value };
      if (field === 'name' && !slugTouched) next.slug = slugifyClinicName(value);
      return next;
    });
  }

  function validateDetails() {
    const nextErrors = {};
    if (form.name.trim().length < 2) nextErrors.name = 'Enter the clinic name (at least 2 characters).';
    if (form.displayName.trim().length < 2) {
      nextErrors.displayName = 'Enter the clinic display name (at least 2 characters).';
    }
    const slug = form.slug.trim().toLowerCase();
    if (!slug || !SLUG_PATTERN.test(slug) || slug.length < 2) {
      nextErrors.slug = 'Use lowercase letters, numbers, and single hyphens (2–60 characters).';
    }
    if (!form.timezone.trim()) nextErrors.timezone = 'Enter an IANA timezone.';
    const currency = form.currency.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) nextErrors.currency = 'Use a 3-letter currency code such as NPR.';
    if (form.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      nextErrors.email = 'Enter a valid email address.';
    }
    setErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  }

  function handleContinue(event) {
    event.preventDefault();
    setFormError(null);
    if (!validateDetails()) return;
    setStep('review');
  }

  function handleSearch(event) {
    event.preventDefault();
    setAppliedSearch(searchInput.trim());
  }

  function clearFilters() {
    setStatusFilter('');
    setSearchInput('');
    setAppliedSearch('');
  }

  const clinics = query.data?.clinics || [];
  const hasFilters = Boolean(statusFilter || appliedSearch);
  const payload = buildPayload(form);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Clinics"
        context="Onboard clinics, follow onboarding, and suspend or reactivate access. Only aggregate counts appear here — never patient records."
        actions={
          <Button onClick={openWizard}>
            <Plus aria-hidden="true" className="size-4" />
            New clinic
          </Button>
        }
      />

      <MetricsStrip />

      <Card>
        <CardHeader>
          <CardTitle>All clinics</CardTitle>
          <span className="tabular text-label text-text-muted">{clinics.length} shown</span>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <form
            className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end"
            onSubmit={handleSearch}
            role="search"
          >
            <div className="w-full sm:w-52">
              <label htmlFor="platform-clinic-status" className="text-label font-semibold text-text-muted">
                Status
              </label>
              <NativeSelect
                id="platform-clinic-status"
                className="mt-1.5"
                value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value)}
              >
                <option value="">All statuses</option>
                <option value="ONBOARDING">Onboarding</option>
                <option value="ACTIVE">Active</option>
                <option value="SUSPENDED">Suspended</option>
              </NativeSelect>
            </div>
            <div className="min-w-0 flex-1">
              <label htmlFor="platform-clinic-search" className="text-label font-semibold text-text-muted">
                Search
              </label>
              <Input
                id="platform-clinic-search"
                className="mt-1.5"
                type="search"
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                placeholder="Clinic name or slug"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="secondary">
                <Search aria-hidden="true" className="size-4" />
                Search
              </Button>
              {hasFilters ? (
                <Button type="button" variant="ghost" onClick={clearFilters}>
                  Clear filters
                </Button>
              ) : null}
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  queryClient.invalidateQueries({ queryKey: ['platform-clinics'] });
                  queryClient.invalidateQueries({ queryKey: ['platform-metrics'] });
                }}
                loading={query.isFetching}
              >
                <RefreshCw aria-hidden="true" className="size-4" />
                Refresh
              </Button>
            </div>
          </form>

          {query.isPending ? (
            <div role="status" aria-live="polite" className="flex flex-col gap-3">
              <span className="sr-only">Loading clinics</span>
              <SkeletonText lines={6} />
            </div>
          ) : query.isError ? (
            <ErrorState
              title="Could not load clinics"
              description={actionErrorMessage(query.error)}
              requestId={query.error?.requestId}
              onRetry={() => query.refetch()}
              retrying={query.isFetching}
            />
          ) : clinics.length === 0 ? (
            <EmptyState
              title={hasFilters ? 'No clinics match these filters' : 'No clinics yet'}
              description={
                hasFilters
                  ? 'Clear or adjust the status and search filters to see other clinics.'
                  : 'Create the first clinic to start onboarding. You can invite a clinic admin and activate the clinic once onboarding is complete.'
              }
              action={
                hasFilters ? (
                  <Button variant="secondary" size="sm" onClick={clearFilters}>
                    Clear filters
                  </Button>
                ) : (
                  <Button size="sm" onClick={openWizard}>
                    <Plus aria-hidden="true" className="size-4" />
                    New clinic
                  </Button>
                )
              }
            />
          ) : (
            <>
              <div className="hidden md:block">
                <Table caption="Platform clinics">
                  <TableHead>
                    <TableRow>
                      <TableHeaderCell>Clinic</TableHeaderCell>
                      <TableHeaderCell>Status</TableHeaderCell>
                      <TableHeaderCell>Onboarding</TableHeaderCell>
                      <TableHeaderCell>Active staff</TableHeaderCell>
                      <TableHeaderCell>Pending invites</TableHeaderCell>
                      <TableHeaderCell>Created</TableHeaderCell>
                      <TableHeaderCell className="text-right">Open</TableHeaderCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {clinics.map((clinic) => (
                      <TableRow key={clinic.id}>
                        <TableCell>
                          <p className="font-semibold text-text">{clinic.displayName}</p>
                          <p className="tabular text-label text-text-muted">
                            {clinic.name} · /{clinic.slug}
                          </p>
                        </TableCell>
                        <TableCell>
                          <Badge tone={STATUS_TONES[clinic.status] || 'neutral'}>
                            {clinicStatusLabel(clinic.status)}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          {clinic.onboardingStep === 'COMPLETE'
                            ? 'Complete'
                            : ONBOARDING_STEP_LABELS[clinic.onboardingStep] || 'Not set'}
                        </TableCell>
                        <TableCell className="tabular">{clinic.counts?.activeMemberships ?? 0}</TableCell>
                        <TableCell className="tabular">{clinic.counts?.pendingInvitations ?? 0}</TableCell>
                        <TableCell className="tabular whitespace-nowrap">
                          {formatClinicDate(new Date(clinic.createdAt), clinic.timezone)}
                        </TableCell>
                        <TableCell>
                          <div className="flex justify-end">
                            <Button asChild variant="secondary" size="sm">
                              <Link to={`/platform/clinics/${clinic.id}`}>
                                Open
                                <ArrowRight aria-hidden="true" className="size-4" />
                              </Link>
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <ul className="divide-y divide-border md:hidden">
                {clinics.map((clinic) => (
                  <li key={clinic.id} className="flex flex-col gap-2 px-4 py-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="break-words font-semibold text-text">{clinic.displayName}</p>
                        <p className="tabular break-all text-label text-text-muted">/{clinic.slug}</p>
                      </div>
                      <Badge tone={STATUS_TONES[clinic.status] || 'neutral'}>
                        {clinicStatusLabel(clinic.status)}
                      </Badge>
                    </div>
                    <p className="text-body-sm text-text-muted">
                      Onboarding: {clinic.onboardingStep === 'COMPLETE'
                        ? 'Complete'
                        : ONBOARDING_STEP_LABELS[clinic.onboardingStep] || 'Not set'}
                    </p>
                    <p className="tabular text-label text-text-muted">
                      {clinic.counts?.activeMemberships ?? 0} active staff, {clinic.counts?.pendingInvitations ?? 0}{' '}
                      pending invites, created {formatClinicDate(new Date(clinic.createdAt), clinic.timezone)}
                    </p>
                    <div>
                      <Button asChild variant="secondary" size="sm">
                        <Link to={`/platform/clinics/${clinic.id}`}>
                          Open clinic
                          <ArrowRight aria-hidden="true" className="size-4" />
                        </Link>
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </CardContent>
      </Card>

      <Dialog
        open={wizardOpen}
        onOpenChange={(open) => {
          setWizardOpen(open);
          if (!open && !createMutation.isPending) {
            setStep('details');
            setErrors({});
            setFormError(null);
          }
        }}
      >
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{step === 'review' ? 'Review and create clinic' : 'Create a clinic'}</DialogTitle>
            <DialogDescription>
              {step === 'review'
                ? 'Check the details. The clinic starts in Onboarding with default opening hours and is activated after onboarding.'
                : 'Step 1 of 2. Enter the clinic identity and locale. You can invite a clinic admin after creating the clinic.'}
            </DialogDescription>
          </DialogHeader>

          {formError ? (
            <div
              role="alert"
              className="mt-4 rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong"
            >
              {formError}
            </div>
          ) : null}

          {step === 'details' ? (
            <form className="mt-4 flex flex-col gap-4" onSubmit={handleContinue} noValidate>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field id="platform-clinic-name" label="Legal clinic name" required error={errors.name}>
                  <Input
                    value={form.name}
                    onChange={(event) => updateField('name', event.target.value)}
                    placeholder="Himalaya Polyclinic Pvt. Ltd."
                    maxLength={120}
                  />
                </Field>
                <Field
                  id="platform-clinic-display-name"
                  label="Display name"
                  required
                  error={errors.displayName}
                  helper="Shown to staff, patients on the display, and invitations."
                >
                  <Input
                    value={form.displayName}
                    onChange={(event) => updateField('displayName', event.target.value)}
                    placeholder="Himalaya Polyclinic"
                    maxLength={120}
                  />
                </Field>
                <Field
                  id="platform-clinic-slug"
                  label="URL slug"
                  required
                  error={errors.slug}
                  helper="Lowercase letters, numbers, and single hyphens. Used in /display/{slug}."
                >
                  <Input
                    value={form.slug}
                    onChange={(event) => {
                      setSlugTouched(true);
                      updateField('slug', event.target.value.toLowerCase());
                    }}
                    placeholder="himalaya-polyclinic"
                    maxLength={60}
                  />
                </Field>
                <Field id="platform-clinic-timezone" label="Timezone" required error={errors.timezone}>
                  <Input
                    value={form.timezone}
                    onChange={(event) => updateField('timezone', event.target.value)}
                    placeholder="Asia/Kathmandu"
                    maxLength={64}
                  />
                </Field>
                <Field id="platform-clinic-phone" label="Phone" error={errors.phone}>
                  <Input
                    type="tel"
                    value={form.phone}
                    onChange={(event) => updateField('phone', event.target.value)}
                    placeholder="01-5555555"
                    maxLength={30}
                  />
                </Field>
                <Field id="platform-clinic-email" label="Public email" error={errors.email}>
                  <Input
                    type="email"
                    value={form.email}
                    onChange={(event) => updateField('email', event.target.value)}
                    placeholder="frontdesk@clinic.org.np"
                    maxLength={160}
                  />
                </Field>
                <Field id="platform-clinic-currency" label="Currency" required error={errors.currency}>
                  <Input
                    value={form.currency}
                    onChange={(event) => updateField('currency', event.target.value.toUpperCase())}
                    maxLength={3}
                  />
                </Field>
              </div>
              <Field id="platform-clinic-address" label="Address" error={errors.address}>
                <Textarea
                  rows={2}
                  value={form.address}
                  onChange={(event) => updateField('address', event.target.value)}
                  maxLength={250}
                />
              </Field>
              <DialogFooter>
                <Button variant="secondary" onClick={() => setWizardOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit">Review clinic</Button>
              </DialogFooter>
            </form>
          ) : (
            <div className="mt-4 flex flex-col gap-4">
              <dl className="grid gap-x-8 gap-y-3 rounded-lg border border-border bg-surface-muted px-4 py-3 sm:grid-cols-2">
                <div className="min-w-0">
                  <dt className="text-label font-semibold text-text-muted">Legal name</dt>
                  <dd className="mt-0.5 break-words text-body-sm font-medium text-text">{payload.name}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-label font-semibold text-text-muted">Display name</dt>
                  <dd className="mt-0.5 break-words text-body-sm font-medium text-text">{payload.displayName}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-label font-semibold text-text-muted">Slug</dt>
                  <dd className="tabular mt-0.5 break-all text-body-sm font-medium text-text">/{payload.slug}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-label font-semibold text-text-muted">Timezone / currency</dt>
                  <dd className="mt-0.5 break-words text-body-sm font-medium text-text">
                    {payload.timezone} · {payload.currency}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-label font-semibold text-text-muted">Phone</dt>
                  <dd className="mt-0.5 break-words text-body-sm font-medium text-text">
                    {payload.phone || 'Not set'}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-label font-semibold text-text-muted">Email</dt>
                  <dd className="mt-0.5 break-all text-body-sm font-medium text-text">
                    {payload.email || 'Not set'}
                  </dd>
                </div>
                <div className="min-w-0 sm:col-span-2">
                  <dt className="text-label font-semibold text-text-muted">Address</dt>
                  <dd className="mt-0.5 break-words text-body-sm font-medium text-text">
                    {payload.address || 'Not set'}
                  </dd>
                </div>
              </dl>
              <p className="text-body-sm text-text-muted">
                Creating the clinic writes a platform audit entry, seeds default opening hours (Sunday–Friday 09:00–17:00,
                Saturday closed), and starts the clinic in Onboarding.
              </p>
              <DialogFooter>
                <Button
                  variant="secondary"
                  onClick={() => setStep('details')}
                  disabled={createMutation.isPending}
                >
                  Back
                </Button>
                <Button
                  loading={createMutation.isPending}
                  onClick={() => createMutation.mutate(payload)}
                >
                  {createMutation.isPending ? 'Creating clinic…' : 'Create clinic'}
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
