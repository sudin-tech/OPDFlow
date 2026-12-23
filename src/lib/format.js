const DATE_FORMATTERS = new Map();
const TIME_FORMATTERS = new Map();

function getFormatter(cache, key, options) {
  if (!cache.has(key)) cache.set(key, new Intl.DateTimeFormat('en-GB', options));
  return cache.get(key);
}

export function formatClinicDate(date, timeZone = 'Asia/Kathmandu') {
  const formatter = getFormatter(DATE_FORMATTERS, timeZone, {
    timeZone,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  return formatter.format(date);
}

export function formatClinicTime(date, timeZone = 'Asia/Kathmandu') {
  const formatter = getFormatter(TIME_FORMATTERS, timeZone, {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
  return formatter.format(date).replace(/\b(am|pm)\b/gi, (value) => value.toUpperCase());
}

export function formatClinicDateTime(date, timeZone = 'Asia/Kathmandu') {
  return `${formatClinicDate(date, timeZone)}, ${formatClinicTime(date, timeZone)}`;
}

export const ROLE_LABELS = {
  SUPER_ADMIN: 'Super admin',
  CLINIC_ADMIN: 'Clinic admin',
  DOCTOR: 'Doctor',
  NURSE: 'Nurse',
  RECEPTIONIST: 'Receptionist',
  LAB_TECHNICIAN: 'Lab technician',
};

export function roleLabel(role) {
  return ROLE_LABELS[role] || role || 'Member';
}

export const CLINIC_STATUS_LABELS = {
  ONBOARDING: 'Onboarding',
  ACTIVE: 'Active',
  SUSPENDED: 'Suspended',
};

export function clinicStatusLabel(status) {
  return CLINIC_STATUS_LABELS[status] || status || 'Unknown';
}

export const WEEKDAY_LABELS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

export function weekdayLabel(dayOfWeek) {
  return WEEKDAY_LABELS[dayOfWeek] || 'Day';
}

export function formatMoney(amount, currency = 'NPR') {
  if (amount === null || amount === undefined || amount === '') return 'No price set';
  const numeric = Number(amount);
  if (!Number.isFinite(numeric)) return `${currency} ${amount}`;
  return `${currency} ${numeric.toFixed(2)}`;
}
