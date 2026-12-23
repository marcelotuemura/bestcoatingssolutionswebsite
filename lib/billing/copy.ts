import type {
  EditorInitial,
  LineCost,
} from '@/components/billing/DocumentEditor';
import type {
  BillingSettings,
  DocumentBundle,
  Estimate,
  Invoice,
} from '@/lib/billing/types';

export type CopySource =
  | { readonly type: 'estimate'; readonly bundle: DocumentBundle<Estimate> }
  | { readonly type: 'invoice'; readonly bundle: DocumentBundle<Invoice> };

/** Today's catalog entry of a supply, or null when it is off the list. */
export type CurrentSupply = {
  readonly unit_cost: number;
  readonly unit: string;
  readonly units_per_box: number | null;
};

/** `?from=invoice:<uuid>` */
export function parseCopyFrom(
  from: string | undefined,
): { type: 'estimate' | 'invoice'; id: string } | null {
  const m = /^(estimate|invoice):([0-9a-f-]{36})$/i.exec(from ?? '');
  return m
    ? { type: m[1]!.toLowerCase() as 'estimate' | 'invoice', id: m[2]! }
    : null;
}

/**
 * A new, unsaved document filled in from an old one. Nothing links the two:
 * it gets its own number, dates and (0% by default) sales tax. Supplies use
 * today's cost with the old markup.
 */
export function buildCopy(input: {
  readonly target: 'estimate' | 'invoice';
  readonly source: CopySource;
  readonly costs: Readonly<Record<string, LineCost>>;
  readonly current: Readonly<Record<string, CurrentSupply | null>>;
  readonly settings: BillingSettings;
  readonly customerIds: ReadonlySet<string>;
  readonly craftIds: ReadonlySet<string>;
  readonly date: string;
}): {
  initial: EditorInitial;
  costs: Record<string, LineCost>;
  note: string;
} {
  const { source, target, settings, date } = input;
  const { doc, items } = source.bundle;
  const costs: Record<string, LineCost> = {};
  let changed = 0;
  let offList = 0;

  const copied = items.map((item) => {
    const old = input.costs[item.id];
    if (!item.supply_id || !old) return item;
    const now = input.current[item.supply_id];
    if (!now) {
      offList += 1;
      costs[item.id] = old;
      return item;
    }
    // Units typed on the old line still count while the supply is a box.
    const units =
      now.units_per_box ??
      (now.unit.toLowerCase() === 'box' ? (old.units_per_box ?? null) : null);
    const perUnit = Boolean(old.per_unit && units);
    if (now.unit_cost !== old.unit_cost) changed += 1;
    costs[item.id] = {
      unit_cost: now.unit_cost,
      markup_percent: old.markup_percent,
      units_per_box: units,
      per_unit: perUnit,
    };
    return { ...item, unit: perUnit ? 'ea' : now.unit };
  });

  const sameCustomer = input.customerIds.has(doc.customer_id);
  const sameKind = source.type === target;
  const initial: EditorInitial = {
    copied: true,
    customer_id: sameCustomer ? doc.customer_id : '',
    craft_id:
      sameCustomer && doc.craft_id && input.craftIds.has(doc.craft_id)
        ? doc.craft_id
        : null,
    title: doc.title,
    notes: doc.notes,
    terms: sameKind
      ? doc.terms
      : target === 'estimate'
        ? settings.estimate_terms
        : settings.invoice_terms,
    tax_rate: settings.default_tax_rate,
    labor_rate: doc.labor_rate,
    surcharge_percent: doc.surcharge_percent,
    items: copied,
  };
  if (target === 'estimate') {
    initial.valid_until = date;
    initial.deposit_mode = 'percent';
    initial.deposit_percent = settings.default_deposit_percent;
    if (source.type === 'estimate') {
      initial.deposit_mode = source.bundle.doc.deposit_mode;
      initial.deposit_percent = source.bundle.doc.deposit_percent;
      initial.deposit_fixed = source.bundle.doc.deposit_fixed;
    }
  } else {
    initial.due_date = date;
    initial.deposit_percent = settings.default_deposit_percent;
    // The deposit question is asked again on every new invoice.
    if (source.type === 'invoice') {
      initial.payment_methods = source.bundle.doc.payment_methods;
    }
  }

  const note = [
    `Filled in from ${doc.number}. Check it, change anything you need, then save.`,
    changed
      ? `${changed} supply cost${changed === 1 ? '' : 's'} updated to today's.`
      : '',
    offList
      ? `${offList} ${offList === 1 ? 'supply is' : 'supplies are'} no longer on your list and kept the old cost.`
      : '',
    `Sales tax starts at ${settings.default_tax_rate}%.`,
  ]
    .filter(Boolean)
    .join(' ');
  return { initial, costs, note };
}
