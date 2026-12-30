// unmistakable-disable-file UNM-29: Field renders the Label htmlFor and clones id onto each child input.
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Link2, Trash2 } from 'lucide-react';
import { Badge } from '../../components/ui/Badge.jsx';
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
import { SkeletonText } from '../../components/ui/Skeleton.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import { actionErrorMessage, toFieldErrors } from '../../lib/form-errors.js';
import { formatClinicDateTime } from '../../lib/format.js';
import {
  createDocumentShare,
  fetchDocumentShares,
  revokeDocumentShare,
} from './documents-api.js';
import {
  shareAccessSummary,
  shareState,
  shareStateLabel,
  shareStateTone,
} from './documents-utils.js';

function parseShareForm(form) {
  const errors = {};
  const hours = Number(form.expiresInHours);
  if (!Number.isInteger(hours) || hours < 1 || hours > 168) {
    errors.expiresInHours = 'Use a whole number of hours between 1 and 168.';
  }
  let maxAccesses = null;
  if (String(form.maxAccesses).trim() !== '') {
    maxAccesses = Number(form.maxAccesses);
    if (!Number.isInteger(maxAccesses) || maxAccesses < 1 || maxAccesses > 50) {
      errors.maxAccesses = 'Use a whole number between 1 and 50, or leave blank for unlimited.';
    }
  }
  return { errors, body: { expiresInHours: hours, maxAccesses } };
}

