import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { AcceptEstimate } from '@/components/billing/AcceptEstimate';
import { PaperView } from '@/components/billing/PaperView';
import { resolveStripeMode } from '@/lib/billing/config';
import {
  isBillingDatabaseConfigured,
  withBillingService,
} from '@/lib/billing/db';
import { formatUsd } from '@/lib/billing/money';
import {
  getEstimateBundleByToken,
  isEstimateInvoiced,
} from '@/lib/billing/repo';
import { depositOptions, isDepositOption } from '@/lib/billing/payment-options';
import {
  acceptEstimatePublic,
  estimatePayPath,
  startPublicCheckout,
} from '@/lib/billing/service';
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
  const picked = form.get('method');
  const method = isDepositOption(picked) ? picked : null;
  const back = `/c/estimate/${token}`;
  const r = await acceptEstimatePublic(token, name, ip, method);
  if (!r.ok) redirect(`${back}?error=${encodeURIComponent(r.error)}`);
  if (method === 'card') {
    const pay = await startPublicCheckout('estimate', token, null);
    // Accepted either way: the page still offers every way to pay.
    redirect(
      pay.ok
        ? pay.redirectTo
        : `${back}?accepted=1&error=${encodeURIComponent(pay.error)}`,
    );
  }
  redirect(`${back}?accepted=1`);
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
  const found = await withBillingService(async (c) => {
    const bundle = await getEstimateBundleByToken(c, token);
    return bundle
      ? { bundle, invoiced: await isEstimateInvoiced(c, bundle.doc.id) }
      : null;
  });
  if (!found) notFound();
  const { bundle, invoiced } = found;
  const e = bundle.doc;
  const s = bundle.settings;
  const depositDue = Math.max(0, e.deposit_amount - e.deposit_paid);
  const canPay =
    !invoiced &&
    depositDue >= 0.5 &&
    (e.status === 'sent' || e.status === 'accepted') &&
    resolveStripeMode() !== 'off';
  const expired = e.valid_until < todayLocal();
  // The way the customer picked comes first; the others stay available.
  const payRows = depositOptions(canPay).sort(
    (a, b) =>
      Number(b.value === e.deposit_method) -
      Number(a.value === e.deposit_method),
  );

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

      {e.status === 'sent' ? (
        <section
          className="mb-5 border border-[#d7dde4] bg-white p-5"
          data-testid="customer-actions"
        >
          {expired ? (
            <p className="text-sm text-[#a12a2a]">
              This estimate expired on {e.valid_until}. Call {s.company_phone}{' '}
              and we will update it.
            </p>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold">Ready to go ahead?</h2>
                <p className="text-sm text-[#5b6675]">
                  {depositDue > 0
                    ? `Accept, then choose how to pay the ${formatUsd(depositDue)} deposit.`
                    : 'Accept the estimate and we will call you to schedule the work.'}
                </p>
              </div>
              <AcceptEstimate
                action={acceptAction}
                token={token}
                number={e.number}
                total={e.total}
                deposit={depositDue}
                options={depositOptions(canPay)}
              />
            </div>
          )}
        </section>
      ) : null}

      {e.status === 'accepted' && !invoiced && depositDue > 0 ? (
        <section
          className="mb-5 border border-[#d7dde4] bg-white p-5"
          data-testid="deposit-actions"
        >
          <h2 className="text-base font-semibold">
            Pay the {formatUsd(depositDue)} deposit
          </h2>
          <ul className="mt-3 space-y-3 text-sm">
            {payRows.map((o) => (
              <li
                key={o.value}
                className={`border p-3 ${o.value === e.deposit_method ? 'border-[#0066cc] bg-[#f0f6fc]' : 'border-[#d7dde4]'}`}
                data-testid={`deposit-${o.value}`}
              >
                <strong>{o.label}</strong>
                {o.value === e.deposit_method ? ' (your choice)' : ''}
                {o.value === 'card' ? (
                  <div className="mt-2">
                    <a
                      href={estimatePayPath(token)}
                      className="inline-block bg-[#0a1a2f] px-4 py-2 text-sm font-semibold text-white hover:bg-[#163254]"
                      data-testid="pay-deposit"
                    >
                      Pay {formatUsd(depositDue)} deposit
                    </a>
                    <p className="mt-2 text-xs text-[#5b6675]">
                      Secure card page by Stripe. You are charged exactly the
                      amount shown.
                    </p>
                  </div>
                ) : o.value === 'zelle' && s.zelle_contact ? (
                  <p>
                    Send {formatUsd(depositDue)} to{' '}
                    <strong>{s.zelle_contact}</strong> and write {e.number} in
                    the note.
                  </p>
                ) : (
                  <p>
                    Call {s.company_phone} for our{' '}
                    {o.value === 'wire' ? 'bank' : 'Zelle'} details to send{' '}
                    {formatUsd(depositDue)}, and give {e.number} as the
                    reference.
                    {o.value === 'wire'
                      ? ' We never send bank details, or changes to them, by email.'
                      : ''}
                  </p>
                )}
              </li>
            ))}
          </ul>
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
