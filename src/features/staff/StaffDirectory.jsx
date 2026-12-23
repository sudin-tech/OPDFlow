// unmistakable-disable-file UNM-29: Field renders the Label htmlFor and clones id onto each child input.
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, UserMinus } from 'lucide-react';
import { Avatar } from '../../components/ui/Avatar.jsx';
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
import { Field } from '../../components/ui/Field.jsx';
import { Input } from '../../components/ui/Input.jsx';
import { NativeSelect } from '../../components/ui/NativeSelect.jsx';
import { SkeletonText } from '../../components/ui/Skeleton.jsx';
import { Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow } from '../../components/ui/Table.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import { ME_QUERY_KEY } from '../auth/use-me.js';
import { actionErrorMessage, toFieldErrors } from '../../lib/form-errors.js';
import { roleLabel } from '../../lib/format.js';
import { fetchStaff, revokeStaffMember, updateStaffMember } from './staff-api.js';

const ROLE_OPTIONS = ['CLINIC_ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST', 'LAB_TECHNICIAN'];

const STATUS_LABELS = { ACTIVE: 'Active', SUSPENDED: 'Suspended', REVOKED: 'Revoked' };
const STATUS_TONES = { ACTIVE: 'success', SUSPENDED: 'danger', REVOKED: 'neutral' };

function memberName(member) {
  return member.user?.name || member.displayName || 'Team member';
}

