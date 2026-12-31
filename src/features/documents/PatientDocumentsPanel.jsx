import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Eye, Share2, Trash2, Upload } from 'lucide-react';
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
import { SkeletonText } from '../../components/ui/Skeleton.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import { RealtimeStatusStrip } from '../../components/app/RealtimeStatusStrip.jsx';
import { actionErrorMessage } from '../../lib/form-errors.js';
import { formatClinicDateTime } from '../../lib/format.js';
import {
  canDeleteDocument,
  canShareDocuments,
  canUploadDocuments,
  canViewDocuments,
  documentUploadKinds,
} from '../../lib/roles.js';
import { realtimePollingInterval, useRealtimeTopicState } from '../../lib/use-realtime-channel.js';
import { documentKindLabel, documentStatusLabel, formatBytes } from '../patients/patient-utils.js';
import { DocumentShareDialog } from './DocumentShareDialog.jsx';
import { DocumentUploadDialog } from './DocumentUploadDialog.jsx';
import { DocumentViewerDialog } from './DocumentViewerDialog.jsx';
import {
  deleteDocument,
  fetchDocumentDownloadUrl,
  fetchDocuments,
  fetchSignedFile,
  triggerBlobDownload,
} from './documents-api.js';
import {
  DOCUMENT_STATUS_TONES,
  canPreviewDocument,
  documentDownloadFilename,
  documentMimeLabel,
} from './documents-utils.js';

const DOCUMENTS_POLL_MS = 10_000;
const DOCUMENT_REALTIME_EVENTS = ['document.updated'];

function shouldRetry(failureCount, error) {
  return error?.status >= 500 && failureCount < 2;
}

