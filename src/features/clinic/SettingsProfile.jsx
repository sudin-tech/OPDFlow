// unmistakable-disable-file UNM-29: Field renders the Label htmlFor and clones id onto each child input.
import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ImagePlus, RefreshCw } from 'lucide-react';
import { Badge } from '../../components/ui/Badge.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card.jsx';
import { ErrorState } from '../../components/ui/ErrorState.jsx';
import { Field } from '../../components/ui/Field.jsx';
import { Input } from '../../components/ui/Input.jsx';
import { Label } from '../../components/ui/Label.jsx';
import { SkeletonText } from '../../components/ui/Skeleton.jsx';
import { Textarea } from '../../components/ui/Textarea.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import { actionErrorMessage, toFieldErrors } from '../../lib/form-errors.js';
import { clinicStatusLabel } from '../../lib/format.js';
import { ME_QUERY_KEY } from '../auth/use-me.js';
import {
  completeLogoUpload,
  fetchClinicSettings,
  initiateLogoUpload,
  updateClinicProfile,
  uploadLogoFile,
} from './clinic-api.js';

const STATUS_TONES = { ACTIVE: 'success', ONBOARDING: 'warning', SUSPENDED: 'danger' };
const LOGO_MAX_BYTES = 512 * 1024;
const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

export function SettingsProfile({ clinicId }) {
  const settingsKey = ['clinic', clinicId, 'settings'];
  const query = useQuery({
    queryKey: settingsKey,
    queryFn: fetchClinicSettings,
  });

  if (query.isPending) {
    return (
      <div className="flex flex-col gap-4" role="status" aria-live="polite">
        <span className="sr-only">Loading clinic profile</span>
        <SkeletonText lines={5} />
        <SkeletonText lines={3} />
      </div>
    );
  }

  if (query.isError) {
    return (
      <ErrorState
        title="Could not load clinic profile"
        description={actionErrorMessage(query.error, 'The clinic profile could not be loaded.')}
        requestId={query.error?.requestId}
        onRetry={() => query.refetch()}
        retrying={query.isFetching}
      />
    );
  }

  return (
    <SettingsProfileEditor
      key={clinicId}
      clinic={query.data.clinic}
      settingsKey={settingsKey}
      onRefresh={() => query.refetch()}
      refreshing={query.isFetching}
    />
  );
}

