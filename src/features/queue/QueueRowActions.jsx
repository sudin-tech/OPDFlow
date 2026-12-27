import {
  ArrowUpDown,
  CheckCheck,
  ChevronDown,
  Megaphone,
  Play,
  RotateCcw,
  SkipForward,
  Stethoscope,
  X,
} from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../components/ui/DropdownMenu.jsx';
import { queueRowCapabilities } from './queue-labels.js';

const PRIMARY_META = {
  call: { action: 'call', label: 'Call', Icon: Megaphone },
  start: { action: 'start', label: 'Start consultation', Icon: Play },
  complete: { action: 'complete', label: 'Complete', Icon: CheckCheck },
};

function primaryFor(capabilities) {
  if (capabilities.call) return PRIMARY_META.call;
  if (capabilities.start) return PRIMARY_META.start;
  if (capabilities.complete) return PRIMARY_META.complete;
  return null;
}

/**
 * Inline primary transition plus a clearly labelled actions menu for the
 * remaining queue operations. The API re-checks every role and status rule.
 */
export function QueueRowActions({
  entry,
  role,
  ownDoctorId,
  canManage,
  busy = false,
  pendingAction = null,
  onPrimary,
  onOpenDialog,
}) {
  const capabilities = queueRowCapabilities(entry, { role, ownDoctorId, canManage });
  const primary = primaryFor(capabilities);
  const secondary = [
    capabilities.priority ? { key: 'priority', label: 'Change priority', Icon: ArrowUpDown } : null,
    capabilities.allocate ? { key: 'allocate', label: 'Assign doctor', Icon: Stethoscope } : null,
    capabilities.skip ? { key: 'skip', label: 'Skip patient', Icon: SkipForward } : null,
    capabilities.reenter ? { key: 'reenter', label: 'Re-enter queue', Icon: RotateCcw } : null,
  ].filter(Boolean);
  const canCancel = capabilities.cancel;
  const patientName = entry.patient?.fullName || 'this patient';

  if (!primary && secondary.length === 0 && !canCancel) {
    return null;
  }

  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {primary ? (
        <Button
          size="sm"
          variant="primary"
          disabled={busy}
          loading={busy && pendingAction === primary.action}
          aria-label={`${primary.label} for ${patientName}, token ${entry.tokenNumber}`}
          onClick={() => onPrimary(primary.action, entry)}
        >
          {busy && pendingAction === primary.action ? null : (
            <primary.Icon aria-hidden="true" className="size-4" />
          )}
          {primary.label}
        </Button>
      ) : null}

      {secondary.length > 0 || canCancel ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              aria-label={`More actions for ${patientName}, token ${entry.tokenNumber}`}
            >
              Actions
              <ChevronDown aria-hidden="true" className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {secondary.map((item) => (
              <DropdownMenuItem
                key={item.key}
                disabled={busy}
                onSelect={() => onOpenDialog(item.key, entry)}
              >
                <item.Icon aria-hidden="true" className="size-4 text-text-muted" />
                {item.label}
              </DropdownMenuItem>
            ))}
            {canCancel ? (
              <>
                {secondary.length > 0 ? <DropdownMenuSeparator /> : null}
                <DropdownMenuItem
                  disabled={busy}
                  className="text-danger-strong"
                  onSelect={() => onOpenDialog('cancel', entry)}
                >
                  <X aria-hidden="true" className="size-4" />
                  Cancel entry
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  );
}
