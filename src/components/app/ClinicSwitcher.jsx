import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronDown } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../ui/DropdownMenu.jsx';
import { Badge } from '../ui/Badge.jsx';
import { Spinner } from '../ui/Spinner.jsx';
import { useToast } from '../ui/Toast.jsx';
import { ME_QUERY_KEY } from '../../features/auth/use-me.js';
import { setActiveClinic } from '../../features/auth/auth-api.js';
import { clinicStatusLabel, roleLabel } from '../../lib/format.js';
import { resetRealtimeIdentity } from '../../lib/supabase.js';

const STATUS_TONES = {
  ACTIVE: 'success',
  ONBOARDING: 'warning',
  SUSPENDED: 'danger',
};

function membershipAvailability(membership) {
  if (membership.status !== 'ACTIVE') {
    return { available: false, reason: membership.status === 'SUSPENDED' ? 'Membership suspended' : 'Membership revoked' };
  }
  if (membership.clinicStatus !== 'ACTIVE') {
    return {
      available: false,
      reason:
        membership.clinicStatus === 'SUSPENDED'
          ? 'Clinic suspended'
          : `Clinic ${clinicStatusLabel(membership.clinicStatus).toLowerCase()}`,
    };
  }
  return { available: true, reason: null };
}

/**
 * Sidebar clinic switcher. Lists only the user's memberships, shows role and
 * status, and persists a new active clinic through the server before updating
 * the cached /api/me context. Non-active memberships stay visible but disabled
 * with the reason shown.
 */
export function ClinicSwitcher({ activeClinic, memberships = [], onSwitched }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [error, setError] = useState(null);

  const switchMutation = useMutation({
    mutationFn: ({ clinicId }) => setActiveClinic(clinicId),
    onSuccess: (nextMe) => {
      setError(null);
      // Drop every clinic-scoped query and tear down the Realtime client so no
      // channel, token, or cached response from the previous clinic remains.
      queryClient.removeQueries({
        predicate: (query) => query.queryKey[0] !== 'me',
      });
      resetRealtimeIdentity();
      queryClient.setQueryData(ME_QUERY_KEY, nextMe);
      toast({
        title: 'Active clinic changed',
        description: `You are now working in ${nextMe.activeClinic?.displayName || 'the selected clinic'}.`,
        tone: 'success',
      });
      if (onSwitched) onSwitched();
    },
    onError: (switchError) => {
      const message = switchError?.message || 'OPDFlow could not switch the active clinic. Try again.';
      setError(message);
      toast({ title: 'Clinic switch failed', description: message, tone: 'danger' });
    },
  });

  if (!activeClinic) return null;

  const canSwitch = memberships.length > 1;
  const status = activeClinic.status;
  const switcherLabel = `Active clinic: ${activeClinic.displayName}. ${canSwitch ? 'Change clinic' : 'Clinic context'}`;

  const panelContent = (
    <>
      <span className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 truncate text-body-sm font-semibold text-text" title={activeClinic.displayName}>
          {activeClinic.displayName}
        </span>
        {canSwitch ? (
          switchMutation.isPending ? (
            <Spinner size="sm" />
          ) : (
            <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-text-muted" />
          )
        ) : null}
      </span>
      <span className="mt-1 flex flex-wrap items-center gap-2">
        <span className="text-label text-text-muted">{roleLabel(activeClinic.role)}</span>
        {status && status !== 'ACTIVE' ? (
          <Badge tone={STATUS_TONES[status] || 'neutral'}>{clinicStatusLabel(status)}</Badge>
        ) : null}
      </span>
    </>
  );

  return (
    <div
      className="rounded-lg border border-border bg-surface-muted px-3 py-2.5"
      aria-label="Active clinic"
    >
      <p className="text-label font-semibold text-text-muted">Active clinic</p>

      {canSwitch ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={switcherLabel}
              aria-busy={switchMutation.isPending || undefined}
              disabled={switchMutation.isPending}
              className="-mx-1.5 mt-1 flex min-h-11 w-[calc(100%+0.75rem)] flex-col justify-center rounded-md px-1.5 py-1 text-left hover:bg-surface active:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 disabled:cursor-wait"
            >
              {panelContent}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-[min(300px,calc(100vw-32px))]">
            <DropdownMenuLabel>Switch clinic</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {memberships.map((membership) => {
              const isCurrent = membership.clinicId === activeClinic.id;
              const { available, reason } = membershipAvailability(membership);
              return (
                <DropdownMenuItem
                  key={membership.id}
                  disabled={!available || switchMutation.isPending || isCurrent}
                  onSelect={() => {
                    if (isCurrent || !available) return;
                    switchMutation.mutate({ clinicId: membership.clinicId });
                  }}
                  className="flex-col items-start gap-0.5 py-2"
                >
                  <span className="flex w-full items-center justify-between gap-2">
                    <span className="min-w-0 truncate font-semibold text-text">
                      {membership.clinicDisplayName || membership.clinicName}
                    </span>
                    {isCurrent ? <Check aria-hidden="true" className="size-4 shrink-0 text-brand-700" /> : null}
                  </span>
                  <span className="flex flex-wrap items-center gap-2 text-label font-normal text-text-muted">
                    <span>{roleLabel(membership.role)}</span>
                    {isCurrent ? <span>Current clinic</span> : null}
                    {reason ? (
                      <Badge tone={membership.status !== 'ACTIVE' ? 'danger' : STATUS_TONES[membership.clinicStatus] || 'neutral'}>
                        {reason}
                      </Badge>
                    ) : null}
                  </span>
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <button
          type="button"
          aria-label={switcherLabel}
          disabled
          className="-mx-1.5 mt-1 flex min-h-11 w-[calc(100%+0.75rem)] cursor-default flex-col justify-center rounded-md px-1.5 py-1 text-left active:bg-transparent disabled:opacity-100"
        >
          {panelContent}
        </button>
      )}

      {switchMutation.isPending ? (
        <p role="status" className="mt-1.5 flex items-center gap-1.5 text-label text-text-muted">
          <Spinner size="sm" />
          Switching clinic…
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-1.5 text-label font-medium text-danger-strong">
          {error}
        </p>
      ) : null}
      {memberships.length > 1 && !switchMutation.isPending ? (
        <p className="mt-2 text-label text-text-muted">You belong to {memberships.length} clinics.</p>
      ) : null}
    </div>
  );
}
