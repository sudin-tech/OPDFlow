import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card.jsx';
import { EmptyState } from '../../components/ui/EmptyState.jsx';
import { ErrorState } from '../../components/ui/ErrorState.jsx';
import { Pagination } from '../../components/ui/Pagination.jsx';
import { SkeletonText } from '../../components/ui/Skeleton.jsx';
import { Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow } from '../../components/ui/Table.jsx';
import { actionErrorMessage } from '../../lib/form-errors.js';
import { formatClinicDateTime } from '../../lib/format.js';
import { fetchClinicAudit } from './clinic-api.js';

export function SettingsAudit({ clinicId, timeZone = 'Asia/Kathmandu' }) {
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ['clinic', clinicId, 'audit', page],
    queryFn: () => fetchClinicAudit({ page, limit: 25 }),
    placeholderData: (previous) => previous,
  });

  const logs = query.data?.logs || [];
  const pagination = query.data?.pagination;

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Clinic audit log</CardTitle>
          <p className="mt-1 text-body-sm text-text-muted">
            Recorded changes across the clinic: settings, staff, invitations, appointments, queue, lab, documents,
            and doctor availability. Secrets and clinical content are never stored here.
          </p>
        </div>
        {pagination ? (
          <span className="tabular text-label text-text-muted">{pagination.total} entries</span>
        ) : null}
      </CardHeader>
      <CardContent className="p-0">
        {query.isPending ? (
          <div className="p-5" role="status" aria-live="polite">
            <span className="sr-only">Loading audit log</span>
            <SkeletonText lines={5} />
          </div>
        ) : query.isError ? (
          <div className="p-5">
            <ErrorState
              title="Could not load the audit log"
              description={actionErrorMessage(query.error)}
              requestId={query.error?.requestId}
              onRetry={() => query.refetch()}
              retrying={query.isFetching}
            />
          </div>
        ) : logs.length === 0 ? (
          <div className="p-5">
            <EmptyState
              title="No audit entries yet"
              description="Changes to clinic settings, staff, and invitations will appear here with the actor and time."
            />
          </div>
        ) : (
          <>
            <div className="hidden md:block">
              <Table caption="Clinic audit log">
                <TableHead>
                  <TableRow>
                    <TableHeaderCell>Time</TableHeaderCell>
                    <TableHeaderCell>Action</TableHeaderCell>
                    <TableHeaderCell>Actor</TableHeaderCell>
                    <TableHeaderCell>Entity</TableHeaderCell>
                    <TableHeaderCell>Details</TableHeaderCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {logs.map((log) => (
                    <TableRow key={log.id}>
                      <TableCell className="tabular whitespace-nowrap">
                        {formatClinicDateTime(new Date(log.createdAt), timeZone)}
                      </TableCell>
                      <TableCell className="font-semibold text-text">{log.action}</TableCell>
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
                        <span className="text-text">{log.entityType}</span>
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
                  <div className="flex items-start justify-between gap-3">
                    <p className="font-semibold text-text">{log.action}</p>
                    <span className="tabular shrink-0 text-label text-text-muted">
                      <time dateTime={log.createdAt}>
                        {formatClinicDateTime(new Date(log.createdAt), timeZone)}
                      </time>
                    </span>
                  </div>
                  <p className="text-body-sm text-text-muted">
                    {log.actor ? log.actor.name : log.actorUserId ? `User ${log.actorUserId.slice(0, 8)}…` : 'System'}
                    {' · '}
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
                  label="Clinic audit pages"
                />
              </div>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}
