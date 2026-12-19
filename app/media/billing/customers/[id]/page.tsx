import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  saveCraftAction,
  saveCustomerAction,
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
  td,
  th,
} from '@/components/billing/BillingShell';
import { requireBillingPage } from '@/lib/billing/access';
import {
  isBillingDatabaseConfigured,
  withBillingActor,
} from '@/lib/billing/db';
import { formatUsd } from '@/lib/billing/money';
import {
  getCustomer,
  listCrafts,
  listEstimates,
  listInvoices,
  listWorkOrders,
} from '@/lib/billing/repo';
import { localDate } from '@/lib/billing/dates';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f-]{36}$/i;

export default async function CustomerPage({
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
      <BillingShell active="customers" title="Customer">
        <DbMissing />
      </BillingShell>
    );
  }
  if (!UUID.test(id)) notFound();
  const data = await withBillingActor(access.actor, async (c) => {
    const customer = await getCustomer(c, id);
    if (!customer) return null;
    return {
      customer,
      crafts: await listCrafts(c, id),
      estimates: await listEstimates(c, id),
      workOrders: await listWorkOrders(c, id),
      invoices: await listInvoices(c, id),
    };
  });
  if (!data) notFound();
  const { customer, crafts, estimates, workOrders, invoices } = data;
  const ro = !access.canEdit;

  return (
    <BillingShell
      active="customers"
      title={customer.display_name}
      notice={<Flash ok={sp.ok} error={sp.error} />}
      actions={
        access.canEdit ? (
          <>
            <Link
              href={`/media/billing/estimates/new?customer=${customer.id}`}
              className={btn}
            >
              New estimate
            </Link>
            <Link
              href={`/media/billing/invoices/new?customer=${customer.id}`}
              className={btnQuiet}
            >
              New invoice
            </Link>
          </>
        ) : null
      }
    >
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Contact">
          <form action={saveCustomerAction} className="space-y-3">
            <input type="hidden" name="id" value={customer.id} />
            <fieldset disabled={ro} className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className={label} htmlFor="display_name">
                    Name
                  </label>
                  <input
                    id="display_name"
                    name="display_name"
                    defaultValue={customer.display_name}
                    required
                    className={input}
                  />
                </div>
                <div>
                  <label className={label} htmlFor="company_name">
                    Company
                  </label>
                  <input
                    id="company_name"
                    name="company_name"
                    defaultValue={customer.company_name}
                    className={input}
                  />
                </div>
                <div>
                  <label className={label} htmlFor="email">
                    Email
                  </label>
                  <input
                    id="email"
                    name="email"
                    type="email"
                    defaultValue={customer.email}
                    className={input}
                  />
                </div>
                <div>
                  <label className={label} htmlFor="phone">
                    Phone
                  </label>
                  <input
                    id="phone"
                    name="phone"
                    defaultValue={customer.phone}
                    className={input}
                  />
                </div>
              </div>
              <div>
                <label className={label} htmlFor="address_line1">
                  Street
                </label>
                <input
                  id="address_line1"
                  name="address_line1"
                  defaultValue={customer.address_line1}
                  className={input}
                />
                <input
                  name="address_line2"
                  defaultValue={customer.address_line2}
                  className={`${input} mt-1`}
                  aria-label="Street line 2"
                />
              </div>
              <div className="grid grid-cols-[1fr_60px_90px] gap-2">
                <div>
                  <label className={label} htmlFor="city">
                    City
                  </label>
                  <input
                    id="city"
                    name="city"
                    defaultValue={customer.city}
                    className={input}
                  />
                </div>
                <div>
                  <label className={label} htmlFor="state">
                    State
                  </label>
                  <input
                    id="state"
                    name="state"
                    defaultValue={customer.state}
                    className={input}
                  />
                </div>
                <div>
                  <label className={label} htmlFor="postal_code">
                    ZIP
                  </label>
                  <input
                    id="postal_code"
                    name="postal_code"
                    defaultValue={customer.postal_code}
                    className={input}
                  />
                </div>
              </div>
              <div>
                <label className={label} htmlFor="notes">
                  Internal notes
                </label>
                <textarea
                  id="notes"
                  name="notes"
                  defaultValue={customer.notes}
                  rows={2}
                  className={input}
                />
              </div>
              {ro ? null : (
                <button type="submit" className={btn}>
                  Save contact
                </button>
              )}
            </fieldset>
          </form>
        </Panel>

        <Panel title="Boats and aircraft">
          {crafts.length === 0 ? (
            <p className="mb-3 text-sm text-[#5b6675]">None on file.</p>
          ) : (
            <ul className="mb-4 divide-y divide-[#eef1f4] border-y border-[#eef1f4]">
              {crafts.map((k) => (
                <li key={k.id} className="py-2 text-sm">
                  <span className="font-medium">
                    {k.name || [k.make, k.model].filter(Boolean).join(' ')}
                  </span>
                  <span className="text-[#5b6675]">
                    {' · '}
                    {[k.year, k.make, k.model].filter(Boolean).join(' ')}
                    {k.length_ft ? ` · ${k.length_ft} ft` : ''}
                    {k.identifier ? ` · ${k.identifier}` : ''}
                    {k.location ? ` · ${k.location}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {access.canEdit ? (
            <details>
              <summary className="cursor-pointer text-sm font-medium text-[#0066cc]">
                Add a boat or aircraft
              </summary>
              <form
                action={saveCraftAction}
                className="mt-3 grid grid-cols-2 gap-2"
              >
                <input type="hidden" name="customer_id" value={customer.id} />
                <div>
                  <label className={label} htmlFor="kind">
                    Type
                  </label>
                  <select
                    id="kind"
                    name="kind"
                    className={input}
                    defaultValue="marine"
                  >
                    <option value="marine">Boat / yacht</option>
                    <option value="aviation">Aircraft</option>
                    <option value="other">Other</option>
                  </select>
                </div>
                <div>
                  <label className={label} htmlFor="craft-name">
                    Name
                  </label>
                  <input id="craft-name" name="name" className={input} />
                </div>
                <div>
                  <label className={label} htmlFor="make">
                    Make
                  </label>
                  <input id="make" name="make" className={input} />
                </div>
                <div>
                  <label className={label} htmlFor="model">
                    Model
                  </label>
                  <input id="model" name="model" className={input} />
                </div>
                <div>
                  <label className={label} htmlFor="year">
                    Year
                  </label>
                  <input
                    id="year"
                    name="year"
                    inputMode="numeric"
                    className={input}
                  />
                </div>
                <div>
                  <label className={label} htmlFor="length_ft">
                    Length (ft)
                  </label>
                  <input
                    id="length_ft"
                    name="length_ft"
                    inputMode="decimal"
                    className={input}
                  />
                </div>
                <div>
                  <label className={label} htmlFor="identifier">
                    Hull ID / reg. / tail no.
                  </label>
                  <input id="identifier" name="identifier" className={input} />
                </div>
                <div>
                  <label className={label} htmlFor="location">
                    Marina, slip or hangar
                  </label>
                  <input id="location" name="location" className={input} />
                </div>
                <div className="col-span-2">
                  <button type="submit" className={btnQuiet}>
                    Save boat / aircraft
                  </button>
                </div>
              </form>
            </details>
          ) : null}
        </Panel>
      </div>

      <Panel title="History">
        <table className="-m-4 w-[calc(100%+2rem)]">
          <thead>
            <tr>
              <th className={th}>Document</th>
              <th className={th}>Title</th>
              <th className={th}>Status</th>
              <th className={`${th} text-right`}>Amount</th>
              <th className={th}>Date</th>
            </tr>
          </thead>
          <tbody>
            {[
              ...estimates.map((e) => ({
                k: `e${e.id}`,
                href: `/media/billing/estimates/${e.id}`,
                n: e.number,
                t: e.title,
                s: e.status,
                a: e.total,
                d: e.created_at,
              })),
              ...workOrders.map((w) => ({
                k: `w${w.id}`,
                href: `/media/billing/work-orders/${w.id}`,
                n: w.number,
                t: w.title,
                s: w.status,
                a: null,
                d: w.created_at,
              })),
              ...invoices.map((i) => ({
                k: `i${i.id}`,
                href: `/media/billing/invoices/${i.id}`,
                n: i.number,
                t: i.title,
                s: i.status,
                a: i.total,
                d: i.created_at,
              })),
            ]
              .sort((a, b) => b.d.localeCompare(a.d))
              .map((r) => (
                <tr key={r.k}>
                  <td className={td}>
                    <Link
                      href={r.href}
                      className="font-medium text-[#0066cc] hover:underline"
                    >
                      {r.n}
                    </Link>
                  </td>
                  <td className={td}>{r.t}</td>
                  <td className={td}>
                    <StatusTag status={r.s} />
                  </td>
                  <td className={`${td} text-right`}>
                    {r.a === null ? '' : formatUsd(r.a)}
                  </td>
                  <td className={td}>{localDate(r.d)}</td>
                </tr>
              ))}
          </tbody>
        </table>
        {estimates.length + workOrders.length + invoices.length === 0 ? (
          <p className="mt-6 text-sm text-[#5b6675]">No documents yet.</p>
        ) : null}
      </Panel>
    </BillingShell>
  );
}
