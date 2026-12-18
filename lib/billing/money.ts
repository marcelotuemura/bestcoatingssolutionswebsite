/**
 * Money helpers for billing screens. The database is the source of truth for
 * every stored total; these mirror its rounding so the editor can preview
 * totals before saving and so Stripe amounts can be checked in tests.
 */

export const DEPOSIT_PERCENT_CHOICES = [0, 25, 35, 50, 100] as const;
export type DepositPercent = (typeof DEPOSIT_PERCENT_CHOICES)[number];

/** Round half away from zero to cents, like Postgres numeric round(x, 2). */
export function roundCents(value: number): number {
  const sign = value < 0 ? -1 : 1;
  return (sign * Math.round(Math.abs(value) * 100 + Number.EPSILON)) / 100;
}

export function toCents(value: number): number {
  return Math.round(roundCents(value) * 100);
}

export function formatUsd(value: number | string | null | undefined): string {
  const n = typeof value === 'string' ? Number(value) : (value ?? 0);
  return n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

export type DraftLine = {
  readonly quantity: number;
  readonly unitPrice: number;
  readonly taxable: boolean;
};

export type DocumentTotals = {
  readonly subtotal: number;
  readonly taxableSubtotal: number;
  readonly taxAmount: number;
  readonly total: number;
};

export function lineTotal(line: Pick<DraftLine, 'quantity' | 'unitPrice'>) {
  const qty = Math.round(line.quantity * 1000) / 1000;
  return roundCents(qty * roundCents(line.unitPrice));
}

export function computeTotals(
  lines: readonly DraftLine[],
  taxRatePercent: number,
): DocumentTotals {
  let subtotal = 0;
  let taxableSubtotal = 0;
  for (const line of lines) {
    const t = lineTotal(line);
    subtotal = roundCents(subtotal + t);
    if (line.taxable) taxableSubtotal = roundCents(taxableSubtotal + t);
  }
  const taxAmount = roundCents((taxableSubtotal * taxRatePercent) / 100);
  return {
    subtotal,
    taxableSubtotal,
    taxAmount,
    total: roundCents(subtotal + taxAmount),
  };
}

export function computeDeposit(
  total: number,
  mode: 'percent' | 'fixed',
  percent: number,
  fixed: number | null,
): number {
  if (mode === 'fixed') return Math.min(roundCents(fixed ?? 0), total);
  return roundCents((total * percent) / 100);
}

export type SurchargeBreakdown = {
  readonly amount: number;
  readonly surchargePercent: number;
  readonly surcharge: number;
  readonly totalCharged: number;
};

/** Card surcharge shown as its own line at checkout and on the receipt. */
export function computeSurcharge(
  amount: number,
  surchargePercent: number,
): SurchargeBreakdown {
  const base = roundCents(amount);
  const surcharge = roundCents((base * surchargePercent) / 100);
  return {
    amount: base,
    surchargePercent,
    surcharge,
    totalCharged: roundCents(base + surcharge),
  };
}
