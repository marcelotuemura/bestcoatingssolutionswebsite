import { roundCents } from '@/lib/billing/money';
import type {
  BillingSettings,
  Invoice,
  DepositOption,
  PaymentOption,
} from '@/lib/billing/types';

export const PAYMENT_OPTIONS: readonly {
  readonly value: PaymentOption;
  readonly label: string;
}[] = [
  { value: 'card', label: 'Credit card' },
  { value: 'wire', label: 'Bank wire' },
  { value: 'zelle', label: 'Zelle' },
  { value: 'check', label: 'Check' },
  { value: 'cash', label: 'Cash' },
];

/** Invoices sent before payment options existed (null) still take cards. */
export function acceptsCard(
  invoice: Pick<Invoice, 'payment_methods'>,
): boolean {
  return invoice.payment_methods?.includes('card') ?? true;
}

/** Part of the deposit still to come; payments received count toward it. */
export function depositDue(
  invoice: Pick<Invoice, 'deposit_amount' | 'amount_paid' | 'balance_due'>,
): number {
  const due = roundCents((invoice.deposit_amount ?? 0) - invoice.amount_paid);
  return Math.max(0, Math.min(due, invoice.balance_due));
}

/**
 * "How to pay" lines for the customer. Null when the invoice has no choices,
 * so the general instructions from Settings are printed instead.
 */
export function howToPay(
  settings: Pick<
    BillingSettings,
    'company_name' | 'company_phone' | 'zelle_contact'
  >,
  invoice: Pick<Invoice, 'payment_methods'>,
): string[] | null {
  if (!invoice.payment_methods?.length) return null;
  const phone = settings.company_phone;
  const text: Record<PaymentOption, string> = {
    card: 'Credit card: pay online through the secure Stripe link on your invoice page.',
    wire: `Bank wire: call ${phone} for our bank details. We never send bank details, or changes to them, by email.`,
    zelle: settings.zelle_contact
      ? `Zelle: ${settings.zelle_contact}`
      : `Zelle: call ${phone} for the details.`,
    check: `Check: payable to ${settings.company_name}.`,
    cash: `Cash: call ${phone} to arrange it.`,
  };
  return PAYMENT_OPTIONS.filter((o) =>
    invoice.payment_methods!.includes(o.value),
  ).map((o) => text[o.value]);
}

/** Ways to pay the deposit offered when a customer accepts an estimate. */
export function depositOptions(cardAvailable: boolean) {
  const all: { value: DepositOption; label: string; hint: string }[] = [
    {
      value: 'card',
      label: 'Credit card',
      hint: 'Pay now on a secure Stripe page.',
    },
    {
      value: 'zelle',
      label: 'Zelle',
      hint: 'We show you where to send it.',
    },
    {
      value: 'wire',
      label: 'Bank wire',
      hint: 'Call us for our bank details.',
    },
  ];
  return all.filter((o) => o.value !== 'card' || cardAvailable);
}

export function isDepositOption(value: unknown): value is DepositOption {
  return value === 'card' || value === 'zelle' || value === 'wire';
}
