export const IST_TIME_ZONE = 'Asia/Kolkata';

const DAY_KEYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * Return IST calendar fields for a given Date.
 */
export function getIstParts(date = new Date()) {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: IST_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const map = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== 'literal') {
      map[part.type] = part.value;
    }
  }
  const hour = Number(map.hour) % 24;
  const minute = Number(map.minute);
  const second = Number(map.second);
  const dayName = DAY_KEYS.includes(map.weekday) ? map.weekday : DAY_KEYS[0];
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    dateKey: `${map.year}-${map.month}-${map.day}`,
    dayName,
    hour,
    minute,
    second,
    minutesOfDay: hour * 60 + minute,
    hhmm: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
  };
}

/**
 * Parse "HH:MM" (or ISO timestamp with offset) into minutes of day (0..1439).
 * Returns null if input cannot be parsed.
 */
export function parseTimeToMinutes(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const trimmed = value.trim();

  // ISO datetime like "2026-12-25T06:28:00+05:30" or with Z
  if (trimmed.includes('T')) {
    const dt = new Date(trimmed);
    if (!Number.isNaN(dt.getTime())) {
      return getIstParts(dt).minutesOfDay;
    }
  }

  // "HH:MM" or "HH:MM:SS"
  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(trimmed);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

/**
 * Format minutes since midnight (wraps cleanly across midnight) to "HH:MM" 24h.
 */
export function formatMinutes(totalMinutes) {
  const normalized = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * Format minutes since midnight to 12-hour clock like "6:28 AM".
 */
export function formatMinutes12h(totalMinutes) {
  const normalized = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h24 = Math.floor(normalized / 60);
  const m = normalized % 60;
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 || 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

/**
 * Compute forward minute delta from `fromMin` to `toMin` handling midnight wrap.
 * Treats deltas >= 720 as having passed (returns negative in [-720, -1]).
 */
export function signedMinuteDiff(targetMin, referenceMin) {
  let diff = targetMin - referenceMin;
  if (diff > 720) diff -= 1440;
  if (diff < -720) diff += 1440;
  return diff;
}

/**
 * Convert an IST dateKey ("YYYY-MM-DD") and "HH:MM" to a JS Date object.
 */
export function istDateTimeToDate(dateKey, hhmm) {
  return new Date(`${dateKey}T${hhmm}:00+05:30`);
}

/**
 * Current month key in IST, e.g. "2026-12".
 */
export function getIstMonthKey(date = new Date()) {
  const parts = getIstParts(date);
  return `${parts.year}-${String(parts.month).padStart(2, '0')}`;
}
