import { useMe } from '../../features/auth/use-me.js';
import { EmptyState } from '../../components/ui/EmptyState.jsx';
import { PageHeader } from '../../components/ui/PageHeader.jsx';
import { PatientsDirectory } from '../../features/patients/PatientsDirectory.jsx';
import { toDateKey } from '../../lib/clinic-date.js';
import { canReadPatients } from '../../lib/roles.js';
import { useDocumentTitle } from '../../lib/use-document-title.js';

export function PatientsPage() {
  useDocumentTitle('Patients');
  const { data } = useMe();
  const activeClinic = data?.activeClinic || null;
  const role = activeClinic?.role || null;
  const timeZone = activeClinic?.timezone || 'Asia/Kathmandu';

  if (!activeClinic || !canReadPatients(role)) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Patients" context="Patient records are available to clinic care teams." />
        <EmptyState
          title="Patient records are limited to clinic care teams"
          description="Clinic admins, doctors, nurses, and receptionists can open patient records. Ask a clinic administrator if you need patient access, or switch to a clinic where you hold one of those roles."
        />
      </div>
    );
  }

  const todayKey = toDateKey(new Date(), timeZone);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Patients"
        context={`${activeClinic.displayName} | Search, register, and open patient records`}
      />
      <PatientsDirectory
        key={activeClinic.id}
        clinicId={activeClinic.id}
        timeZone={timeZone}
        role={role}
        todayKey={todayKey}
      />
    </div>
  );
}
