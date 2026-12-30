import { EmptyState } from '../../components/ui/EmptyState.jsx';
import { PageHeader } from '../../components/ui/PageHeader.jsx';
import { useMe } from '../../features/auth/use-me.js';
import { SettingsAudit } from '../../features/clinic/SettingsAudit.jsx';
import { formatClinicDate } from '../../lib/format.js';
import { canReadClinicAudit } from '../../lib/roles.js';
import { useDocumentTitle } from '../../lib/use-document-title.js';

export function ClinicAuditPage() {
  useDocumentTitle('Audit log');
  const { data } = useMe();
  const activeClinic = data?.activeClinic || null;
  const role = activeClinic?.role || null;
  const timeZone = activeClinic?.timezone || 'Asia/Kathmandu';
  const now = new Date();

  if (!activeClinic) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Audit log" context="No active clinic is attached to this account." />
        <EmptyState
          title="No active clinic"
          description="The clinic audit log belongs to an active clinic membership. Ask a clinic administrator for an invitation, or choose an active clinic from the clinic switcher."
        />
      </div>
    );
  }

  if (!canReadClinicAudit(role)) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Audit log" context={`${activeClinic.displayName} | ${formatClinicDate(now, timeZone)}`} />
        <EmptyState
          title="The audit log is not available for this role"
          description="Clinic audit history is limited to clinic admins. Your role can keep using the parts of OPDFlow assigned to it."
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Audit log"
        context={`${activeClinic.displayName} | Recorded actions for this clinic`}
      />
      <SettingsAudit clinicId={activeClinic.id} timeZone={timeZone} />
    </div>
  );
}
