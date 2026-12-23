import 'server-only';
import type { PoolClient } from 'pg';
import type { MediaTrustedActor } from '@/lib/media-intelligence/auth/session';
import {
  isPublicationPostgresConfigured,
  withPublicationActor,
  withPublicationService,
} from '@/lib/media-intelligence/publishers/pg';

/** Billing needs the Postgres database (it has no JSON fallback). */
export function isBillingDatabaseConfigured(): boolean {
  return isPublicationPostgresConfigured();
}

export function withBillingActor<T>(
  actor: MediaTrustedActor,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  return withPublicationActor(actor, (client) => fn(client));
}

/**
 * Trusted server code with no staff user: customer pages reached by a secret
 * token, and the Stripe webhook. Every call site must validate its input.
 */
export function withBillingService<T>(
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  return withPublicationService(fn);
}

const NUMERIC_FIELDS = new Set([
  'default_tax_rate',
  'default_deposit_percent',
  'card_surcharge_percent',
  'tax_rate',
  'subtotal',
  'taxable_subtotal',
  'tax_amount',
  'total',
  'deposit_percent',
  'deposit_fixed',
  'deposit_amount',
  'deposit_paid',
  'amount_paid',
  'balance_due',
  'quantity',
  'unit_price',
  'line_total',
  'amount',
  'surcharge_amount',
  'surcharge_percent',
  'refunded_amount',
  'total_charged',
  'length_ft',
  'labor_rate',
  'labor_subtotal',
  'supplies_subtotal',
  'default_labor_rate',
  'default_markup_percent',
  'unit_cost',
  'markup_percent',
  'sell_price',
  'supplies_cost',
  'supplies_sell',
  'labor_total',
  'margin',
]);

const DATE_FIELDS = new Set([
  'issue_date',
  'valid_until',
  'due_date',
  'deposit_due_date',
  'scheduled_date',
]);

function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** pg returns numeric as string and date as Date; normalize for the UI. */
export function normalizeRow<T>(row: Record<string, unknown>): T {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (value === null || value === undefined) {
      out[key] = value ?? null;
    } else if (NUMERIC_FIELDS.has(key)) {
      out[key] = Number(value);
    } else if (DATE_FIELDS.has(key) && value instanceof Date) {
      out[key] = toIsoDate(value);
    } else if (value instanceof Date) {
      out[key] = value.toISOString();
    } else {
      out[key] = value;
    }
  }
  return out as T;
}

export function normalizeRows<T>(rows: Record<string, unknown>[]): T[] {
  return rows.map((r) => normalizeRow<T>(r));
}

/** Turn a Postgres raise into a message safe to show staff. */
export function billingErrorMessage(error: unknown): string {
  const e = error as { code?: string; message?: string };
  if (e?.code === '42501') {
    return 'You do not have permission to do that.';
  }
  if (e?.code === '28000') return 'Please sign in again.';
  if (e?.code === '22023' || e?.code === 'P0002' || e?.code === '23505') {
    return e.message ?? 'That request could not be completed.';
  }
  if (e?.code === '23514') {
    return 'One of the values is out of range. Check amounts, percentages and dates.';
  }
  if (e?.code === '22P02') return 'One of the values is not valid.';
  return 'Something went wrong. Nothing was saved.';
}
