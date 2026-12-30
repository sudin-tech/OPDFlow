import { useEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/Dialog.jsx';
import { ErrorState } from '../../components/ui/ErrorState.jsx';
import { Skeleton } from '../../components/ui/Skeleton.jsx';
import { actionErrorMessage } from '../../lib/form-errors.js';
import { formatClinicDateTime } from '../../lib/format.js';
import { documentKindLabel, formatBytes } from '../patients/patient-utils.js';
import { fetchDocumentDownloadUrl, fetchSignedFile, triggerBlobDownload } from './documents-api.js';
import {
  documentDownloadFilename,
  documentMimeLabel,
  documentViewerKind,
} from './documents-utils.js';

const IDLE_STATE = { key: null, status: 'idle', objectUrl: null, blob: null, error: null };

/**
 * Fetch the signed download URL, read the bytes into a blob URL, and preview
 * PDFs in an iframe or images in an img tag. The blob URL is replaced on each
 * load and revoked when the dialog unmounts.
 */
export function DocumentViewerDialog({ open, onOpenChange, document, timeZone }) {
  const [state, setState] = useState(IDLE_STATE);
  const [attempt, setAttempt] = useState(0);
  const objectUrlRef = useRef(null);
  const requestKey = open && document?.id ? `${document.id}:${attempt}` : null;

  useEffect(() => {
    if (!requestKey || !document?.id) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const signed = await fetchDocumentDownloadUrl(document.id);
        const blob = await fetchSignedFile(signed.url);
        if (cancelled) return;
        const objectUrl = URL.createObjectURL(blob);
        if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = objectUrl;
        setState({ key: requestKey, status: 'ready', objectUrl, blob, error: null });
      } catch (error) {
        if (cancelled) return;
        setState({ key: requestKey, status: 'error', objectUrl: null, blob: null, error });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [requestKey, document?.id]);

  useEffect(
    () => () => {
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    },
    [],
  );

  const current = requestKey && state.key === requestKey ? state : IDLE_STATE;
  const loading = Boolean(requestKey) && current.status === 'idle';
  const title = document?.title || (document ? documentKindLabel(document.kind) : 'Document');
  const viewerKind = document ? documentViewerKind(document.mimeType) : null;

  function handleDownload() {
    if (!current.blob || !document) return;
    triggerBlobDownload(current.blob, documentDownloadFilename(document));
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle className="break-words">{title}</DialogTitle>
          {document ? (
            <DialogDescription>
              {documentKindLabel(document.kind)} | {documentMimeLabel(document.mimeType)} |{' '}
              {formatBytes(document.sizeBytes)}
              {document.createdAt
                ? ` | Added ${formatClinicDateTime(new Date(document.createdAt), timeZone)}`
                : ''}
            </DialogDescription>
          ) : null}
        </DialogHeader>

        <div className="mt-4">
          {loading ? (
            <div
              role="status"
              aria-live="polite"
              className="flex min-h-[320px] flex-col justify-center gap-3 rounded-md border border-border bg-surface-muted p-5"
            >
              <span className="sr-only">Loading document preview</span>
              <Skeleton className="h-6 w-1/3" />
              <Skeleton className="h-[45vh] w-full" />
            </div>
          ) : current.status === 'error' ? (
            <ErrorState
              title="Could not load the document preview"
              description={actionErrorMessage(current.error, 'The document could not be opened. Try again.')}
              requestId={current.error?.requestId}
              onRetry={() => setAttempt((current) => current + 1)}
            />
          ) : viewerKind === 'pdf' ? (
            <iframe
              title={`Preview of ${title}`}
              src={current.objectUrl}
              className="h-[65vh] min-h-[320px] w-full rounded-md border border-border bg-surface-muted"
            />
          ) : viewerKind === 'image' ? (
            <div className="flex min-h-[240px] items-center justify-center rounded-md border border-border bg-surface-muted p-3">
              <img
                src={current.objectUrl}
                alt={`Preview of ${title}`}
                className="max-h-[65vh] max-w-full rounded-sm object-contain"
              />
            </div>
          ) : (
            <p className="text-body-sm text-text-muted">
              This document type cannot be previewed in the browser. Download it to open it.
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button onClick={handleDownload} disabled={current.status !== 'ready'}>
            <Download aria-hidden="true" className="size-4" />
            Download
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
