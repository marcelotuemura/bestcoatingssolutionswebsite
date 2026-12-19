import { describe, expect, it } from 'vitest';
import {
  computeDeposit,
  computeTotals,
  formatUsd,
  toCents,
} from '@/lib/billing/money';

describe('billing money', () => {
  it('matches the database totals for mixed taxable lines', () => {
    const t = computeTotals(
      [
        { quantity: 2, unitPrice: 50, taxable: true },
        { quantity: 4, unitPrice: 50, taxable: false },
      ],
      7,
    );
    expect(t).toEqual({
      subtotal: 300,
      taxableSubtotal: 100,
      taxAmount: 7,
      surchargeAmount: 0,
      total: 307,
    });
  });

  it('adds the surcharge line after tax: (subtotal + tax) x %', () => {
    const lines = [
      { quantity: 2, unitPrice: 50, taxable: true },
      { quantity: 4, unitPrice: 50, taxable: false },
    ];
    const t = computeTotals(lines, 7, 3);
    expect(t.surchargeAmount).toBe(9.21);
    expect(t.total).toBe(316.21);
    expect(toCents(t.total)).toBe(31621);
    // 50% deposit of the surcharged total, rounded like Postgres.
    expect(computeDeposit(t.total, 'percent', 50, null)).toBe(158.11);
    // 0% removes it.
    expect(computeTotals(lines, 7, 0).total).toBe(307);
    // Edited per document, e.g. 2.5%.
    expect(computeTotals(lines, 7, 2.5).surchargeAmount).toBe(7.68);
  });

  it('computes the 50% default deposit and fixed deposits capped at total', () => {
    expect(computeDeposit(307, 'percent', 50, null)).toBe(153.5);
    expect(computeDeposit(307, 'percent', 35, null)).toBe(107.45);
    expect(computeDeposit(307, 'fixed', 0, 500)).toBe(307);
    expect(computeDeposit(307, 'percent', 0, null)).toBe(0);
  });

  it('formats US dollars', () => {
    expect(formatUsd(1234.5)).toBe('$1,234.50');
    expect(formatUsd('7')).toBe('$7.00');
  });
});
