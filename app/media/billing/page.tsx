import Link from 'next/link';
import {
  BillingShell,
  DbMissing,
  Flash,
  Panel,
  StatusTag,
  btn,
  btnQuiet,
  td,
  th,
} from '@/components/billing/BillingShell';
import { requireBillingPage } from '@/lib/billing/access';
import { resolveEmailMode, resolveStripeMode } from '@/lib/billing/config';
import {
  isBillingDatabaseConfigured,
  withBillingActor,
} from '@/lib/billing/db';
import { formatUsd } from '@/lib/billing/money';
import { getDashboard, listEstimates, listInvoices } from '@/lib/billing/repo';
import { localDate, todayLocal } from '@/lib/billing/dates';
import { listAccessRequests } from '@/lib/billing/access-requests';
import { AccessRequestsPanel } from '@/components/billing/AccessRequestsPanel';

export const dynamic = 'force-dynamic';

export default async function BillingOverviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const access = await requireBillingPage();
  const sp = await searchParams;
  if (!isBillingDatabaseConfigured()) {
    return (
      <BillingShell active="overview" title="Billing">
        <DbMissing />
      </BillingShell>
    );
  }
  const { summary, invoices, estimates } = await withBillingActor(
    access.actor,
    async (c) => ({
      summary: await getDashboard(c),
      invoices: (await listInvoices(c))
        .filter((i) => i.status === 'sent' || i.status === 'partially_paid')
        .slice(0, 8),
      estimates: (await listEstimates(c))
        .filter((e) => e.status === 'sent')
        .slice(0, 8),
    }),
  );
  const requests = await listAccessRequests(
    access.actor,
    access.canManage ? 'pending' : 'all',
  );
  const stripeMode = resolveStripeMode();
  const emailMode = resolveEmailMode();
  const today = todayLocal();

  return (
    <BillingShell
      active="overview"
      title="Billing"
      actions={
        access.canEdit ? (
          <>
            <Link href="/media/billing/estimates/new" className={btn}>
              New estimate
            </Link>
            <Link href="/media/billing/invoices/new" className={btnQuiet}>
              New invoice
            </Link>
          </>
        ) : null
      }
      notice={
        <>
          <Flash ok={sp.ok} error={sp.error} />
          {stripeMode !== 'live' || emailMode !== 'live' ? (
            <p
              className="mb-4 border-l-4 border-[#c48a1c] bg-white px-3 py-2 text-sm"
              data-testid="billing-mode"
            >
              {stripeMode === 'off'
                ? 'Card payments are off until Stripe keys are added. '
                : stripeMode === 'test' || stripeMode === 'fake'
                  ? 'Card payments are in Stripe test mode — no real money moves. '
                  : ''}
              {emailMode === 'test'
                ? 'Email is in test mode: messages are logged, not delivered.'
                : ''}
            </p>
          ) : null}
        </>
      }
    >
      <div className="mb-5" data-testid="access-requests-panel">
        <AccessRequestsPanel requests={requests} canDecide={access.canManage} />
      </div>
      <dl className="mb-5 grid grid-cols-2 border-t border-l border-[#d7dde4] bg-white sm:grid-cols-4">
        {[
          [
            'Open balance',
            formatUsd(summary.openBalance),
            `${summary.openInvoices} invoice${summary.openInvoices === 1 ? '' : 's'}`,
          ],
          ['Overdue', String(summary.overdueInvoices), 'past due date'],
          [
            'Estimates out',
            String(summary.estimatesAwaiting),
            'waiting on customer',
          ],
          [
            'Received, 30 days',
            formatUsd(summary.paidLast30),
            `${summary.activeWorkOrders} job${summary.activeWorkOrders === 1 ? '' : 's'} in progress`,
          ],
        ].map(([k, v, sub]) => (
          <div key={k} className="border-r border-b border-[#d7dde4] px-4 py-3">
            <dt className="text-xs text-[#5b6675]">{k}</dt>
            <dd className="mt-1 text-xl font-semibold">{v}</dd>
            <dd className="text-xs text-[#5b6675]">{sub}</dd>
          </div>
        ))}
      </dl>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Unpaid invoices">
          {invoices.length === 0 ? (
            <p className="text-sm text-[#5b6675]">Nothing outstanding.</p>
          ) : (
            <table className="-m-4 w-[calc(100%+2rem)]">
              <thead>
                <tr>
                  <th className={th}>Invoice</th>
                  <th className={th}>Customer</th>
                  <th className={`${th} text-right`}>Balance</th>
                  <th className={th}>Due</th>
                </tr>
              </thead>
              <tbody>
                {invoices.map((i) => (
                  <tr key={i.id}>
                    <td className={td}>
                      <Link
                        href={`/media/billing/invoices/${i.id}`}
                        className="font-medium text-[#0066cc] hover:underline"
                      >
                        {i.number}
                      </Link>
                    </td>
                    <td className={td}>{i.customer_name}</td>
                    <td className={`${td} text-right`}>
                      {formatUsd(i.balance_due)}
                    </td>
                    <td className={td}>
                      {i.due_date < today ? (
                        <StatusTag status="overdue" />
                      ) : (
                        i.due_date
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
        <Panel title="Estimates waiting on the customer">
          {estimates.length === 0 ? (
            <p className="text-sm text-[#5b6675]">None.</p>
          ) : (
            <table className="-m-4 w-[calc(100%+2rem)]">
              <thead>
                <tr>
                  <th className={th}>Estimate</th>
                  <th className={th}>Customer</th>
                  <th className={`${th} text-right`}>Total</th>
                  <th className={th}>Sent</th>
                </tr>
              </thead>
              <tbody>
                {estimates.map((e) => (
                  <tr key={e.id}>
                    <td className={td}>
                      <Link
                        href={`/media/billing/estimates/${e.id}`}
                        className="font-medium text-[#0066cc] hover:underline"
                      >
                        {e.number}
                      </Link>
                    </td>
                    <td className={td}>{e.customer_name}</td>
                    <td className={`${td} text-right`}>{formatUsd(e.total)}</td>
                    <td className={td}>
                      {e.sent_at ? localDate(e.sent_at) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
      </div>
    </BillingShell>
  );
}
