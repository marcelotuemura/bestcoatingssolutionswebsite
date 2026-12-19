import { notFound } from 'next/navigation';
import { PaperView } from '@/components/billing/PaperView';
import { resolveStripeMode } from '@/lib/billing/config';
import {
  isBillingDatabaseConfigured,
  withBillingService,
} from '@/lib/billing/db';
import { computeSurcharge, formatUsd } from '@/lib/billing/money';
import { getInvoiceBundleByToken } from '@/lib/billing/repo';
import { invoicePayPath } from '@/lib/billing/service';
import { localDate } from '@/lib/billing/dates';

export const dynamic = 'force-dynamic';

export default async function CustomerInvoicePage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { token } = await params;
  const sp = await searchParams;
  if (!isBillingDatabaseConfigured()) notFound();
  const bundle = await withBillingService((c) =>
    getInvoiceBundleByToken(c, token),
  );
  if (!bundle) notFound();
  const inv = bundle.doc;
  const s = bundle.settings;
  const open = inv.status === 'sent' || inv.status === 'partially_paid';
  const canPay =
    open && inv.balance_due >= 0.5 && resolveStripeMode() !== 'off';
  const pct = s.card_surcharge_enabled ? s.card_surcharge_percent : 0;
  const surcharge = computeSurcharge(inv.balance_due, pct).surcharge;

  return (
    <main className="mx-auto max-w-[880px] px-4 py-6">
      {sp.paid ? (
        <p
          className="mb-4 border-l-4 border-[#1f6f3f] bg-white px-3 py-2 text-sm text-[#1f6f3f]"
          role="status"
          data-testid="customer-paid"
        >
          Payment received — thank you. A receipt is on its way by email. (It
          can take a few seconds to show here.)
        </p>
      ) : null}
      {sp.cancelled ? (
        <p
          className="mb-4 border-l-4 border-[#c48a1c] bg-white px-3 py-2 text-sm"
          role="status"
        >
          Card payment cancelled. Nothing was charged.
        </p>
      ) : null}
      {sp.error ? (
        <p
          className="mb-4 border-l-4 border-[#a12a2a] bg-white px-3 py-2 text-sm text-[#a12a2a]"
          role="alert"
        >
          {sp.error}
        </p>
      ) : null}
      {inv.status === 'paid' ? (
        <p
          className="mb-4 border-l-4 border-[#1f6f3f] bg-white px-3 py-2 text-sm"
          data-testid="invoice-paid-banner"
        >
          Paid in full{inv.paid_at ? ` on ${localDate(inv.paid_at)}` : ''}.
          Thank you.
        </p>
      ) : null}

      {canPay ? (
        <section
          className="mb-5 border border-[#d7dde4] bg-white p-5"
          data-testid="customer-actions"
        >
          <div className="flex flex-wrap items-start justify-between gap-6">
            <div className="min-w-[260px] flex-1">
              <h2 className="text-base font-semibold">
                Pay the balance by card
              </h2>
              <dl className="mt-2 space-y-0.5 text-sm">
                <div className="flex justify-between">
                  <dt>Balance due</dt>
                  <dd>{formatUsd(inv.balance_due)}</dd>
                </div>
                {surcharge > 0 ? (
                  <div className="flex justify-between text-[#5b6675]">
                    <dt>Card surcharge ({pct}%)</dt>
                    <dd>{formatUsd(surcharge)}</dd>
                  </div>
                ) : null}
                <div className="flex justify-between border-t border-[#0a1a2f] pt-1 font-semibold">
                  <dt>You pay</dt>
                  <dd>{formatUsd(inv.balance_due + surcharge)}</dd>
                </div>
              </dl>
              <a
                href={invoicePayPath(token)}
                className="mt-3 inline-block bg-[#0a1a2f] px-4 py-2 text-sm font-semibold text-white hover:bg-[#163254]"
                data-testid="pay-balance"
              >
                Pay {formatUsd(inv.balance_due + surcharge)}
              </a>
            </div>
            <form
              action={invoicePayPath(token)}
              method="get"
              className="min-w-[220px] space-y-2"
            >
              <h2 className="text-base font-semibold">
                Pay a different amount
              </h2>
              <label className="block text-xs text-[#5b6675]" htmlFor="amount">
                Amount (before surcharge)
              </label>
              <input
                id="amount"
                name="amount"
                inputMode="decimal"
                required
                pattern="[0-9]+(\.[0-9]{1,2})?"
                className="w-full border border-[#cbd3dc] px-2 py-1.5 text-sm"
              />
              <button
                type="submit"
                className="border border-[#0a1a2f] bg-white px-4 py-2 text-sm font-semibold hover:bg-[#f4f6f8]"
              >
                Continue to card payment
              </button>
            </form>
          </div>
          <p className="mt-3 text-xs text-[#5b6675]">
            Secure card page by Stripe.
            {pct
              ? ` A ${pct}% card surcharge is added and shown before you pay.`
              : ''}{' '}
            To avoid it, pay by check, Zelle or transfer (see How to pay).
          </p>
        </section>
      ) : null}

      <PaperView kind="invoice" bundle={bundle} />
      <p className="mt-3 text-center text-xs">
        <a
          className="text-[#0066cc] underline"
          href={`/c/invoice/${token}/pdf`}
        >
          Download PDF
        </a>
      </p>
    </main>
  );
}
