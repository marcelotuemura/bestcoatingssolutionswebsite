import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { PaperView } from '@/components/billing/PaperView';
import { resolveStripeMode } from '@/lib/billing/config';
import {
  isBillingDatabaseConfigured,
  withBillingService,
} from '@/lib/billing/db';
import { computeSurcharge, formatUsd } from '@/lib/billing/money';
import { getEstimateBundleByToken } from '@/lib/billing/repo';
import { acceptEstimatePublic, estimatePayPath } from '@/lib/billing/service';
import { todayLocal } from '@/lib/billing/dates';

export const dynamic = 'force-dynamic';

async function acceptAction(form: FormData) {
  'use server';
  const token = String(form.get('token') ?? '');
  const name = String(form.get('name') ?? '');
  if (form.get('agree') !== 'on') {
    redirect(
      `/c/estimate/${token}?error=${encodeURIComponent('Please tick the box to confirm.')}`,
    );
  }
  const h = await headers();
  const ip =
    h.get('x-forwarded-for')?.split(',')[0]?.trim() || h.get('x-real-ip') || '';
  const r = await acceptEstimatePublic(token, name, ip);
  redirect(
    `/c/estimate/${token}?${r.ok ? 'accepted=1' : `error=${encodeURIComponent(r.error)}`}`,
  );
}

export default async function CustomerEstimatePage({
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
    getEstimateBundleByToken(c, token),
  );
  if (!bundle) notFound();
  const e = bundle.doc;
  const s = bundle.settings;
  const depositDue = Math.max(0, e.deposit_amount - e.deposit_paid);
  const canPay =
    depositDue >= 0.5 &&
    (e.status === 'sent' || e.status === 'accepted') &&
    resolveStripeMode() !== 'off';
  const surcharge = computeSurcharge(
    depositDue,
    s.card_surcharge_enabled ? s.card_surcharge_percent : 0,
  ).surcharge;
  const expired = e.valid_until < todayLocal();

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
      {sp.accepted ? (
        <p
          className="mb-4 border-l-4 border-[#1f6f3f] bg-white px-3 py-2 text-sm text-[#1f6f3f]"
          role="status"
        >
          Thank you — the estimate is accepted. We will call you to schedule the
          work.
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

      {e.status === 'sent' || canPay ? (
        <section
          className="mb-5 border border-[#d7dde4] bg-white p-5"
          data-testid="customer-actions"
        >
          <div className="flex flex-wrap items-start justify-between gap-6">
            {e.status === 'sent' ? (
              <form
                action={acceptAction}
                className="min-w-[260px] flex-1 space-y-2"
              >
                <h2 className="text-base font-semibold">
                  Accept this estimate
                </h2>
                {expired ? (
                  <p className="text-sm text-[#a12a2a]">
                    This estimate expired on {e.valid_until}. Call{' '}
                    {s.company_phone} and we will update it.
                  </p>
                ) : (
                  <>
                    <input type="hidden" name="token" value={token} />
                    <label
                      className="block text-xs text-[#5b6675]"
                      htmlFor="name"
                    >
                      Type your full name
                    </label>
                    <input
                      id="name"
                      name="name"
                      required
                      minLength={2}
                      autoComplete="name"
                      className="w-full border border-[#cbd3dc] px-2 py-1.5 text-sm"
                    />
                    <label className="flex items-start gap-2 text-sm">
                      <input type="checkbox" name="agree" className="mt-1" />
                      <span>
                        I accept estimate {e.number} for {formatUsd(e.total)}{' '}
                        and the terms shown below.
                      </span>
                    </label>
                    <button
                      type="submit"
                      className="border border-[#0a1a2f] bg-white px-4 py-2 text-sm font-semibold hover:bg-[#f4f6f8]"
                      data-testid="accept-estimate"
                    >
                      Accept estimate
                    </button>
                  </>
                )}
              </form>
            ) : null}
            {canPay ? (
              <div className="min-w-[260px] flex-1">
                <h2 className="text-base font-semibold">
                  Pay the deposit by card
                </h2>
                <dl className="mt-2 space-y-0.5 text-sm">
                  <div className="flex justify-between">
                    <dt>Deposit</dt>
                    <dd>{formatUsd(depositDue)}</dd>
                  </div>
                  {surcharge > 0 ? (
                    <div className="flex justify-between text-[#5b6675]">
                      <dt>Card surcharge ({s.card_surcharge_percent}%)</dt>
                      <dd>{formatUsd(surcharge)}</dd>
                    </div>
                  ) : null}
                  <div className="flex justify-between border-t border-[#0a1a2f] pt-1 font-semibold">
                    <dt>You pay</dt>
                    <dd>{formatUsd(depositDue + surcharge)}</dd>
                  </div>
                </dl>
                <a
                  href={estimatePayPath(token)}
                  className="mt-3 inline-block bg-[#0a1a2f] px-4 py-2 text-sm font-semibold text-white hover:bg-[#163254]"
                  data-testid="pay-deposit"
                >
                  Pay {formatUsd(depositDue + surcharge)} deposit
                </a>
                <p className="mt-2 text-xs text-[#5b6675]">
                  {e.status === 'sent'
                    ? 'Paying the deposit also accepts the estimate. '
                    : ''}
                  Secure card page by Stripe. To avoid the surcharge, pay by
                  check, Zelle or transfer (see How to pay).
                </p>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      <PaperView kind="estimate" bundle={bundle} />
      <p className="mt-3 text-center text-xs">
        <a
          className="text-[#0066cc] underline"
          href={`/c/estimate/${token}/pdf`}
        >
          Download PDF
        </a>
      </p>
    </main>
  );
}
