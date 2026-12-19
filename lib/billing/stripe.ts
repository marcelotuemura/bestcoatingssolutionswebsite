import 'server-only';
import { randomBytes } from 'node:crypto';
import Stripe from 'stripe';
import { billingBaseUrl, resolveStripeMode } from '@/lib/billing/config';
import { toCents } from '@/lib/billing/money';
import type { PaymentLink } from '@/lib/billing/types';

let client: Stripe | null = null;

function stripe(): Stripe {
  const mode = resolveStripeMode();
  if (mode !== 'test' && mode !== 'live') {
    throw new Error('Stripe is not configured.');
  }
  if (!client) {
    client = new Stripe(process.env.STRIPE_SECRET_KEY!.trim());
  }
  return client;
}

export type CheckoutInput = {
  readonly link: PaymentLink;
  readonly documentNumber: string;
  readonly description: string;
  readonly customerEmail: string;
  readonly returnPath: string; // public page to return to, e.g. /c/invoice/<token>
};

export type CheckoutSessionResult = {
  readonly sessionId: string;
  readonly url: string;
  readonly expiresAt: Date;
  /** Where to send the customer's browser (differs from url in fake mode). */
  readonly redirectTo: string;
};

/**
 * Stripe-hosted Checkout: card numbers never touch this server.
 * The surcharge is its own line so the customer sees it before paying.
 */
export async function createCheckoutSession(
  input: CheckoutInput,
): Promise<CheckoutSessionResult> {
  const base = billingBaseUrl();
  const mode = resolveStripeMode();
  const purposeLabel =
    input.link.purpose === 'deposit'
      ? `Deposit — Estimate ${input.documentNumber}`
      : input.link.purpose === 'partial'
        ? `Partial payment — Invoice ${input.documentNumber}`
        : `Invoice ${input.documentNumber}`;

  if (mode === 'fake') {
    const id = `cs_test_fake${randomBytes(12).toString('hex')}`;
    return {
      sessionId: id,
      url: `https://checkout.stripe.com/c/pay/${id}`,
      expiresAt: new Date(Date.now() + 23 * 3600 * 1000),
      redirectTo: `${base}/c/fake-checkout/${input.link.id}`,
    };
  }

  const lineItems: Stripe.Checkout.SessionCreateParams.LineItem[] = [
    {
      quantity: 1,
      price_data: {
        currency: 'usd',
        unit_amount: toCents(input.link.amount),
        product_data: {
          name: purposeLabel,
          description: input.description.slice(0, 300) || undefined,
        },
      },
    },
  ];
  if (input.link.surcharge_amount > 0) {
    lineItems.push({
      quantity: 1,
      price_data: {
        currency: 'usd',
        unit_amount: toCents(input.link.surcharge_amount),
        product_data: {
          name: `Card surcharge (${input.link.surcharge_percent}%)`,
          description:
            'Added for card payments. Pay by check, Zelle or bank transfer to avoid it.',
        },
      },
    });
  }

  const expiresAt = new Date(Date.now() + 23 * 3600 * 1000);
  const session = await stripe().checkout.sessions.create(
    {
      mode: 'payment',
      // Card only: the surcharge applies to card payments. Link is switched
      // off because it can pay from a bank account (or Klarna) and would
      // still carry the card surcharge. Apple Pay / Google Pay stay: they are
      // always card-funded.
      allowed_payment_method_types: ['card'],
      wallet_options: { link: { display: 'never' } },
      line_items: lineItems,
      customer_email: input.customerEmail || undefined,
      client_reference_id: input.link.id,
      metadata: {
        bcs_payment_link_id: input.link.id,
        bcs_document: input.documentNumber,
      },
      payment_intent_data: {
        description: purposeLabel,
        metadata: {
          bcs_payment_link_id: input.link.id,
          bcs_document: input.documentNumber,
        },
      },
      success_url: `${base}${input.returnPath}?paid=1`,
      cancel_url: `${base}${input.returnPath}?cancelled=1`,
      expires_at: Math.floor(expiresAt.getTime() / 1000),
    },
    { idempotencyKey: `bcs-link-${input.link.id}` },
  );
  if (!session.url) throw new Error('Stripe did not return a checkout URL.');
  return {
    sessionId: session.id,
    url: session.url,
    expiresAt,
    redirectTo: session.url,
  };
}

export function verifyWebhook(
  rawBody: string,
  signature: string,
): Stripe.Event {
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!secret) throw new Error('STRIPE_WEBHOOK_SECRET is not set.');
  return Stripe.webhooks.constructEvent(rawBody, signature, secret);
}

export async function createStripeRefund(
  paymentIntentId: string,
  amount: number,
  paymentId: string,
): Promise<{ refundId: string }> {
  const refund = await stripe().refunds.create(
    {
      payment_intent: paymentIntentId,
      amount: toCents(amount),
      metadata: { bcs_payment_id: paymentId },
    },
    {
      idempotencyKey: `bcs-refund-${paymentId}-${toCents(amount)}-${Date.now()}`,
    },
  );
  return { refundId: refund.id };
}
