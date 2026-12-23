/** Shared storage limits and MIME helpers (docs/STORAGE.md). */

export const UPLOAD_URL_TTL_SECONDS = 300;
export const DOWNLOAD_URL_TTL_SECONDS = 60;

export const DOCUMENT_MIME_EXTENSIONS = Object.freeze({
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
});

/** Clinic logos are image-only and capped at 512 KB. */
export const LOGO_MAX_BYTES = 512 * 1024;
export const LOGO_MIME_TYPES = Object.freeze(['image/jpeg', 'image/png', 'image/webp']);
export const LOGO_MIME_EXTENSIONS = Object.freeze({
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
});

export const EXTENSION_MIME_TYPES = Object.freeze({
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
});

export function extensionForMime(mimeType) {
  const normalized = String(mimeType || '').toLowerCase();
  return DOCUMENT_MIME_EXTENSIONS[normalized] || null;
}

export function mimeForExtension(extension) {
  return EXTENSION_MIME_TYPES[String(extension || '').toLowerCase()] || null;
}

export function contentTypeMatches(actual, expected) {
  if (!actual || !expected) return false;
  const normalize = (value) => value.split(';')[0].trim().toLowerCase();
  return normalize(actual) === normalize(expected);
}
