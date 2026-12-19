import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { customerSafeBundle } from '@/lib/billing/repo';
import type { DocumentBundle, Estimate, LineItem } from '@/lib/billing/types';

const line = (p: Partial<LineItem>): LineItem => ({
  id: 'l',
  position: 0,
  kind: 'labor',
  description: 'Compound and polish hull',
  details: '',
  quantity: 6.5,
  unit: 'hr',
  unit_price: 130,
  taxable: true,
  line_total: 845,
  supply_id: null,
  ...p,
});

describe('customer-facing document', () => {
  it('never carries labor hours or rate, supply ids or internal settings', () => {
    const bundle = {
      doc: { id: 'e', labor_rate: 130 } as unknown as Estimate,
      customer: {},
      craft: null,
      items: [
        line({ id: 'a' }),
        line({
          id: 'b',
          kind: 'materials',
          description: 'Ceramic kit',
          quantity: 2,
          unit: 'kit',
          unit_price: 13,
          line_total: 26,
          supply_id: 's1',
        }),
      ],
      payments: [],
      links: [],
      activity: [{ id: 'x' }],
      emails: [{ id: 'y' }],
      settings: { default_labor_rate: 130, default_markup_percent: 30 },
    } as unknown as DocumentBundle<Estimate>;
    const safe = customerSafeBundle(bundle);
    const json = JSON.stringify(safe);
    expect(safe.items[0]).toMatchObject({
      description: 'Compound and polish hull',
      line_total: 845,
      quantity: 0,
      unit: '',
      unit_price: 0,
    });
    expect(json).not.toContain('130');
    expect(json).not.toContain('6.5');
    expect(json).not.toContain('"hr"');
    expect(json).not.toContain('s1');
    expect(safe.items[1]).toMatchObject({
      quantity: 2,
      unit_price: 13,
      line_total: 26,
    });
    expect(safe.activity).toEqual([]);
    expect(safe.emails).toEqual([]);
  });
});
