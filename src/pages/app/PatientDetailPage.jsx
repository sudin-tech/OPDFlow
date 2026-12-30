import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router';
import { ArrowLeft, CalendarDays, ClipboardList, Pencil } from 'lucide-react';
import { Badge } from '../../components/ui/Badge.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card.jsx';
import { EmptyState } from '../../components/ui/EmptyState.jsx';
import { ErrorState } from '../../components/ui/ErrorState.jsx';
import { PageHeader } from '../../components/ui/PageHeader.jsx';
import { SkeletonText } from '../../components/ui/Skeleton.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import { useMe } from '../../features/auth/use-me.js';
import {
  appointmentStatusLabel,
  appointmentStatusTone,
} from '../../features/appointments/appointment-labels.js';
import { createConsultation } from '../../features/consultations/consultations-api.js';
import { PatientDocumentsPanel } from '../../features/documents/PatientDocumentsPanel.jsx';
import { PatientFormDialog } from '../../features/patients/PatientFormDialog.jsx';
import { fetchPatient, fetchPatientTimeline } from '../../features/patients/patients-api.js';
import {
  consultationStatusLabel,
  documentKindLabel,
  documentStatusLabel,
  formatBytes,
  genderLabel,
  labOrderStatusLabel,
  queuePriorityLabel,
  queueStatusLabel,
  queueStatusTone,
} from '../../features/patients/patient-utils.js';
import { toDateKey } from '../../lib/clinic-date.js';
import { actionErrorMessage } from '../../lib/form-errors.js';
import {
  formatClinicDate,
  formatClinicDateTime,
  formatClinicTime,
} from '../../lib/format.js';
import {
  canManagePatients,
  canReadClinical,
  canReadPatients,
  canSeePatientAllergies,
  canViewPatientTimeline,
  canWriteClinical,
} from '../../lib/roles.js';
import { useDocumentTitle } from '../../lib/use-document-title.js';

const LAB_STATUS_TONES = {
  ORDERED: 'warning',
  SAMPLE_COLLECTED: 'info',
  PROCESSING: 'info',
  RESULT_READY: 'success',
  CANCELLED: 'neutral',
};

const DOCUMENT_STATUS_TONES = {
  PENDING: 'warning',
  READY: 'success',
  QUARANTINED: 'danger',
  DELETED: 'neutral',
};

const CONSULTATION_STATUS_TONES = {
  IN_PROGRESS: 'info',
  COMPLETED: 'success',
  AMENDED: 'warning',
};

function shouldRetry(failureCount, error) {
  return error?.status >= 500 && failureCount < 2;
}

function formatDayKey(dayKey) {
  if (!dayKey) return 'Date not recorded';
  return formatClinicDate(new Date(`${dayKey}T00:00:00.000Z`), 'UTC');
}

function DetailItem({ label, children, className }) {
  return (
    <div className={className}>
      <dt className="text-label font-semibold text-text-muted">{label}</dt>
      <dd className="mt-0.5 break-words text-body-sm text-text">{children}</dd>
    </div>
  );
}

function RecordList({ title, emptyText, children, count }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-body-sm font-semibold text-text">{title}</h3>
        <span className="tabular text-label text-text-muted">{count} shown</span>
      </div>
      {children || <p className="text-body-sm text-text-muted">{emptyText}</p>}
    </section>
  );
}

