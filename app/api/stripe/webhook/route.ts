import { NextResponse } from 'next/server';
import type Stripe from 'stripe';
import { isBillingDatabaseConfigured } from '@/lib/billing/db';
import {
  recordChargeRefunded,
  recordCheckoutCompleted,
} from '@/lib/billing/service';
import { verifyWebhook } from '@/lib/billing/stripe';

export const dynamic = 'force-dynamic';

/**
 * Stripe webhook. Signature verified with STRIPE_WEBHOOK_SECRET on the raw
 * body; every event id is recorded once (billing_stripe_events), so retries
 * and duplicates never double-count. Amounts are checked against the
 * payment link before anything is marked paid.
 */
export async function POST(req: Request) {
  if (!isBillingDatabaseConfigured()) {
    return NextResponse.json({ error: 'not configured' }, { status: 503 });
  }
  const signature = req.headers.get('stripe-signature');
  if (!signature)
    return NextResponse.json({ error: 'missing signature' }, { status: 400 });
  const raw = await req.text();

  let event: Stripe.Event;
  try {
    event = verifyWebhook(raw, signature);
  } catch {
    return NextResponse.json({ error: 'invalid signature' }, { status: 400 });
  }

  try {
    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded': {
        const session = event.data.object as Stripe.Checkout.Session;
        if (session.payment_status !== 'paid') {
          return NextResponse.json({ received: true, outcome: 'not_paid_yet' });
        }
        const pi =
          typeof session.payment_intent === 'string'
            ? session.payment_intent
            : session.payment_intent?.id;
        if (!pi)
          return NextResponse.json({
            received: true,
            outcome: 'no_payment_intent',
          });
        const outcome = await recordCheckoutCompleted({
          eventId: event.id,
          sessionId: session.id,
          paymentIntentId: pi,
          amountTotalCents: session.amount_total ?? 0,
          customerName: session.customer_details?.name ?? '',
        });
        return NextResponse.json({ received: true, outcome });
      }
      case 'charge.refunded': {
        const charge = event.data.object as Stripe.Charge;
        const pi =
          typeof charge.payment_intent === 'string'
            ? charge.payment_intent
            : charge.payment_intent?.id;
        if (!pi)
          return NextResponse.json({
            received: true,
            outcome: 'no_payment_intent',
          });
        const refundIds = (charge.refunds?.data ?? []).map((r) => r.id);
        const outcome = await recordChargeRefunded({
          eventId: event.id,
          paymentIntentId: pi,
          amountRefundedCents: charge.amount_refunded,
          refundIds,
        });
        return NextResponse.json({ received: true, outcome });
      }
      default:
        return NextResponse.json({ received: true, outcome: 'ignored' });
    }
  } catch {
    // 500 makes Stripe retry later; the event id is not stored when the
    // transaction rolled back, so the retry is processed normally.
    return NextResponse.json({ error: 'processing failed' }, { status: 500 });
  }
}
