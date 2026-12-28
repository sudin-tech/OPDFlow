import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { EmptyState } from '../../components/ui/EmptyState.jsx';
import { PageHeader } from '../../components/ui/PageHeader.jsx';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../components/ui/Tabs.jsx';
import { useMe } from '../../features/auth/use-me.js';
import { SettingsAudit } from '../../features/clinic/SettingsAudit.jsx';
import { SettingsDepartments } from '../../features/clinic/SettingsDepartments.jsx';
import { SettingsHours } from '../../features/clinic/SettingsHours.jsx';
import { SettingsProfile } from '../../features/clinic/SettingsProfile.jsx';
import { SettingsServices } from '../../features/clinic/SettingsServices.jsx';
import { useDocumentTitle } from '../../lib/use-document-title.js';

const TABS = ['profile', 'hours', 'departments', 'services', 'audit'];

export function SettingsPage() {
  useDocumentTitle('Clinic settings');
  const { data } = useMe();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab');
  const [tab, setTab] = useState(TABS.includes(requestedTab) ? requestedTab : 'profile');
  const activeClinic = data?.activeClinic || null;

  function handleTabChange(next) {
    setTab(next);
    setSearchParams(next === 'profile' ? {} : { tab: next }, { replace: true });
  }

  if (!activeClinic || activeClinic.role !== 'CLINIC_ADMIN') {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Clinic settings" context="Clinic administrator access is required." />
        <EmptyState
          title="Settings are managed by clinic admins"
          description="Only a clinic administrator for the active clinic can change the clinic profile, opening hours, departments, services, or view the audit log."
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Clinic settings" context={activeClinic.displayName} />
      <Tabs value={tab} onValueChange={handleTabChange}>
        <TabsList aria-label="Clinic settings sections">
          <TabsTrigger value="profile">Profile and logo</TabsTrigger>
          <TabsTrigger value="hours">Opening hours</TabsTrigger>
          <TabsTrigger value="departments">Departments</TabsTrigger>
          <TabsTrigger value="services">Services</TabsTrigger>
          <TabsTrigger value="audit">Audit log</TabsTrigger>
        </TabsList>
        <TabsContent value="profile" className="max-w-4xl">
          <SettingsProfile clinicId={activeClinic.id} />
        </TabsContent>
        <TabsContent value="hours" className="max-w-4xl">
          <SettingsHours clinicId={activeClinic.id} />
        </TabsContent>
        <TabsContent value="departments" className="max-w-4xl">
          <SettingsDepartments clinicId={activeClinic.id} />
        </TabsContent>
        <TabsContent value="services" className="max-w-4xl">
          <SettingsServices clinicId={activeClinic.id} currency={activeClinic.currency} />
        </TabsContent>
        <TabsContent value="audit">
          <SettingsAudit clinicId={activeClinic.id} timeZone={activeClinic.timezone} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
