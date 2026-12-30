import { Link } from 'react-router';
import { AlertTriangle, ExternalLink } from 'lucide-react';
import { Badge } from '../../components/ui/Badge.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card.jsx';
import { EmptyState } from '../../components/ui/EmptyState.jsx';
import { PageHeader } from '../../components/ui/PageHeader.jsx';
import { useMe } from '../../features/auth/use-me.js';
import { useClock } from '../../lib/use-clock.js';
import { clinicStatusLabel, formatClinicDate, roleLabel } from '../../lib/format.js';
import {
  canReadAnalytics,
  canReadAppointments,
  canReadClinicAudit,
  canReadClinical,
  canReadPatients,
  canReadQueue,
} from '../../lib/roles.js';

const STATUS_TONES = {
  ACTIVE: 'success',
  ONBOARDING: 'warning',
  SUSPENDED: 'danger',
};

export function OverviewPage() {
  const { data } = useMe();
  const now = useClock(30_000);
  const activeClinic = data.activeClinic;
  const timeZone = activeClinic?.timezone || 'Asia/Kathmandu';

  if (!activeClinic) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Overview" context="No active clinic is attached to this account." />
        <EmptyState
          title="No active clinic"
          description={
            data.user.platformRole === 'SUPER_ADMIN'
              ? 'This account is a platform administrator account with no active clinic membership. Open the platform console to manage clinics.'
              : 'Your account is not attached to an active clinic membership yet. Ask a clinic administrator to send you an invitation.'
          }
          action={
            data.user.platformRole === 'SUPER_ADMIN' ? (
              <Button asChild>
                <Link to="/platform">Open platform console</Link>
              </Button>
            ) : null
          }
        />
      </div>
    );
  }

  const canOpenPatients = canReadPatients(activeClinic.role);
  const canOpenAppointments = canReadAppointments(activeClinic.role);
  const canOpenQueue = canReadQueue(activeClinic.role);
  const canOpenConsultations = canReadClinical(activeClinic.role);
  const canOpenAnalytics = canReadAnalytics(activeClinic.role);
  const canOpenAudit = canReadClinicAudit(activeClinic.role);
  const clinicDate = formatClinicDate(now, timeZone);
  const unavailableReason =
    activeClinic.membershipStatus !== 'ACTIVE'
      ? 'Your membership at this clinic is not active. Ask a clinic administrator or switch to another clinic from the clinic switcher.'
      : activeClinic.status === 'SUSPENDED'
        ? 'This clinic is suspended. Contact the platform administrator. You can switch to another active clinic from the clinic switcher, if you have access to one.'
        : activeClinic.status !== 'ACTIVE'
          ? 'This clinic is still onboarding and cannot be used for patient work yet.'
          : null;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Overview" context={`${clinicDate}, ${roleLabel(activeClinic.role)}`} />

      {unavailableReason ? (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-lg border border-warning bg-warning-tint px-4 py-3 text-body-sm text-text"
        >
          <AlertTriangle aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-warning-strong" strokeWidth={1.75} />
          <div>
            <p className="font-semibold text-text">Clinic access is limited</p>
            <p className="mt-0.5 text-text">{unavailableReason}</p>
          </div>
        </div>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-3">
        <section aria-labelledby="operations-heading" className="flex min-w-0 flex-col gap-3 xl:col-span-2">
          <h2 id="operations-heading" className="text-section font-semibold text-text">
            Today
          </h2>
          <div className="flex min-w-0 flex-col gap-6">
          {canOpenPatients || canOpenAppointments || canOpenQueue || canOpenConsultations ? (
            <Card className="divide-y divide-border overflow-hidden">
              {canOpenQueue ? (
                <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <h3 className="text-body font-semibold text-text">Queue</h3>
                    <p className="mt-0.5 text-body-sm text-text-muted">
                      Walk-ins, calls, doctor assignment, and the waiting-time order for today&apos;s OPD.
                    </p>
                  </div>
                  <Button asChild size="sm" className="shrink-0 self-start sm:self-auto">
                    <Link to="/app/queue">Open queue board</Link>
                  </Button>
                </div>
              ) : null}
              {canOpenConsultations ? (
                <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <h3 className="text-body font-semibold text-text">Consultations</h3>
                    <p className="mt-0.5 text-body-sm text-text-muted">
                      Start a visit, update clinical notes and vitals, prescribe, order labs, and complete consultations.
                    </p>
                  </div>
                  <Button asChild variant="secondary" size="sm" className="shrink-0 self-start sm:self-auto">
                    <Link to="/app/consultations">Open consultations</Link>
                  </Button>
                </div>
              ) : null}
              {canOpenAppointments ? (
                <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <h3 className="text-body font-semibold text-text">Appointments</h3>
                    <p className="mt-0.5 text-body-sm text-text-muted">
                      Book, reschedule, or cancel visits, and check patients in to issue a token.
                    </p>
                  </div>
                  <Button asChild variant="secondary" size="sm" className="shrink-0 self-start sm:self-auto">
                    <Link to="/app/appointments">Open appointment calendar</Link>
                  </Button>
                </div>
              ) : null}
              {canOpenPatients ? (
                <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <h3 className="text-body font-semibold text-text">Patients</h3>
                    <p className="mt-0.5 text-body-sm text-text-muted">
                      Search or register patients and open their visit history.
                    </p>
                  </div>
                  <Button asChild variant="secondary" size="sm" className="shrink-0 self-start sm:self-auto">
                    <Link to="/app/patients">Open patient directory</Link>
                  </Button>
                </div>
              ) : null}
            </Card>
          ) : (
            <EmptyState
              title="No clinic work surfaces for this role yet"
              description="Patient records, appointments, and the queue are available to clinic admins, doctors, nurses, and receptionists. Clinical consultations are available to doctors and nurses."
            />
          )}
          {canOpenAnalytics || canOpenAudit ? (
            <div className="flex min-w-0 flex-col gap-3">
              <h2 id="reporting-heading" className="text-section font-semibold text-text">
                Reporting and history
              </h2>
              <Card className="divide-y divide-border overflow-hidden">
                {canOpenAnalytics ? (
                  <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <h3 className="text-body font-semibold text-text">Analytics</h3>
                      <p className="mt-0.5 text-body-sm text-text-muted">
                        Clinic-wide aggregates, wait percentiles, service mix, and labelled projections from real records.
                      </p>
                    </div>
                    <Button asChild variant="secondary" size="sm" className="shrink-0 self-start sm:self-auto">
                      <Link to="/app/analytics">Open analytics</Link>
                    </Button>
                  </div>
                ) : null}
                {canOpenAudit ? (
                  <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <h3 className="text-body font-semibold text-text">Audit log</h3>
                      <p className="mt-0.5 text-body-sm text-text-muted">
                        Recorded clinic changes with actor and time, without secrets or clinical content.
                      </p>
                    </div>
                    <Button asChild variant="secondary" size="sm" className="shrink-0 self-start sm:self-auto">
                      <Link to="/app/audit">Open audit log</Link>
                    </Button>
                  </div>
                ) : null}
              </Card>
            </div>
          ) : null}
          </div>
        </section>

        <Card className="flex flex-col">
          <CardHeader>
            <CardTitle>Clinic</CardTitle>
            <Badge tone={STATUS_TONES[activeClinic.status] || 'neutral'}>
              {clinicStatusLabel(activeClinic.status)}
            </Badge>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col gap-4">
            <dl className="grid gap-3">
              <div className="min-w-0">
                <dt className="text-label font-semibold text-text-muted">Timezone</dt>
                <dd className="mt-0.5 break-words text-body-sm font-medium text-text">{activeClinic.timezone}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-label font-semibold text-text-muted">Display path</dt>
                <dd className="tabular mt-0.5 break-all text-body-sm font-medium text-text">
                  {activeClinic.slug ? `/display/${activeClinic.slug}` : 'Not assigned'}
                </dd>
              </div>
            </dl>
            <div className="mt-auto flex flex-col gap-3 border-t border-border pt-4">
              <p className="text-body-sm text-text-muted">
                Public waiting-room screen. Shows tokens, room labels, and the clinic clock, without patient names.
              </p>
              {activeClinic.slug ? (
                <Button asChild variant="secondary" size="sm" className="self-start">
                  <Link to={`/display/${activeClinic.slug}`} target="_blank" rel="noreferrer">
                    Open display
                    <ExternalLink aria-hidden="true" className="size-3.5 text-text-muted" />
                  </Link>
                </Button>
              ) : null}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
