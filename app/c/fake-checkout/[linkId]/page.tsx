import { notFound, redirect } from 'next/navigation';
import { formatUsd } from '@/lib/billing/money';
import {
  completeFakeCheckout,
  getFakeCheckoutLink,
} from '@/lib/billing/service';

export const dynamic = 'force-dynamic';

async function payAction(form: FormData) {
  'use server';
  const id = String(form.get('link_id') ?? '');
  const result = await completeFakeCheckout(id);
  if (!result) notFound();
  redirect(`${result.returnPath}?paid=1`);
}

/**
 * Local stand-in for Stripe Checkout, used only by automated tests when no
 * Stripe test keys are configured (BILLING_STRIPE_MODE=fake, never on Vercel).
 */
export default async function FakeCheckoutPage({
  params,
}: {
  params: Promise<{ linkId: string }>;
}) {
  const { linkId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(linkId)) notFound();
  const link = await getFakeCheckoutLink(linkId);
  if (!link || link.status !== 'open') notFound();
  return (
    <main className="mx-auto max-w-md px-4 py-10">
      <p className="mb-4 border-l-4 border-[#c48a1c] bg-white px-3 py-2 text-sm">
        Test checkout — no card is charged. This page exists only in local
        automated tests.
      </p>
      <section
        className="border border-[#d7dde4] bg-white p-5"
        data-testid="fake-checkout"
      >
        <dl className="space-y-1 text-sm">
          <div className="flex justify-between">
            <dt>{link.purpose === 'deposit' ? 'Deposit' : 'Payment'}</dt>
            <dd data-testid="fake-amount">{formatUsd(link.amount)}</dd>
          </div>
          {link.surcharge_amount > 0 ? (
            <div className="flex justify-between">
              <dt>Card surcharge ({link.surcharge_percent}%)</dt>
              <dd data-testid="fake-surcharge">
                {formatUsd(link.surcharge_amount)}
              </dd>
            </div>
          ) : null}
          <div className="flex justify-between border-t border-[#0a1a2f] pt-1 font-semibold">
            <dt>Total</dt>
            <dd data-testid="fake-total">{formatUsd(link.total_charged)}</dd>
          </div>
        </dl>
        <form action={payAction} className="mt-4">
          <input type="hidden" name="link_id" value={link.id} />
          <button
            type="submit"
            className="bg-[#0a1a2f] px-4 py-2 text-sm font-semibold text-white"
            data-testid="fake-pay"
          >
            Pay (test)
          </button>
        </form>
      </section>
    </main>
  );
}
