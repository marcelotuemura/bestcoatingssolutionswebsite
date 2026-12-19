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
import { listInvoices } from '@/lib/billing/repo';

export const dynamic = 'force-dynamic';

export default async function InvoicesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const access = await requireBillingPage();
  const sp = await searchParams;
  if (!isBillingDatabaseConfigured()) {
    return (
      <BillingShell active="invoices" title="Invoices">
        <DbMissing />
      </BillingShell>
    );
  }
  const status = sp.status ?? '';
  const all = await withBillingActor(access.actor, (c) => listInvoices(c));
  const invoices = status ? all.filter((e) => e.status === status) : all;
  const filters = ['', 'draft', 'sent', 'partially_paid', 'paid', 'void'];

  return (
    <BillingShell
      active="invoices"
      title="Invoices"
      notice={<Flash ok={sp.ok} error={sp.error} />}
      actions={
        access.canEdit ? (
          <Link href="/media/billing/invoices/new" className={btn}>
            New invoice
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
                  ? `/media/billing/invoices?status=${f}`
                  : '/media/billing/invoices'
              }
              className={
                f === status
                  ? 'font-semibold'
                  : 'text-[#5b6675] hover:text-[#0a1a2f]'
              }
            >
              {f ? (f[0]!.toUpperCase() + f.slice(1)).replace('_', ' ') : 'All'}
            </Link>
          ))}
        </div>
        {invoices.length === 0 ? (
          <p className="text-sm text-[#5b6675]">No invoices.</p>
        ) : (
          <table className="-mx-4 -mb-4 w-[calc(100%+2rem)]">
            <thead>
              <tr>
                <th className={th}>Number</th>
                <th className={th}>Customer</th>
                <th className={th}>Job</th>
                <th className={th}>Status</th>
                <th className={`${th} text-right`}>Total</th>
                <th className={`${th} text-right`}>Balance</th>
                <th className={th}>Due</th>
              </tr>
            </thead>
            <tbody>
              {invoices.map((e) => (
                <tr key={e.id}>
                  <td className={td}>
                    <Link
                      href={`/media/billing/invoices/${e.id}`}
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
                    {formatUsd(e.balance_due)}
                  </td>
                  <td className={td}>{e.due_date}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
    </BillingShell>
  );
}
