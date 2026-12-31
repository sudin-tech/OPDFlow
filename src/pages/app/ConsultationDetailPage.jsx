// unmistakable-disable-file UNM-29: Field renders the Label htmlFor and clones id onto each child input.
import { useEffect, useState } from 'react';
import { Link, useBlocker, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, RefreshCw } from 'lucide-react';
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
import { FlowRail } from '../../components/ui/FlowRail.jsx';
import { Input } from '../../components/ui/Input.jsx';
import { PageHeader } from '../../components/ui/PageHeader.jsx';
import { SkeletonText } from '../../components/ui/Skeleton.jsx';
import { Textarea } from '../../components/ui/Textarea.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import { useMe } from '../../features/auth/use-me.js';
import { appointmentStatusLabel } from '../../features/appointments/appointment-labels.js';
import { ConsultationRealtimeStatus } from '../../features/consultations/ConsultationRealtimeStatus.jsx';
import { ConsultationVitalsEditor } from '../../features/consultations/ConsultationVitalsEditor.jsx';
import { LabOrdersPanel } from '../../features/consultations/LabOrdersPanel.jsx';
import { PrescriptionEditor } from '../../features/consultations/PrescriptionEditor.jsx';
import {
  CONSULTATION_REALTIME_EVENTS,
  buildConsultationPatch,
  combineRealtimeStatus,
  consultationFlowStages,
  consultationStatusLabel,
  consultationStatusTone,
  formFromConsultation,
  snapshotFromForm,
} from '../../features/consultations/consultation-utils.js';
import {
  completeConsultation,
  fetchConsultation,
  updateConsultation,
} from '../../features/consultations/consultations-api.js';
import { genderLabel, queueStatusLabel } from '../../features/patients/patient-utils.js';
import { formatDateKey, toDateKey } from '../../lib/clinic-date.js';
import { actionErrorMessage, toFieldErrors } from '../../lib/form-errors.js';
import { formatClinicDate, formatClinicDateTime } from '../../lib/format.js';
import {
  canCreateLabOrders,
  canReadPatients,
  canReadClinical,
  canWriteClinical,
} from '../../lib/roles.js';
import { realtimePollingInterval, useRealtimeTopicState } from '../../lib/use-realtime-channel.js';
import { useDocumentTitle } from '../../lib/use-document-title.js';

const CONSULTATION_POLL_MS = 8_000;

function formatBirthDate(value) {
  if (!value) return 'Not recorded';
  return formatClinicDate(new Date(`${value}T00:00:00.000Z`), 'UTC');
}

function DetailItem({ label, children, className }) {
  return (
    <div className={className}>
      <dt className="text-label font-semibold text-text-muted">{label}</dt>
      <dd className="mt-0.5 break-words text-body-sm text-text">{children}</dd>
    </div>
  );
}

function PatientContextCard({ consultation, timeZone }) {
  const patient = consultation.patient || {};
  const allergies = patient.allergiesSummary;

  let visitSource = 'Direct consultation visit';
  if (consultation.queueEntry) {
    visitSource = `Queue token ${consultation.queueEntry.tokenNumber} (${queueStatusLabel(
      consultation.queueEntry.status,
    )})`;
  } else if (consultation.appointment) {
    visitSource = `Appointment ${formatClinicDateTime(
      new Date(consultation.appointment.scheduledStart),
      timeZone,
    )} (${appointmentStatusLabel(consultation.appointment.status)})`;
  }

  return (
    <Card>
      <CardHeader>
        <div className="min-w-0">
          <CardTitle>Patient context</CardTitle>
          <p className="mt-1 text-body-sm text-text-muted">
            {consultation.doctor?.name || 'Doctor'} | Started{' '}
            {formatClinicDateTime(new Date(consultation.startedAt), timeZone)}
            {consultation.completedAt
              ? ` | Completed ${formatClinicDateTime(new Date(consultation.completedAt), timeZone)}`
              : ''}
          </p>
        </div>
        <Badge tone={consultationStatusTone(consultation.status)}>
          {consultationStatusLabel(consultation.status)}
        </Badge>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {allergies ? (
          <div
            role="note"
            className="flex items-start gap-3 rounded-md border border-warning bg-warning-tint px-3 py-2 text-body-sm text-text"
          >
            <AlertTriangle
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-warning-strong"
              strokeWidth={1.75}
            />
            <div className="min-w-0">
              <p className="font-semibold text-text">Allergies</p>
              <p className="mt-0.5 whitespace-pre-wrap break-words">{allergies}</p>
            </div>
          </div>
        ) : null}

        <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
          <DetailItem label="Patient code">
            <span className="tabular font-semibold">{patient.patientCode || 'Not recorded'}</span>
          </DetailItem>
          <DetailItem label="Phone number">
            <span className="tabular">{patient.phone || 'Not recorded'}</span>
          </DetailItem>
          <DetailItem label="Date of birth">
            <span className="tabular">{formatBirthDate(patient.dateOfBirth)}</span>
          </DetailItem>
          <DetailItem label="Gender">{genderLabel(patient.gender)}</DetailItem>
          <DetailItem label="Visit source">{visitSource}</DetailItem>
          <DetailItem label="Allergies summary">
            {allergies ? 'Recorded above' : 'No allergies recorded'}
          </DetailItem>
          <DetailItem label="Address" className="sm:col-span-2 lg:col-span-3">
            {patient.address || 'No address recorded'}
          </DetailItem>
        </dl>
      </CardContent>
    </Card>
  );
}

