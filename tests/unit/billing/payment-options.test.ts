import { describe, expect, it } from 'vitest';
import {
  acceptsCard,
  depositDue,
  howToPay,
} from '@/lib/billing/payment-options';
import type { Invoice } from '@/lib/billing/types';

const settings = {
  company_name: 'Best Coatings Solutions',
  company_phone: '305-747-8352',
  zelle_contact: '',
};

describe('invoice payment options', () => {
  it('leaves invoices from before this feature as they were', () => {
    // Also the shape read before the database update is applied.
    const old = { amount_paid: 0, balance_due: 90 } as Invoice;
    expect(acceptsCard(old)).toBe(true);
    expect(howToPay(settings, old)).toBeNull();
    expect(depositDue(old)).toBe(0);
  });

  it('lists the chosen ways in a fixed order, with no bank details', () => {
    const invoice = { payment_methods: ['cash', 'zelle', 'wire'] } as Pick<
      Invoice,
      'payment_methods'
    >;
    const lines = howToPay(settings, invoice)!;
    expect(lines.map((l) => l.split(':')[0])).toEqual([
      'Bank wire',
      'Zelle',
      'Cash',
    ]);
    expect(lines[0]).toContain('call 305-747-8352');
    expect(lines[1]).toBe('Zelle: call 305-747-8352 for the details.');
    expect(acceptsCard(invoice)).toBe(false);
  });

  it('counts money received toward the deposit and never exceeds the balance', () => {
    const due = (deposit_amount: number, amount_paid: number, total: number) =>
      depositDue({
        deposit_amount,
        amount_paid,
        balance_due: total - amount_paid,
      });
    expect(due(500, 0, 1000)).toBe(500);
    expect(due(500, 120.1, 1000)).toBe(379.9);
    expect(due(500, 700, 1000)).toBe(0);
    expect(due(1000, 0, 1000)).toBe(1000);
  });
});
