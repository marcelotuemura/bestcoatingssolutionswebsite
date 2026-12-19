import Link from 'next/link';
import { saveWorkOrderAction } from '@/app/media/billing/actions';
import {
  BillingShell,
  DbMissing,
  Flash,
  Panel,
  StatusTag,
  btnQuiet,
  input,
  label,
  td,
  th,
} from '@/components/billing/BillingShell';
import { requireBillingPage } from '@/lib/billing/access';
import {
  isBillingDatabaseConfigured,
  withBillingActor,
} from '@/lib/billing/db';
import { listCustomers, listWorkOrders } from '@/lib/billing/repo';

export const dynamic = 'force-dynamic';

export default async function WorkOrdersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const access = await requireBillingPage();
  const sp = await searchParams;
  if (!isBillingDatabaseConfigured()) {
    return (
      <BillingShell active="work-orders" title="Work orders">
        <DbMissing />
      </BillingShell>
    );
  }
  const { orders, customers } = await withBillingActor(
    access.actor,
    async (c) => ({
      orders: await listWorkOrders(c),
      customers: access.canEdit ? await listCustomers(c) : [],
    }),
  );
  const active = orders.filter(
    (o) => !['invoiced', 'cancelled'].includes(o.status),
  );
  const done = orders.filter((o) =>
    ['invoiced', 'cancelled'].includes(o.status),
  );

  const table = (list: typeof orders) => (
    <table className="-m-4 w-[calc(100%+2rem)]">
      <thead>
        <tr>
          <th className={th}>Number</th>
          <th className={th}>Customer</th>
          <th className={th}>Job</th>
          <th className={th}>Status</th>
          <th className={th}>Scheduled</th>
          <th className={th}>From</th>
        </tr>
      </thead>
      <tbody>
        {list.map((w) => (
          <tr key={w.id}>
            <td className={td}>
              <Link
                href={`/media/billing/work-orders/${w.id}`}
                className="font-medium text-[#0066cc] hover:underline"
              >
                {w.number}
              </Link>
            </td>
            <td className={td}>{w.customer_name}</td>
            <td className={td}>{w.title}</td>
            <td className={td}>
              <StatusTag status={w.status} />
            </td>
            <td className={td}>{w.scheduled_date ?? '—'}</td>
            <td className={td}>{w.estimate_number ?? 'Direct'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );

  return (
    <BillingShell
      active="work-orders"
      title="Work orders"
      notice={<Flash ok={sp.ok} error={sp.error} />}
    >
      <div className="grid gap-5 lg:grid-cols-[1fr_300px]">
        <div>
          <Panel title={`Active (${active.length})`}>
            {active.length ? (
              table(active)
            ) : (
              <p className="text-sm text-[#5b6675]">
                No active jobs. Accepted estimates show up here automatically.
              </p>
            )}
          </Panel>
          {done.length ? (
            <Panel title={`Invoiced or cancelled (${done.length})`}>
              {table(done)}
            </Panel>
          ) : null}
        </div>
        {access.canEdit ? (
          <Panel title="Job without an estimate">
            <form action={saveWorkOrderAction} className="space-y-2">
              <div>
                <label className={label} htmlFor="wo-customer">
                  Customer
                </label>
                <select
                  id="wo-customer"
                  name="customer_id"
                  required
                  className={input}
                  defaultValue=""
                >
                  <option value="" disabled>
                    Choose…
                  </option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.display_name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={label} htmlFor="wo-title">
                  Job
                </label>
                <input id="wo-title" name="title" required className={input} />
              </div>
              <div>
                <label className={label} htmlFor="wo-date">
                  Scheduled
                </label>
                <input
                  id="wo-date"
                  name="scheduled_date"
                  type="date"
                  className={input}
                />
              </div>
              <button type="submit" className={btnQuiet}>
                Create work order
              </button>
            </form>
          </Panel>
        ) : null}
      </div>
    </BillingShell>
  );
}