function ConsultationWorkspace({
  consultation: active,
  clinicId,
  role,
  timeZone,
  clinicDisplayName,
  realtimeStatus,
  realtimeStandby,
  pollingSeconds,
  onRefresh,
  refreshing,
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const queryKey = ['consultation', clinicId, active.id];
  const canWrite = canWriteClinical(role);
  const canCreateLabs = canCreateLabOrders(role);
  const isLocked = active.status !== 'IN_PROGRESS';
  const editable = canWrite && !isLocked;

  const [draft, setDraft] = useState(null);
  const [dismissedVersion, setDismissedVersion] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [completeOpen, setCompleteOpen] = useState(false);
  const [completing, setCompleting] = useState(false);

  const draftBase = draft ? draft.base : active;
  const rawForm = draft ? draft.form : formFromConsultation(active, timeZone);
  const baselineSnapshot = snapshotFromForm(formFromConsultation(draftBase, timeZone));
  const rawDirty = Boolean(draft) && snapshotFromForm(rawForm) !== baselineSnapshot;
  const dirty = editable && rawDirty;
  const base = dirty ? draftBase : active;
  const form = dirty ? rawForm : formFromConsultation(active, timeZone);
  const remoteChanged = dirty && active.version !== base.version;
  const showRemoteBanner = remoteChanged && dismissedVersion !== active.version;
  const working = completing;

  function clearError(key) {
    setFieldErrors((current) => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  }

  function updateForm(nextForm, field) {
    setDraft({ base, form: nextForm });
    setFormError(null);
    if (field) clearError(field);
  }

  function changeField(field, value) {
    updateForm({ ...form, [field]: value }, field);
  }

  function changeVitals(nextVitalsForm) {
    setDraft({ base, form: { ...form, vitalsForm: nextVitalsForm } });
    setFormError(null);
    setFieldErrors((current) => {
      const next = {};
      for (const [key, message] of Object.entries(current)) {
        if (!key.startsWith('vitals')) next[key] = message;
      }
      return next;
    });
  }

  function reloadLatest() {
    setDraft(null);
    setDismissedVersion(null);
    setFieldErrors({});
    setFormError(null);
  }

  const saveMutation = useMutation({
    mutationFn: (body) => updateConsultation(active.id, body),
    onSuccess: (data) => {
      const updated = data?.consultation;
      if (!updated) return;
      queryClient.setQueryData(queryKey, { consultation: updated });
      queryClient.invalidateQueries({ queryKey: ['consultations', clinicId] });
      queryClient.invalidateQueries({ queryKey: ['patient-timeline', clinicId] });
      setDraft(null);
      setDismissedVersion(null);
      setFieldErrors({});
      setFormError(null);
      toast({
        title: 'Consultation saved',
        description: `Saved as version ${updated.version}.`,
        tone: 'success',
      });
    },
    onError: (error) => {
      setFieldErrors(toFieldErrors(error));
      setFormError(actionErrorMessage(error, 'The consultation could not be saved.'));
      if (
        error?.code === 'VERSION_CONFLICT' ||
        error?.code === 'INVALID_STATUS_TRANSITION' ||
        error?.status === 404
      ) {
        setDismissedVersion(null);
        queryClient.invalidateQueries({ queryKey });
        queryClient.invalidateQueries({ queryKey: ['consultations', clinicId] });
        queryClient.invalidateQueries({ queryKey: ['patient-timeline', clinicId] });
      }
    },
  });

  const completeMutation = useMutation({
    mutationFn: (body) => completeConsultation(active.id, body),
    onSuccess: (data) => {
      const updated = data?.consultation;
      if (!updated) return;
      queryClient.setQueryData(queryKey, { consultation: updated });
      queryClient.invalidateQueries({ queryKey: ['consultations', clinicId] });
      queryClient.invalidateQueries({ queryKey: ['patient-timeline', clinicId] });
      queryClient.invalidateQueries({ queryKey: ['queue', clinicId] });
      queryClient.invalidateQueries({ queryKey: ['queue-counters', clinicId] });
      setDraft(null);
      setDismissedVersion(null);
      setFieldErrors({});
      setFormError(null);
      toast({
        title: 'Consultation completed',
        description: updated.completedAt
          ? `Completed ${formatClinicDateTime(new Date(updated.completedAt), timeZone)}.`
          : 'The consultation is now completed.',
        tone: 'success',
      });
    },
    onError: (error) => {
      const mapped = toFieldErrors(error);
      if (error?.code === 'INCOMPLETE_CONSULTATION' && !mapped.diagnosis) {
        mapped.diagnosis = error.message || 'Add a diagnosis before completing the consultation.';
      }
      setFieldErrors(mapped);
      setFormError(actionErrorMessage(error, 'The consultation could not be completed.'));
      if (
        error?.code === 'VERSION_CONFLICT' ||
        error?.code === 'INVALID_STATUS_TRANSITION' ||
        error?.status === 404
      ) {
        setDismissedVersion(null);
        queryClient.invalidateQueries({ queryKey });
        queryClient.invalidateQueries({ queryKey: ['consultations', clinicId] });
        queryClient.invalidateQueries({ queryKey: ['patient-timeline', clinicId] });
      }
      toast({
        title: 'Consultation could not be completed',
        description: actionErrorMessage(error, 'The consultation could not be completed.'),
        tone: 'danger',
      });
    },
  });

  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty && currentLocation.pathname !== nextLocation.pathname,
  );

  useEffect(() => {
    if (!dirty) return undefined;
    const handleBeforeUnload = (event) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [dirty]);

  async function handleSaveClick() {
    if (!editable || working || saveMutation.isPending || completeMutation.isPending || !dirty) return;
    setFormError(null);
    const { body, errors } = buildConsultationPatch(base, form, timeZone);
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      setFormError('Check the highlighted fields and try again.');
      return;
    }
    if (!body) {
      setDraft(null);
      return;
    }
    try {
      await saveMutation.mutateAsync(body);
    } catch {
      // Mutation onError surfaces field and form errors.
    }
  }

  function handleCompleteClick() {
    if (!editable || working || saveMutation.isPending || completeMutation.isPending) return;
    setFormError(null);
    const diagnosis = String(form.diagnosis || '').trim();
    if (!diagnosis) {
      setFieldErrors((current) => ({
        ...current,
        diagnosis: 'Add a diagnosis before completing the consultation.',
      }));
      setFormError('Add a diagnosis before completing the consultation.');
      return;
    }
    clearError('diagnosis');
    setCompleteOpen(true);
  }

  async function handleConfirmComplete() {
    if (!editable || working || completeMutation.isPending) return;
    setFormError(null);
    const diagnosis = String(form.diagnosis || '').trim();
    if (!diagnosis) {
      setFieldErrors((current) => ({
        ...current,
        diagnosis: 'Add a diagnosis before completing the consultation.',
      }));
      setFormError('Add a diagnosis before completing the consultation.');
      setCompleteOpen(false);
      return;
    }
    setCompleting(true);
    try {
      let target = active;
      if (dirty) {
        const { body, errors } = buildConsultationPatch(base, form, timeZone);
        if (Object.keys(errors).length > 0) {
          setFieldErrors(errors);
          setFormError('Check the highlighted fields and try again.');
          setCompleteOpen(false);
          return;
        }
        if (body) {
          const saved = await saveMutation.mutateAsync(body);
          target = saved?.consultation || target;
        }
      }
      await completeMutation.mutateAsync({ expectedVersion: target.version, diagnosis });
    } catch {
      // Mutation onError surfaces field and form errors.
    } finally {
      setCompleting(false);
      setCompleteOpen(false);
    }
  }

  const patient = active.patient || {};
  const workingState = working || saveMutation.isPending || completeMutation.isPending;

  return (
    <>
      <div className="flex flex-col gap-6">
        <PageHeader
          title={patient.fullName || 'Consultation'}
          context={[patient.patientCode, clinicDisplayName].filter(Boolean).join(' | ')}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Button asChild variant="secondary" size="sm">
                <Link to="/app/consultations">
                  <ArrowLeft aria-hidden="true" className="size-4" />
                  Consultations
                </Link>
              </Button>
              {patient.id && canReadPatients(role) ? (
                <Button asChild variant="secondary" size="sm">
                  <Link to={`/app/patients/${patient.id}`}>Patient record</Link>
                </Button>
              ) : null}
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={onRefresh}
                loading={refreshing}
              >
                <RefreshCw aria-hidden="true" className="size-4" />
                Refresh
              </Button>
            </div>
          }
        />

        {showRemoteBanner ? (
          <div
            role="alert"
            className="flex flex-col gap-3 rounded-lg border border-warning bg-warning-tint px-4 py-3 text-body-sm text-text sm:flex-row sm:items-start sm:justify-between"
          >
            <div className="flex items-start gap-3">
              <AlertTriangle
                aria-hidden="true"
                className="mt-0.5 size-5 shrink-0 text-warning-strong"
                strokeWidth={1.75}
              />
              <div>
                <p className="font-semibold text-text">This consultation was updated elsewhere</p>
                <p className="mt-0.5 text-text">
                  Your unsaved changes are still here, but this record moved to version {active.version}.
                  Reload the latest version to review it before saving, or dismiss and keep editing.
                </p>
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap gap-2">
              <Button type="button" size="sm" onClick={reloadLatest}>
                Reload latest
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  setDismissedVersion(active.version);
                }}
              >
                Dismiss
              </Button>
            </div>
          </div>
        ) : null}

        {!canWrite ? (
          <div
            role="status"
            className="rounded-lg border border-info bg-info-tint px-4 py-3 text-body-sm text-text"
          >
            <p className="font-semibold text-text">Read-only clinical view</p>
            <p className="mt-0.5">
              Nurses can review clinical notes, vitals, and lab orders, but only the treating doctor can
              edit or complete the consultation.
            </p>
          </div>
        ) : isLocked ? (
          <div
            role="status"
            className="rounded-lg border border-border bg-surface-muted px-4 py-3 text-body-sm text-text"
          >
            <p className="font-semibold text-text">This consultation is {consultationStatusLabel(active.status).toLowerCase()}</p>
            <p className="mt-0.5">
              {active.completedAt
                ? `Completed ${formatClinicDateTime(new Date(active.completedAt), timeZone)}. `
                : ''}
              Clinical notes are locked. The prescription can still be amended and lab orders can be
              added if needed.
            </p>
          </div>
        ) : null}

        <PatientContextCard consultation={active} timeZone={timeZone} />

        <Card>
          <CardHeader>
            <CardTitle>Visit flow</CardTitle>
            <ConsultationRealtimeStatus
              status={realtimeStatus}
              standby={realtimeStandby}
              pollingSeconds={pollingSeconds}
            />
          </CardHeader>
          <CardContent>
            <FlowRail
              stages={consultationFlowStages(active, timeZone)}
              ariaLabel="Consultation progression"
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="min-w-0">
              <CardTitle>Clinical workspace</CardTitle>
              <p className="mt-1 text-body-sm text-text-muted">
                {editable
                  ? 'Changes are saved together with an expected version so concurrent edits are not overwritten silently.'
                  : `Version ${active.version}${active.updatedAt ? ` | Last updated ${formatClinicDateTime(new Date(active.updatedAt), timeZone)}` : ''}`}
              </p>
            </div>
            {dirty ? (
              <Badge tone="warning">Unsaved changes</Badge>
            ) : (
              <span className="tabular text-label text-text-muted">Version {active.version}</span>
            )}
          </CardHeader>
          <CardContent>
            <form
              className="flex flex-col gap-5"
              onSubmit={(event) => {
                event.preventDefault();
                void handleSaveClick();
              }}
              noValidate
            >
              {formError ? (
                <div
                  role="alert"
                  className="rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong"
                >
                  {formError}
                </div>
              ) : null}

              <Field
                id="consultation-chief-complaint"
                label="Chief complaint"
                error={fieldErrors.chiefComplaint}
              >
                <Textarea
                  id="consultation-chief-complaint"
                  rows={2}
                  value={form.chiefComplaint}
                  onChange={(event) => changeField('chiefComplaint', event.target.value)}
                  maxLength={2000}
                  disabled={!editable || workingState}
                />
              </Field>

              <Field
                id="consultation-diagnosis"
                label="Diagnosis"
                helper="Required before completing the consultation."
                error={fieldErrors.diagnosis}
              >
                <Textarea
                  id="consultation-diagnosis"
                  rows={2}
                  value={form.diagnosis}
                  onChange={(event) => changeField('diagnosis', event.target.value)}
                  maxLength={4000}
                  disabled={!editable || workingState}
                />
              </Field>

              <Field id="consultation-notes" label="Consultation notes" error={fieldErrors.notes}>
                <Textarea
                  id="consultation-notes"
                  rows={5}
                  value={form.notes}
                  onChange={(event) => changeField('notes', event.target.value)}
                  maxLength={5000}
                  disabled={!editable || workingState}
                />
              </Field>

              <ConsultationVitalsEditor
                vitalsForm={form.vitalsForm}
                errors={fieldErrors}
                onChange={changeVitals}
                disabled={!editable || workingState}
              />

              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  id="consultation-follow-up-date"
                  label="Follow-up date"
                  helper="Scheduled for 9:00 AM clinic time."
                  error={fieldErrors.followUpAt}
                >
                  <Input
                    id="consultation-follow-up-date"
                    type="date"
                    value={form.followUpDateKey}
                    onChange={(event) => changeField('followUpDateKey', event.target.value)}
                    disabled={!editable || workingState}
                  />
                </Field>
                <Field
                  id="consultation-follow-up-note"
                  label="Follow-up note"
                  error={fieldErrors.followUpNote}
                >
                  <Input
                    id="consultation-follow-up-note"
                    value={form.followUpNote}
                    onChange={(event) => changeField('followUpNote', event.target.value)}
                    maxLength={1000}
                    disabled={!editable || workingState}
                  />
                </Field>
              </div>

              {editable ? (
                <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border pt-4">
                  {dirty ? (
                    <span className="text-label text-text-muted">Unsaved changes</span>
                  ) : (
                    <span className="text-label text-text-muted">
                      No unsaved changes
                    </span>
                  )}
                  <Button
                    type="submit"
                    variant="secondary"
                    loading={saveMutation.isPending && !completing}
                    disabled={!dirty || workingState}
                  >
                    Save draft
                  </Button>
                  <Button
                    type="button"
                    onClick={handleCompleteClick}
                    loading={completing || completeMutation.isPending}
                    disabled={workingState}
                  >
                    Complete consultation
                  </Button>
                </div>
              ) : null}
            </form>
          </CardContent>
        </Card>

        {canWrite ? (
          <PrescriptionEditor clinicId={clinicId} consultationId={active.id} />
        ) : null}

        <LabOrdersPanel
          clinicId={clinicId}
          consultationId={active.id}
          patientId={active.patientId}
          canCreate={canCreateLabs}
          timeZone={timeZone}
        />
      </div>

      <Dialog
        open={completeOpen}
        onOpenChange={(open) => {
          if (!completing) setCompleteOpen(open);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Complete consultation</DialogTitle>
            <DialogDescription>
              Completing locks the clinical notes for {patient.fullName || 'this patient'}. Check the
              diagnosis before you continue.
            </DialogDescription>
          </DialogHeader>
          <dl className="mt-4 flex flex-col gap-3 rounded-md border border-border bg-surface-muted px-4 py-3">
            <div>
              <dt className="text-label font-semibold text-text-muted">Diagnosis</dt>
              <dd className="mt-0.5 whitespace-pre-wrap break-words text-body-sm text-text">
                {String(form.diagnosis || '').trim()}
              </dd>
            </div>
            {dirty ? (
              <div>
                <dt className="text-label font-semibold text-text-muted">Unsaved changes</dt>
                <dd className="mt-0.5 text-body-sm text-text">
                  Your current changes will be saved before the consultation is completed.
                </dd>
              </div>
            ) : null}
            {active.queueEntryId ? (
              <div>
                <dt className="text-label font-semibold text-text-muted">Linked queue entry</dt>
                <dd className="mt-0.5 text-body-sm text-text">
                  Completing this consultation also completes the linked queue entry.
                </dd>
              </div>
            ) : null}
          </dl>
          <DialogFooter>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setCompleteOpen(false)}
              disabled={completing}
            >
              Keep working
            </Button>
            <Button
              type="button"
              onClick={() => {
                void handleConfirmComplete();
              }}
              loading={completing || completeMutation.isPending}
            >
              Complete consultation
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={blocker.state === 'blocked'}
        onOpenChange={(open) => {
          if (!open) blocker.reset?.();
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Leave without saving?</DialogTitle>
            <DialogDescription>
              You have unsaved changes on this consultation. Leaving now will discard them.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => blocker.reset?.()}>
              Stay on page
            </Button>
            <Button type="button" variant="danger" onClick={() => blocker.proceed?.()}>
              Leave page
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function ConsultationDetailPage() {
  useDocumentTitle('Consultation');
  const { id } = useParams();
  const { data } = useMe();
  const activeClinic = data?.activeClinic || null;
  const role = activeClinic?.role || null;
  const clinicId = activeClinic?.id || null;
  const doctorId = role === 'DOCTOR' ? activeClinic.doctorId || null : null;
  const timeZone = activeClinic?.timezone || 'Asia/Kathmandu';
  const canRead = canReadClinical(role);
  const canQuery =
    Boolean(clinicId && id) &&
    canRead &&
    activeClinic.membershipStatus === 'ACTIVE' &&
    activeClinic.status === 'ACTIVE';

  const clinical = useRealtimeTopicState(canQuery ? `clinic:${clinicId}:clinical` : null, {
    events: CONSULTATION_REALTIME_EVENTS,
    queryKeys: [
      ['consultation', clinicId],
      ['consultations', clinicId],
      ['patient-timeline', clinicId],
    ],
    enabled: canQuery,
  });
  const doctor = useRealtimeTopicState(
    canQuery && role === 'DOCTOR' && doctorId ? `clinic:${clinicId}:doctor:${doctorId}` : null,
    {
      events: CONSULTATION_REALTIME_EVENTS,
      queryKeys: [
        ['consultation', clinicId],
        ['consultations', clinicId],
        ['patient-timeline', clinicId],
      ],
      enabled: canQuery && role === 'DOCTOR' && Boolean(doctorId),
    },
  );
  const realtimeStatus =
    role === 'DOCTOR' && doctorId
      ? combineRealtimeStatus([clinical.status, doctor.status])
      : clinical.status;
  const realtimeStandby =
    role === 'DOCTOR' && doctorId ? clinical.standby || doctor.standby : clinical.standby;

  const consultationQuery = useQuery({
    queryKey: ['consultation', clinicId, id],
    queryFn: () => fetchConsultation(id),
    enabled: canQuery,
    refetchInterval: realtimePollingInterval(realtimeStatus, CONSULTATION_POLL_MS),
    refetchIntervalInBackground: false,
  });

  if (!activeClinic) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Consultation" context="No active clinic is attached to this account." />
        <EmptyState
          title="No active clinic"
          description="Consultations belong to an active clinic membership. Ask a clinic administrator for an invitation, or choose an active clinic from the clinic switcher."
        />
      </div>
    );
  }

  if (!canRead) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader
          title="Consultation"
          context={`${activeClinic.displayName} | ${formatDateKey(toDateKey(new Date(), timeZone))}`}
        />
        <EmptyState
          title="Clinical workspace is limited to doctors and nurses"
          description="Clinical records are visible only to doctors and nurses. Reception, lab, and administrative roles keep using the queue, appointments, and patient directory."
          action={
            <Button asChild variant="secondary">
              <Link to="/app">Back to overview</Link>
            </Button>
          }
        />
      </div>
    );
  }

  const blockedReason =
    activeClinic.membershipStatus !== 'ACTIVE'
      ? 'Your membership at this clinic is not active. Ask a clinic administrator or switch to another clinic from the clinic switcher.'
      : activeClinic.status === 'SUSPENDED'
        ? 'This clinic is suspended. Consultation access resumes when the clinic is reactivated.'
        : activeClinic.status !== 'ACTIVE'
          ? 'This clinic is still onboarding, so consultations are not available yet.'
          : null;

  if (blockedReason) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader
          title="Consultation"
          context={`${activeClinic.displayName} | ${formatDateKey(toDateKey(new Date(), timeZone))}`}
        />
        <div
          role="alert"
          className="flex items-start gap-3 rounded-lg border border-warning bg-warning-tint px-4 py-3 text-body-sm text-text"
        >
          <AlertTriangle
            aria-hidden="true"
            className="mt-0.5 size-5 shrink-0 text-warning-strong"
            strokeWidth={1.75}
          />
          <div>
            <p className="font-semibold text-text">Consultation access is unavailable</p>
            <p className="mt-0.5 text-text">{blockedReason}</p>
          </div>
        </div>
      </div>
    );
  }

  const headerActions = (
    <Button asChild variant="secondary" size="sm">
      <Link to="/app/consultations">
        <ArrowLeft aria-hidden="true" className="size-4" />
        Consultations
      </Link>
    </Button>
  );

  if (consultationQuery.isPending) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader
          title="Consultation"
          context={`${activeClinic.displayName} | Loading consultation`}
          actions={headerActions}
        />
        <div
          role="status"
          aria-live="polite"
          className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-5"
        >
          <span className="sr-only">Loading consultation</span>
          <SkeletonText lines={4} />
          <SkeletonText lines={5} />
          <SkeletonText lines={4} />
        </div>
      </div>
    );
  }

  const notFound =
    consultationQuery.isError &&
    (consultationQuery.error?.status === 404 ||
      consultationQuery.error?.status === 400 ||
      consultationQuery.error?.status === 403);

  if (notFound) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Consultation not found" context={activeClinic.displayName} actions={headerActions} />
        <EmptyState
          title="This consultation is not available in this clinic"
          description="The record may have been opened from another clinic, or it is outside the consultations your role can access. Check the clinic in the switcher and return to your consultation list."
          action={
            <Button asChild variant="secondary">
              <Link to="/app/consultations">Back to consultations</Link>
            </Button>
          }
        />
      </div>
    );
  }

  if (consultationQuery.isError) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Consultation" context={activeClinic.displayName} actions={headerActions} />
        <ErrorState
          title="Could not load this consultation"
          description={actionErrorMessage(
            consultationQuery.error,
            'The consultation record could not be loaded.',
          )}
          requestId={consultationQuery.error?.requestId}
          onRetry={() => consultationQuery.refetch()}
          retrying={consultationQuery.isFetching}
        />
      </div>
    );
  }

  const consultation = consultationQuery.data?.consultation;
  if (!consultation) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Consultation not found" context={activeClinic.displayName} actions={headerActions} />
        <EmptyState
          title="This consultation is not available in this clinic"
          description="The consultation record could not be found. Return to the consultation list to choose another visit."
          action={
            <Button asChild variant="secondary">
              <Link to="/app/consultations">Back to consultations</Link>
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <ConsultationWorkspace
      key={consultation.id}
      consultation={consultation}
      clinicId={activeClinic.id}
      role={role}
      timeZone={timeZone}
      clinicDisplayName={activeClinic.displayName}
      realtimeStatus={realtimeStatus}
      realtimeStandby={realtimeStandby}
      pollingSeconds={CONSULTATION_POLL_MS / 1000}
      onRefresh={() => consultationQuery.refetch()}
      refreshing={consultationQuery.isFetching && !consultationQuery.isPending}
    />
  );
}
