/**
 * Pure helpers for document previews, download names, and share status.
 * Every rule here is also enforced by the API.
 */

const MIME_LABELS = Object.freeze({
  'application/pdf': 'PDF',
  'image/jpeg': 'JPEG',
  'image/png': 'PNG',
  'image/webp': 'WebP',
});

const MIME_EXTENSIONS = Object.freeze({
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
});

export const DOCUMENT_STATUS_TONES = Object.freeze({
  PENDING: 'warning',
  READY: 'success',
  QUARANTINED: 'danger',
  DELETED: 'neutral',
});

export function documentMimeLabel(mimeType) {
  return MIME_LABELS[String(mimeType || '').toLowerCase()] || mimeType || 'Unknown type';
}

export function documentViewerKind(mimeType) {
  const normalized = String(mimeType || '').toLowerCase();
  if (normalized === 'application/pdf') return 'pdf';
  if (normalized.startsWith('image/')) return 'image';
  return null;
}

export function canPreviewDocument(document) {
  return document?.status === 'READY' && documentViewerKind(document?.mimeType) !== null;
}

export function documentDownloadFilename(document) {
  const extension = MIME_EXTENSIONS[String(document?.mimeType || '').toLowerCase()] || 'bin';
  const base = String(document?.title || 'document')
    .replace(/[\r\n"\\/]/g, '_')
    .trim()
    .slice(0, 80);
  return `${base || 'document'}.${extension}`;
}

export const SHARE_STATE_LABELS = Object.freeze({
  active: 'Active',
  revoked: 'Revoked',
  expired: 'Expired',
  exhausted: 'Access limit reached',
});

export const SHARE_STATE_TONES = Object.freeze({
  active: 'success',
  revoked: 'neutral',
  expired: 'neutral',
  exhausted: 'warning',
});

export function shareState(share, now = Date.now()) {
  if (!share) return 'revoked';
  if (share.revokedAt) return 'revoked';
  const expiresAt = new Date(share.expiresAt).getTime();
  if (!Number.isFinite(expiresAt) || expiresAt <= now) return 'expired';
  if (share.maxAccesses !== null && share.maxAccesses !== undefined && share.accessCount >= share.maxAccesses) {
    return 'exhausted';
  }
  return 'active';
}

export function shareStateLabel(share, now = Date.now()) {
  return SHARE_STATE_LABELS[shareState(share, now)] || 'Unavailable';
}

export function shareStateTone(share, now = Date.now()) {
  return SHARE_STATE_TONES[shareState(share, now)] || 'neutral';
}

export function shareAccessSummary(share) {
  if (share?.maxAccesses === null || share?.maxAccesses === undefined) {
    return `${share?.accessCount ?? 0} accesses | unlimited`;
  }
  return `${share?.accessCount ?? 0} of ${share.maxAccesses} accesses used`;
}
