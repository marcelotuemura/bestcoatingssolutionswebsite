import { describe, expect, it } from 'vitest';
import {
  localDate,
  localDateTime,
  pickedDateToTimestamp,
  todayLocal,
} from '@/lib/billing/dates';

describe('billing dates (shop time, America/New_York)', () => {
  it('shows a late-evening Eastern payment on its own day', () => {
    // 23:20 EST on Dec 18 is 04:20 UTC on Dec 19.
    expect(localDate('2026-12-19T04:20:00Z')).toBe('2026-12-18');
    expect(localDateTime('2026-12-19T04:20:00Z')).toBe('2026-12-18 23:20');
  });

  it('handles daylight saving time', () => {
    // 20:30 EDT on Jul 4 is 00:30 UTC on Jul 5.
    expect(localDate('2026-07-05T00:30:00Z')).toBe('2026-07-04');
    expect(localDateTime('2026-07-05T00:30:00+00:00')).toBe('2026-07-04 20:30');
  });

  it('leaves plain DATE values alone', () => {
    expect(localDate('2026-12-18')).toBe('2026-12-18');
  });

  it('computes today and offsets in shop time', () => {
    const lateEvening = new Date('2026-12-19T04:20:00Z');
    expect(todayLocal(0, lateEvening)).toBe('2026-12-18');
    expect(todayLocal(30, lateEvening)).toBe('2027-01-17');
  });

  it('stores a picked date so it reads as the same day everywhere', () => {
    const ts = pickedDateToTimestamp('2026-12-18');
    expect(localDate(ts)).toBe('2026-12-18');
    expect(ts.slice(0, 10)).toBe('2026-12-18');
    expect(pickedDateToTimestamp('')).toBe('');
  });
});
