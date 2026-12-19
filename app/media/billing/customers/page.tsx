import Link from 'next/link';
import { saveCustomerAction } from '@/app/media/billing/actions';
import {
  BillingShell,
  DbMissing,
  Flash,
  Panel,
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
import { listCustomers } from '@/lib/billing/repo';

export const dynamic = 'force-dynamic';

export default async function CustomersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const access = await requireBillingPage();
  const sp = await searchParams;
  if (!isBillingDatabaseConfigured()) {
    return (
      <BillingShell active="customers" title="Customers">
        <DbMissing />
      </BillingShell>
    );
  }
  const q = sp.q ?? '';
  const customers = await withBillingActor(access.actor, (c) =>
    listCustomers(c, q),
  );

  return (
    <BillingShell
      active="customers"
      title="Customers"
      notice={<Flash ok={sp.ok} error={sp.error} />}
    >
      <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
        <Panel
          title={`${customers.length} customer${customers.length === 1 ? '' : 's'}`}
          aside={
            <form className="flex gap-2" role="search">
              <input
                name="q"
                defaultValue={q}
                placeholder="Name, email or phone"
                className={`${input} w-48`}
                aria-label="Search customers"
              />
              <button className={btnQuiet} type="submit">
                Search
              </button>
            </form>
          }
        >
          {customers.length === 0 ? (
            <p className="text-sm text-[#5b6675]">
              {q
                ? 'No match.'
                : 'No customers yet. Add the first one on the right.'}
            </p>
          ) : (
            <table className="-m-4 w-[calc(100%+2rem)]">
              <thead>
                <tr>
                  <th className={th}>Name</th>
                  <th className={th}>Contact</th>
                  <th className={`${th} text-right`}>Boats / aircraft</th>
                  <th className={`${th} text-right`}>Owes</th>
                </tr>
              </thead>
              <tbody>
                {customers.map((c) => (
                  <tr key={c.id}>
                    <td className={td}>
                      <Link
                        href={`/media/billing/customers/${c.id}`}
                        className="font-medium text-[#0066cc] hover:underline"
                      >
                        {c.display_name}
                      </Link>
                      {c.company_name ? (
                        <div className="text-xs text-[#5b6675]">
                          {c.company_name}
                        </div>
                      ) : null}
                    </td>
                    <td className={td}>
                      <div>{c.email}</div>
                      <div className="text-xs text-[#5b6675]">{c.phone}</div>
                    </td>
                    <td className={`${td} text-right`}>{c.craft_count}</td>
                    <td className={`${td} text-right`}>
                      {c.open_balance > 0 ? formatUsd(c.open_balance) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
        {access.canEdit ? (
          <Panel title="Add customer">
            <form action={saveCustomerAction} className="space-y-3">
              <div>
                <label className={label} htmlFor="display_name">
                  Name
                </label>
                <input
                  id="display_name"
                  name="display_name"
                  required
                  className={input}
                />
              </div>
              <div>
                <label className={label} htmlFor="company_name">
                  Company (optional)
                </label>
                <input
                  id="company_name"
                  name="company_name"
                  className={input}
                />
              </div>
              <div>
                <label className={label} htmlFor="email">
                  Email
                </label>
                <input id="email" name="email" type="email" className={input} />
              </div>
              <div>
                <label className={label} htmlFor="phone">
                  Phone
                </label>
                <input id="phone" name="phone" className={input} />
              </div>
              <div>
                <label className={label} htmlFor="address_line1">
                  Street
                </label>
                <input
                  id="address_line1"
                  name="address_line1"
                  className={input}
                />
              </div>
              <div className="grid grid-cols-[1fr_60px_80px] gap-2">
                <div>
                  <label className={label} htmlFor="city">
                    City
                  </label>
                  <input id="city" name="city" className={input} />
                </div>
                <div>
                  <label className={label} htmlFor="state">
                    State
                  </label>
                  <input id="state" name="state" className={input} />
                </div>
                <div>
                  <label className={label} htmlFor="postal_code">
                    ZIP
                  </label>
                  <input
                    id="postal_code"
                    name="postal_code"
                    className={input}
                  />
                </div>
              </div>
              <button type="submit" className={btn}>
                Add customer
              </button>
            </form>
          </Panel>
        ) : null}
      </div>
    </BillingShell>
  );
}
