import { describe, expect, it } from 'vitest';
import { buildCopy, parseCopyFrom } from '@/lib/billing/copy';
import { supplyPrice } from '@/lib/billing/money';
import { readSupplyForm } from '@/lib/billing/supply-form';
import type { BillingSettings } from '@/lib/billing/types';

const base = { description: 'Gloves', unit_cost: '80', sold_as: 'box' };
const read = (v: Record<string, string>, isNew = true) =>
  readSupplyForm((k) => ({ ...base, ...v })[k] ?? '', { isNew });

describe('supply form', () => {
  it('asks how many units are in a new box', () => {
    for (const units of ['', '0', '2.5', '1,000']) {
      expect(read({ units_per_box: units }).ok).toBe(false);
    }
    expect(read({ units_per_box: '50' })).toMatchObject({
      ok: true,
      payload: { unit: 'box', units_per_box: '50' },
    });
    // An older box without units can still be edited.
    expect(read({}, false).ok).toBe(true);
  });
  it('ignores units unless sold by the box and refuses bad numbers', () => {
    expect(read({ sold_as: 'ea', units_per_box: '50' })).toMatchObject({
      payload: { unit: 'ea', units_per_box: '' },
    });
    expect(read({ sold_as: 'other' }).ok).toBe(false);
    expect(read({ sold_as: 'ea', unit_cost: '$80' }).ok).toBe(false);
  });
  it('prices one unit out of the box', () => {
    expect(supplyPrice(80, 30)).toBe(104);
    expect(supplyPrice(80, 30, 50)).toBe(2.08);
    expect(supplyPrice(4.99, 50)).toBe(7.49);
  });
});

describe('copying an old document', () => {
  const id = '11111111-1111-1111-1111-111111111111';
  const item = (n: string, supply_id: string | null) => ({
    id: n,
    position: 0,
    kind: supply_id ? ('materials' as const) : ('labor' as const),
    description: n,
    details: '',
    quantity: 3,
    unit: supply_id ? 'ea' : 'hr',
    unit_price: 9,
    taxable: true,
    line_total: 27,
    supply_id,
  });
  const run = (customerIds: string[]) =>
    buildCopy({
      target: 'estimate',
      source: {
        type: 'invoice',
        bundle: {
          doc: {
            number: 'INV-7',
            customer_id: 'c1',
            craft_id: 'k1',
            title: 'Job',
            notes: '',
            terms: 'invoice terms',
            tax_rate: 7,
            labor_rate: 150,
            surcharge_percent: 3,
          },
          items: [item('labor', null), item('box', 's1'), item('gone', 's2')],
        } as never,
      },
      costs: {
        box: {
          unit_cost: 80,
          markup_percent: 40,
          units_per_box: 50,
          per_unit: true,
        },
        gone: { unit_cost: 5, markup_percent: 30 },
      },
      current: { s1: { unit_cost: 90, unit: 'box', units_per_box: 45 } },
      settings: {
        default_tax_rate: 0,
        estimate_terms: 'estimate terms',
        default_deposit_percent: 50,
      } as BillingSettings,
      customerIds: new Set(customerIds),
      craftIds: new Set(['k1']),
      date: '2027-01-01',
    });

  it("uses today's cost, the old markup, new dates and default tax", () => {
    const { initial, costs, note } = run(['c1']);
    expect(costs.box).toEqual({
      unit_cost: 90,
      markup_percent: 40,
      units_per_box: 45,
      per_unit: true,
    });
    expect(costs.gone!.unit_cost).toBe(5);
    expect(initial).toMatchObject({
      copied: true,
      customer_id: 'c1',
      craft_id: 'k1',
      tax_rate: 0,
      labor_rate: 150,
      terms: 'estimate terms',
      valid_until: '2027-01-01',
    });
    expect(initial.id).toBeUndefined();
    expect(note).toContain('INV-7');
    expect(note).toContain('no longer on your list');
  });
  it('leaves the customer open when it cannot be used', () => {
    expect(run([]).initial).toMatchObject({ customer_id: '', craft_id: null });
  });
  it('accepts only a document reference', () => {
    expect(parseCopyFrom(`invoice:${id}`)).toEqual({ type: 'invoice', id });
    expect(parseCopyFrom("invoice:1' or 1=1")).toBeNull();
  });
});
