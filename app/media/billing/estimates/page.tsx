import Link from 'next/link';
import {
  BillingShell,
  DbMissing,
  Flash,
  Panel,
  StatusTag,
  btn,
  td,
  th,
} from '@/components/billing/BillingShell';
import { requireBillingPage } from '@/lib/billing/access';
import {
  isBillingDatabaseConfigured,
  withBillingActor,
} from '@/lib/billing/db';
import { formatUsd } from '@/lib/billing/money';
import { listEstimates } from '@/lib/billing/repo';

export const dynamic = 'force-dynamic';

export default async function EstimatesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const access = await requireBillingPage();
  const sp = await searchParams;
  if (!isBillingDatabaseConfigured()) {
    return (
      <BillingShell active="estimates" title="Estimates">
        <DbMissing />
      </BillingShell>
    );
  }
  const status = sp.status ?? '';
  const all = await withBillingActor(access.actor, (c) => listEstimates(c));
  const estimates = status ? all.filter((e) => e.status === status) : all;
  const filters = ['', 'draft', 'sent', 'accepted', 'void'];

  return (
    <BillingShell
      active="estimates"
      title="Estimates"
      notice={<Flash ok={sp.ok} error={sp.error} />}
      actions={
        access.canEdit ? (
          <Link href="/media/billing/estimates/new" className={btn}>
            New estimate
          </Link>
        ) : null
      }
    >
      <Panel aside={null} title={undefined}>
        <div className="-mx-4 -mt-4 mb-3 flex gap-3 border-b border-[#e3e7ec] px-4 py-2 text-sm">
          {filters.map((f) => (
            <Link
              key={f || 'all'}
              href={
                f
                  ? `/media/billing/estimates?status=${f}`
                  : '/media/billing/estimates'
              }
              className={
                f === status
                  ? 'font-semibold'
                  : 'text-[#5b6675] hover:text-[#0a1a2f]'
              }
            >
              {f ? f[0]!.toUpperCase() + f.slice(1) : 'All'}
            </Link>
          ))}
        </div>
        {estimates.length === 0 ? (
          <p className="text-sm text-[#5b6675]">No estimates.</p>
        ) : (
          <table className="-mx-4 -mb-4 w-[calc(100%+2rem)]">
            <thead>
              <tr>
                <th className={th}>Number</th>
                <th className={th}>Customer</th>
                <th className={th}>Job</th>
                <th className={th}>Status</th>
                <th className={`${th} text-right`}>Total</th>
                <th className={`${th} text-right`}>Deposit</th>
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
                  <td className={td}>{e.title}</td>
                  <td className={td}>
                    <StatusTag status={e.status} />
                  </td>
                  <td className={`${td} text-right`}>{formatUsd(e.total)}</td>
                  <td className={`${td} text-right`}>
                    {e.deposit_amount > 0
                      ? `${formatUsd(e.deposit_paid)} / ${formatUsd(e.deposit_amount)}`
                      : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
    </BillingShell>
  );
}
