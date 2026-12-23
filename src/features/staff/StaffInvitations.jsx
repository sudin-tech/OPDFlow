import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw, Send, UserX } from 'lucide-react';
import { Badge } from '../../components/ui/Badge.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card.jsx';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/Dialog.jsx';
import { EmptyState } from '../../components/ui/EmptyState.jsx';
import { ErrorState } from '../../components/ui/ErrorState.jsx';
import { NativeSelect } from '../../components/ui/NativeSelect.jsx';
import { SkeletonText } from '../../components/ui/Skeleton.jsx';
import { Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow } from '../../components/ui/Table.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import { actionErrorMessage } from '../../lib/form-errors.js';
import { formatClinicDate, roleLabel } from '../../lib/format.js';
import { fetchStaffInvitations, resendStaffInvitation, revokeStaffInvitation } from './staff-api.js';

const STATUS_LABELS = {
  PENDING: 'Pending',
  ACCEPTED: 'Accepted',
  REVOKED: 'Revoked',
  EXPIRED: 'Expired',
};
const STATUS_TONES = {
  PENDING: 'warning',
  ACCEPTED: 'success',
  REVOKED: 'neutral',
  EXPIRED: 'danger',
};

const FILTERS = [
  { value: 'ALL', label: 'All invitations' },
  { value: 'PENDING', label: 'Pending' },
  { value: 'ACCEPTED', label: 'Accepted' },
  { value: 'REVOKED', label: 'Revoked' },
  { value: 'EXPIRED', label: 'Expired' },
];