function SettingsProfileEditor({ clinic, settingsKey, onRefresh, refreshing }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const fileInputRef = useRef(null);
  const [form, setForm] = useState(() => ({
    name: clinic.name || '',
    displayName: clinic.displayName || '',
    phone: clinic.phone || '',
    email: clinic.email || '',
    address: clinic.address || '',
    timezone: clinic.timezone || 'Asia/Kathmandu',
    currency: clinic.currency || 'NPR',
  }));
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [logoError, setLogoError] = useState(null);

  const saveMutation = useMutation({
    mutationFn: (body) => updateClinicProfile(body),
    onSuccess: (result) => {
      setErrors({});
      setFormError(null);
      queryClient.setQueryData(settingsKey, (current) =>
        current ? { ...current, clinic: result.clinic } : current,
      );
      queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
      toast({ title: 'Clinic profile saved', tone: 'success' });
    },
    onError: (error) => {
      setErrors(toFieldErrors(error));
      setFormError(actionErrorMessage(error, 'The clinic profile could not be saved.'));
    },
  });

  const logoMutation = useMutation({
    mutationFn: async (file) => {
      const init = await initiateLogoUpload({ mimeType: file.type, sizeBytes: file.size });
      await uploadLogoFile(file, init);
      return completeLogoUpload({ uploadId: init.uploadId, mimeType: file.type, sizeBytes: file.size });
    },
    onSuccess: (result) => {
      setLogoError(null);
      queryClient.setQueryData(settingsKey, (current) =>
        current ? { ...current, clinic: result.clinic } : current,
      );
      if (fileInputRef.current) fileInputRef.current.value = '';
      toast({ title: 'Clinic logo updated', tone: 'success' });
    },
    onError: (error) => {
      setLogoError(actionErrorMessage(error, 'The logo could not be uploaded. Try again.'));
    },
  });

  function handleLogoChange(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    setLogoError(null);
    if (!LOGO_TYPES.includes(file.type)) {
      setLogoError('Upload a PNG, JPEG, or WebP image.');
      event.target.value = '';
      return;
    }
    if (file.size <= 0) {
      setLogoError('The selected file is empty.');
      event.target.value = '';
      return;
    }
    if (file.size > LOGO_MAX_BYTES) {
      setLogoError('Clinic logos must be 512 KB or smaller.');
      event.target.value = '';
      return;
    }
    logoMutation.mutate(file);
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

  const updateField = (field) => (event) => {
    setForm((current) => ({ ...current, [field]: event.target.value }));
  };

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Clinic profile</CardTitle>
            <p className="mt-1 text-body-sm text-text-muted">
              Shown to clinic staff, on invitations, and on the waiting-room display.
            </p>
          </div>
          <Badge tone={STATUS_TONES[clinic.status] || 'neutral'}>{clinicStatusLabel(clinic.status)}</Badge>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <dl className="grid gap-x-8 gap-y-3 rounded-lg border border-border bg-surface-muted px-4 py-3 sm:grid-cols-2">
            <div className="min-w-0">
              <dt className="text-label font-semibold text-text-muted">Clinic slug</dt>
              <dd className="tabular mt-0.5 break-all text-body-sm font-medium text-text">{clinic.slug}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-label font-semibold text-text-muted">Display path</dt>
              <dd className="tabular mt-0.5 break-all text-body-sm font-medium text-text">
                /display/{clinic.slug}
              </dd>
            </div>
          </dl>

          {formError ? (
            <div role="alert" className="rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong">
              {formError}
            </div>
          ) : null}

          <form className="flex flex-col gap-4" onSubmit={handleSubmit} noValidate>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="clinic-name" label="Legal clinic name" required error={errors.name}>
                <Input value={form.name} onChange={updateField('name')} disabled={saveMutation.isPending} />
              </Field>
              <Field id="clinic-display-name" label="Display name" required error={errors.displayName}>
                <Input
                  value={form.displayName}
                  onChange={updateField('displayName')}
                  disabled={saveMutation.isPending}
                />
              </Field>
              <Field id="clinic-phone" label="Phone" error={errors.phone}>
                <Input
                  type="tel"
                  value={form.phone}
                  onChange={updateField('phone')}
                  disabled={saveMutation.isPending}
                  placeholder="01-5555555"
                />
              </Field>
              <Field id="clinic-email" label="Public email" error={errors.email}>
                <Input
                  type="email"
                  value={form.email}
                  onChange={updateField('email')}
                  disabled={saveMutation.isPending}
                  placeholder="frontdesk@clinic.org.np"
                />
              </Field>
              <Field id="clinic-timezone" label="Timezone" required error={errors.timezone} helper="IANA timezone, for example Asia/Kathmandu.">
                <Input
                  value={form.timezone}
                  onChange={updateField('timezone')}
                  disabled={saveMutation.isPending}
                />
              </Field>
              <Field id="clinic-currency" label="Currency" required error={errors.currency} helper="Three-letter code, for example NPR.">
                <Input
                  value={form.currency}
                  onChange={updateField('currency')}
                  disabled={saveMutation.isPending}
                  maxLength={3}
                />
              </Field>
            </div>
            <Field id="clinic-address" label="Address" error={errors.address}>
              <Textarea
                rows={2}
                value={form.address}
                onChange={updateField('address')}
                disabled={saveMutation.isPending}
              />
            </Field>
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" loading={saveMutation.isPending}>
                {saveMutation.isPending ? 'Saving…' : 'Save clinic profile'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div>
            <CardTitle>Clinic logo</CardTitle>
            <p className="mt-1 text-body-sm text-text-muted">
              PNG, JPEG, or WebP, up to 512 KB. Files are stored privately and shown with a short-lived signed link.
            </p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={onRefresh}
            loading={refreshing}
          >
            <RefreshCw aria-hidden="true" className="size-4" />
            Refresh preview
          </Button>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex size-24 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-surface-muted">
              {clinic.logoUrl ? (
                <img
                  src={clinic.logoUrl}
                  alt={`${clinic.displayName} logo`}
                  width={96}
                  height={96}
                  className="size-full object-contain"
                />
              ) : (
                <ImagePlus aria-hidden="true" className="size-8 text-text-subtle" strokeWidth={1.75} />
              )}
            </div>
            <div className="min-w-0 flex-1 basis-64">
              <Label htmlFor="clinic-logo-file">Upload a new logo</Label>
              <input
                ref={fileInputRef}
                id="clinic-logo-file"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handleLogoChange}
                disabled={logoMutation.isPending}
                className="mt-1.5 block min-h-11 w-full max-w-md rounded-sm border border-border bg-surface px-3 py-2 text-body-sm text-text file:mr-3 file:rounded-sm file:border-0 file:bg-surface-muted file:px-3 file:py-1.5 file:text-label file:font-semibold file:text-text hover:file:bg-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 disabled:opacity-60"
              />
              <p className="mt-1 text-body-sm text-text-muted">
                {clinic.hasLogo
                  ? 'Uploading a new file replaces the current logo after checks pass.'
                  : 'No logo uploaded yet.'}
              </p>
            </div>
          </div>
          {logoMutation.isPending ? (
            <p role="status" className="text-body-sm text-text-muted">
              Uploading and verifying the logo…
            </p>
          ) : null}
          {logoError ? (
            <p role="alert" className="rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong">
              {logoError}
            </p>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
