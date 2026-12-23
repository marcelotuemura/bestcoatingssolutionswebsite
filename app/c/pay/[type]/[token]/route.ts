import { NextResponse } from 'next/server';
import { isBillingDatabaseConfigured } from '@/lib/billing/db';
import { startPublicCheckout } from '@/lib/billing/service';

export const dynamic = 'force-dynamic';

/**
 * Stable pay link used in emails: creates a fresh Stripe Checkout Session on
 * each click (sessions expire after 24h), then redirects to Stripe.
 * ?amount=123.45 on an invoice pays part of the balance; ?deposit=1 pays what
 * is still open of its deposit.
 */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ type: string; token: string }> },
) {
  const { type, token } = await params;
  const back =
    type === 'estimate' ? `/c/estimate/${token}` : `/c/invoice/${token}`;
  const origin = new URL(req.url).origin;
  if (
    !isBillingDatabaseConfigured() ||
    (type !== 'estimate' && type !== 'invoice')
  ) {
    return new NextResponse('Not found', { status: 404 });
  }
  if (!/^[0-9a-f]{64}$/.test(token))
    return new NextResponse('Not found', { status: 404 });

  let partial: number | 'deposit' | null = null;
  const query = new URL(req.url).searchParams;
  const raw = query.get('amount');
  if (type === 'invoice' && query.get('deposit')) {
    partial = 'deposit';
  } else if (type === 'invoice' && raw) {
    if (!/^\d+(\.\d{1,2})?$/.test(raw.trim())) {
      return NextResponse.redirect(
        new URL(
          `${back}?error=${encodeURIComponent('Enter an amount like 250 or 250.00.')}`,
          origin,
        ),
        303,
      );
    }
    partial = Number(raw);
  }

  const result = await startPublicCheckout(type, token, partial);
  if (!result.ok) {
    return NextResponse.redirect(
      new URL(`${back}?error=${encodeURIComponent(result.error)}`, origin),
      303,
    );
  }
  return NextResponse.redirect(result.redirectTo, 303);
}
