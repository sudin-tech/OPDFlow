import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import { Button } from '../../components/ui/Button.jsx';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card.jsx';
import { EmptyState } from '../../components/ui/EmptyState.jsx';
import { ErrorState } from '../../components/ui/ErrorState.jsx';
import { NativeSelect } from '../../components/ui/NativeSelect.jsx';
import { PageHeader } from '../../components/ui/PageHeader.jsx';
import { Pagination } from '../../components/ui/Pagination.jsx';
import { SkeletonText } from '../../components/ui/Skeleton.jsx';
import { Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow } from '../../components/ui/Table.jsx';
import { fetchPlatformAudit } from '../../features/platform/platform-api.js';
import {
  PLATFORM_AUDIT_ACTIONS,
  platformAuditLabel,
} from '../../features/platform/platform-labels.js';
import { actionErrorMessage } from '../../lib/form-errors.js';
import { formatClinicDateTime } from '../../lib/format.js';

const PAGE_SIZE = 25;

export function PlatformAuditPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const clinicId = searchParams.get('clinicId') || '';
  const [actionFilter, setActionFilter] = useState('');
  const [page, setPage] = useState(1);

  const query = useQuery({
    queryKey: ['platform-audit', page, actionFilter, clinicId],
    queryFn: () =>
      fetchPlatformAudit({
        page,
        limit: PAGE_SIZE,
        action: actionFilter || undefined,
        clinicId: clinicId || undefined,
      }),
    placeholderData: (previous) => previous,
  });

  const logs = query.data?.logs || [];
  const pagination = query.data?.pagination;
  const filtered = Boolean(actionFilter || clinicId);

  function clearClinicFilter() {
    setPage(1);
    setSearchParams({}, { replace: true });
  }

  function clearAllFilters() {
    setActionFilter('');
    setPage(1);
    setSearchParams({}, { replace: true });
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Platform audit"
        context="Clinic lifecycle, onboarding, invitation, suspension, and realtime maintenance actions. Secrets and clinical content are never recorded."
      />

      {clinicId ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface px-4 py-3 text-body-sm text-text">
          <span>Showing entries filtered to one clinic record.</span>
          <Button variant="secondary" size="sm" onClick={clearClinicFilter}>
            Clear clinic filter
          </Button>
        </div>
      ) : null}

      <Card>
        <CardHeader>
          <div>
            <CardTitle>Audit entries</CardTitle>
            <p className="mt-1 text-body-sm text-text-muted">
              Newest first. Metadata contains safe identifiers only, for example changed field names and status values.
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <div className="w-56">
              <label htmlFor="platform-audit-action" className="text-label font-semibold text-text-muted">
                Action
              </label>
              <NativeSelect
                id="platform-audit-action"
                className="mt-1.5"
                value={actionFilter}
                onChange={(event) => {
                  setActionFilter(event.target.value);
                  setPage(1);
                }}
              >
                <option value="">All platform actions</option>
                {PLATFORM_AUDIT_ACTIONS.map((action) => (
                  <option key={action} value={action}>
                    {platformAuditLabel(action)}
                  </option>
                ))}
              </NativeSelect>
            </div>
            {pagination ? (
              <span className="tabular pb-2 text-label text-text-muted">{pagination.total} entries</span>
            ) : null}
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {query.isPending ? (
            <div className="p-5" role="status" aria-live="polite">
              <span className="sr-only">Loading platform audit entries</span>
              <SkeletonText lines={6} />
            </div>
          ) : query.isError ? (
            <div className="p-5">
              <ErrorState
                title="Could not load the platform audit log"
                description={actionErrorMessage(query.error)}
                requestId={query.error?.requestId}
                onRetry={() => query.refetch()}
                retrying={query.isFetching}
              />
            </div>
          ) : logs.length === 0 ? (
            <div className="p-5">
              <EmptyState
                title={filtered ? 'No audit entries match these filters' : 'No platform audit entries yet'}
                description={
                  filtered
                    ? 'Adjust the action or clinic filter to see other entries.'
                    : 'Clinic creation, onboarding updates, invitations, suspensions, reactivations, and realtime drains will appear here as they happen.'
                }
                action={
                  filtered ? (
                    <Button variant="secondary" size="sm" onClick={clearAllFilters}>
                      Clear filters
                    </Button>
                  ) : null
                }
              />
            </div>
          ) : (
            <>
              <div className="hidden md:block">
                <Table caption="Platform audit log">
                  <TableHead>
                    <TableRow>
                      <TableHeaderCell>Time</TableHeaderCell>
                      <TableHeaderCell>Action</TableHeaderCell>
                      <TableHeaderCell>Clinic</TableHeaderCell>
                      <TableHeaderCell>Actor</TableHeaderCell>
                      <TableHeaderCell>Entity</TableHeaderCell>
                      <TableHeaderCell>Details</TableHeaderCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {logs.map((log) => (
                      <TableRow key={log.id}>
                        <TableCell className="tabular whitespace-nowrap">
                          {formatClinicDateTime(new Date(log.createdAt), log.clinic?.timezone || 'Asia/Kathmandu')}
                        </TableCell>
                        <TableCell className="font-semibold text-text">{platformAuditLabel(log.action)}</TableCell>
                        <TableCell>
                          {log.clinic ? (
                            <span title={log.clinicId}>{log.clinic.displayName}</span>
                          ) : (
                            <span className="text-text-muted">Platform</span>
                          )}
                        </TableCell>
                        <TableCell>
                          {log.actor ? (
                            <span title={log.actor.email}>{log.actor.name}</span>
                          ) : log.actorUserId ? (
                            <span className="tabular" title={log.actorUserId}>
                              {log.actorUserId.slice(0, 8)}…
                            </span>
                          ) : (
                            'System'
                          )}
                        </TableCell>
                        <TableCell>
                          {log.entityType}
                          {log.entityId ? (
                            <span className="tabular block text-label text-text-muted" title={log.entityId}>
                              {log.entityId.slice(0, 8)}…
                            </span>
                          ) : null}
                        </TableCell>
                        <TableCell>
                          {log.metadata ? (
                            <code className="block max-w-64 break-words text-label text-text-muted">
                              {JSON.stringify(log.metadata)}
                            </code>
                          ) : (
                            'None'
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <ul className="divide-y divide-border md:hidden">
                {logs.map((log) => (
                  <li key={log.id} className="flex flex-col gap-1.5 px-4 py-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <p className="font-semibold text-text">{platformAuditLabel(log.action)}</p>
                      <span className="tabular shrink-0 text-label text-text-muted">
                        <time dateTime={log.createdAt}>
                          {formatClinicDateTime(new Date(log.createdAt), log.clinic?.timezone || 'Asia/Kathmandu')}
                        </time>
                      </span>
                    </div>
                    <p className="text-body-sm text-text-muted">
                      {log.clinic?.displayName || 'Platform'} ·{' '}
                      {log.actor ? log.actor.name : log.actorUserId ? `User ${log.actorUserId.slice(0, 8)}…` : 'System'} ·{' '}
                      {log.entityType}
                    </p>
                    {log.metadata ? (
                      <code className="break-words text-label text-text-muted">{JSON.stringify(log.metadata)}</code>
                    ) : null}
                  </li>
                ))}
              </ul>
              {pagination && pagination.totalPages > 1 ? (
                <div className="border-t border-border px-5 py-4">
                  <Pagination
                    page={pagination.page}
                    totalPages={pagination.totalPages}
                    onPageChange={setPage}
                    label="Platform audit pages"
                  />
                </div>
              ) : null}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
