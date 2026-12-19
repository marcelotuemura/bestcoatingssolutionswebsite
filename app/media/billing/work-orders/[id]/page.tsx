import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  createInvoiceFromWorkOrderAction,
  saveWorkOrderAction,
} from '@/app/media/billing/actions';
import {
  BillingShell,
  DbMissing,
  Flash,
  Panel,
  StatusTag,
  btn,
  btnQuiet,
  input,
  label,
} from '@/components/billing/BillingShell';
import { requireBillingPage } from '@/lib/billing/access';
import {
  isBillingDatabaseConfigured,
  withBillingActor,
} from '@/lib/billing/db';
import { getWorkOrder } from '@/lib/billing/repo';
import { localDate } from '@/lib/billing/dates';

export const dynamic = 'force-dynamic';

const STATUSES = [
  ['open', 'Open'],
  ['scheduled', 'Scheduled'],
  ['in_progress', 'In progress'],
  ['completed', 'Completed'],
  ['cancelled', 'Cancelled'],
] as const;

export default async function WorkOrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const access = await requireBillingPage();
  const { id } = await params;
  const sp = await searchParams;
  if (!isBillingDatabaseConfigured()) {
    return (
      <BillingShell active="work-orders" title="Work order">
        <DbMissing />
      </BillingShell>
    );
  }
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const w = await withBillingActor(access.actor, (c) => getWorkOrder(c, id));
  if (!w) notFound();
  const locked = w.status === 'invoiced' || !access.canEdit;

  return (
    <BillingShell
      active="work-orders"
      title={`Work order ${w.number}`}
      notice={<Flash ok={sp.ok} error={sp.error} />}
      actions={
        <>
          <StatusTag status={w.status} />
          {w.invoice_id ? (
            <Link
              href={`/media/billing/invoices/${w.invoice_id}`}
              className={btnQuiet}
              data-testid="wo-invoice-link"
            >
              Invoice {w.invoice_number}
            </Link>
          ) : access.canEdit && w.status !== 'cancelled' ? (
            <form action={createInvoiceFromWorkOrderAction}>
              <input type="hidden" name="id" value={w.id} />
              <button
                type="submit"
                className={btn}
                data-testid="create-invoice"
              >
                Create invoice
              </button>
            </form>
          ) : null}
        </>
      }
    >
      <div className="grid gap-5 lg:grid-cols-[1fr_300px]">
        <Panel title="Job">
          <form action={saveWorkOrderAction} className="space-y-3">
            <input type="hidden" name="id" value={w.id} />
            <fieldset disabled={locked} className="space-y-3">
              <div>
                <label className={label} htmlFor="title">
                  Job
                </label>
                <input
                  id="title"
                  name="title"
                  defaultValue={w.title}
                  className={input}
                />
              </div>
              <div>
                <label className={label} htmlFor="description">
                  Scope and crew notes
                </label>
                <textarea
                  id="description"
                  name="description"
                  defaultValue={w.description}
                  rows={6}
                  className={input}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className={label} htmlFor="status">
                    Status
                  </label>
                  <select
                    id="status"
                    name="status"
                    defaultValue={
                      w.status === 'invoiced' ? undefined : w.status
                    }
                    className={input}
                  >
                    {STATUSES.map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={label} htmlFor="scheduled_date">
                    Scheduled
                  </label>
                  <input
                    id="scheduled_date"
                    name="scheduled_date"
                    type="date"
                    defaultValue={w.scheduled_date ?? ''}
                    className={input}
                  />
                </div>
              </div>
              {locked ? null : (
                <button type="submit" className={btnQuiet}>
                  Save
                </button>
              )}
            </fieldset>
          </form>
        </Panel>
        <Panel title="Details">
          <dl className="space-y-1.5 text-sm">
            <div className="flex justify-between">
              <dt className="text-[#5b6675]">Customer</dt>
              <dd>{w.customer_name}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[#5b6675]">Estimate</dt>
              <dd>
                {w.estimate_id ? (
                  <Link
                    href={`/media/billing/estimates/${w.estimate_id}`}
                    className="text-[#0066cc] underline"
                  >
                    {w.estimate_number}
                  </Link>
                ) : (
                  'None'
                )}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[#5b6675]">Opened</dt>
              <dd>{localDate(w.created_at)}</dd>
            </div>
            {w.completed_at ? (
              <div className="flex justify-between">
                <dt className="text-[#5b6675]">Completed</dt>
                <dd>{localDate(w.completed_at)}</dd>
              </div>
            ) : null}
          </dl>
        </Panel>
      </div>
    </BillingShell>
  );
}
