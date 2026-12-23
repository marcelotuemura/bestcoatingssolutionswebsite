import 'server-only';
import type { PoolClient } from 'pg';
import {
  buildCopy,
  parseCopyFrom,
  type CopySource,
  type CurrentSupply,
} from '@/lib/billing/copy';
import {
  getEstimateBundle,
  getInvoiceBundle,
  getLineCosts,
} from '@/lib/billing/repo';
import type { BillingSettings } from '@/lib/billing/types';

/** Row level security decides which old documents this person may copy. */
export async function loadCopy(
  client: PoolClient,
  from: string | undefined,
  input: {
    readonly target: 'estimate' | 'invoice';
    readonly settings: BillingSettings;
    readonly customers: readonly { id: string }[];
    readonly crafts: readonly { id: string }[];
    readonly date: string;
  },
) {
  const ref = parseCopyFrom(from);
  if (!ref) return null;
  let source: CopySource;
  if (ref.type === 'estimate') {
    const bundle = await getEstimateBundle(client, ref.id);
    if (!bundle) return null;
    source = { type: 'estimate', bundle };
  } else {
    const bundle = await getInvoiceBundle(client, ref.id);
    if (!bundle) return null;
    source = { type: 'invoice', bundle };
  }
  const costs = await getLineCosts(client, ref.type, ref.id);
  const ids = [
    ...new Set(source.bundle.items.flatMap((i) => i.supply_id ?? [])),
  ];
  const res = await client.query(
    `select x.id, c.unit_cost, c.unit, c.units_per_box
       from unnest($1::uuid[]) as x(id)
       cross join lateral public.billing_supply_cost(x.id) c`,
    [ids],
  );
  const current: Record<string, CurrentSupply> = Object.fromEntries(
    res.rows.map((r) => [
      r.id as string,
      {
        unit_cost: Number(r.unit_cost),
        unit: r.unit as string,
        units_per_box: r.units_per_box as number | null,
      },
    ]),
  );
  return buildCopy({
    target: input.target,
    source,
    costs,
    current,
    settings: input.settings,
    customerIds: new Set(input.customers.map((c) => c.id)),
    craftIds: new Set(input.crafts.map((c) => c.id)),
    date: input.date,
  });
}
