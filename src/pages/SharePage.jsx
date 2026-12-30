import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocation } from 'react-router';
import { Download } from 'lucide-react';
import { Button } from '../components/ui/Button.jsx';
import { Logo } from '../components/ui/Logo.jsx';
import { SkeletonText } from '../components/ui/Skeleton.jsx';
import { actionErrorMessage } from '../lib/form-errors.js';
import { formatClinicDateTime } from '../lib/format.js';
import { useDocumentTitle } from '../lib/use-document-title.js';
import { documentKindLabel, formatBytes } from '../features/patients/patient-utils.js';
import { fetchSignedFile, resolveShare, triggerBlobDownload } from '../features/documents/documents-api.js';
import {
  documentDownloadFilename,
  documentMimeLabel,
  shareAccessSummary,
} from '../features/documents/documents-utils.js';

function localTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

function UnavailableState() {
  return (
    <div className="rounded-lg border border-border bg-surface px-5 py-6">
      <h1 className="text-section font-semibold text-text">This share link is not available.</h1>
      <p className="mt-2 max-w-prose text-body-sm text-text-muted">
        The link may have expired, been revoked, reached its access limit, or the document is no longer shared. Ask the
        clinic that sent it for a new link.
      </p>
    </div>
  );
}

export function SharePage() {
  useDocumentTitle('Shared document');
  const location = useLocation();
  const token = location.hash.replace(/^#/, '').trim();
  const [downloadError, setDownloadError] = useState(null);
  const [downloading, setDownloading] = useState(false);

  const shareQuery = useQuery({
    queryKey: ['share-resolve', token],
    queryFn: () => resolveShare(token),
    enabled: Boolean(token),
    staleTime: Infinity,
    gcTime: Infinity,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });

  async function handleDownload() {
    const data = shareQuery.data;
    if (!data?.url || downloading) return;
    setDownloadError(null);
    setDownloading(true);
    try {
      const blob = await fetchSignedFile(data.url);
      const title = data.document?.title || documentKindLabel(data.document?.kind);
      triggerBlobDownload(
        blob,
        documentDownloadFilename({ title, mimeType: data.document?.mimeType }),
      );
    } catch (error) {
      setDownloadError(actionErrorMessage(error, 'The document could not be downloaded. Try again.'));
    } finally {
      setDownloading(false);
    }
  }

  const data = shareQuery.data;
  const timeZone = localTimeZone();

  return (
    <div className="min-h-dvh bg-bg px-4 py-10 sm:py-16">
      <main className="mx-auto flex w-full max-w-xl flex-col gap-6">
        <div className="flex items-center justify-between gap-3">
          <Logo size={28} />
          <span className="text-label text-text-muted">Shared document</span>
        </div>

        {shareQuery.isPending ? (
          <div
            role="status"
            aria-live="polite"
            className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-5"
          >
            <span className="sr-only">Loading shared document</span>
            <SkeletonText lines={3} />
            <SkeletonText lines={2} />
          </div>
        ) : shareQuery.isError || !data ? (
          <UnavailableState />
        ) : (
          <section
            aria-labelledby="shared-document-heading"
            className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-5 sm:p-6"
          >
            <div>
              <p className="text-label font-semibold text-text-muted">
                Shared by {data.clinic?.displayName || 'clinic'}
              </p>
              <h1 id="shared-document-heading" className="mt-1 break-words text-title font-semibold text-text">
                {data.document?.title || documentKindLabel(data.document?.kind)}
              </h1>
              <p className="mt-1 text-body-sm text-text-muted">
                {documentKindLabel(data.document?.kind)} | {documentMimeLabel(data.document?.mimeType)} |{' '}
                {formatBytes(data.document?.sizeBytes)}
              </p>
            </div>

            <dl className="grid gap-x-6 gap-y-3 rounded-md border border-border p-4 sm:grid-cols-2">
              <div>
                <dt className="text-label font-semibold text-text-muted">Link expires</dt>
                <dd className="tabular mt-0.5 text-body-sm text-text">
                  {formatClinicDateTime(new Date(data.share.expiresAt), timeZone)}
                </dd>
              </div>
              <div>
                <dt className="text-label font-semibold text-text-muted">Access</dt>
                <dd className="tabular mt-0.5 text-body-sm text-text">{shareAccessSummary(data.share)}</dd>
              </div>
            </dl>

            {downloadError ? (
              <div
                role="alert"
                className="rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong"
              >
                {downloadError}
              </div>
            ) : null}

            <div>
              <Button onClick={handleDownload} loading={downloading}>
                <Download aria-hidden="true" className="size-4" />
                Download document
              </Button>
            </div>
          </section>
        )}

        <p className="text-label text-text-muted">
          Links are time-limited and can be revoked by the clinic at any time.
        </p>
      </main>
    </div>
  );
}
