/**
 * Business hours — single source of truth for the Contact page, structured
 * data and llms.txt. Confirmed by the owner on 2026-12-22.
 */
interface BusinessDay {
  readonly id: string;
  readonly daysKey: 'weekdays' | 'saturday' | 'sunday';
  /** schema.org day names covered by this row. */
  readonly schemaDays: readonly string[];
  /** 24-hour `HH:MM`, or null when closed. */
  readonly open: string | null;
  readonly close: string | null;
}

const days: readonly BusinessDay[] = [
  {
    id: 'mon-fri',
    daysKey: 'weekdays',
    schemaDays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
    open: '08:00',
    close: '16:00',
  },
  {
    id: 'sat',
    daysKey: 'saturday',
    schemaDays: ['Saturday'],
    open: null,
    close: null,
  },
  {
    id: 'sun',
    daysKey: 'sunday',
    schemaDays: ['Sunday'],
    open: null,
    close: null,
  },
];

export const businessHours = {
  timezone: 'America/New_York',
  timezoneLabel: 'Eastern Time',
  days,
} as const;

export type BusinessHours = typeof businessHours;
