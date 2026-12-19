/**
 * Billing dates are shown in the shop's own time (Fort Lauderdale), not UTC.
 * Timestamps from Postgres are UTC; a payment taken at 9 pm Eastern must still
 * show the day it happened.
 */
export const BUSINESS_TIME_ZONE = 'America/New_York';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function parts(value: Date): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of new Intl.DateTimeFormat('en-US', {
    timeZone: BUSINESS_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(value)) {
    out[p.type] = p.value;
  }
  return out;
}

/** YYYY-MM-DD in shop time. Plain DATE values (no time) pass through as-is. */
export function localDate(value: string | Date): string {
  if (typeof value === 'string' && DATE_ONLY.test(value)) return value;
  const p = parts(typeof value === 'string' ? new Date(value) : value);
  return `${p.year}-${p.month}-${p.day}`;
}

/** YYYY-MM-DD HH:mm in shop time. */
export function localDateTime(value: string | Date): string {
  const p = parts(typeof value === 'string' ? new Date(value) : value);
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

/** Today in shop time, optionally moved by whole days (YYYY-MM-DD). */
export function todayLocal(offsetDays = 0, now: Date = new Date()): string {
  const [y, m, d] = localDate(now).split('-').map(Number) as [
    number,
    number,
    number,
  ];
  const shifted = new Date(Date.UTC(y, m - 1, d + offsetDays));
  return shifted.toISOString().slice(0, 10);
}

/**
 * A date picked by staff (YYYY-MM-DD) is stored at 17:00 UTC: the same
 * calendar day in both UTC and Eastern time, so it never shows a day early.
 */
export function pickedDateToTimestamp(value: string): string {
  return DATE_ONLY.test(value) ? `${value}T17:00:00Z` : value;
}