function RecentVisits({ recentVisits, timeZone }) {
  const appointments = recentVisits?.appointments || [];
  const queueVisits = recentVisits?.queueVisits || [];
  return (
    <section aria-labelledby="recent-visits-heading" className="flex flex-col gap-3">
      <div>
        <h2 id="recent-visits-heading" className="text-section font-semibold text-text">
          Recent visits
        </h2>
        <p className="mt-0.5 text-body-sm text-text-muted">
          The five most recent appointments and queue visits recorded for this patient in this clinic.
        </p>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Appointments</CardTitle>
            <span className="tabular text-label text-text-muted">{appointments.length} recent</span>
          </CardHeader>
          <CardContent>
            {appointments.length === 0 ? (
              <p className="text-body-sm text-text-muted">
                No appointments recorded yet. Booked appointments appear here after booking.
              </p>
            ) : (
              <ul className="divide-y divide-border">
                {appointments.map((appointment) => (
                  <li
                    key={appointment.id}
                    className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0">
                      <p className="text-body-sm font-semibold text-text">
                        {formatClinicDate(new Date(appointment.scheduledStart), timeZone)}
                      </p>
                      <p className="tabular mt-0.5 text-body-sm text-text">
                        {formatClinicTime(new Date(appointment.scheduledStart), timeZone)} to{' '}
                        {formatClinicTime(new Date(appointment.scheduledEnd), timeZone)}
                      </p>
                      <p className="mt-0.5 text-label text-text-muted">
                        {appointment.doctorName}
                        {appointment.serviceName ? ` | ${appointment.serviceName}` : ''}
                      </p>
                    </div>
                    <Badge tone={appointmentStatusTone(appointment.status)}>
                      {appointmentStatusLabel(appointment.status)}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Queue visits</CardTitle>
            <span className="tabular text-label text-text-muted">{queueVisits.length} recent</span>
          </CardHeader>
          <CardContent>
            {queueVisits.length === 0 ? (
              <p className="text-body-sm text-text-muted">
                No queue visits recorded yet. A visit appears here when the patient is checked in or added to the
                queue.
              </p>
            ) : (
              <ul className="divide-y divide-border">
                {queueVisits.map((visit) => (
                  <li
                    key={visit.id}
                    className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0">
                      <p className="tabular text-body-sm font-semibold text-text">
                        Token {visit.tokenNumber} | {formatDayKey(visit.counterDate)}
                      </p>
                      <p className="mt-0.5 text-label text-text-muted">
                        {visit.doctorName || 'No doctor assigned yet'}
                        {` | ${queuePriorityLabel(visit.priority)} priority`}
                      </p>
                      <p className="tabular mt-0.5 text-label text-text-muted">
                        Waiting since {formatClinicTime(new Date(visit.waitingSince), timeZone)}
                      </p>
                    </div>
                    <Badge tone={queueStatusTone(visit.status)}>{queueStatusLabel(visit.status)}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </section>
  );
}

function humanizeKey(key) {
  const spaced = String(key)
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .trim();
  return spaced ? spaced.charAt(0).toUpperCase() + spaced.slice(1) : 'Value';
}

function vitalEntries(vitals) {
  if (!vitals || typeof vitals !== 'object' || Array.isArray(vitals)) return [];
  return Object.entries(vitals).filter(
    ([, value]) => value !== null && value !== undefined && value !== '',
  );
}

function displayValue(value) {
  if (value === null || value === undefined || value === '') return 'Not recorded';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function TimelineSections({ timeline, timeZone, role }) {
  const appointments = timeline?.appointments || [];
  const queueVisits = timeline?.queueVisits || [];
  const documents = timeline?.documents || [];
  const labOrders = timeline?.labOrders || [];
  const consultations = Array.isArray(timeline?.consultations) ? timeline.consultations : null;

  const total =
    appointments.length +
    queueVisits.length +
    documents.length +
    labOrders.length +
    (consultations?.length || 0);

  if (total === 0) {
    return (
      <EmptyState
        title="No patient activity yet"
        description="Appointments, queue visits, documents, lab orders, and consultation summaries appear here as the clinic records them for this patient."
      />
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {appointments.length > 0 ? (
        <RecordList title="Appointments" count={appointments.length} emptyText="No appointments recorded.">
          <ul className="divide-y divide-border rounded-md border border-border">
            {appointments.map((appointment) => (
              <li key={appointment.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="tabular text-body-sm font-semibold text-text">
                    {formatClinicDateTime(new Date(appointment.scheduledStart), timeZone)}
                  </p>
                  <p className="mt-0.5 text-label text-text-muted">
                    {appointment.doctorName}
                    {appointment.serviceName ? ` | ${appointment.serviceName}` : ''}
                  </p>
                  {appointment.reason ? (
                    <p className="mt-1 break-words text-body-sm text-text">{appointment.reason}</p>
                  ) : null}
                </div>
                <Badge tone={appointmentStatusTone(appointment.status)}>
                  {appointmentStatusLabel(appointment.status)}
                </Badge>
              </li>
            ))}
          </ul>
        </RecordList>
      ) : null}

      {queueVisits.length > 0 ? (
        <RecordList title="Queue visits" count={queueVisits.length} emptyText="No queue visits recorded.">
          <ul className="divide-y divide-border rounded-md border border-border">
            {queueVisits.map((visit) => (
              <li key={visit.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="tabular text-body-sm font-semibold text-text">
                    Token {visit.tokenNumber} | {formatDayKey(visit.counterDate)}
                  </p>
                  <p className="mt-0.5 text-label text-text-muted">
                    {visit.doctorName || 'No doctor assigned yet'} | {queuePriorityLabel(visit.priority)} priority
                  </p>
                  <p className="tabular mt-0.5 text-label text-text-muted">
                    Waiting since {formatClinicTime(new Date(visit.waitingSince), timeZone)}
                  </p>
                </div>
                <Badge tone={queueStatusTone(visit.status)}>{queueStatusLabel(visit.status)}</Badge>
              </li>
            ))}
          </ul>
        </RecordList>
      ) : null}

      {documents.length > 0 ? (
        <RecordList title="Documents" count={documents.length} emptyText="No documents recorded.">
          <ul className="divide-y divide-border rounded-md border border-border">
            {documents.map((document) => (
              <li key={document.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="break-words text-body-sm font-semibold text-text">
                    {document.title || documentKindLabel(document.kind)}
                  </p>
                  <p className="mt-0.5 text-label text-text-muted">
                    {documentKindLabel(document.kind)} | {document.mimeType} | {formatBytes(document.sizeBytes)}
                  </p>
                  <p className="tabular mt-0.5 text-label text-text-muted">
                    Added {formatClinicDateTime(new Date(document.createdAt), timeZone)}
                  </p>
                </div>
                <Badge tone={DOCUMENT_STATUS_TONES[document.status] || 'neutral'}>
                  {documentStatusLabel(document.status)}
                </Badge>
              </li>
            ))}
          </ul>
        </RecordList>
      ) : null}

      {labOrders.length > 0 ? (
        <RecordList title="Lab orders" count={labOrders.length} emptyText="No lab orders recorded.">
          <ul className="flex flex-col gap-3">
            {labOrders.map((order) => (
              <li key={order.id} className="rounded-md border border-border px-4 py-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="tabular text-body-sm font-semibold text-text">
                      Ordered {formatClinicDateTime(new Date(order.orderedAt), timeZone)}
                    </p>
                    <p className="mt-0.5 text-label text-text-muted">
                      {queuePriorityLabel(order.priority)} priority
                      {order.completedAt
                        ? ` | Completed ${formatClinicDateTime(new Date(order.completedAt), timeZone)}`
                        : ''}
                    </p>
                  </div>
                  <Badge tone={LAB_STATUS_TONES[order.status] || 'neutral'}>
                    {labOrderStatusLabel(order.status)}
                  </Badge>
                </div>
                {order.items?.length ? (
                  <ul className="mt-3 divide-y divide-border border-t border-border">
                    {order.items.map((item) => (
                      <li key={item.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
                        <div className="min-w-0">
                          <p className="text-body-sm font-medium text-text">{item.testName}</p>
                          {item.resultSummary || item.resultValue || item.resultUnit ? (
                            <p className="tabular mt-0.5 break-words text-label text-text-muted">
                              {[
                                item.resultValue
                                  ? `${item.resultValue}${item.resultUnit ? ` ${item.resultUnit}` : ''}`
                                  : null,
                                item.resultSummary,
                              ]
                                .filter(Boolean)
                                .join(' | ')}
                            </p>
                          ) : (
                            <p className="mt-0.5 text-label text-text-muted">No result recorded yet.</p>
                          )}
                        </div>
                        <Badge tone={item.status === 'COMPLETED' ? 'success' : 'warning'}>
                          {item.status === 'COMPLETED' ? 'Completed' : 'Pending'}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-2 text-label text-text-muted">No tests listed on this order.</p>
                )}
              </li>
            ))}
          </ul>
        </RecordList>
      ) : null}

      {consultations ? (
        consultations.length > 0 ? (
          <RecordList
            title="Consultation summaries"
            count={consultations.length}
            emptyText="No consultation summaries recorded."
          >
            <ul className="flex flex-col gap-3">
              {consultations.map((consultation) => {
                const vitals = vitalEntries(consultation.vitals);
                return (
                  <li key={consultation.id} className="rounded-md border border-border px-4 py-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="tabular text-body-sm font-semibold text-text">
                          Started {formatClinicDateTime(new Date(consultation.startedAt), timeZone)}
                        </p>
                        <p className="mt-0.5 text-label text-text-muted">
                          {consultation.doctorName}
                          {consultation.completedAt
                            ? ` | Completed ${formatClinicDateTime(new Date(consultation.completedAt), timeZone)}`
                            : ''}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        <Badge tone={CONSULTATION_STATUS_TONES[consultation.status] || 'neutral'}>
                          {consultationStatusLabel(consultation.status)}
                        </Badge>
                        {canReadClinical(role) ? (
                          <Button asChild variant="secondary" size="sm">
                            <Link to={`/app/consultations/${consultation.id}`}>Open workspace</Link>
                          </Button>
                        ) : null}
                      </div>
                    </div>
                    <dl className="mt-3 grid gap-x-8 gap-y-3 sm:grid-cols-2">
                      <DetailItem label="Chief complaint">
                        {displayValue(consultation.chiefComplaint)}
                      </DetailItem>
                      <DetailItem label="Diagnosis">{displayValue(consultation.diagnosis)}</DetailItem>
                      <DetailItem label="Notes" className="sm:col-span-2">
                        <span className="whitespace-pre-wrap">{displayValue(consultation.notes)}</span>
                      </DetailItem>
                      <DetailItem label="Follow-up">
                        {consultation.followUpAt
                          ? formatClinicDate(new Date(consultation.followUpAt), timeZone)
                          : 'No follow-up date set'}
                        {consultation.followUpNote ? ` | ${consultation.followUpNote}` : ''}
                      </DetailItem>
                      <DetailItem label="Vitals">
                        {vitals.length > 0
                          ? vitals
                              .map(([key, value]) => `${humanizeKey(key)}: ${displayValue(value)}`)
                              .join(' | ')
                          : 'No vitals recorded'}
                      </DetailItem>
                    </dl>
                  </li>
                );
              })}
            </ul>
          </RecordList>
        ) : null
      ) : null}
    </div>
  );
}

function PatientRecord({ clinicId, clinicDisplayName, timeZone, role, patientId, userId }) {
  const [editOpen, setEditOpen] = useState(false);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const canEdit = canManagePatients(role) || role === 'DOCTOR';
  const canStartConsultation = canWriteClinical(role);
  const showTimeline = canViewPatientTimeline(role);
  const todayKey = toDateKey(new Date(), timeZone);

  const startConsultationMutation = useMutation({
    mutationFn: () => createConsultation({ patientId }),
    onSuccess: (data) => {
      const consultation = data?.consultation;
      if (!consultation?.id) return;
      queryClient.invalidateQueries({ queryKey: ['consultations', clinicId] });
      queryClient.invalidateQueries({ queryKey: ['patient-timeline', clinicId, patientId] });
      queryClient.invalidateQueries({ queryKey: ['patient-timeline', clinicId] });
      queryClient.invalidateQueries({ queryKey: ['queue', clinicId] });
      queryClient.invalidateQueries({ queryKey: ['queue-counters', clinicId] });
      toast({
        title: 'Consultation started',
        description: 'The clinical workspace is ready for this visit.',
        tone: 'success',
      });
      navigate(`/app/consultations/${consultation.id}`);
    },
    onError: (error) => {
      toast({
        title: 'Consultation could not be started',
        description: actionErrorMessage(error, 'The consultation could not be started.'),
        tone: 'danger',
      });
    },
  });

  const patientQuery = useQuery({
    queryKey: ['patient', clinicId, patientId],
    queryFn: () => fetchPatient(patientId),
    retry: shouldRetry,
  });

  const timelineQuery = useQuery({
    queryKey: ['patient-timeline', clinicId, patientId],
    queryFn: () => fetchPatientTimeline(patientId),
    enabled: showTimeline && patientQuery.isSuccess,
    retry: shouldRetry,
  });

  const patient = patientQuery.data?.patient || null;

  const headerActions = (
    <div className="flex flex-wrap items-center gap-2">
      <Button asChild variant="secondary">
        <Link to="/app/patients">
          <ArrowLeft aria-hidden="true" className="size-4" />
          All patients
        </Link>
      </Button>
      {patient && canStartConsultation ? (
        <Button
          onClick={() => startConsultationMutation.mutate()}
          loading={startConsultationMutation.isPending}
        >
          <ClipboardList aria-hidden="true" className="size-4" />
          Start consultation
        </Button>
      ) : null}
      {patient && canEdit ? (
        <Button variant={canStartConsultation ? 'secondary' : 'primary'} onClick={() => setEditOpen(true)}>
          <Pencil aria-hidden="true" className="size-4" />
          {role === 'DOCTOR' ? 'Edit allergies' : 'Edit details'}
        </Button>
      ) : null}
    </div>
  );

  const notFound =
    patientQuery.isError && (patientQuery.error?.status === 404 || patientQuery.error?.status === 400);

  if (patientQuery.isPending) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader
          title="Patient record"
          context={`${clinicDisplayName} | Loading patient details`}
          actions={headerActions}
        />
        <div role="status" aria-live="polite" className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-5">
          <span className="sr-only">Loading patient record</span>
          <SkeletonText lines={4} />
          <SkeletonText lines={5} />
          <SkeletonText lines={4} />
        </div>
      </div>
    );
  }

  if (notFound) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Patient not found" context={clinicDisplayName} actions={headerActions} />
        <EmptyState
          title="This patient record is not available in this clinic"
          description="The record may have been opened from another clinic, or it is outside the patients your role can access. Check the clinic in the switcher and return to the patient directory."
          action={
            <Button asChild variant="secondary">
              <Link to="/app/patients">Back to patients</Link>
            </Button>
          }
        />
      </div>
    );
  }

  if (patientQuery.isError) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Patient record" context={clinicDisplayName} actions={headerActions} />
        <ErrorState
          title="Could not load this patient"
          description={actionErrorMessage(patientQuery.error, 'The patient record could not be loaded.')}
          requestId={patientQuery.error?.requestId}
          onRetry={() => patientQuery.refetch()}
          retrying={patientQuery.isFetching}
        />
      </div>
    );
  }

  const summary = patientQuery.data.summary || { appointmentsCount: 0, queueVisitsCount: 0 };
  const recentVisits = patientQuery.data.recentVisits || { appointments: [], queueVisits: [] };
  const allergiesKnown = patient?.allergiesSummary !== undefined;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={patient.fullName}
        context={`${patient.patientCode} | ${clinicDisplayName}`}
        actions={headerActions}
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Patient details</CardTitle>
            <Badge tone="neutral">{genderLabel(patient.gender)}</Badge>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
              <DetailItem label="Patient code">
                <span className="tabular font-semibold">{patient.patientCode}</span>
              </DetailItem>
              <DetailItem label="Phone number">
                <span className="tabular">{patient.phone}</span>
              </DetailItem>
              <DetailItem label="Date of birth">
                <span className="tabular">{formatDayKey(patient.dateOfBirth)}</span>
              </DetailItem>
              <DetailItem label="Gender">{genderLabel(patient.gender)}</DetailItem>
              <DetailItem label="Address" className="sm:col-span-2">
                {patient.address || 'No address recorded'}
              </DetailItem>
              <DetailItem label="Registered">
                <span className="tabular">{formatClinicDateTime(new Date(patient.createdAt), timeZone)}</span>
              </DetailItem>
              <DetailItem label="Last updated">
                <span className="tabular">{formatClinicDateTime(new Date(patient.updatedAt), timeZone)}</span>
              </DetailItem>
            </dl>
          </CardContent>
        </Card>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle>Allergies</CardTitle>
              {allergiesKnown ? (
                <Badge tone={patient.allergiesSummary ? 'warning' : 'success'}>
                  {patient.allergiesSummary ? 'Recorded' : 'None recorded'}
                </Badge>
              ) : null}
            </CardHeader>
            <CardContent>
              {allergiesKnown ? (
                <p className="whitespace-pre-wrap break-words text-body-sm text-text">
                  {patient.allergiesSummary || 'No allergies recorded for this patient.'}
                </p>
              ) : (
                <p className="text-body-sm text-text-muted">
                  {canSeePatientAllergies(role)
                    ? 'No allergy summary is available for this patient.'
                    : 'Allergy information is visible to doctors, nurses, and clinic admins. Reception accounts do not receive allergy details.'}
                </p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Visit summary</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid grid-cols-2 gap-4">
                <div>
                  <dt className="text-label font-semibold text-text-muted">Appointments</dt>
                  <dd className="tabular mt-1 text-title font-semibold text-text">
                    {summary.appointmentsCount}
                  </dd>
                </div>
                <div>
                  <dt className="text-label font-semibold text-text-muted">Queue visits</dt>
                  <dd className="tabular mt-1 text-title font-semibold text-text">
                    {summary.queueVisitsCount}
                  </dd>
                </div>
              </dl>
              <p className="mt-3 text-label text-text-muted">
                {role === 'DOCTOR'
                  ? 'Counts include appointments and queue visits linked to your doctor panel.'
                  : 'Counts come from recorded appointments and queue entries for this patient in this clinic.'}
              </p>
            </CardContent>
          </Card>
        </div>
      </div>

      <RecentVisits recentVisits={recentVisits} timeZone={timeZone} />

      <PatientDocumentsPanel
        clinicId={clinicId}
        patientId={patientId}
        role={role}
        userId={userId}
        timeZone={timeZone}
      />

      {showTimeline ? (
        <Card>
          <CardHeader>
            <CardTitle>Activity timeline</CardTitle>
            <span className="text-label text-text-muted">Newest first in each section</span>
          </CardHeader>
          <CardContent>
            {timelineQuery.isPending ? (
              <div role="status" aria-live="polite" className="flex flex-col gap-3">
                <span className="sr-only">Loading patient timeline</span>
                <SkeletonText lines={4} />
                <SkeletonText lines={4} />
              </div>
            ) : timelineQuery.isError ? (
              <ErrorState
                title="Could not load the patient timeline"
                description={actionErrorMessage(timelineQuery.error, 'The timeline could not be loaded.')}
                requestId={timelineQuery.error?.requestId}
                onRetry={() => timelineQuery.refetch()}
                retrying={timelineQuery.isFetching}
              />
            ) : (
              <TimelineSections timeline={timelineQuery.data?.timeline} timeZone={timeZone} role={role} />
            )}
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>Clinical timeline</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col items-start gap-3">
            <p className="max-w-prose text-body-sm text-text-muted">
              Appointments, queue visits, documents, lab orders, and consultation summaries are shown in the patient
              timeline for clinic admins, doctors, and nurses. Reception accounts can still review and manage
              appointments on the calendar.
            </p>
            <Button asChild variant="secondary" size="sm">
              <Link to="/app/appointments">
                <CalendarDays aria-hidden="true" className="size-4" />
                Open appointments
              </Link>
            </Button>
          </CardContent>
        </Card>
      )}

      {canEdit ? (
        <PatientFormDialog
          open={editOpen}
          onOpenChange={setEditOpen}
          clinicId={clinicId}
          role={role}
          patient={patient}
          todayKey={todayKey}
        />
      ) : null}
    </div>
  );
}

export function PatientDetailPage() {
  useDocumentTitle('Patient record');
  const { id } = useParams();
  const { data } = useMe();
  const activeClinic = data?.activeClinic || null;
  const role = activeClinic?.role || null;

  if (!activeClinic || !canReadPatients(role)) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Patient record" context="Patient records are available to clinic care teams." />
        <EmptyState
          title="Patient records are limited to clinic care teams"
          description="Clinic admins, doctors, nurses, and receptionists can open patient records. Ask a clinic administrator if you need patient access."
          action={
            <Button asChild variant="secondary">
              <Link to="/app">Back to overview</Link>
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <PatientRecord
      key={`${activeClinic.id}:${id}`}
      clinicId={activeClinic.id}
      clinicDisplayName={activeClinic.displayName}
      timeZone={activeClinic.timezone || 'Asia/Kathmandu'}
      role={role}
      patientId={id}
      userId={data?.user?.id}
    />
  );
}
