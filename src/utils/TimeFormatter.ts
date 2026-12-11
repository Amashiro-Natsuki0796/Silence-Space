/**
 * Local-time formatting helpers used by the terminal shell.
 *
 * Everything is computed from the passed-in `Date` (never from a global clock)
 * so command modules stay deterministic under test. The `Intl` path is wrapped
 * in try/catch because exotic environments can lack it or the requested locale.
 */

const WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/** Local clock time, `HH:mm:ss`. */
export function formatTime(date: Date): string {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

/** Local calendar date, `YYYY-MM-DD`. */
export function formatDate(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/**
 * Long human-readable local date, e.g. `Thursday, 10 December 2026`.
 * Uses `Intl` with the `en-US` locale and reassembles the parts in
 * `weekday, day month year` order; falls back to hard-coded English names if
 * `Intl` is unavailable or throws.
 */
export function formatLongDate(date: Date): string {
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
    const parts = formatter.formatToParts(date);
    const pick = (type: Intl.DateTimeFormatPartTypes): string =>
      parts.find((part) => part.type === type)?.value ?? '';

    const weekday = pick('weekday');
    const day = pick('day');
    const month = pick('month');
    const year = pick('year');

    if (weekday && day && month && year) return `${weekday}, ${day} ${month} ${year}`;
  } catch {
    // Fall through to the manual formatter below.
  }

  const fallbackWeekday = WEEKDAYS[date.getDay()] ?? '';
  const fallbackMonth = MONTHS[date.getMonth()] ?? '';
  return `${fallbackWeekday}, ${date.getDate()} ${fallbackMonth} ${date.getFullYear()}`;
}

/** `[HH:mm:ss] message`, the shape used for login records. */
export function formatStampedLine(date: Date, message: string): string {
  return `[${formatTime(date)}] ${message}`;
}
