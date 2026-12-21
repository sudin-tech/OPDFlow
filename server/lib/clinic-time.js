const DATE_FORMATTER_CACHE = new Map();

function dateFormatter(timeZone) {
  if (!DATE_FORMATTER_CACHE.has(timeZone)) {
    DATE_FORMATTER_CACHE.set(
      timeZone,
      new Intl.DateTimeFormat('en-US', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }),
    );
  }
  return DATE_FORMATTER_CACHE.get(timeZone);
}

/**
 * Return the clinic-local calendar date as YYYY-MM-DD.
 *
 * Queue day boundaries use the clinic timezone, never the server's timezone.
 * Falls back to Asia/Kathmandu only when stored data contains an invalid zone.
 */
export function clinicDateKey(timeZone = 'Asia/Kathmandu', now = new Date()) {
  let formatter;
  try {
    formatter = dateFormatter(timeZone);
  } catch {
    formatter = dateFormatter('Asia/Kathmandu');
  }
  const parts = formatter.formatToParts(now);
  const get = (type) => parts.find((part) => part.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Convert a YYYY-MM-DD clinic date key to the UTC-midnight Date Prisma uses for @db.Date. */
export function clinicDateToUtcDate(dateKey) {
  return new Date(`${dateKey}T00:00:00.000Z`);
}
