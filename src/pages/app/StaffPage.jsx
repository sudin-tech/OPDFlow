// unmistakable-disable-file UNM-29: Field renders the Label htmlFor and clones id onto each child input.
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { UserPlus } from 'lucide-react';
import { useSearchParams } from 'react-router';
import { Button } from '../../components/ui/Button.jsx';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/Dialog.jsx';
import { EmptyState } from '../../components/ui/EmptyState.jsx';
import { Field } from '../../components/ui/Field.jsx';
import { Input } from '../../components/ui/Input.jsx';
import { NativeSelect } from '../../components/ui/NativeSelect.jsx';
import { PageHeader } from '../../components/ui/PageHeader.jsx';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../components/ui/Tabs.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import { useMe } from '../../features/auth/use-me.js';
import { StaffDirectory } from '../../features/staff/StaffDirectory.jsx';
import { StaffInvitations } from '../../features/staff/StaffInvitations.jsx';
import { createStaffInvitation } from '../../features/staff/staff-api.js';
import { actionErrorMessage, toFieldErrors } from '../../lib/form-errors.js';
import { roleLabel } from '../../lib/format.js';
import { useDocumentTitle } from '../../lib/use-document-title.js';

const TABS = ['team', 'invitations'];
const ROLE_OPTIONS = ['DOCTOR', 'NURSE', 'RECEPTIONIST', 'LAB_TECHNICIAN', 'CLINIC_ADMIN'];
const EMPTY_INVITE = { email: '', role: 'DOCTOR', title: '', displayName: '' };

export function StaffPage() {
  useDocumentTitle('Staff');
  const { data } = useMe();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab');
  const [tab, setTab] = useState(TABS.includes(requestedTab) ? requestedTab : 'team');
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteForm, setInviteForm] = useState(EMPTY_INVITE);
  const [inviteErrors, setInviteErrors] = useState({});
  const [inviteError, setInviteError] = useState(null);
  const activeClinic = data?.activeClinic || null;
  const clinicId = activeClinic?.id;

  function handleTabChange(next) {
    setTab(next);
    setSearchParams(next === 'team' ? {} : { tab: next }, { replace: true });
  }

  const inviteMutation = useMutation({
    mutationFn: (body) => createStaffInvitation(body),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ['staff-invitations', clinicId] });
      queryClient.invalidateQueries({ queryKey: ['clinic', clinicId, 'audit'] });
      setInviteOpen(false);
      setInviteForm(EMPTY_INVITE);
      setInviteErrors({});
      setInviteError(null);
      handleTabChange('invitations');
      const queued = Boolean(result?.emailQueued);
      toast({
        title: 'Invitation created',
        description: queued
          ? 'The invitation link was written to the development email outbox with a 7-day expiry.'
          : 'The invitation was saved, but the email could not be queued. Check the outbox settings before resending.',
        tone: queued ? 'success' : 'warning',
      });
    },
    onError: (error) => {
      setInviteErrors(toFieldErrors(error));
      setInviteError(actionErrorMessage(error, 'The invitation could not be created.'));
    },
  });

  function openInvite() {
    setInviteErrors({});
    setInviteError(null);
    setInviteOpen(true);
  }

  function handleInviteSubmit(event) {
    event.preventDefault();
    setInviteErrors({});
    setInviteError(null);
    const payload = {
      email: inviteForm.email.trim(),
      role: inviteForm.role,
    };
    if (inviteForm.title.trim()) payload.title = inviteForm.title.trim();
    if (inviteForm.displayName.trim()) payload.displayName = inviteForm.displayName.trim();
    inviteMutation.mutate(payload);
  }

  if (!activeClinic || activeClinic.role !== 'CLINIC_ADMIN') {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Staff" context="Clinic administrator access is required." />
        <EmptyState
          title="Staff management is limited to clinic admins"
          description="Only a clinic administrator for the active clinic can invite staff, change roles, suspend accounts, or revoke memberships."
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Staff"
        context={`${activeClinic.displayName} · invite staff and manage clinic memberships`}
        actions={
          <Button onClick={openInvite}>
            <UserPlus aria-hidden="true" className="size-4" />
            Invite staff
          </Button>
        }
      />

      <Tabs value={tab} onValueChange={handleTabChange}>
        <TabsList aria-label="Staff sections">
          <TabsTrigger value="team">Team members</TabsTrigger>
          <TabsTrigger value="invitations">Invitations</TabsTrigger>
        </TabsList>
        <TabsContent value="team">
          <StaffDirectory clinicId={activeClinic.id} currentUserId={data.user.id} />
        </TabsContent>
        <TabsContent value="invitations">
          <StaffInvitations clinicId={activeClinic.id} timeZone={activeClinic.timezone} />
        </TabsContent>
      </Tabs>

      <Dialog
        open={inviteOpen}
        onOpenChange={(open) => {
          setInviteOpen(open);
          if (!open && !inviteMutation.isPending) setInviteError(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Invite staff</DialogTitle>
            <DialogDescription>
              Create a single-use invitation for {activeClinic.displayName}. The link expires after 7 days.
            </DialogDescription>
          </DialogHeader>
          {inviteError ? (
            <div
              role="alert"
              className="mt-4 rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong"
            >
              {inviteError}
            </div>
          ) : null}
          <form className="mt-4 flex flex-col gap-4" onSubmit={handleInviteSubmit} noValidate>
            <Field id="invite-email" label="Work email" required error={inviteErrors.email}>
              <Input
                type="email"
                value={inviteForm.email}
                onChange={(event) => setInviteForm((current) => ({ ...current, email: event.target.value }))}
                disabled={inviteMutation.isPending}
                autoComplete="off"
                placeholder="doctor@clinic.org.np"
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="invite-role" label="Role" required error={inviteErrors.role}>
                <NativeSelect
                  value={inviteForm.role}
                  onChange={(event) => setInviteForm((current) => ({ ...current, role: event.target.value }))}
                  disabled={inviteMutation.isPending}
                >
                  {ROLE_OPTIONS.map((role) => (
                    <option key={role} value={role}>
                      {roleLabel(role)}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field id="invite-title" label="Title" error={inviteErrors.title}>
                <Input
                  value={inviteForm.title}
                  onChange={(event) => setInviteForm((current) => ({ ...current, title: event.target.value }))}
                  disabled={inviteMutation.isPending}
                  placeholder="e.g. Paediatrician"
                  maxLength={80}
                />
              </Field>
            </div>
            <Field
              id="invite-display-name"
              label="Name"
              error={inviteErrors.displayName}
              helper="Used on the invitation and as the membership display name if the person has no account yet."
            >
              <Input
                value={inviteForm.displayName}
                onChange={(event) =>
                  setInviteForm((current) => ({ ...current, displayName: event.target.value }))
                }
                disabled={inviteMutation.isPending}
                placeholder="Full name"
                maxLength={120}
              />
            </Field>
            <p className="text-body-sm text-text-muted">
              Invitations are recorded in the clinic audit log. In this version the invitation email is written to the
              development outbox rather than delivered to a real mailbox.
            </p>
            <DialogFooter>
              <Button
                variant="secondary"
                onClick={() => setInviteOpen(false)}
                disabled={inviteMutation.isPending}
              >
                Cancel
              </Button>
              <Button type="submit" loading={inviteMutation.isPending}>
                {inviteMutation.isPending ? 'Creating invitation…' : 'Create invitation'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
