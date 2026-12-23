import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { resolveEmailMode, resolveStripeMode } from '@/lib/billing/config';
import {
  estimateEmail,
  invoiceEmail,
  receiptEmail,
} from '@/lib/billing/templates';
import type {
  BillingSettings,
  Customer,
  Estimate,
  Invoice,
} from '@/lib/billing/types';

const ENV_KEYS = [
  'STRIPE_SECRET_KEY',
  'BILLING_STRIPE_MODE',
  'BILLING_STRIPE_ALLOW_LIVE',
  'VERCEL_ENV',
  'BILLING_EMAIL_MODE',
  'RESEND_API_KEY',
  'BILLING_EMAIL_FROM',
] as const;
const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe('stripe mode', () => {
  it('is off without keys', () => {
    for (const k of ENV_KEYS) delete process.env[k];
    expect(resolveStripeMode()).toBe('off');
  });
  it('uses test mode for sk_test keys', () => {
    process.env.STRIPE_SECRET_KEY = 'sk_test_abc';
    expect(resolveStripeMode()).toBe('test');
  });
  it('refuses live keys unless the owner allows live', () => {
    process.env.STRIPE_SECRET_KEY = 'sk_live_abc';
    delete process.env.BILLING_STRIPE_ALLOW_LIVE;
    expect(resolveStripeMode()).toBe('off');
    process.env.BILLING_STRIPE_ALLOW_LIVE = 'true';
    expect(resolveStripeMode()).toBe('live');
  });
  it('never allows the fake stand-in on Vercel', () => {
    process.env.BILLING_STRIPE_MODE = 'fake';
    process.env.VERCEL_ENV = 'preview';
    delete process.env.STRIPE_SECRET_KEY;
    expect(resolveStripeMode()).toBe('off');
    delete process.env.VERCEL_ENV;
    expect(resolveStripeMode()).toBe('fake');
  });
});

describe('email mode', () => {
  it('stays in test mode unless live is switched on with key and sender', () => {
    for (const k of ENV_KEYS) delete process.env[k];
    expect(resolveEmailMode()).toBe('test');
    process.env.BILLING_EMAIL_MODE = 'live';
    process.env.RESEND_API_KEY = 're_x';
    expect(resolveEmailMode()).toBe('test');
    process.env.BILLING_EMAIL_FROM = 'Billing <billing@example.com>';
    expect(resolveEmailMode()).toBe('live');
  });
});

const settings: BillingSettings = {
  company_name: 'Best Coatings Solutions',
  company_address: 'Fort Lauderdale, FL',
  company_phone: '305-747-8352',
  company_email: 'info@bestcoatingssolutions.com',
  company_website: 'https://bestcoatingssolutions.com',
  default_tax_rate: 7,
  default_deposit_percent: 50,
  card_surcharge_percent: 3,
  card_surcharge_enabled: true,
  payment_instructions: 'Checks payable to Best Coatings Solutions LLC.',
  zelle_contact: '305-747-8352',
  estimate_terms: '',
  invoice_terms: '',
  estimate_valid_days: 30,
  invoice_due_days: 30,
  default_labor_rate: 130,
  default_markup_percent: 30,
  tax_on_surcharge: true,
};
const customer = {
  id: 'c1',
  display_name: 'Jane <Boater>',
  email: 'jane@example.test',
} as Customer;

describe('email templates', () => {
  it('estimate email has accept and deposit links and escapes names', () => {
    const mail = estimateEmail({
      settings,
      customer,
      craft: null,
      estimate: {
        number: 'EST-1001',
        title: 'Hull polish',
        total: 316.21,
        surcharge_percent: 3,
        surcharge_amount: 9.21,
        deposit_amount: 158.11,
        deposit_paid: 0,
        valid_until: '2027-01-17',
      } as Estimate,
      viewUrl: 'https://x.test/c/estimate/t',
      payDepositUrl: 'https://x.test/c/pay/estimate/t',
    });
    expect(mail.subject).toBe('Estimate EST-1001 from Best Coatings Solutions');
    expect(mail.html).toContain('Review and accept estimate');
    expect(mail.html).toContain('Pay $158.11 deposit now');
    expect(mail.html).toContain('Jane &lt;Boater&gt;'.split(' ')[0]);
    expect(mail.html).not.toContain('<Boater>');
    expect(mail.text).toContain(
      'Pay deposit now: https://x.test/c/pay/estimate/t',
    );
    expect(mail.html).toContain('Includes surcharge (3%)');
    expect(mail.html).toContain('$9.21');
    expect(mail.text).toContain('includes 3% surcharge, $9.21');
  });

  it('invoice email shows credited deposit and balance', () => {
    const mail = invoiceEmail({
      settings,
      customer,
      craft: null,
      invoice: {
        number: 'INV-1001',
        title: '',
        total: 307,
        surcharge_percent: 0,
        surcharge_amount: 0,
        amount_paid: 153.5,
        balance_due: 153.5,
        due_date: '2027-01-17',
      } as Invoice,
      viewUrl: 'https://x.test/c/invoice/t',
      payUrl: 'https://x.test/c/pay/invoice/t',
    });
    expect(mail.html).toContain('−$153.50');
    expect(mail.html).toContain('Pay $153.50 by card');
    expect(mail.text).toContain('Balance due $153.50');
    expect(mail.html).not.toContain('surcharge');
  });

  it('invoice email asks for the deposit and prints only the chosen ways to pay', () => {
    const invoice = {
      number: 'INV-1003',
      title: '',
      total: 1000,
      surcharge_percent: 0,
      surcharge_amount: 0,
      amount_paid: 0,
      balance_due: 1000,
      deposit_amount: 500,
      deposit_due_date: '2027-01-05',
      due_date: '2027-01-17',
      payment_methods: ['wire', 'card'],
    } as unknown as Invoice;
    const base = {
      settings,
      customer,
      craft: null,
      viewUrl: 'https://x.test/v',
    };
    const mail = invoiceEmail({
      ...base,
      invoice,
      payUrl: 'https://x.test/c/pay/invoice/t?deposit=1',
    });
    expect(mail.html).toContain('Pay $500.00 deposit by card');
    expect(mail.text).toContain('Deposit due by 2027-01-05: $500.00');
    expect(mail.text).toContain('Bank wire: call 305-747-8352');
    expect(mail.text).not.toContain('Zelle');
    expect(mail.text).not.toContain('Checks payable');
    // Once the deposit is in, the email is about the balance again.
    const later = invoiceEmail({
      ...base,
      invoice: { ...invoice, amount_paid: 500, balance_due: 500 },
      payUrl: 'https://x.test/c/pay/invoice/t',
    });
    expect(later.html).toContain('Pay $500.00 by card');
    expect(later.text).not.toContain('Deposit due');
  });

  it('receipt shows the surcharge as its own line', () => {
    const mail = receiptEmail({
      settings,
      customer,
      documentLabel: 'invoice INV-1001',
      amount: 153.5,
      surcharge: 4.61,
      surchargePercent: 3,
      paidAt: '2026-12-18T10:00:00Z',
      reference: 'abc',
      balanceAfter: 0,
      viewUrl: 'https://x.test',
    });
    expect(mail.html).toContain('Card surcharge (3%)');
    expect(mail.html).toContain('$4.61');
    expect(mail.html).toContain('$158.11');
  });
});
