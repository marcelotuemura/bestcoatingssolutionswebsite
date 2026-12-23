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
  // toPrecision(12) drops float noise (316.21 * 0.5 = 158.10499…) so a true
  // half cent rounds up, as Postgres numeric does.
  const cents = Number((Math.abs(value) * 100).toPrecision(12));
  return (sign * Math.round(cents)) / 100;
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
  /** 'labor' lines are hours × rate; everything else counts as supplies. */
  readonly kind?: string;
};

export type DocumentTotals = {
  readonly subtotal: number;
  readonly laborSubtotal: number;
  readonly suppliesSubtotal: number;
  readonly surchargeAmount: number;
  /** What the tax is figured on: subtotal (+ surcharge by default). */
  readonly taxBase: number;
  readonly taxAmount: number;
  readonly total: number;
};

export function lineTotal(line: Pick<DraftLine, 'quantity' | 'unitPrice'>) {
  const qty = Math.round(line.quantity * 1000) / 1000;
  return roundCents(qty * roundCents(line.unitPrice));
}

/** Sell price of a supply: cost × (1 + markup), to the cent. */
export function sellPrice(unitCost: number, markupPercent: number): number {
  return supplyPrice(unitCost, markupPercent);
}

/**
 * Price of a supply line. With unitsPerBox, the price of one unit out of the
 * box. Mirrors billing_supply_price in the database: divide once, then round.
 */
export function supplyPrice(
  unitCost: number,
  markupPercent: number,
  unitsPerBox = 1,
): number {
  const numerator = toCents(unitCost) * Math.round((100 + markupPercent) * 100);
  return roundCents(numerator / (1_000_000 * unitsPerBox));
}

/** Plain number as typed ("1200.50"); null for blank, "1,200", "$95", "abc". */
export function plainNumber(raw: string): number | null {
  const v = raw.trim();
  return /^(\d+\.?\d*|\.\d+)$/.test(v) ? Number(v) : null;
}

/**
 * Labor + supplies → surcharge (on the subtotal) → tax (on subtotal +
 * surcharge, unless taxOnSurcharge is off) → total. Mirrors
 * billing_recompute_* in the database.
 */
export function computeTotals(
  lines: readonly DraftLine[],
  taxRatePercent: number,
  surchargePercent = 0,
  taxOnSurcharge = true,
): DocumentTotals {
  let subtotal = 0;
  let laborSubtotal = 0;
  for (const line of lines) {
    const t = lineTotal(line);
    subtotal = roundCents(subtotal + t);
    if ((line.kind ?? 'labor') === 'labor')
      laborSubtotal = roundCents(laborSubtotal + t);
  }
  const surchargeAmount = roundCents((subtotal * surchargePercent) / 100);
  const taxBase = roundCents(subtotal + (taxOnSurcharge ? surchargeAmount : 0));
  const taxAmount = roundCents((taxBase * taxRatePercent) / 100);
  return {
    subtotal,
    laborSubtotal,
    suppliesSubtotal: roundCents(subtotal - laborSubtotal),
    surchargeAmount,
    taxBase,
    taxAmount,
    total: roundCents(subtotal + surchargeAmount + taxAmount),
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
