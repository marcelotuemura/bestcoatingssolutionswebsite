import { notFound } from 'next/navigation';
import {
  saveSupplierAction,
  saveSupplyAction,
} from '@/app/media/billing/actions';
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
import { formatUsd, sellPrice } from '@/lib/billing/money';
import { localDate } from '@/lib/billing/dates';

export const dynamic = 'force-dynamic';

type SupplyRow = {
  id: string;
  sku: string;
  description: string;
  supplier_id: string | null;
  supplier_name: string | null;
  unit_cost: number;
  unit: string;
  default_markup_percent: number | null;
  active: boolean;
  updated_at: string;
};

/** Owner/administrator only: costs, suppliers and markup live here. */
export default async function SuppliesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const access = await requireBillingPage();
  if (!access.canManage) notFound();
  const sp = await searchParams;
  if (!isBillingDatabaseConfigured()) {
    return (
      <BillingShell active="supplies" title="Supplies">
        <DbMissing />
      </BillingShell>
    );
  }
  const q = (sp.q ?? '').trim();
  const { supplies, suppliers, globalMarkup } = await withBillingActor(
    access.actor,
    async (c) => {
      const s = await c.query(
        `select sp.*, su.name as supplier_name
           from public.billing_supplies sp
           left join public.billing_suppliers su on su.id = sp.supplier_id
          where ($1 = '' or sp.description ilike '%' || $1 || '%' or sp.sku ilike $1 || '%')
          order by sp.active desc, sp.description`,
        [q],
      );
      const su = await c.query(
        'select id, name from public.billing_suppliers where active order by name',
      );
      const st = await c.query(
        'select default_markup_percent from public.billing_settings where id = 1',
      );
      return {
        supplies: s.rows.map((r) => ({
          ...r,
          unit_cost: Number(r.unit_cost),
          default_markup_percent:
            r.default_markup_percent == null
              ? null
              : Number(r.default_markup_percent),
          updated_at: new Date(r.updated_at).toISOString(),
        })) as SupplyRow[],
        suppliers: su.rows as { id: string; name: string }[],
        globalMarkup: Number(st.rows[0]?.default_markup_percent ?? 30),
      };
    },
  );
  const editing = supplies.find((s) => s.id === sp.edit) ?? null;

  return (
    <BillingShell
      active="supplies"
      title="Supplies"
      notice={<Flash ok={sp.ok} error={sp.error} />}
    >
      <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
        <Panel
          title={`${supplies.length} item${supplies.length === 1 ? '' : 's'} · default markup ${globalMarkup}%`}
          aside={
            <form className="flex gap-2" role="search">
              <input
                name="q"
                defaultValue={q}
                placeholder="Description or SKU"
                className={`${input} w-48`}
                aria-label="Search supplies"
              />
              <button type="submit" className={btnQuiet}>
                Search
              </button>
            </form>
          }
        >
          <div className="overflow-x-auto">
            <table className="w-full" data-testid="supplies-table">
              <thead>
                <tr>
                  <th className={th}>SKU</th>
                  <th className={th}>Description</th>
                  <th className={th}>Supplier</th>
                  <th className={`${th} text-right`}>Cost</th>
                  <th className={`${th} text-right`}>Markup</th>
                  <th className={`${th} text-right`}>Sell</th>
                  <th className={th}>Updated</th>
                  <th className={th} />
                </tr>
              </thead>
              <tbody>
                {supplies.map((s) => {
                  const mk = s.default_markup_percent ?? globalMarkup;
                  return (
                    <tr key={s.id} className={s.active ? '' : 'text-[#9aa3ad]'}>
                      <td className={td}>{s.sku}</td>
                      <td className={td}>
                        {s.description}
                        {s.active ? null : ' (inactive)'}
                      </td>
                      <td className={td}>{s.supplier_name ?? '—'}</td>
                      <td className={`${td} text-right`}>
                        {formatUsd(s.unit_cost)} / {s.unit}
                      </td>
                      <td className={`${td} text-right`}>
                        {mk}%{s.default_markup_percent == null ? '*' : ''}
                      </td>
                      <td className={`${td} text-right font-semibold`}>
                        {formatUsd(sellPrice(s.unit_cost, mk))}
                      </td>
                      <td className={td}>{localDate(s.updated_at)}</td>
                      <td className={td}>
                        <a
                          className="text-[#0066cc] underline"
                          href={`/media/billing/supplies?edit=${s.id}`}
                        >
                          Edit
                        </a>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-[#5b6675]">
            * uses the default markup from Settings. Customers never see costs,
            suppliers or markup. Invoice staff see the cost and markup of
            supplies they add to a document, never the supplier or this list.
          </p>
        </Panel>

        <div className="space-y-5">
          <Panel title={editing ? 'Edit supply' : 'Add supply'}>
            <form
              action={saveSupplyAction}
              className="space-y-2"
              key={editing?.id ?? 'new'}
            >
              {editing ? (
                <input type="hidden" name="id" value={editing.id} />
              ) : null}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className={label} htmlFor="sku">
                    Product code (SKU)
                  </label>
                  <input
                    id="sku"
                    name="sku"
                    defaultValue={editing?.sku}
                    className={input}
                  />
                </div>
                <div>
                  <label className={label} htmlFor="unit">
                    Unit
                  </label>
                  <input
                    id="unit"
                    name="unit"
                    defaultValue={editing?.unit ?? 'ea'}
                    className={input}
                  />
                </div>
              </div>
              <div>
                <label className={label} htmlFor="supply-description">
                  Description
                </label>
                <input
                  id="supply-description"
                  name="description"
                  required
                  defaultValue={editing?.description}
                  className={input}
                />
              </div>
              <div>
                <label className={label} htmlFor="supplier_id">
                  Bought from
                </label>
                <select
                  id="supplier_id"
                  name="supplier_id"
                  defaultValue={editing?.supplier_id ?? ''}
                  className={input}
                >
                  <option value="">—</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className={label} htmlFor="unit_cost">
                    Unit cost $
                  </label>
                  <input
                    id="unit_cost"
                    name="unit_cost"
                    required
                    inputMode="decimal"
                    defaultValue={editing?.unit_cost}
                    className={input}
                  />
                </div>
                <div>
                  <label className={label} htmlFor="default_markup_percent">
                    Markup % (blank = {globalMarkup}%)
                  </label>
                  <input
                    id="default_markup_percent"
                    name="default_markup_percent"
                    inputMode="decimal"
                    defaultValue={editing?.default_markup_percent ?? ''}
                    className={input}
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  name="active"
                  defaultChecked={editing ? editing.active : true}
                />
                Active (can be added to estimates and invoices)
              </label>
              <button type="submit" className={btn}>
                {editing ? 'Save supply' : 'Add supply'}
              </button>
            </form>
          </Panel>
          <Panel title="Suppliers">
            <ul className="mb-2 text-sm" data-testid="suppliers">
              {suppliers.map((s) => (
                <li key={s.id}>{s.name}</li>
              ))}
            </ul>
            <form action={saveSupplierAction} className="flex gap-2">
              <input
                name="name"
                aria-label="Supplier name"
                placeholder="Add a supplier"
                required
                className={input}
              />
              <button type="submit" className={btnQuiet}>
                Add
              </button>
            </form>
          </Panel>
        </div>
      </div>
    </BillingShell>
  );
}
