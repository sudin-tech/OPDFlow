/** Session-scoped marker used to distinguish a mid-use expiry from a fresh visit. */
export const SESSION_ACTIVE_KEY = 'opdflow.session-active';

/**
 * Accept only same-origin internal destinations inside the app shell.
 * Prevents open-redirect payloads such as `//evil.example` or absolute URLs.
 */
export function safeNextPath(value, fallback = '/app') {
  if (typeof value !== 'string') return fallback;
  const candidate = value.trim();
  if (!candidate || candidate.length > 512) return fallback;
  if (!candidate.startsWith('/') || candidate.startsWith('//')) return fallback;
  if (candidate.includes('\\')) return fallback;
  for (let index = 0; index < candidate.length; index += 1) {
    if (candidate.charCodeAt(index) < 0x20) return fallback;
  }
  try {
    const url = new URL(candidate, 'https://opdflow.local');
    if (url.origin !== 'https://opdflow.local') return fallback;
    const allowed =
      url.pathname === '/app' ||
      url.pathname.startsWith('/app/') ||
      url.pathname === '/platform' ||
      url.pathname.startsWith('/platform/');
    if (!allowed) return fallback;
    return `${url.pathname}${url.search}`;
  } catch {
    return fallback;
  }
}

/** Plain-language wait duration for Retry-After based rate limit messages. */
export function waitDurationText(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return 'a moment';
  if (seconds < 60) return `${seconds} second${seconds === 1 ? '' : 's'}`;
  const minutes = Math.ceil(seconds / 60);
  return `${minutes} minute${minutes === 1 ? '' : 's'}`;
}
