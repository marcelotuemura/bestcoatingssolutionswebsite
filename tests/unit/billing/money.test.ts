import { describe, expect, it } from 'vitest';
import {
  computeDeposit,
  computeTotals,
  formatUsd,
  sellPrice,
  toCents,
} from '@/lib/billing/money';

describe('billing money', () => {
  it('orders labor, supplies, surcharge, tax on (subtotal + surcharge), total', () => {
    // $1,000 subtotal: surcharge 3% = 30.00; tax 7% of 1,030 = 72.10; total 1,102.10
    const t = computeTotals(
      [{ quantity: 1, unitPrice: 1000, kind: 'other' }],
      7,
      3,
    );
    expect(t).toEqual({
      subtotal: 1000,
      laborSubtotal: 0,
      suppliesSubtotal: 1000,
      surchargeAmount: 30,
      taxBase: 1030,
      taxAmount: 72.1,
      total: 1102.1,
    });
    expect(toCents(t.total)).toBe(110210);
    // Setting switch: tax on the subtotal alone.
    const off = computeTotals(
      [{ quantity: 1, unitPrice: 1000, kind: 'other' }],
      7,
      3,
      false,
    );
    expect(off.taxAmount).toBe(70);
    expect(off.total).toBe(1100);
    // Tax 0 and surcharge 0 are allowed.
    expect(
      computeTotals([{ quantity: 1, unitPrice: 1000, kind: 'other' }], 0, 0)
        .total,
    ).toBe(1000);
  });

  it('splits labor (hours × rate) from supplies and rounds to the cent like Postgres', () => {
    const lines = [
      { quantity: 1.5, unitPrice: 130, kind: 'labor' },
      { quantity: 3, unitPrice: sellPrice(10, 30), kind: 'materials' },
    ];
    const t = computeTotals(lines, 7, 3);
    expect(t.laborSubtotal).toBe(195);
    expect(t.suppliesSubtotal).toBe(39);
    expect(t.surchargeAmount).toBe(7.02);
    expect(t.taxAmount).toBe(16.87); // 7% of 241.02 = 16.8714
    expect(t.total).toBe(257.89);
    // Half cents: 0.35 h × 130 = 45.50; surcharge 1.365 → 1.37; tax 3.2809 → 3.28
    const h = computeTotals(
      [{ quantity: 0.35, unitPrice: 130, kind: 'labor' }],
      7,
      3,
    );
    expect([h.subtotal, h.surchargeAmount, h.taxAmount, h.total]).toEqual([
      45.5, 1.37, 3.28, 50.15,
    ]);
  });

  it('prices supplies as cost × (1 + markup)', () => {
    expect(sellPrice(10, 30)).toBe(13);
    expect(sellPrice(4.99, 50)).toBe(7.49); // 7.485 rounds up
    expect(sellPrice(4.99, 100)).toBe(9.98);
    expect(sellPrice(0, 30)).toBe(0);
  });

  it('deposit on the new total, rounded like Postgres', () => {
    const t = computeTotals(
      [
        { quantity: 2, unitPrice: 50, kind: 'materials' },
        { quantity: 4, unitPrice: 130, kind: 'labor' },
      ],
      7,
      3,
    );
    expect(t.total).toBe(683.3);
    expect(computeDeposit(t.total, 'percent', 50, null)).toBe(341.65);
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
