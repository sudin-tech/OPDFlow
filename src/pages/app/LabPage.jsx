import { Link } from 'react-router';
import { Button } from '../../components/ui/Button.jsx';
import { Card, CardContent } from '../../components/ui/Card.jsx';
import { EmptyState } from '../../components/ui/EmptyState.jsx';
import { PageHeader } from '../../components/ui/PageHeader.jsx';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../components/ui/Tabs.jsx';
import { RealtimeStatusStrip } from '../../components/app/RealtimeStatusStrip.jsx';
import { useMe } from '../../features/auth/use-me.js';
import { LabCatalogPanel } from '../../features/lab/LabCatalogPanel.jsx';
import { LabOrdersPanel } from '../../features/lab/LabOrdersPanel.jsx';
import { canReadLab } from '../../lib/roles.js';
import { useRealtimeTopicState } from '../../lib/use-realtime-channel.js';
import { useDocumentTitle } from '../../lib/use-document-title.js';

const LAB_POLL_MS = 15_000;
const LAB_REALTIME_EVENTS = ['lab.order.created', 'lab.order.updated'];

export function LabPage() {
  useDocumentTitle('Lab');
  const { data } = useMe();
  const activeClinic = data?.activeClinic || null;
  const role = activeClinic?.role || null;
  const allowed = Boolean(activeClinic) && canReadLab(role);
  const clinicId = activeClinic?.id || null;
  const timeZone = activeClinic?.timezone || 'Asia/Kathmandu';

  const labRealtime = useRealtimeTopicState(allowed ? `clinic:${clinicId}:lab` : null, {
    events: LAB_REALTIME_EVENTS,
    queryKeys: [
      ['lab-orders', clinicId],
      ['lab-order', clinicId],
      ['patient-timeline', clinicId],
    ],
    enabled: allowed,
  });
  const realtimeStatus = labRealtime.status;
  const realtimeStandby = labRealtime.standby;

  if (!activeClinic || !allowed) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Lab" context="Laboratory orders are available to clinic care and lab teams." />
        <EmptyState
          title="Lab workspace is limited to clinic care and lab teams"
          description="Clinic admins, doctors, nurses, and lab technicians can open lab orders. Ask a clinic administrator if you need lab access."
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
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Lab"
        context={`${activeClinic.displayName} | Lab orders, results, and test catalog`}
        actions={
          <RealtimeStatusStrip
            status={realtimeStatus}
            standby={realtimeStandby}
            pollingSeconds={LAB_POLL_MS / 1000}
            subject="Lab orders"
          />
        }
      />

      <Tabs defaultValue="orders">
        <TabsList aria-label="Lab workspace sections">
          <TabsTrigger value="orders">Orders</TabsTrigger>
          <TabsTrigger value="catalog">Catalog</TabsTrigger>
        </TabsList>
        <TabsContent value="orders">
          <Card>
            <CardContent>
              <LabOrdersPanel
                clinicId={clinicId}
                role={role}
                timeZone={timeZone}
                realtimeStatus={realtimeStatus}
              />
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="catalog">
          <Card>
            <CardContent>
              <LabCatalogPanel clinicId={clinicId} role={role} />
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
