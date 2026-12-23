// unmistakable-disable-file UNM-29: Field renders the Label htmlFor and clones id onto each child input.
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge } from '../../components/ui/Badge.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card.jsx';
import { EmptyState } from '../../components/ui/EmptyState.jsx';
import { ErrorState } from '../../components/ui/ErrorState.jsx';
import { Field } from '../../components/ui/Field.jsx';
import { Input } from '../../components/ui/Input.jsx';
import { SkeletonText } from '../../components/ui/Skeleton.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import { actionErrorMessage, toFieldErrors } from '../../lib/form-errors.js';
import { formatClinicDateTime } from '../../lib/format.js';
import { fetchDoctorProfile, updateDoctorProfile } from './doctor-api.js';

function formFromProfile(profile) {
  return {
    specialty: profile.specialty || '',
    registrationNumber: profile.registrationNumber || '',
    consultationMinutes: String(profile.consultationMinutes),
    isAcceptingQueue: Boolean(profile.isAcceptingQueue),
  };
}

function DoctorProfileCard({ profile, canEdit, clinicId, profileKey, timeZone }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [form, setForm] = useState(() => formFromProfile(profile));
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState(null);

  const saveMutation = useMutation({
    mutationFn: (body) => updateDoctorProfile(body),
    onSuccess: (result) => {
      setErrors({});
      setFormError(null);
      if (result?.profile) setForm(formFromProfile(result.profile));
      queryClient.setQueryData(profileKey, result);
      queryClient.invalidateQueries({ queryKey: ['staff', clinicId] });
      queryClient.invalidateQueries({ queryKey: ['clinic', clinicId, 'audit'] });
      toast({ title: 'Doctor profile saved', tone: 'success' });
    },
    onError: (error) => {
      setErrors(toFieldErrors(error));
      setFormError(actionErrorMessage(error, 'The doctor profile could not be saved.'));
    },
  });

  function handleSubmit(event) {
    event.preventDefault();
    setErrors({});
    setFormError(null);
    const minutes = Number(form.consultationMinutes);
    if (!Number.isInteger(minutes) || minutes < 5 || minutes > 240) {
      setErrors({ consultationMinutes: 'Use a whole number between 5 and 240 minutes.' });
      setFormError('Check the consultation duration.');
      return;
    }
    saveMutation.mutate({
      specialty: form.specialty.trim() || null,
      registrationNumber: form.registrationNumber.trim() || null,
      consultationMinutes: minutes,
      isAcceptingQueue: form.isAcceptingQueue,
    });
  }

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Doctor profile</CardTitle>
          <p className="mt-1 text-body-sm text-text-muted">
            {canEdit
              ? 'Your clinical profile for this clinic. These details appear on schedules and allocation in later phases.'
              : 'Profile details are maintained by the doctor. Clinic admins can manage availability below.'}
          </p>
        </div>
        <Badge tone={profile.isAcceptingQueue ? 'success' : 'neutral'}>
          {profile.isAcceptingQueue ? 'Accepting queue' : 'Not accepting queue'}
        </Badge>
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

        {canEdit ? (
          <form className="flex flex-col gap-4" onSubmit={handleSubmit} noValidate>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="doctor-specialty" label="Specialty" error={errors.specialty}>
                <Input
                  value={form.specialty}
                  onChange={(event) => setForm((current) => ({ ...current, specialty: event.target.value }))}
                  disabled={saveMutation.isPending}
                  maxLength={100}
                  placeholder="e.g. General medicine"
                />
              </Field>
              <Field id="doctor-registration" label="Registration number" error={errors.registrationNumber}>
                <Input
                  value={form.registrationNumber}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, registrationNumber: event.target.value }))
                  }
                  disabled={saveMutation.isPending}
                  maxLength={60}
                  placeholder="e.g. NMC-12345"
                />
              </Field>
              <Field
                id="doctor-consultation-minutes"
                label="Consultation duration (minutes)"
                required
                error={errors.consultationMinutes}
                helper="Default appointment length, between 5 and 240 minutes."
              >
                <Input
                  type="number"
                  min={5}
                  max={240}
                  step={5}
                  inputMode="numeric"
                  value={form.consultationMinutes}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, consultationMinutes: event.target.value }))
                  }
                  disabled={saveMutation.isPending}
                />
              </Field>
            </div>
            <label className="inline-flex min-h-11 items-center gap-2 text-body-sm text-text">
              <input
                type="checkbox"
                checked={form.isAcceptingQueue}
                onChange={(event) =>
                  setForm((current) => ({ ...current, isAcceptingQueue: event.target.checked }))
                }
                disabled={saveMutation.isPending}
                className="size-4 rounded-sm border-border text-brand-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
              />
              Accepting new queue allocations
            </label>
            <div>
              <Button type="submit" loading={saveMutation.isPending}>
                {saveMutation.isPending ? 'Saving…' : 'Save doctor profile'}
              </Button>
            </div>
          </form>
        ) : (
          <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
            <div className="min-w-0">
              <dt className="text-label font-semibold text-text-muted">Specialty</dt>
              <dd className="mt-0.5 break-words text-body-sm font-medium text-text">
                {profile.specialty || 'Not set'}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-label font-semibold text-text-muted">Registration number</dt>
              <dd className="tabular mt-0.5 break-words text-body-sm font-medium text-text">
                {profile.registrationNumber || 'Not set'}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-label font-semibold text-text-muted">Consultation duration</dt>
              <dd className="tabular mt-0.5 text-body-sm font-medium text-text">
                {profile.consultationMinutes} minutes
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-label font-semibold text-text-muted">Queue status</dt>
              <dd className="mt-0.5 text-body-sm font-medium text-text">
                {profile.isAcceptingQueue ? 'Accepting new allocations' : 'Not accepting new allocations'}
              </dd>
            </div>
          </dl>
        )}

        <p className="tabular text-label text-text-muted">
          Last updated {formatClinicDateTime(new Date(profile.updatedAt), timeZone)}
        </p>
      </CardContent>
    </Card>
  );
}

export function DoctorProfilePanel({ clinicId, doctorId, canEdit, timeZone }) {
  const profileKey = ['doctor', clinicId, 'profile', doctorId];
  const query = useQuery({
    queryKey: profileKey,
    queryFn: () => fetchDoctorProfile(doctorId),
  });

  if (query.isPending) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Doctor profile</CardTitle>
        </CardHeader>
        <CardContent>
          <div role="status" aria-live="polite">
            <span className="sr-only">Loading doctor profile</span>
            <SkeletonText lines={4} />
          </div>
        </CardContent>
      </Card>
    );
  }

  if (query.isError) {
    if (query.error?.code === 'NOT_FOUND' || query.error?.code === 'DOCTOR_PROFILE_REQUIRED') {
      return (
        <EmptyState
          title="Doctor profile is not set up"
          description="This doctor membership does not have a profile in the active clinic yet. A clinic admin can set the role to Doctor again or invite the person with the Doctor role."
        />
      );
    }
    return (
      <ErrorState
        title="Could not load the doctor profile"
        description={actionErrorMessage(query.error)}
        requestId={query.error?.requestId}
        onRetry={() => query.refetch()}
        retrying={query.isFetching}
      />
    );
  }

  const profile = query.data.profile;

  return (
    <DoctorProfileCard
      key={`${doctorId}-${profile.id}`}
      profile={profile}
      canEdit={canEdit}
      clinicId={clinicId}
      profileKey={profileKey}
      timeZone={timeZone}
    />
  );
}
