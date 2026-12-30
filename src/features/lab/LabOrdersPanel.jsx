import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { Badge } from '../../components/ui/Badge.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { EmptyState } from '../../components/ui/EmptyState.jsx';
import { ErrorState } from '../../components/ui/ErrorState.jsx';
import { Field } from '../../components/ui/Field.jsx';
import { Input } from '../../components/ui/Input.jsx';
import { NativeSelect } from '../../components/ui/NativeSelect.jsx';
import { SkeletonText } from '../../components/ui/Skeleton.jsx';
import { actionErrorMessage } from '../../lib/form-errors.js';
import { formatClinicDateTime } from '../../lib/format.js';
import { canCreateLabOrders } from '../../lib/roles.js';
import { realtimePollingInterval } from '../../lib/use-realtime-channel.js';
import { labOrderStatusLabel, labPriorityLabel } from '../patients/patient-utils.js';
import { fetchLabOrders } from './lab-api.js';
import { LabOrderCreateDialog } from './LabOrderCreateDialog.jsx';
import { LabOrderDetailDialog } from './LabOrderDetailDialog.jsx';
import { LAB_STATUS_FILTERS, LAB_STATUS_TONES, labPriorityTone } from './lab-utils.js';

const LAB_ORDERS_POLL_MS = 15_000;

export function LabOrdersPanel({ clinicId, role, timeZone, realtimeStatus }) {
  const [statusFilter, setStatusFilter] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [detailId, setDetailId] = useState(null);

  const canCreate = canCreateLabOrders(role);

  const ordersQuery = useQuery({
    queryKey: ['lab-orders', clinicId, statusFilter, dateFilter],
    queryFn: () =>
      fetchLabOrders({
        status: statusFilter || undefined,
        date: dateFilter || undefined,
        limit: 50,
      }),
    refetchInterval: realtimePollingInterval(realtimeStatus, LAB_ORDERS_POLL_MS),
    refetchIntervalInBackground: false,
  });

  const orders = ordersQuery.data?.labOrders || [];
  const filtered = Boolean(statusFilter || dateFilter);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <Field id="lab-filter-status" label="Status" className="min-w-48">
            <NativeSelect value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
              {LAB_STATUS_FILTERS.map((option) => (
                <option key={option.value || 'all'} value={option.value}>
                  {option.label}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field id="lab-filter-date" label="Ordered date" className="min-w-44">
            <Input type="date" value={dateFilter} onChange={(event) => setDateFilter(event.target.value)} />
          </Field>
          {filtered ? (
            <Button
              variant="ghost"
              size="sm"
              className="mb-0.5"
              onClick={() => {
                setStatusFilter('');
                setDateFilter('');
              }}
            >
              Clear filters
            </Button>
          ) : null}
        </div>
        {canCreate ? (
          <Button onClick={() => setCreateOpen(true)}>
            <Plus aria-hidden="true" className="size-4" />
            New lab order
          </Button>
        ) : null}
      </div>

      {ordersQuery.isPending ? (
        <div role="status" aria-live="polite" className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-5">
          <span className="sr-only">Loading lab orders</span>
          <SkeletonText lines={3} />
          <SkeletonText lines={3} />
          <SkeletonText lines={3} />
        </div>
      ) : ordersQuery.isError ? (
        <ErrorState
          title="Could not load lab orders"
          description={actionErrorMessage(ordersQuery.error, 'Lab orders could not be loaded.')}
          requestId={ordersQuery.error?.requestId}
          onRetry={() => ordersQuery.refetch()}
          retrying={ordersQuery.isFetching}
        />
      ) : orders.length === 0 ? (
        <EmptyState
          title={filtered ? 'No lab orders match these filters' : 'No lab orders yet'}
          description={
            filtered
              ? 'Clear the filters to see every lab order in this clinic.'
              : canCreate
                ? 'Create a lab order to send tests to the lab for a patient.'
                : 'Lab orders created by doctors appear here as they move through collection, processing, and results.'
          }
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {orders.map((order) => {
            const patientName = order.patient?.fullName || 'Patient not recorded';
            const itemNames = (order.items || []).map((item) => item.testName).join(', ');
            return (
              <li key={order.id}>
                <article className="flex flex-col gap-3 rounded-lg border border-border bg-surface px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="break-words text-body-sm font-semibold text-text">{patientName}</h3>
                      {order.patient?.patientCode ? (
                        <span className="tabular text-label text-text-muted">{order.patient.patientCode}</span>
                      ) : null}
                      <Badge tone={LAB_STATUS_TONES[order.status] || 'neutral'}>
                        {labOrderStatusLabel(order.status)}
                      </Badge>
                      <Badge tone={labPriorityTone(order.priority)}>
                        {labPriorityLabel(order.priority)} priority
                      </Badge>
                    </div>
                    <p className="tabular mt-1 text-label text-text-muted">
                      Ordered {formatClinicDateTime(new Date(order.orderedAt), timeZone)}
                      {order.completedAt
                        ? ` | Completed ${formatClinicDateTime(new Date(order.completedAt), timeZone)}`
                        : ''}
                    </p>
                    <p className="mt-1 break-words text-label text-text-muted">
                      {order.items?.length || 0} test{order.items?.length === 1 ? '' : 's'}
                      {itemNames ? ` | ${itemNames}` : ''}
                    </p>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="shrink-0 self-start"
                    onClick={() => setDetailId(order.id)}
                    aria-label={`Open lab order for ${patientName}`}
                  >
                    Open
                  </Button>
                </article>
              </li>
            );
          })}
        </ul>
      )}

      <LabOrderCreateDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        clinicId={clinicId}
        onCreated={(order) => {
          if (order?.id) setDetailId(order.id);
        }}
      />

      <LabOrderDetailDialog
        open={Boolean(detailId)}
        onOpenChange={(open) => {
          if (!open) setDetailId(null);
        }}
        clinicId={clinicId}
        role={role}
        orderId={detailId}
        timeZone={timeZone}
        realtimeStatus={realtimeStatus}
      />
    </div>
  );
}
