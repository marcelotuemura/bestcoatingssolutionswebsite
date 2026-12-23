'use client';

import { useState } from 'react';
import { formatUsd, plainNumber, supplyPrice } from '@/lib/billing/money';
import { soldAs, type SoldAs } from '@/lib/billing/supply-form';

const input =
  'w-full border border-[#cbd3dc] bg-white px-2 py-1.5 text-sm text-[#0a1a2f] focus:border-[#0066cc] focus:outline-none';
const label = 'mb-1 block text-xs font-medium text-[#5b6675]';

export type SupplierOption = { readonly id: string; readonly name: string };

/** Supply inputs shared by the Supplies page and the document form. */
export function SupplyFields({
  suppliers,
  defaultMarkup,
  editing,
  allowNewSupplier = false,
}: {
  readonly suppliers: readonly SupplierOption[];
  readonly defaultMarkup: number;
  readonly editing?: {
    readonly sku: string;
    readonly description: string;
    readonly supplier_id: string | null;
    readonly unit: string;
    readonly units_per_box: number | null;
    readonly unit_cost: number;
    readonly default_markup_percent: number | null;
  } | null;
  readonly allowNewSupplier?: boolean;
}) {
  const [sold, setSold] = useState<SoldAs>(soldAs(editing?.unit));
  const [supplier, setSupplier] = useState(editing?.supplier_id ?? '');
  const [cost, setCost] = useState(editing ? String(editing.unit_cost) : '');
  const [markup, setMarkup] = useState(
    editing?.default_markup_percent != null
      ? String(editing.default_markup_percent)
      : '',
  );
  const [units, setUnits] = useState(
    editing?.units_per_box != null ? String(editing.units_per_box) : '',
  );
  const c = plainNumber(cost);
  const m = markup.trim() ? plainNumber(markup) : defaultMarkup;
  const u = plainNumber(units);
  const per = sold === 'box' ? 'box' : sold === 'ea' ? 'each' : 'unit';

  return (
    <div className="space-y-2">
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
          <label className={label} htmlFor="supplier_id">
            Bought from
          </label>
          <select
            id="supplier_id"
            name="supplier_id"
            value={supplier}
            onChange={(e) => setSupplier(e.target.value)}
            className={input}
          >
            <option value="">—</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
            {allowNewSupplier ? (
              <option value="new">+ New supplier…</option>
            ) : null}
          </select>
        </div>
      </div>
      {supplier === 'new' ? (
        <div>
          <label className={label} htmlFor="new_supplier">
            New supplier name
          </label>
          <input
            id="new_supplier"
            name="new_supplier"
            required
            maxLength={120}
            className={input}
          />
        </div>
      ) : null}
      <fieldset>
        <legend className={label}>Sold as</legend>
        <div className="flex flex-wrap gap-4 text-sm">
          {(
            [
              ['ea', 'Each'],
              ['box', 'Box'],
              ['other', 'Other unit'],
            ] as const
          ).map(([value, text]) => (
            <label key={value} className="flex items-center gap-1.5">
              <input
                type="radio"
                name="sold_as"
                value={value}
                checked={sold === value}
                onChange={() => setSold(value)}
              />
              {text}
            </label>
          ))}
        </div>
      </fieldset>
      {sold === 'box' ? (
        <div>
          <label className={label} htmlFor="units_per_box">
            How many units are in each box?
          </label>
          <input
            id="units_per_box"
            name="units_per_box"
            required={!editing}
            inputMode="numeric"
            value={units}
            onChange={(e) => setUnits(e.target.value)}
            placeholder="e.g. 50"
            className={input}
          />
        </div>
      ) : null}
      {sold === 'other' ? (
        <div>
          <label className={label} htmlFor="unit">
            Unit name
          </label>
          <input
            id="unit"
            name="unit"
            required
            maxLength={20}
            defaultValue={
              editing && soldAs(editing.unit) === 'other' ? editing.unit : ''
            }
            placeholder="e.g. gallon, kit, roll"
            className={input}
          />
        </div>
      ) : null}
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className={label} htmlFor="unit_cost">
            {sold === 'ea' ? 'Cost each $' : `Cost per ${per} $`}
          </label>
          <input
            id="unit_cost"
            name="unit_cost"
            required
            inputMode="decimal"
            value={cost}
            onChange={(e) => setCost(e.target.value)}
            className={input}
          />
        </div>
        <div>
          <label className={label} htmlFor="default_markup_percent">
            Markup % (blank = {defaultMarkup}%)
          </label>
          <input
            id="default_markup_percent"
            name="default_markup_percent"
            inputMode="decimal"
            value={markup}
            onChange={(e) => setMarkup(e.target.value)}
            className={input}
          />
        </div>
      </div>
      {c !== null && m !== null ? (
        <p className="text-xs text-[#5b6675]" data-testid="supply-preview">
          Customer price: {formatUsd(supplyPrice(c, m))}{' '}
          {sold === 'ea' ? 'each' : `per ${per}`}
          {sold === 'box' && u
            ? `, or ${formatUsd(supplyPrice(c, m, u))} per unit`
            : ''}
        </p>
      ) : null}
    </div>
  );
}
