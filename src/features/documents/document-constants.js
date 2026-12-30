/** Client-side mirror of the server upload limits (UPLOAD_MAX_BYTES default 10 MiB). */
export const DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;

export const ALLOWED_DOCUMENT_MIME_TYPES = Object.freeze([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
]);

export const ALLOWED_DOCUMENT_ACCEPT = ALLOWED_DOCUMENT_MIME_TYPES.join(',');