export function StaffInvitations({ clinicId, timeZone = 'Asia/Kathmandu' }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [revoking, setRevoking] = useState(null);
  const [revokeError, setRevokeError] = useState(null);

  const invitationsKey = ['staff-invitations', clinicId, statusFilter];
  const query = useQuery({
    queryKey: invitationsKey,
    queryFn: () => fetchStaffInvitations({ status: statusFilter }),
    placeholderData: (previous) => previous,
  });

  function invalidateRelated() {
    queryClient.invalidateQueries({ queryKey: ['staff-invitations', clinicId] });
    queryClient.invalidateQueries({ queryKey: ['clinic', clinicId, 'audit'] });
  }

  const resendMutation = useMutation({
    mutationFn: (id) => resendStaffInvitation(id),
    onSuccess: (result) => {
      invalidateRelated();
      toast({
        title: 'Invitation resent',
        description: result?.emailQueued
          ? 'A fresh link with a new 7-day expiry was written to the development email outbox.'
          : 'A fresh link with a new 7-day expiry was created, but the email could not be queued. Check the outbox settings.',
        tone: result?.emailQueued ? 'success' : 'warning',
      });
    },
    onError: (error) => {
      invalidateRelated();
      toast({
        title: 'Invitation could not be resent',
        description: actionErrorMessage(error, 'The invitation could not be resent.'),
        tone: 'danger',
      });
    },
  });

  const revokeMutation = useMutation({
    mutationFn: (id) => revokeStaffInvitation(id),
    onSuccess: () => {
      invalidateRelated();
      toast({ title: 'Invitation revoked', tone: 'success' });
      setRevoking(null);
      setRevokeError(null);
    },
    onError: (error) => {
      setRevokeError(actionErrorMessage(error, 'The invitation could not be revoked.'));
      invalidateRelated();
    },
  });

  const invitations = query.data?.invitations || [];
  const counts = query.data?.counts || {};

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-lg border border-info bg-info-tint px-4 py-3 text-body-sm text-text">
        Invitation links are written to the local development email outbox in this version. There is no production
        email delivery yet, so copy the link from the outbox when testing.
      </div>

      <Card>
        <CardHeader>
          <div>
            <CardTitle>Invitations</CardTitle>
            <p className="mt-1 text-body-sm text-text-muted">
              Pending {counts.pending ?? 0}, accepted {counts.accepted ?? 0}, revoked {counts.revoked ?? 0}, expired{' '}
              {counts.expired ?? 0}
            </p>
          </div>
          <div className="w-full sm:w-52">
            <label htmlFor="invitation-status-filter" className="sr-only">
              Filter invitations by status
            </label>
            <NativeSelect
              id="invitation-status-filter"
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
            >
              {FILTERS.map((filter) => (
                <option key={filter.value} value={filter.value}>
                  {filter.label}
                </option>
              ))}
            </NativeSelect>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {query.isPending ? (
            <div className="p-5" role="status" aria-live="polite">
              <span className="sr-only">Loading invitations</span>
              <SkeletonText lines={4} />
            </div>
          ) : query.isError ? (
            <div className="p-5">
              <ErrorState
                title="Could not load invitations"
                description={actionErrorMessage(query.error)}
                requestId={query.error?.requestId}
                onRetry={() => query.refetch()}
                retrying={query.isFetching}
              />
            </div>
          ) : invitations.length === 0 ? (
            <div className="p-5">
              <EmptyState
                title={statusFilter === 'ALL' ? 'No invitations yet' : `No ${STATUS_LABELS[statusFilter].toLowerCase()} invitations`}
                description={
                  statusFilter === 'ALL'
                    ? 'Use "Invite staff" to create the first invitation. It will appear here with its expiry and status.'
                    : 'Try a different status filter to see other invitations.'
                }
              />
            </div>
          ) : (
            <>
              <div className="hidden md:block">
                <Table caption="Clinic invitations">
                  <TableHead>
                    <TableRow>
                      <TableHeaderCell>Email</TableHeaderCell>
                      <TableHeaderCell>Role</TableHeaderCell>
                      <TableHeaderCell>Status</TableHeaderCell>
                      <TableHeaderCell>Created</TableHeaderCell>
                      <TableHeaderCell>Expires</TableHeaderCell>
                      <TableHeaderCell className="text-right">Actions</TableHeaderCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {invitations.map((invitation) => {
                      const canResend = invitation.status === 'PENDING' || invitation.status === 'EXPIRED';
                      const canRevoke = invitation.status === 'PENDING' || invitation.status === 'EXPIRED';
                      return (
                        <TableRow key={invitation.id}>
                          <TableCell className="break-all font-semibold text-text">{invitation.email}</TableCell>
                          <TableCell>
                            {roleLabel(invitation.role)}
                            {invitation.title ? (
                              <span className="block text-label text-text-muted">{invitation.title}</span>
                            ) : null}
                          </TableCell>
                          <TableCell>
                            <Badge tone={STATUS_TONES[invitation.status] || 'neutral'}>
                              {STATUS_LABELS[invitation.status] || invitation.status}
                            </Badge>
                          </TableCell>
                          <TableCell className="tabular whitespace-nowrap">
                            {formatClinicDate(new Date(invitation.createdAt), timeZone)}
                          </TableCell>
                          <TableCell className="tabular whitespace-nowrap">
                            {formatClinicDate(new Date(invitation.expiresAt), timeZone)}
                          </TableCell>
                          <TableCell>
                            <div className="flex justify-end gap-2">
                              {canResend ? (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  loading={resendMutation.isPending && resendMutation.variables === invitation.id}
                                  disabled={resendMutation.isPending || revokeMutation.isPending}
                                  onClick={() => resendMutation.mutate(invitation.id)}
                                >
                                  <RefreshCw aria-hidden="true" className="size-4" />
                                  Resend
                                </Button>
                              ) : null}
                              {canRevoke ? (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  disabled={resendMutation.isPending || revokeMutation.isPending}
                                  onClick={() => {
                                    setRevokeError(null);
                                    setRevoking(invitation);
                                  }}
                                >
                                  <UserX aria-hidden="true" className="size-4" />
                                  Revoke
                                </Button>
                              ) : (
                                <span className="text-label text-text-muted">No actions</span>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
              <ul className="divide-y divide-border md:hidden">
                {invitations.map((invitation) => {
                  const canResend = invitation.status === 'PENDING' || invitation.status === 'EXPIRED';
                  const canRevoke = invitation.status === 'PENDING' || invitation.status === 'EXPIRED';
                  return (
                    <li key={invitation.id} className="flex flex-col gap-2 px-4 py-4">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <p className="break-all font-semibold text-text">{invitation.email}</p>
                        <Badge tone={STATUS_TONES[invitation.status] || 'neutral'}>
                          {STATUS_LABELS[invitation.status] || invitation.status}
                        </Badge>
                      </div>
                      <p className="text-body-sm text-text-muted">
                        {roleLabel(invitation.role)}
                        {invitation.title ? ` | ${invitation.title}` : ''}
                      </p>
                      <p className="tabular text-label text-text-muted">
                        Created {formatClinicDate(new Date(invitation.createdAt), timeZone)} · Expires{' '}
                        {formatClinicDate(new Date(invitation.expiresAt), timeZone)}
                      </p>
                      {canResend || canRevoke ? (
                        <div className="mt-1 flex flex-wrap gap-2">
                          {canResend ? (
                            <Button
                              variant="secondary"
                              size="sm"
                              loading={resendMutation.isPending && resendMutation.variables === invitation.id}
                              disabled={resendMutation.isPending || revokeMutation.isPending}
                              onClick={() => resendMutation.mutate(invitation.id)}
                            >
                              <Send aria-hidden="true" className="size-4" />
                              Resend
                            </Button>
                          ) : null}
                          {canRevoke ? (
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={resendMutation.isPending || revokeMutation.isPending}
                              onClick={() => {
                                setRevokeError(null);
                                setRevoking(invitation);
                              }}
                            >
                              <UserX aria-hidden="true" className="size-4" />
                              Revoke
                            </Button>
                          ) : null}
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </CardContent>
      </Card>

      <Dialog open={Boolean(revoking)} onOpenChange={(open) => (!open ? setRevoking(null) : null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Revoke invitation</DialogTitle>
            <DialogDescription>
              {revoking
                ? `Revoke the invitation for ${revoking.email}? The link will stop working immediately. You can invite them again with a new invitation.`
                : ''}
            </DialogDescription>
          </DialogHeader>
          {revokeError ? (
            <div
              role="alert"
              className="mt-4 rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong"
            >
              {revokeError}
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="secondary" onClick={() => setRevoking(null)} disabled={revokeMutation.isPending}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={revokeMutation.isPending}
              onClick={() => revoking && revokeMutation.mutate(revoking.id)}
            >
              {revokeMutation.isPending ? 'Revoking…' : 'Revoke invitation'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