export function StaffDirectory({ clinicId, currentUserId }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const staffKey = ['staff', clinicId];
  const [editing, setEditing] = useState(null);
  const [editForm, setEditForm] = useState({ role: 'NURSE', title: '', status: 'ACTIVE' });
  const [editErrors, setEditErrors] = useState({});
  const [editError, setEditError] = useState(null);
  const [revoking, setRevoking] = useState(null);
  const [revokeError, setRevokeError] = useState(null);

  const query = useQuery({ queryKey: staffKey, queryFn: fetchStaff });

  function invalidateRelated() {
    queryClient.invalidateQueries({ queryKey: staffKey });
    queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
    queryClient.invalidateQueries({ queryKey: ['clinic', clinicId, 'audit'] });
  }

  const updateMutation = useMutation({
    mutationFn: ({ id, body }) => updateStaffMember(id, body),
    onSuccess: () => {
      invalidateRelated();
      toast({ title: 'Staff member updated', tone: 'success' });
      setEditing(null);
    },
    onError: (error) => {
      setEditErrors(toFieldErrors(error));
      setEditError(actionErrorMessage(error, 'The team member could not be updated.'));
      if (error?.code === 'LAST_CLINIC_ADMIN' || error?.code === 'MEMBERSHIP_REVOKED') {
        queryClient.invalidateQueries({ queryKey: staffKey });
      }
    },
  });

  const revokeMutation = useMutation({
    mutationFn: (membershipId) => revokeStaffMember(membershipId),
    onSuccess: () => {
      invalidateRelated();
      toast({ title: 'Membership revoked', tone: 'success' });
      setRevoking(null);
      setRevokeError(null);
    },
    onError: (error) => {
      setRevokeError(actionErrorMessage(error, 'The membership could not be revoked.'));
      if (error?.code === 'LAST_CLINIC_ADMIN') {
        queryClient.invalidateQueries({ queryKey: staffKey });
      }
    },
  });

  function openEdit(member) {
    setRevoking(null);
    setEditErrors({});
    setEditError(null);
    setEditForm({ role: member.role, title: member.title || '', status: member.status });
    setEditing(member);
  }

  function handleEditSubmit(event) {
    event.preventDefault();
    if (!editing) return;
    setEditErrors({});
    setEditError(null);
    const body = {};
    if (editForm.role !== editing.role) body.role = editForm.role;
    const nextTitle = editForm.title.trim();
    if (nextTitle !== (editing.title || '')) body.title = nextTitle || null;
    if (editForm.status !== editing.status) body.status = editForm.status;
    if (Object.keys(body).length === 0) {
      setEditing(null);
      return;
    }
    updateMutation.mutate({ id: editing.id, body });
  }

  if (query.isPending) {
    return (
      <div role="status" aria-live="polite" className="flex flex-col gap-4">
        <span className="sr-only">Loading staff roster</span>
        <SkeletonText lines={5} />
        <SkeletonText lines={4} />
      </div>
    );
  }

  if (query.isError) {
    return (
      <ErrorState
        title="Could not load the staff roster"
        description={actionErrorMessage(query.error)}
        requestId={query.error?.requestId}
        onRetry={() => query.refetch()}
        retrying={query.isFetching}
      />
    );
  }

  const staff = query.data?.staff || [];
  const counts = query.data?.counts || {};
  const editingIsSelf = editing && editing.userId === currentUserId;

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: 'Active', value: counts.active ?? 0 },
          { label: 'Suspended', value: counts.suspended ?? 0 },
          { label: 'Revoked', value: counts.revoked ?? 0 },
          { label: 'Clinic admins', value: counts.admins ?? 0 },
        ].map((item) => (
          <div key={item.label} className="rounded-lg border border-border bg-surface px-4 py-3">
            <p className="text-label font-semibold text-text-muted">{item.label}</p>
            <p className="tabular mt-1 text-title font-semibold text-text">{item.value}</p>
          </div>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Team members</CardTitle>
          <span className="tabular text-label text-text-muted">{counts.total ?? staff.length} total</span>
        </CardHeader>
        <CardContent className="p-0">
          {staff.length === 0 ? (
            <div className="p-5">
              <EmptyState
                title="No team members yet"
                description="Invite a clinic admin, doctor, nurse, receptionist, or lab technician. Invitations appear in the Invitations tab until accepted."
              />
            </div>
          ) : (
            <>
              <div className="hidden md:block">
                <Table caption="Clinic staff">
                  <TableHead>
                    <TableRow>
                      <TableHeaderCell>Member</TableHeaderCell>
                      <TableHeaderCell>Role</TableHeaderCell>
                      <TableHeaderCell>Title</TableHeaderCell>
                      <TableHeaderCell>Status</TableHeaderCell>
                      <TableHeaderCell>Doctor profile</TableHeaderCell>
                      <TableHeaderCell className="text-right">Actions</TableHeaderCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {staff.map((member) => (
                      <TableRow key={member.id}>
                        <TableCell>
                          <div className="flex items-center gap-3">
                            <Avatar name={memberName(member)} size="sm" />
                            <div className="min-w-0">
                              <p className="truncate font-semibold text-text">
                                {memberName(member)}
                                {member.userId === currentUserId ? ' (you)' : ''}
                              </p>
                              <p className="truncate text-label text-text-muted">
                                {member.user?.email || 'No sign-in account email'}
                              </p>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell>{roleLabel(member.role)}</TableCell>
                        <TableCell>{member.title || 'Not set'}</TableCell>
                        <TableCell>
                          <Badge tone={STATUS_TONES[member.status] || 'neutral'}>
                            {STATUS_LABELS[member.status] || member.status}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          {member.doctorProfile
                            ? member.doctorProfile.specialty || 'Not updated'
                            : member.role === 'DOCTOR'
                              ? 'Not created'
                              : 'Not set'}
                        </TableCell>
                        <TableCell>
                          {member.status === 'REVOKED' ? (
                            <span className="block text-right text-label text-text-muted">Revoked</span>
                          ) : (
                            <div className="flex justify-end gap-2">
                              <Button variant="secondary" size="sm" onClick={() => openEdit(member)}>
                                <Pencil aria-hidden="true" className="size-4" />
                                Edit
                              </Button>
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => {
                                  setEditing(null);
                                  setRevokeError(null);
                                  setRevoking(member);
                                }}
                              >
                                <UserMinus aria-hidden="true" className="size-4" />
                                Revoke
                              </Button>
                            </div>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <ul className="divide-y divide-border md:hidden">
                {staff.map((member) => (
                  <li key={member.id} className="flex flex-col gap-3 px-4 py-4">
                    <div className="flex items-start gap-3">
                      <Avatar name={memberName(member)} size="sm" />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <p className="break-words font-semibold text-text">
                            {memberName(member)}
                            {member.userId === currentUserId ? ' (you)' : ''}
                          </p>
                          <Badge tone={STATUS_TONES[member.status] || 'neutral'}>
                            {STATUS_LABELS[member.status] || member.status}
                          </Badge>
                        </div>
                        <p className="break-all text-label text-text-muted">
                          {member.user?.email || 'No sign-in account email'}
                        </p>
                        <p className="mt-1 text-body-sm text-text-muted">
                          {roleLabel(member.role)}
                          {member.title ? ` | ${member.title}` : ''}
                        </p>
                        {member.doctorProfile ? (
                          <p className="mt-1 text-body-sm text-text-muted">
                            Doctor profile: {member.doctorProfile.specialty || 'not updated'}
                          </p>
                        ) : null}
                      </div>
                    </div>
                    {member.status !== 'REVOKED' ? (
                      <div className="flex flex-wrap gap-2">
                        <Button variant="secondary" size="sm" onClick={() => openEdit(member)}>
                          <Pencil aria-hidden="true" className="size-4" />
                          Edit
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setEditing(null);
                            setRevokeError(null);
                            setRevoking(member);
                          }}
                        >
                          <UserMinus aria-hidden="true" className="size-4" />
                          Revoke
                        </Button>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            </>
          )}
        </CardContent>
      </Card>

      <Dialog open={Boolean(editing)} onOpenChange={(open) => (!open ? setEditing(null) : null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit team member</DialogTitle>
            <DialogDescription>
              {editing ? `Update role, title, or account status for ${memberName(editing)}.` : ''}
            </DialogDescription>
          </DialogHeader>
          {editError ? (
            <div
              role="alert"
              className="mt-4 rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong"
            >
              {editError}
            </div>
          ) : null}
          {editing ? (
            <form className="mt-4 flex flex-col gap-4" onSubmit={handleEditSubmit} noValidate>
              <Field id="staff-edit-role" label="Role" required error={editErrors.role}>
                <NativeSelect
                  value={editForm.role}
                  onChange={(event) => setEditForm((current) => ({ ...current, role: event.target.value }))}
                  disabled={updateMutation.isPending}
                >
                  {ROLE_OPTIONS.map((role) => (
                    <option key={role} value={role}>
                      {roleLabel(role)}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field id="staff-edit-title" label="Title" error={editErrors.title}>
                <Input
                  value={editForm.title}
                  onChange={(event) => setEditForm((current) => ({ ...current, title: event.target.value }))}
                  disabled={updateMutation.isPending}
                  placeholder="e.g. Senior consultant"
                  maxLength={80}
                />
              </Field>
              <Field
                id="staff-edit-status"
                label="Account status"
                required
                error={editErrors.status}
                helper={
                  editingIsSelf
                    ? 'Changing your own admin role or suspending yourself takes effect immediately and may remove access to this page.'
                    : 'Suspended members keep their history but lose clinic access and realtime tokens.'
                }
              >
                <NativeSelect
                  value={editForm.status}
                  onChange={(event) => setEditForm((current) => ({ ...current, status: event.target.value }))}
                  disabled={updateMutation.isPending}
                >
                  <option value="ACTIVE">Active</option>
                  <option value="SUSPENDED">Suspended</option>
                </NativeSelect>
              </Field>
              <DialogFooter>
                <Button variant="secondary" onClick={() => setEditing(null)} disabled={updateMutation.isPending}>
                  Cancel
                </Button>
                <Button type="submit" loading={updateMutation.isPending}>
                  {updateMutation.isPending ? 'Saving…' : 'Save changes'}
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(revoking)} onOpenChange={(open) => (!open ? setRevoking(null) : null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Revoke membership</DialogTitle>
            <DialogDescription>
              {revoking
                ? `Revoke ${memberName(revoking)}'s access to this clinic? They will lose API access and realtime sessions immediately. Their historical audit entries remain, and you can invite them again later.`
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
              {revokeMutation.isPending ? 'Revoking…' : 'Revoke membership'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
