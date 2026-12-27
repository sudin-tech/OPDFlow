const DATE_FORMATTER_CACHE = new Map();
const LOCAL_PARTS_FORMATTER_CACHE = new Map();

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

function localPartsFormatter(timeZone) {
  if (!LOCAL_PARTS_FORMATTER_CACHE.has(timeZone)) {
    LOCAL_PARTS_FORMATTER_CACHE.set(
      timeZone,
      new Intl.DateTimeFormat('en-GB', {
        timeZone,
        hourCycle: 'h23',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
    );
  }
  return LOCAL_PARTS_FORMATTER_CACHE.get(timeZone);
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

/** True when value is a real calendar date in YYYY-MM-DD form. */
export function isValidDateKey(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) return false;
  return parsed.toISOString().slice(0, 10) === value;
}

/** Add whole calendar days to a YYYY-MM-DD date key without timezone drift. */
export function addDaysToDateKey(dateKey, days) {
  const date = new Date(`${dateKey}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Calendar day-of-week (0 Sunday .. 6 Saturday) for a YYYY-MM-DD clinic date key. */
export function weekdayForDateKey(dateKey) {
  return new Date(`${dateKey}T00:00:00.000Z`).getUTCDay();
}

function zonedParts(date, timeZone) {
  let formatter;
  try {
    formatter = localPartsFormatter(timeZone);
  } catch {
    formatter = localPartsFormatter('Asia/Kathmandu');
  }
  const parts = formatter.formatToParts(date);
  const get = (type) => Number(parts.find((part) => part.type === type)?.value || 0);
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
    second: get('second'),
  };
}

/**
 * Convert a clinic-local date (YYYY-MM-DD) and time (HH:mm) into a UTC Date.
 * Handles non-whole-hour offsets such as Asia/Kathmandu (+05:45) and DST zones.
 */
export function clinicLocalDateTimeToUtc(dateKey, timeText, timeZone = 'Asia/Kathmandu') {
  const [year, month, day] = dateKey.split('-').map(Number);
  const [hour, minute] = timeText.split(':').map(Number);
  const targetAsUtc = Date.UTC(year, month - 1, day, hour, minute, 0);
  let guess = targetAsUtc;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const parts = zonedParts(new Date(guess), timeZone);
    const zonedAsUtc = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
    );
    const offsetMs = zonedAsUtc - guess;
    const next = targetAsUtc - offsetMs;
    if (next === guess) break;
    guess = next;
  }
  return new Date(guess);
}

/** Clinic-local minutes since midnight (0..1439) for an instant. */
export function clinicLocalMinutes(timeZone = 'Asia/Kathmandu', date = new Date()) {
  const parts = zonedParts(date, timeZone);
  return parts.hour * 60 + parts.minute;
}

/** UTC [start, end) boundaries for a clinic-local calendar day. */
export function clinicDayRangeUtc(dateKey, timeZone = 'Asia/Kathmandu') {
  const start = clinicLocalDateTimeToUtc(dateKey, '00:00', timeZone);
  const end = clinicLocalDateTimeToUtc(addDaysToDateKey(dateKey, 1), '00:00', timeZone);
  return { start, end };
}
