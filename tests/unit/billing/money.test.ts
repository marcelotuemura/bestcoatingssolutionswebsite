import { describe, expect, it } from 'vitest';
import {
  computeDeposit,
  computeSurcharge,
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
      total: 307,
    });
  });

  it('computes the 50% default deposit and fixed deposits capped at total', () => {
    expect(computeDeposit(307, 'percent', 50, null)).toBe(153.5);
    expect(computeDeposit(307, 'percent', 35, null)).toBe(107.45);
    expect(computeDeposit(307, 'fixed', 0, 500)).toBe(307);
    expect(computeDeposit(307, 'percent', 0, null)).toBe(0);
  });

  it('adds a 3% card surcharge as its own amount', () => {
    expect(computeSurcharge(153.5, 3)).toEqual({
      amount: 153.5,
      surchargePercent: 3,
      surcharge: 4.61,
      totalCharged: 158.11,
    });
    expect(toCents(158.11)).toBe(15811);
    expect(computeSurcharge(1000, 0).totalCharged).toBe(1000);
  });

  it('formats US dollars', () => {
    expect(formatUsd(1234.5)).toBe('$1,234.50');
    expect(formatUsd('7')).toBe('$7.00');
  });
});