export function PatientDocumentsPanel({ clinicId, patientId, role, userId, timeZone }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [uploadOpen, setUploadOpen] = useState(false);
  const [viewerDocument, setViewerDocument] = useState(null);
  const [shareDocument, setShareDocument] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [downloadingId, setDownloadingId] = useState(null);

  const allowed = canViewDocuments(role);
  const canUpload = canUploadDocuments(role) && documentUploadKinds(role).length > 0;
  const canShare = canShareDocuments(role);

  const documentsRealtime = useRealtimeTopicState(allowed ? `clinic:${clinicId}:documents` : null, {
    events: DOCUMENT_REALTIME_EVENTS,
    queryKeys: [
      ['documents', clinicId],
      ['documents', clinicId, patientId],
      ['patient-timeline', clinicId],
      ['patient-timeline', clinicId, patientId],
    ],
    enabled: allowed,
  });
  const realtimeStatus = documentsRealtime.status;
  const realtimeStandby = documentsRealtime.standby;

  const documentsQuery = useQuery({
    queryKey: ['documents', clinicId, patientId],
    queryFn: () => fetchDocuments({ patientId, limit: 50 }),
    enabled: allowed,
    retry: shouldRetry,
    refetchInterval: realtimePollingInterval(realtimeStatus, DOCUMENTS_POLL_MS),
    refetchIntervalInBackground: false,
  });

  const deleteMutation = useMutation({
    mutationFn: (documentId) => deleteDocument(documentId),
    onSuccess: (_, documentId) => {
      queryClient.invalidateQueries({ queryKey: ['documents', clinicId] });
      queryClient.invalidateQueries({ queryKey: ['documents', clinicId, patientId] });
      queryClient.invalidateQueries({ queryKey: ['patient-timeline', clinicId] });
      queryClient.invalidateQueries({ queryKey: ['patient-timeline', clinicId, patientId] });
      setDeleteTarget(null);
      toast({
        title: 'Document deleted',
        description: 'The document no longer appears in the patient record.',
        tone: 'success',
      });
      return documentId;
    },
    onError: (error) => {
      toast({
        title: 'Document could not be deleted',
        description: actionErrorMessage(error, 'The document could not be deleted.'),
        tone: 'danger',
      });
    },
  });

  async function handleDownload(document) {
    if (downloadingId) return;
    setDownloadingId(document.id);
    try {
      const signed = await fetchDocumentDownloadUrl(document.id);
      const blob = await fetchSignedFile(signed.url);
      triggerBlobDownload(blob, documentDownloadFilename(document));
    } catch (error) {
      toast({
        title: 'Download failed',
        description: actionErrorMessage(error, 'The document could not be downloaded.'),
        tone: 'danger',
      });
    } finally {
      setDownloadingId(null);
    }
  }

  if (!allowed) return null;

  const documents = documentsQuery.data?.documents || [];

  return (
    <section aria-labelledby="patient-documents-heading" className="flex flex-col gap-3">
      <div>
        <h2 id="patient-documents-heading" className="text-section font-semibold text-text">
          Documents
        </h2>
        <p className="mt-0.5 text-body-sm text-text-muted">
          Files stored for this patient. Uploads are verified before they can be previewed, downloaded, or shared.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle as="h3">Patient documents</CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <RealtimeStatusStrip
              status={realtimeStatus}
              standby={realtimeStandby}
              pollingSeconds={DOCUMENTS_POLL_MS / 1000}
              subject="Documents"
            />
            {canUpload ? (
              <Button size="sm" onClick={() => setUploadOpen(true)}>
                <Upload aria-hidden="true" className="size-4" />
                Upload document
              </Button>
            ) : null}
          </div>
        </CardHeader>
        <CardContent>
          {documentsQuery.isPending ? (
            <div role="status" aria-live="polite" className="flex flex-col gap-3">
              <span className="sr-only">Loading patient documents</span>
              <SkeletonText lines={3} />
              <SkeletonText lines={3} />
            </div>
          ) : documentsQuery.isError ? (
            <ErrorState
              title="Could not load patient documents"
              description={actionErrorMessage(documentsQuery.error, 'The documents could not be loaded.')}
              requestId={documentsQuery.error?.requestId}
              onRetry={() => documentsQuery.refetch()}
              retrying={documentsQuery.isFetching}
            />
          ) : documents.length === 0 ? (
            <EmptyState
              variant="plain"
              title="No documents yet"
              description="Upload a report, scan, or consent form to keep it with this patient record."
            />
          ) : (
            <ul className="divide-y divide-border rounded-md border border-border">
              {documents.map((document) => {
                const title = document.title || documentKindLabel(document.kind);
                const ready = document.status === 'READY';
                const deletable = canDeleteDocument(role, document, userId);
                return (
                  <li key={document.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="break-words text-body-sm font-semibold text-text">{title}</p>
                        <Badge tone={DOCUMENT_STATUS_TONES[document.status] || 'neutral'}>
                          {documentStatusLabel(document.status)}
                        </Badge>
                      </div>
                      <p className="mt-0.5 text-label text-text-muted">
                        {documentKindLabel(document.kind)} | {documentMimeLabel(document.mimeType)} |{' '}
                        {formatBytes(document.sizeBytes)}
                      </p>
                      <p className="tabular mt-0.5 text-label text-text-muted">
                        Added {formatClinicDateTime(new Date(document.createdAt), timeZone)}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      {canPreviewDocument(document) ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => setViewerDocument(document)}
                          aria-label={`View ${title}`}
                        >
                          <Eye aria-hidden="true" className="size-4" />
                          View
                        </Button>
                      ) : null}
                      {ready ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => handleDownload(document)}
                          loading={downloadingId === document.id}
                          aria-label={`Download ${title}`}
                        >
                          <Download aria-hidden="true" className="size-4" />
                          Download
                        </Button>
                      ) : null}
                      {canShare && ready ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => setShareDocument(document)}
                          aria-label={`Share ${title}`}
                        >
                          <Share2 aria-hidden="true" className="size-4" />
                          Share
                        </Button>
                      ) : null}
                      {deletable ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setDeleteTarget(document)}
                          aria-label={`Delete ${title}`}
                        >
                          <Trash2 aria-hidden="true" className="size-4" />
                          Delete
                        </Button>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      <DocumentUploadDialog
        open={uploadOpen}
        onOpenChange={setUploadOpen}
        clinicId={clinicId}
        patientId={patientId}
        role={role}
      />

      <DocumentViewerDialog
        open={Boolean(viewerDocument)}
        onOpenChange={(open) => {
          if (!open) setViewerDocument(null);
        }}
        document={viewerDocument}
        timeZone={timeZone}
      />

      <DocumentShareDialog
        open={Boolean(shareDocument)}
        onOpenChange={(open) => {
          if (!open) setShareDocument(null);
        }}
        clinicId={clinicId}
        document={shareDocument}
        timeZone={timeZone}
      />

      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open && !deleteMutation.isPending) setDeleteTarget(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete document</DialogTitle>
            <DialogDescription>
              Delete {deleteTarget?.title || documentKindLabel(deleteTarget?.kind)}? The document is removed from
              this patient record and existing share links stop resolving.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="secondary"
              onClick={() => setDeleteTarget(null)}
              disabled={deleteMutation.isPending}
            >
              Keep document
            </Button>
            <Button
              variant="danger"
              onClick={() => deleteMutation.mutate(deleteTarget.id)}
              loading={deleteMutation.isPending}
              aria-label="Confirm delete document"
            >
              Delete document
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
