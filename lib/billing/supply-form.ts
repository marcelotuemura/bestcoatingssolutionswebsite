import { plainNumber } from '@/lib/billing/money';

/** "Sold as" choices on the supply form. 'other' uses the typed unit. */
export type SoldAs = 'ea' | 'box' | 'other';

export function soldAs(unit: string | undefined): SoldAs {
  const u = (unit ?? 'ea').trim().toLowerCase();
  return u === 'ea' ? 'ea' : u === 'box' ? 'box' : 'other';
}

type SupplyPayload = {
  sku: string;
  description: string;
  supplier_id: string;
  unit: string;
  units_per_box: string;
  unit_cost: string;
  default_markup_percent: string;
};

/** Reads and checks the supply fields; says which one is wrong. */
export function readSupplyForm(
  get: (name: string) => string,
  { isNew }: { readonly isNew: boolean },
):
  | { readonly ok: true; readonly payload: SupplyPayload }
  | { readonly ok: false; readonly error: string } {
  const fail = (error: string) => ({ ok: false, error }) as const;
  const v = (name: string) => get(name).trim();
  const sold = v('sold_as');
  const unit = sold === 'other' ? v('unit') : sold;
  if (!v('description')) return fail('Enter a description of the supply.');
  if (!unit) return fail('Enter the unit, like gallon or kit.');
  const units = unit.toLowerCase() === 'box' ? v('units_per_box') : '';
  if (unit.toLowerCase() === 'box' && (isNew || units)) {
    if (!/^[1-9]\d{0,5}$/.test(units) || Number(units) > 100_000) {
      return fail(
        'Enter how many units are in each box, as a whole number like 50.',
      );
    }
  }
  if (plainNumber(v('unit_cost')) === null) {
    return fail('Cost must be a plain number, like 1200.50 (no commas or $).');
  }
  const markup = v('default_markup_percent');
  if (markup && (plainNumber(markup) ?? 1001) > 1000) {
    return fail('Markup must be a number from 0 to 1000.');
  }
  return {
    ok: true,
    payload: {
      sku: v('sku'),
      description: v('description'),
      supplier_id: v('supplier_id'),
      unit,
      units_per_box: units,
      unit_cost: v('unit_cost'),
      default_markup_percent: markup,
    },
  };
}
