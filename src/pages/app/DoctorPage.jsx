import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Button } from '../../components/ui/Button.jsx';
import { EmptyState } from '../../components/ui/EmptyState.jsx';
import { ErrorState } from '../../components/ui/ErrorState.jsx';
import { NativeSelect } from '../../components/ui/NativeSelect.jsx';
import { PageHeader } from '../../components/ui/PageHeader.jsx';
import { SkeletonText } from '../../components/ui/Skeleton.jsx';
import { useMe } from '../../features/auth/use-me.js';
import { DoctorAvailabilityPanel } from '../../features/doctor/DoctorAvailabilityPanel.jsx';
import { DoctorProfilePanel } from '../../features/doctor/DoctorProfilePanel.jsx';
import { fetchStaff } from '../../features/staff/staff-api.js';
import { actionErrorMessage } from '../../lib/form-errors.js';
import { useDocumentTitle } from '../../lib/use-document-title.js';

export function DoctorPage() {
  useDocumentTitle('Doctor settings');
  const { data } = useMe();
  const activeClinic = data?.activeClinic || null;
  const role = activeClinic?.role || null;
  const isAdmin = role === 'CLINIC_ADMIN';
  const isDoctor = role === 'DOCTOR';
  const [selectedDoctorId, setSelectedDoctorId] = useState('');

  const staffQuery = useQuery({
    queryKey: ['staff', activeClinic?.id],
    queryFn: fetchStaff,
    enabled: Boolean(isAdmin && activeClinic?.id),
  });

  const doctors = (staffQuery.data?.staff || []).filter(
    (member) => member.role === 'DOCTOR' && member.status === 'ACTIVE' && member.doctorProfile,
  );
  const effectiveDoctorId = doctors.some((doctor) => doctor.doctorProfile.id === selectedDoctorId)
    ? selectedDoctorId
    : doctors[0]?.doctorProfile.id || '';

  if (!activeClinic || (!isAdmin && !isDoctor)) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Doctor settings" context="Clinic admin or doctor access is required." />
        <EmptyState
          title="Doctor settings are limited to doctors and clinic admins"
          description="Doctors manage their own profile and availability. Clinic admins can view doctor profiles and manage availability for active doctors in the clinic."
        />
      </div>
    );
  }

  const header = (
    <PageHeader
      title="Doctor settings"
      context={`${activeClinic.displayName} · profile and weekly availability blocks`}
    />
  );

  if (isDoctor) {
    if (!activeClinic.doctorId) {
      return (
        <div className="flex flex-col gap-6">
          {header}
          <EmptyState
            title="No doctor profile is attached to your membership"
            description="Your clinic membership does not have a doctor profile yet. Ask a clinic administrator to update your role to Doctor, or re-accept an invitation with the Doctor role."
          />
        </div>
      );
    }
    return (
      <div className="flex flex-col gap-6">
        {header}
        <DoctorProfilePanel
          clinicId={activeClinic.id}
          doctorId={activeClinic.doctorId}
          canEdit
          timeZone={activeClinic.timezone}
        />
        <DoctorAvailabilityPanel
          clinicId={activeClinic.id}
          doctorId={activeClinic.doctorId}
          role={role}
        />
      </div>
    );
  }

  if (staffQuery.isPending) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <div role="status" aria-live="polite" className="flex flex-col gap-3">
          <span className="sr-only">Loading doctors</span>
          <SkeletonText lines={4} />
        </div>
      </div>
    );
  }

  if (staffQuery.isError) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <ErrorState
          title="Could not load the doctor roster"
          description={actionErrorMessage(staffQuery.error)}
          requestId={staffQuery.error?.requestId}
          onRetry={() => staffQuery.refetch()}
          retrying={staffQuery.isFetching}
        />
      </div>
    );
  }

  if (doctors.length === 0) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <EmptyState
          title="No active doctors yet"
          description="Invite a doctor or change an active team member's role to Doctor. Once their membership is active, their profile and availability appear here."
          action={
            <Button asChild variant="secondary">
              <Link to="/app/staff">Open staff</Link>
            </Button>
          }
        />
      </div>
    );
  }

  const selectedDoctor = doctors.find((doctor) => doctor.doctorProfile.id === effectiveDoctorId) || doctors[0];

  return (
    <div className="flex flex-col gap-6">
      {header}
      <div className="max-w-md">
        <label htmlFor="doctor-selector" className="text-label font-semibold text-text-muted">
          Doctor
        </label>
        <NativeSelect
          id="doctor-selector"
          className="mt-1.5"
          value={selectedDoctor.doctorProfile.id}
          onChange={(event) => setSelectedDoctorId(event.target.value)}
        >
          {doctors.map((doctor) => (
            <option key={doctor.id} value={doctor.doctorProfile.id}>
              {doctor.user?.name || doctor.displayName}
              {doctor.doctorProfile.specialty ? ` - ${doctor.doctorProfile.specialty}` : ''}
            </option>
          ))}
        </NativeSelect>
      </div>
      <DoctorProfilePanel
        key={`profile-${selectedDoctor.doctorProfile.id}`}
        clinicId={activeClinic.id}
        doctorId={selectedDoctor.doctorProfile.id}
        canEdit={false}
        timeZone={activeClinic.timezone}
      />
      <DoctorAvailabilityPanel
        key={`availability-${selectedDoctor.doctorProfile.id}`}
        clinicId={activeClinic.id}
        doctorId={selectedDoctor.doctorProfile.id}
        role={role}
      />
    </div>
  );
}
