import { apiFetch, ApiError } from '../../lib/api.js';

function documentQuery(params = {}) {
  const search = new URLSearchParams();
  if (params.patientId) search.set('patientId', params.patientId);
  if (params.consultationId) search.set('consultationId', params.consultationId);
  if (params.labOrderId) search.set('labOrderId', params.labOrderId);
  if (params.kind) search.set('kind', params.kind);
  if (params.status) search.set('status', params.status);
  if (params.limit) search.set('limit', String(params.limit));
  const text = search.toString();
  return text ? `?${text}` : '';
}

export function initDocumentUpload(body) {
  return apiFetch('/api/documents/uploads', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function resignDocumentUpload(id) {
  return apiFetch(`/api/documents/${encodeURIComponent(id)}/upload-url`, {
    method: 'POST',
  });
}

/**
 * PUT the exact file bytes to a signed upload URL, reporting progress 0-100.
 * Uses XMLHttpRequest because fetch upload progress is not broadly available.
 */
export function putFileToSignedUrl({ uploadUrl, method = 'PUT', headers = {}, file, onProgress }) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, uploadUrl, true);
    for (const [name, value] of Object.entries(headers || {})) {
      xhr.setRequestHeader(name, value);
    }
    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable) return;
      onProgress?.(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(100);
        resolve();
        return;
      }
      let message = 'The file could not be uploaded. Try again.';
      try {
        const payload = JSON.parse(xhr.responseText);
        message = payload?.error?.message || message;
      } catch {
        // Non-JSON storage error; use the generic message.
      }
      reject(new ApiError(xhr.status, 'UPLOAD_FAILED', message));
    };
    xhr.onerror = () => {
      reject(new ApiError(0, 'NETWORK_ERROR', 'The file upload was interrupted. Check your connection.'));
    };
    xhr.onabort = () => {
      reject(new ApiError(0, 'UPLOAD_ABORTED', 'The file upload was cancelled.'));
    };
    xhr.send(file);
  });
}

export function completeDocumentUpload(id, body = {}) {
  return apiFetch(`/api/documents/${encodeURIComponent(id)}/complete`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export async function uploadDocument({ file, onProgress, ...meta }) {
  const init = await initDocumentUpload({
    ...meta,
    mimeType: file.type,
    sizeBytes: file.size,
  });
  await putFileToSignedUrl({
    uploadUrl: init.uploadUrl,
    method: init.method,
    headers: init.headers,
    file,
    onProgress,
  });
  const completed = await completeDocumentUpload(init.documentId);
  return completed.document;
}

export function fetchDocuments(params = {}) {
  return apiFetch(`/api/documents${documentQuery(params)}`);
}

export function fetchDocument(id) {
  return apiFetch(`/api/documents/${encodeURIComponent(id)}`);
}

export function fetchDocumentDownloadUrl(id) {
  return apiFetch(`/api/documents/${encodeURIComponent(id)}/download-url`);
}

export function deleteDocument(id) {
  return apiFetch(`/api/documents/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function createDocumentShare(id, body = {}) {
  return apiFetch(`/api/documents/${encodeURIComponent(id)}/shares`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function fetchDocumentShares(id) {
  return apiFetch(`/api/documents/${encodeURIComponent(id)}/shares`);
}

export function revokeDocumentShare(id, shareId) {
  return apiFetch(
    `/api/documents/${encodeURIComponent(id)}/shares/${encodeURIComponent(shareId)}`,
    { method: 'DELETE' },
  );
}

export function resolveShare(token) {
  return apiFetch('/api/share/resolve', {
    method: 'POST',
    body: JSON.stringify({ token }),
  });
}

/** Fetch a signed download URL as bytes without caching it. */
export async function fetchSignedFile(url) {
  let response;
  try {
    response = await fetch(url, { credentials: 'omit', cache: 'no-store' });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Unable to reach document storage. Try again.');
  }
  if (!response.ok) {
    throw new ApiError(
      response.status,
      'DOWNLOAD_FAILED',
      response.status === 403 || response.status === 404
        ? 'This download link has expired. Try again.'
        : 'The document could not be downloaded.',
    );
  }
  return response.blob();
}

export function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
