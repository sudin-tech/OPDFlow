// unmistakable-disable-file UNM-29: Field renders the Label htmlFor and clones id onto each child input.
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '../../components/ui/Button.jsx';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/Dialog.jsx';
import { Field } from '../../components/ui/Field.jsx';
import { Input } from '../../components/ui/Input.jsx';
import { NativeSelect } from '../../components/ui/NativeSelect.jsx';
import { useToast } from '../../components/ui/Toast.jsx';
import { actionErrorMessage, toFieldErrors } from '../../lib/form-errors.js';
import { documentKindLabel } from '../patients/patient-utils.js';
import { documentUploadKinds } from '../../lib/roles.js';
import { uploadDocument } from './documents-api.js';
import { DOCUMENT_MAX_BYTES, ALLOWED_DOCUMENT_MIME_TYPES } from './document-constants.js';

function validateFile(file) {
  if (!file) return 'Choose a PDF, JPEG, PNG, or WebP file.';
  if (!ALLOWED_DOCUMENT_MIME_TYPES.includes(String(file.type || '').toLowerCase())) {
    return 'Upload a PDF, JPEG, PNG, or WebP file.';
  }
  if (file.size <= 0) return 'The selected file is empty.';
  if (file.size > DOCUMENT_MAX_BYTES) {
    return `Documents must be ${Math.floor(DOCUMENT_MAX_BYTES / (1024 * 1024))} MB or smaller.`;
  }
  return null;
}

function UploadForm({
  clinicId,
  patientId,
  role,
  labOrderId,
  consultationId,
  defaultKind,
  onUploaded,
  onClose,
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const kinds = documentUploadKinds(role, { labOrderAttached: Boolean(labOrderId) });
  const preferredKind =
    defaultKind && kinds.includes(defaultKind) ? defaultKind : kinds[0] || '';

  const [kind, setKind] = useState(preferredKind);
  const [title, setTitle] = useState('');
  const [file, setFile] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState(null);
  const [progress, setProgress] = useState(0);
  const [uploading, setUploading] = useState(false);

  function clearFieldError(name) {
    setFieldErrors((current) => {
      if (!current[name]) return current;
      const next = { ...current };
      delete next[name];
      return next;
    });
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (uploading) return;
    setFormError(null);
    setFieldErrors({});

    const errors = {};
    if (!kinds.includes(kind)) errors.kind = 'Choose a document type.';
    const fileError = validateFile(file);
    if (fileError) errors.file = fileError;
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      setFormError('Check the highlighted fields and try again.');
      return;
    }

    setUploading(true);
    setProgress(0);
    try {
      const body = {
        patientId,
        kind,
        title: title.trim() || null,
        ...(labOrderId ? { labOrderId } : {}),
        ...(consultationId ? { consultationId } : {}),
      };
      const document = await uploadDocument({
        ...body,
        file,
        onProgress: setProgress,
      });
      queryClient.invalidateQueries({ queryKey: ['documents', clinicId] });
      queryClient.invalidateQueries({ queryKey: ['patient-timeline', clinicId] });
      toast({
        title: 'Document uploaded',
        description: `${documentKindLabel(document.kind)} is ready for this patient.`,
        tone: 'success',
      });
      onUploaded?.(document);
      onClose();
    } catch (error) {
      const details = toFieldErrors(error);
      if (error?.code === 'FORBIDDEN') {
        setFormError(actionErrorMessage(error, 'Your role cannot upload this kind of document.'));
      } else {
        setFieldErrors(details);
        setFormError(actionErrorMessage(error, 'The document could not be uploaded. Try again.'));
      }
      setUploading(false);
    }
  }

  if (kinds.length === 0) {
    return (
      <div className="flex flex-col gap-4">
        <p className="text-body-sm text-text-muted">
          Your role cannot upload documents to this patient record.
        </p>
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </div>
    );
  }

  return (
    <form className="mt-4 flex flex-col gap-4" onSubmit={handleSubmit} noValidate>
      {formError ? (
        <div
          role="alert"
          className="rounded-md border border-danger bg-danger-tint px-3 py-2 text-body-sm text-danger-strong"
        >
          {formError}
        </div>
      ) : null}

      <Field id="document-upload-kind" label="Document type" required error={fieldErrors.kind}>
        <NativeSelect
          value={kind}
          onChange={(event) => {
            setKind(event.target.value);
            clearFieldError('kind');
          }}
          disabled={uploading}
        >
          {kinds.map((value) => (
            <option key={value} value={value}>
              {documentKindLabel(value)}
            </option>
          ))}
        </NativeSelect>
      </Field>

      <Field
        id="document-upload-title"
        label="Title"
        helper="Optional. Shown in the document list and on share links."
        error={fieldErrors.title}
      >
        <Input
          value={title}
          onChange={(event) => {
            setTitle(event.target.value);
            clearFieldError('title');
          }}
          maxLength={160}
          placeholder="e.g. Complete blood count report"
          disabled={uploading}
        />
      </Field>

      <Field
        id="document-upload-file"
        label="File"
        required
        helper="PDF, JPEG, PNG, or WebP up to 10 MB."
        error={fieldErrors.file}
      >
        <Input
          type="file"
          accept="application/pdf,image/jpeg,image/png,image/webp"
          onChange={(event) => {
            setFile(event.target.files?.[0] || null);
            clearFieldError('file');
          }}
          disabled={uploading}
        />
      </Field>

      {uploading ? (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-label text-text-muted">
            <span>Uploading</span>
            <span className="tabular">{progress}%</span>
          </div>
          <div
            role="progressbar"
            aria-label="Document upload progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress}
            className="h-2 w-full overflow-hidden rounded-full bg-surface-muted"
          >
            <div
              className="h-full rounded-full bg-brand-600 transition-[width] duration-200"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>
      ) : null}

      <DialogFooter>
        <Button variant="secondary" onClick={onClose} disabled={uploading}>
          Cancel
        </Button>
        <Button type="submit" loading={uploading}>
          Upload document
        </Button>
      </DialogFooter>
    </form>
  );
}

export function DocumentUploadDialog({
  open,
  onOpenChange,
  clinicId,
  patientId,
  role,
  labOrderId = null,
  consultationId = null,
  defaultKind = null,
  onUploaded,
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Upload document</DialogTitle>
          <DialogDescription>
            {labOrderId
              ? 'Attach a lab report to this order. The file is uploaded to clinic storage and verified on completion.'
              : 'The file is uploaded to clinic storage and verified on completion before it becomes available.'}
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <UploadForm
            key={`${patientId}:${labOrderId || 'none'}:${defaultKind || 'any'}`}
            clinicId={clinicId}
            patientId={patientId}
            role={role}
            labOrderId={labOrderId}
            consultationId={consultationId}
            defaultKind={defaultKind}
            onUploaded={onUploaded}
            onClose={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
