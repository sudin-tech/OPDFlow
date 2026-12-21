import { Badge } from '../ui/Badge.jsx';
import { clinicStatusLabel, roleLabel } from '../../lib/format.js';

const STATUS_TONES = {
  ACTIVE: 'success',
  ONBOARDING: 'warning',
  SUSPENDED: 'danger',
};

/**
 * Phase 2 clinic context panel. It shows the active clinic resolved by the
 * server and never renders a switching control until the server supports
 * persisting an active-clinic change (Phase 4).
 */
export function ClinicSwitcher({ activeClinic, memberships = [] }) {
  if (!activeClinic) return null;
  const status = activeClinic.status;
  return (
    <div className="rounded-lg border border-border bg-surface-muted px-3 py-2.5" aria-label="Active clinic">
      <p className="text-label font-semibold text-text-muted">Active clinic</p>
      <p className="mt-0.5 break-words text-body-sm font-semibold text-text" title={activeClinic.displayName}>
        {activeClinic.displayName}
      </p>
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        <span className="text-label text-text-muted">{roleLabel(activeClinic.role)}</span>
        {status && status !== 'ACTIVE' ? (
          <Badge tone={STATUS_TONES[status] || 'neutral'}>{clinicStatusLabel(status)}</Badge>
        ) : null}
      </div>
      {memberships.length > 1 ? (
        <p className="mt-2 text-label text-text-muted">
          You belong to {memberships.length} clinics. Clinic switching is not available in this version.
        </p>
      ) : null}
    </div>
  );
}