function ShareDialogBody({ clinicId, document, timeZone, onClose }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [form, setForm] = useState({ expiresInHours: '24', maxAccesses: '' });
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [created, setCreated] = useState(null);
  const [copied, setCopied] = useState(false);

  const sharesKey = ['document-shares', clinicId, document.id];
  const sharesQuery = useQuery({
    queryKey: sharesKey,
    queryFn: () => fetchDocumentShares(document.id),
  });

  const createMutation = useMutation({
    mutationFn: (body) => createDocumentShare(document.id, body),
    onSuccess: (result) => {
      setCreated(result);
      setCopied(false);
      setFormError(null);
      setFieldErrors({});
      queryClient.invalidateQueries({ queryKey: sharesKey });
      toast({ title: 'Share link created', description: 'The link is shown once. Copy it now.', tone: 'success' });
    },
    onError: (error) => {
      setFieldErrors(toFieldErrors(error));
      setFormError(actionErrorMessage(error, 'The share link could not be created.'));
    },
  });

  const revokeMutation = useMutation({
    mutationFn: (shareId) => revokeDocumentShare(document.id, shareId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: sharesKey });
      toast({ title: 'Share link revoked', description: 'The link no longer resolves.', tone: 'success' });
    },
    onError: (error) => {
      toast({
        title: 'Share link could not be revoked',
        description: actionErrorMessage(error, 'The share link could not be revoked.'),
        tone: 'danger',
      });
    },
  });

  function handleSubmit(event) {
    event.preventDefault();
    if (createMutation.isPending) return;
    setFormError(null);
    setFieldErrors({});
    const { errors, body } = parseShareForm(form);
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      setFormError('Check the highlighted fields and try again.');
      return;
    }
    createMutation.mutate(body);
  }

  async function copyLink() {
    if (!created?.shareUrl) return;
    try {
      await navigator.clipboard.writeText(created.shareUrl);
      setCopied(true);
      toast({ title: 'Share link copied', tone: 'success' });
    } catch {
      toast({
        title: 'Could not copy automatically',
        description: 'Select the link and copy it manually.',
        tone: 'warning',
      });
    }
  }

  const shares = sharesQuery.data?.shares || [];

  return (
    <div className="mt-4 flex flex-col gap-5">
      <form className="flex flex-col gap-3" onSubmit={handleSubmit} noValidate>
        {formError ? (
          <div
            role="alert"
            className="rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong"
          >
            {formError}
          </div>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            id="share-expires-hours"
            label="Expires in (hours)"
            required
            helper="Between 1 and 168 hours."
            error={fieldErrors.expiresInHours}
          >
            <Input
              type="number"
              min={1}
              max={168}
              value={form.expiresInHours}
              onChange={(event) => setForm((current) => ({ ...current, expiresInHours: event.target.value }))}
              disabled={createMutation.isPending}
            />
          </Field>
          <Field
            id="share-max-accesses"
            label="Maximum accesses"
            helper="Optional. Leave blank for unlimited."
            error={fieldErrors.maxAccesses}
          >
            <Input
              type="number"
              min={1}
              max={50}
              value={form.maxAccesses}
              onChange={(event) => setForm((current) => ({ ...current, maxAccesses: event.target.value }))}
              placeholder="Unlimited"
              disabled={createMutation.isPending}
            />
          </Field>
        </div>
        <div className="flex justify-end">
          <Button type="submit" loading={createMutation.isPending}>
            <Link2 aria-hidden="true" className="size-4" />
            Create share link
          </Button>
        </div>
      </form>

      {created ? (
        <div className="flex flex-col gap-2 rounded-md border border-success bg-success-tint p-4">
          <p className="text-body-sm font-semibold text-text">Share link ready</p>
          <p className="text-label text-text-muted">
            Copy this link now. The token is not shown again after you close this dialog.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              readOnly
              aria-label="Share link"
              value={created.shareUrl}
              onFocus={(event) => event.target.select()}
              className="font-mono text-label"
            />
            <Button variant="secondary" onClick={copyLink} className="shrink-0">
              <Copy aria-hidden="true" className="size-4" />
              {copied ? 'Copied' : 'Copy link'}
            </Button>
          </div>
          <p className="tabular text-label text-text-muted">
            Expires {formatClinicDateTime(new Date(created.share.expiresAt), timeZone)}
            {created.share.maxAccesses === null
              ? ' | Unlimited accesses'
              : ` | ${created.share.maxAccesses} max accesses`}
          </p>
        </div>
      ) : null}

      <section aria-labelledby="share-history-heading" className="flex flex-col gap-2">
        <h3 id="share-history-heading" className="text-body-sm font-semibold text-text">
          Share history
        </h3>
        {sharesQuery.isPending ? (
          <div role="status" aria-live="polite">
            <span className="sr-only">Loading share history</span>
            <SkeletonText lines={2} />
          </div>
        ) : sharesQuery.isError ? (
          <p role="alert" className="text-body-sm text-danger-strong">
            {actionErrorMessage(sharesQuery.error, 'The share history could not be loaded.')}
          </p>
        ) : shares.length === 0 ? (
          <EmptyState
            variant="plain"
            title="No share links yet"
            description="Create a link to share this document outside the clinic. Links can expire by time or access count."
          />
        ) : (
          <ul className="divide-y divide-border rounded-md border border-border">
            {shares.map((share) => {
              const state = shareState(share);
              return (
                <li key={share.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <p className="tabular text-body-sm font-semibold text-text">
                      Created {formatClinicDateTime(new Date(share.createdAt), timeZone)}
                    </p>
                    <p className="tabular mt-0.5 text-label text-text-muted">
                      Expires {formatClinicDateTime(new Date(share.expiresAt), timeZone)} |{' '}
                      {shareAccessSummary(share)}
                    </p>
                    {share.revokedAt ? (
                      <p className="tabular mt-0.5 text-label text-text-muted">
                        Revoked {formatClinicDateTime(new Date(share.revokedAt), timeZone)}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Badge tone={shareStateTone(share)}>{shareStateLabel(share)}</Badge>
                    {state === 'active' ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => revokeMutation.mutate(share.id)}
                        loading={revokeMutation.isPending && revokeMutation.variables === share.id}
                      >
                        <Trash2 aria-hidden="true" className="size-4" />
                        Revoke
                      </Button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <DialogFooter>
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      </DialogFooter>
    </div>
  );
}

export function DocumentShareDialog({ open, onOpenChange, clinicId, document, timeZone }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Share document</DialogTitle>
          <DialogDescription>
            Create a public link that lets the recipient view and download this ready document until it expires or is
            revoked.
          </DialogDescription>
        </DialogHeader>
        {open && document ? (
          <ShareDialogBody
            clinicId={clinicId}
            document={document}
            timeZone={timeZone}
            onClose={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
