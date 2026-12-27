import { Link } from 'react-router';
import { AlertTriangle, CalendarDays, ExternalLink, ListOrdered, MonitorPlay, UserRound } from 'lucide-react';
import { Badge } from '../../components/ui/Badge.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card.jsx';
import { EmptyState } from '../../components/ui/EmptyState.jsx';
import { PageHeader } from '../../components/ui/PageHeader.jsx';
import { useMe } from '../../features/auth/use-me.js';
import { useClock } from '../../lib/use-clock.js';
import { clinicStatusLabel, formatClinicDate, roleLabel } from '../../lib/format.js';
import { canReadAppointments, canReadPatients, canReadQueue } from '../../lib/roles.js';

const STATUS_TONES = {
  ACTIVE: 'success',
  ONBOARDING: 'warning',
  SUSPENDED: 'danger',
};

const MEMBERSHIP_TONES = {
  ACTIVE: 'success',
  SUSPENDED: 'danger',
  REVOKED: 'neutral',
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
      <PageHeader title="Overview" context={`${activeClinic.displayName}, ${clinicDate}`} />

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
        <Card className="xl:col-span-2">
          <CardHeader>
            <CardTitle>Clinic context</CardTitle>
            <Badge tone={STATUS_TONES[activeClinic.status] || 'neutral'}>
              {clinicStatusLabel(activeClinic.status)}
            </Badge>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
              <div className="min-w-0">
                <dt className="text-label font-semibold text-text-muted">Clinic</dt>
                <dd className="mt-0.5 break-words text-body-sm font-medium text-text">{activeClinic.displayName}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-label font-semibold text-text-muted">Your role</dt>
                <dd className="mt-0.5 text-body-sm font-medium text-text">{roleLabel(activeClinic.role)}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-label font-semibold text-text-muted">Clinic timezone</dt>
                <dd className="mt-0.5 break-words text-body-sm font-medium text-text">{activeClinic.timezone}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-label font-semibold text-text-muted">Display path</dt>
                <dd className="tabular mt-0.5 break-all text-body-sm font-medium text-text">
                  {activeClinic.slug ? `/display/${activeClinic.slug}` : 'Not assigned'}
                </dd>
              </div>
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Waiting-room display</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <p className="text-body-sm text-text-muted">
              Open the public display for this clinic. It shows token numbers, room labels, and the clinic clock, with
              no patient names.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button asChild variant="secondary" size="sm">
                <Link to={`/display/${activeClinic.slug}`} target="_blank" rel="noreferrer">
                  <MonitorPlay aria-hidden="true" className="size-4" />
                  Open display
                  <ExternalLink aria-hidden="true" className="size-3.5 text-text-muted" />
                </Link>
              </Button>
            </div>
            <p className="tabular break-all rounded-sm bg-surface-muted px-2.5 py-1.5 text-label text-text-muted">
              /display/{activeClinic.slug}
            </p>
          </CardContent>
        </Card>
      </div>

      <section aria-labelledby="operations-heading" className="flex flex-col gap-3">
        <h2 id="operations-heading" className="text-section font-semibold text-text">
          Today at {activeClinic.displayName}
        </h2>
        {canOpenPatients || canOpenAppointments || canOpenQueue ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {canOpenQueue ? (
              <Card>
                <CardHeader>
                  <CardTitle>Queue</CardTitle>
                  <ListOrdered aria-hidden="true" className="size-5 text-brand-700" strokeWidth={1.75} />
                </CardHeader>
                <CardContent className="flex flex-col items-start gap-3">
                  <p className="text-body-sm text-text-muted">
                    Run today&apos;s OPD queue in score order: add walk-ins, call and start patients, assign or
                    override a doctor with a recorded reason, skip and re-enter patients with their wait credit,
                    and review the waiting-time estimate from completed consultations.
                  </p>
                  <Button asChild size="sm">
                    <Link to="/app/queue">Open queue board</Link>
                  </Button>
                </CardContent>
              </Card>
            ) : null}
            {canOpenAppointments ? (
              <Card>
                <CardHeader>
                  <CardTitle>Appointments</CardTitle>
                  <CalendarDays aria-hidden="true" className="size-5 text-brand-700" strokeWidth={1.75} />
                </CardHeader>
                <CardContent className="flex flex-col items-start gap-3">
                  <p className="text-body-sm text-text-muted">
                    Book patients into doctor availability, reschedule or cancel visits, and check patients in to
                    issue a queue token. The day and week calendars read from recorded appointments in this clinic.
                  </p>
                  <Button asChild size="sm">
                    <Link to="/app/appointments">Open appointment calendar</Link>
                  </Button>
                </CardContent>
              </Card>
            ) : null}
            {canOpenPatients ? (
              <Card>
                <CardHeader>
                  <CardTitle>Patients</CardTitle>
                  <UserRound aria-hidden="true" className="size-5 text-brand-700" strokeWidth={1.75} />
                </CardHeader>
                <CardContent className="flex flex-col items-start gap-3">
                  <p className="text-body-sm text-text-muted">
                    Search registered patients by name, phone number, or patient code, register new patients, and
                    open role-shaped records with visit summaries and activity timelines.
                  </p>
                  <Button asChild size="sm">
                    <Link to="/app/patients">Open patient directory</Link>
                  </Button>
                </CardContent>
              </Card>
            ) : null}
          </div>
        ) : (
          <EmptyState
            title="No clinic work surfaces for this role yet"
            description="Patient records, appointments, and the queue are available to clinic admins, doctors, nurses, and receptionists. Lab and platform work surfaces arrive in later phases; nothing here is simulated."
          />
        )}
      </section>

      <Card>
        <CardHeader>
          <CardTitle>Your clinic memberships</CardTitle>
          <span className="tabular text-label text-text-muted">{data.memberships.length} total</span>
        </CardHeader>
        <div>
          <ul className="divide-y divide-border">
            {data.memberships.map((membership) => {
              const isActive = membership.clinicId === activeClinic.id;
              return (
                <li key={membership.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                  <div className="min-w-0">
                    <p className="break-words text-body-sm font-semibold text-text">
                      {membership.clinicDisplayName || membership.clinicName}
                    </p>
                    <p className="mt-0.5 text-label text-text-muted">
                      {roleLabel(membership.role)}
                      {isActive ? ' | Active clinic' : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {membership.status !== 'ACTIVE' ? (
                      <Badge tone={MEMBERSHIP_TONES[membership.status] || 'neutral'}>
                        {membership.status === 'SUSPENDED' ? 'Suspended' : 'Revoked'}
                      </Badge>
                    ) : null}
                    {membership.clinicStatus !== 'ACTIVE' ? (
                      <Badge tone={STATUS_TONES[membership.clinicStatus] || 'neutral'}>
                        {clinicStatusLabel(membership.clinicStatus)}
                      </Badge>
                    ) : null}
                    {isActive ? <Badge tone="brand">Current</Badge> : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      </Card>
    </div>
  );
}
