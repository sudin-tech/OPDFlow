/** Map server validation details into `{ field: message }` for inline display. */
export function toFieldErrors(error) {
  const map = {};
  if (Array.isArray(error?.details)) {
    for (const detail of error.details) {
      if (detail?.field && detail.field !== '(root)' && !map[detail.field]) {
        map[detail.field] = detail.message || 'Check this field.';
      }
    }
  }
  return map;
}

/** Readable message for a failed mutation, keeping rate-limit waits explicit. */
export function actionErrorMessage(error, fallback = 'The request could not be completed. Try again.') {
  if (!error) return fallback;
  if (error.status === 429) {
    const seconds = error.retryAfterSeconds || 60;
    const wait = seconds < 60 ? `${seconds} seconds` : `${Math.ceil(seconds / 60)} minutes`;
    return `Too many requests. Wait ${wait} and try again.`;
  }
  if (error.status === 0) {
    return 'OPDFlow could not be reached. Check your connection and try again.';
  }
  if (error.status === 403 && error.code === 'FORBIDDEN') {
    return error.message || 'Your role does not allow this action.';
  }
  return error.message || fallback;
}
