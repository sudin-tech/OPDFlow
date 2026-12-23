import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, RefreshCw } from 'lucide-react';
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
import { ErrorState } from '../../components/ui/ErrorState.jsx';
import { PageHeader } from '../../components/ui/PageHeader.jsx';
import { Skeleton } from '../../components/ui/Skeleton.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import { drainPlatformRealtime, fetchPlatformRealtimeStatus } from '../../features/platform/platform-api.js';
import { actionErrorMessage } from '../../lib/form-errors.js';
import { formatClinicDateTime } from '../../lib/format.js';

export function PlatformRealtimePage() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [drainOpen, setDrainOpen] = useState(false);
  const [drainError, setDrainError] = useState(null);
  const [lastResult, setLastResult] = useState(null);

  const query = useQuery({
    queryKey: ['platform-realtime-status'],
    queryFn: fetchPlatformRealtimeStatus,
  });

  const drainMutation = useMutation({
    mutationFn: drainPlatformRealtime,
    onSuccess: (result) => {
      setLastResult(result);
      setDrainOpen(false);
      setDrainError(null);
      queryClient.invalidateQueries({ queryKey: ['platform-realtime-status'] });
      queryClient.invalidateQueries({ queryKey: ['platform-audit'] });
      toast({
        title: 'Realtime queue processed',
        description: `${result.selected} selected, ${result.published} published, ${result.failed} failed, ${result.deleted} old events purged.`,
        tone: result.failed > 0 ? 'warning' : 'success',
      });
    },
    onError: (error) => {
      setDrainError(actionErrorMessage(error, 'The realtime queue could not be processed.'));
    },
  });

  const status = query.data;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Realtime status"
        context="Counts of queued realtime events in the last 7 days. Payloads, topics, and patient data are never shown on platform pages."
        actions={
          <>
            <Button variant="secondary" onClick={() => query.refetch()} loading={query.isFetching}>
              <RefreshCw aria-hidden="true" className="size-4" />
              Refresh
            </Button>
            <Button
              onClick={() => {
                setDrainError(null);
                setDrainOpen(true);
              }}
              disabled={query.isPending || query.isError}
            >
              Process queue
            </Button>
          </>
        }
      />

      {lastResult ? (
        <div
          role="status"
          className="flex items-start gap-3 rounded-lg border border-info bg-info-tint px-4 py-3 text-body-sm text-text"
        >
          <CheckCircle2 aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-info-strong" strokeWidth={1.75} />
          <div>
            <p className="font-semibold text-text">Last queue maintenance result</p>
            <p className="mt-0.5">
              Selected {lastResult.selected} pending events, published {lastResult.published}, failed{' '}
              {lastResult.failed}, purged {lastResult.deleted} events older than the retention window.
            </p>
          </div>
        </div>
      ) : null}

      {query.isPending ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" role="status" aria-live="polite">
          <span className="sr-only">Loading realtime queue status</span>
          {Array.from({ length: 4 }, (_, index) => (
            <div key={index} className="rounded-lg border border-border bg-surface px-4 py-3">
              <Skeleton className="h-3 w-24" />
              <Skeleton className="mt-2 h-6 w-12" />
            </div>
          ))}
        </div>
      ) : query.isError ? (
        <ErrorState
          title="Could not load realtime queue status"
          description={actionErrorMessage(query.error)}
          requestId={query.error?.requestId}
          onRetry={() => query.refetch()}
          retrying={query.isFetching}
        />
      ) : (
        <>
          <section aria-label="Realtime event counts" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              { label: 'Total events (7d)', value: status.total },
              { label: 'Published', value: status.published },
              { label: 'Unpublished', value: status.unpublished },
              { label: 'Failed attempts', value: status.failed },
            ].map((item) => (
              <div key={item.label} className="rounded-lg border border-border bg-surface px-4 py-3">
                <p className="text-label font-semibold text-text-muted">{item.label}</p>
                <p className="tabular mt-1 text-title font-semibold text-text">{item.value}</p>
              </div>
            ))}
          </section>

          <Card>
            <CardHeader>
              <div>
                <CardTitle>Publisher and retention</CardTitle>
                <p className="mt-1 text-body-sm text-text-muted">
                  Events are written in the same database transaction as the business change and published after
                  commit. Failures never fail the HTTP request.
                </p>
              </div>
              <Badge tone={status.publishConfigured ? 'success' : 'warning'}>
                {status.publishConfigured ? 'Publisher configured' : 'Publisher not configured'}
              </Badge>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {!status.publishConfigured ? (
                <p className="flex items-start gap-2 rounded-md border border-warning bg-warning-tint px-3 py-2 text-body-sm text-text">
                  <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning-strong" />
                  Supabase publish credentials are not configured for this server, so pending events stay queued until
                  the publisher is configured and this queue is processed.
                </p>
              ) : null}
              <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
                <div className="min-w-0">
                  <dt className="text-label font-semibold text-text-muted">Retention window</dt>
                  <dd className="mt-0.5 text-body-sm font-medium text-text">{status.windowDays} days</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-label font-semibold text-text-muted">Window start</dt>
                  <dd className="tabular mt-0.5 text-body-sm font-medium text-text">
                    {formatClinicDateTime(new Date(status.since), 'Asia/Kathmandu')}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-label font-semibold text-text-muted">Oldest unpublished event</dt>
                  <dd className="tabular mt-0.5 text-body-sm font-medium text-text">
                    {status.oldestUnpublishedAt
                      ? formatClinicDateTime(new Date(status.oldestUnpublishedAt), 'Asia/Kathmandu')
                      : 'None'}
                  </dd>
                </div>
              </dl>
              <p className="text-body-sm text-text-muted">
                Processing the queue selects unpublished events older than 30 seconds (up to 100 per run), attempts
                publish, records sanitized error names, and purges events older than 7 days in bounded batches. It is
                rate limited to 6 runs per minute and writes a platform audit entry.
              </p>
            </CardContent>
          </Card>
        </>
      )}

      <Dialog
        open={drainOpen}
        onOpenChange={(open) => {
          setDrainOpen(open);
          if (!open && !drainMutation.isPending) setDrainError(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Process realtime queue</DialogTitle>
            <DialogDescription>
              This will attempt to publish up to 100 pending events older than 30 seconds and delete events beyond the
              7-day retention window. Pending events just written (within 30 seconds) are left for the next run.
            </DialogDescription>
          </DialogHeader>
          {drainError ? (
            <div
              role="alert"
              className="mt-4 rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong"
            >
              {drainError}
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="secondary" onClick={() => setDrainOpen(false)} disabled={drainMutation.isPending}>
              Cancel
            </Button>
            <Button loading={drainMutation.isPending} onClick={() => drainMutation.mutate()}>
              {drainMutation.isPending ? 'Processing…' : 'Process queue'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
