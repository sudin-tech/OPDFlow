const DATE_KEY_FORMATTERS = new Map();

function dateKeyFormatter(timeZone) {
  if (!DATE_KEY_FORMATTERS.has(timeZone)) {
    DATE_KEY_FORMATTERS.set(
      timeZone,
      new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }),
    );
  }
  return DATE_KEY_FORMATTERS.get(timeZone);
}

/** Clinic-local calendar date key (YYYY-MM-DD) for an instant. */
export function toDateKey(date = new Date(), timeZone = 'Asia/Kathmandu') {
  const parts = dateKeyFormatter(timeZone).formatToParts(date);
  const value = (type) => parts.find((part) => part.type === type)?.value || '';
  return `${value('year')}-${value('month')}-${value('day')}`;
}

/** Add whole days to a YYYY-MM-DD date key without touching local time. */
export function addDaysToDateKey(dateKey, days) {
  const date = new Date(`${dateKey}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** 0 = Sunday through 6 = Saturday for a date key. */
export function weekdayForDateKey(dateKey) {
  return new Date(`${dateKey}T00:00:00.000Z`).getUTCDay();
}

/** Sunday that starts the week containing the date key. */
export function startOfWeekDateKey(dateKey) {
  return addDaysToDateKey(dateKey, -weekdayForDateKey(dateKey));
}

export function isValidDateKey(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Format a date key as clinic calendar text, independent of the browser timezone. */
export function formatDateKey(dateKey, options = { weekday: 'short', day: 'numeric', month: 'short' }) {
  if (!isValidDateKey(dateKey)) return dateKey;
  const date = new Date(`${dateKey}T00:00:00.000Z`);
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...options }).format(date);
}

/** List of date keys for a week starting at weekStart. */
export function weekDateKeys(weekStart) {
  return Array.from({ length: 7 }, (_, index) => addDaysToDateKey(weekStart, index));
}
