'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition, type FormEvent } from 'react';
import {
  createSupplyInlineAction,
  listSuppliersAction,
  saveEstimateAction,
  saveInvoiceAction,
  searchSuppliesAction,
  supplyCostAction,
  type DocumentDraftInput,
  type SupplyOption,
} from '@/app/media/billing/actions';
import {
  DEPOSIT_PERCENT_CHOICES,
  computeDeposit,
  computeTotals,
  formatUsd,
  lineTotal,
  plainNumber,
  roundCents,
  supplyPrice,
} from '@/lib/billing/money';
import type {
  Craft,
  Customer,
  LineItem,
  PaymentOption,
} from '@/lib/billing/types';
import { CustomerPicker } from '@/components/billing/CustomerPicker';
import { InvoicePaymentFields } from '@/components/billing/InvoicePaymentFields';
import {
  SupplyFields,
  type SupplierOption,
} from '@/components/billing/SupplyFields';

const inputCls =
  'w-full border border-[#cbd3dc] bg-white px-2 py-1.5 text-sm text-[#0a1a2f] focus:border-[#0066cc] focus:outline-none';
const labelCls = 'mb-1 block text-xs font-medium text-[#5b6675]';

type Row = {
  key: string;
  /** Saved line id: lets the server keep a copied supply cost. */
  id?: string;
  kind: string;
  description: string;
  details: string;
  quantity: string;
  unit: string;
  unit_price: string;
  supply_id?: string;
  /** Copied supply cost and markup. */
  unit_cost?: number;
  markup?: string;
  /** Units in the box, as typed; blank when not a box or not known yet. */
  units_per_box?: string;
  /** Charge per unit out of the box instead of by the box. */
  per_unit?: boolean;
  /** Line of the older document this one was copied from. */
  copied_from?: string;
};

export type LineCost = {
  unit_cost: number;
  markup_percent: number;
  units_per_box?: number | null;
  per_unit?: boolean;
};

/** Boxed supply: the line can be charged by the box or per unit. */
function isBoxed(r: Row): boolean {
  return Boolean(
    r.supply_id &&
    r.unit_cost != null &&
    (r.per_unit || r.units_per_box || r.unit.trim().toLowerCase() === 'box'),
  );
}

let rowSeq = 0;
function newRow(partial: Partial<Row> = {}): Row {
  rowSeq += 1;
  return {
    key: `r${rowSeq}`,
    kind: 'labor',
    description: '',
    details: '',
    quantity: '1',
    unit: 'hr',
    unit_price: '',
    ...partial,
  };
}

export type EditorInitial = {
  /** Filled in from an older document: every line is saved as a new one. */
  copied?: boolean;
  id?: string;
  customer_id?: string;
  craft_id?: string | null;
  title?: string;
  notes?: string;
  terms?: string;
  tax_rate: number;
  labor_rate: number;
  surcharge_percent: number;
  valid_until?: string;
  due_date?: string;
  deposit_mode?: 'percent' | 'fixed';
  deposit_percent?: number;
  deposit_fixed?: number | null;
  /** Invoices only; null or missing until someone answers. */
  payment_methods?: PaymentOption[] | null;
  deposit_requested?: boolean | null;
  deposit_due_date?: string | null;
  items?: LineItem[];
};

export function DocumentEditor({
  kind,
  initial,
  customers,
  crafts,
  costs = {},
  defaultMarkup = 30,
  taxOnSurcharge = true,
  standardSurcharge = 0,
  alreadyPaid = 0,
  cardMode = 'off',
}: {
  readonly kind: 'estimate' | 'invoice';
  readonly initial: EditorInitial;
  readonly customers: Pick<Customer, 'id' | 'display_name' | 'email'>[];
  readonly crafts: Craft[];
  /** Copied supply costs by line id. */
  readonly costs?: Record<string, LineCost>;
  /** Markup used when a new supply has none of its own. */
  readonly defaultMarkup?: number;
  readonly taxOnSurcharge?: boolean;
  /** Surcharge put back when card is chosen on an invoice. */
  readonly standardSurcharge?: number;
  readonly alreadyPaid?: number;
  /** Online card payments: off, test, live or fake. */
  readonly cardMode?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [customerId, setCustomerId] = useState(initial.customer_id ?? '');
  const [customer, setCustomer] = useState<Customer | null>(
    () =>
      (customers.find((c) => c.id === initial.customer_id) as
        Customer | undefined) ?? null,
  );
  const [craftList, setCraftList] = useState<Craft[]>(() =>
    crafts.filter((c) => c.customer_id === initial.customer_id),
  );
  const [reuseNote, setReuseNote] = useState<string | null>(null);
  const [craftId, setCraftId] = useState(initial.craft_id ?? '');
  const [title, setTitle] = useState(initial.title ?? '');
  const [notes, setNotes] = useState(initial.notes ?? '');
  const [terms, setTerms] = useState(initial.terms ?? '');
  const [taxRate, setTaxRate] = useState(String(initial.tax_rate));
  const [laborRate, setLaborRate] = useState(String(initial.labor_rate));
  const [supplyQuery, setSupplyQuery] = useState('');
  const [supplyResults, setSupplyResults] = useState<SupplyOption[] | null>(
    null,
  );
  // "New supply" form inside the picker; null while closed.
  const [newSupply, setNewSupply] = useState<SupplierOption[] | null>(null);
  const [supplyError, setSupplyError] = useState<string | null>(null);
  const [savingSupply, setSavingSupply] = useState(false);
  const [surchargePct, setSurchargePct] = useState(
    String(initial.surcharge_percent),
  );
  const [dateValue, setDateValue] = useState(
    (kind === 'estimate' ? initial.valid_until : initial.due_date) ?? '',
  );
  // Deposit: one popup menu — 0 / 25 / 35 / 50 / 100 % or a fixed amount.
  const [depositChoice, setDepositChoice] = useState<string>(
    initial.deposit_mode === 'fixed'
      ? 'fixed'
      : // An invoice asks yes or no first, so 0% is not a choice there.
        String(
          kind === 'invoice'
            ? initial.deposit_percent || 50
            : (initial.deposit_percent ?? 50),
        ),
  );
  const [depositFixed, setDepositFixed] = useState(
    initial.deposit_fixed != null ? String(initial.deposit_fixed) : '',
  );
  const [methods, setMethods] = useState<PaymentOption[]>(
    initial.payment_methods ?? [],
  );
  const [depositRequested, setDepositRequested] = useState<boolean | null>(
    initial.deposit_requested ?? null,
  );
  const [depositDueDate, setDepositDueDate] = useState(
    initial.deposit_due_date ?? '',
  );
  const [rows, setRows] = useState<Row[]>(() =>
    initial.items?.length
      ? initial.items.map((i) =>
          newRow({
            id: initial.copied ? undefined : i.id,
            copied_from: initial.copied ? i.id : undefined,
            kind: i.kind,
            description: i.description,
            details: i.details,
            quantity: String(i.quantity),
            // The box unit; a per-unit line shows "ea" instead.
            unit: costs[i.id]?.per_unit ? 'box' : i.unit,
            units_per_box:
              costs[i.id]?.units_per_box != null
                ? String(costs[i.id]!.units_per_box)
                : undefined,
            per_unit: costs[i.id]?.per_unit ?? false,
            unit_price: String(i.unit_price),
            supply_id: i.supply_id ?? undefined,
            unit_cost: costs[i.id]?.unit_cost,
            markup:
              costs[i.id] != null
                ? String(costs[i.id]!.markup_percent)
                : undefined,
          }),
        )
      : [newRow({ unit_price: String(initial.labor_rate) })],
  );

  const customerCrafts = craftList;
  const selectedCraft = craftList.find((c) => c.id === craftId) ?? null;
  const totals = useMemo(
    () =>
      computeTotals(
        rows
          .filter((r) => r.description.trim())
          .map((r) => ({
            quantity: Number(r.quantity) || 0,
            unitPrice: rowPrice(r),
            kind: r.kind,
          })),
        Number(taxRate) || 0,
        Number(surchargePct) || 0,
        taxOnSurcharge,
      ),
    [rows, taxRate, surchargePct, taxOnSurcharge],
  );
  const deposit =
    kind === 'estimate' || depositRequested
      ? computeDeposit(
          totals.total,
          depositChoice === 'fixed' ? 'fixed' : 'percent',
          Number(depositChoice) || 0,
          Number(depositFixed) || 0,
        )
      : 0;

  /** Price the server will use: supplies from cost × markup. */
  function rowPrice(r: Row): number {
    if (r.supply_id && r.unit_cost != null) {
      // Markup is stored with two decimals; price from the same value.
      return supplyPrice(
        r.unit_cost,
        roundCents(Number(r.markup) || 0),
        r.per_unit ? Number(r.units_per_box) || 1 : 1,
      );
    }
    return Number(r.unit_price) || 0;
  }

  function changeLaborRate(next: string) {
    // Labor lines still at the old document rate follow the new one.
    setRows((rs) =>
      rs.map((r) =>
        r.kind === 'labor' && !r.supply_id && r.unit_price === laborRate
          ? { ...r, unit_price: next }
          : r,
      ),
    );
    setLaborRate(next);
  }

  /** The surcharge covers card fees: 0 while an invoice takes no cards. */
  function surchargeFor(value: number): string {
    return methods.length > 0 && !methods.includes('card')
      ? '0'
      : String(value);
  }

  function changeMethods(next: PaymentOption[]) {
    const had = methods.includes('card');
    const has = next.includes('card');
    if (has && !had && !Number(surchargePct)) {
      setSurchargePct(String(standardSurcharge));
    } else if (!has && next.length > 0 && (had || methods.length === 0)) {
      setSurchargePct('0');
    }
    setMethods(next);
  }

  async function findSupplies(q: string) {
    setSupplyQuery(q);
    setSupplyResults(await searchSuppliesAction(q));
  }

  async function addSupply(o: SupplyOption) {
    const cost = await supplyCostAction(o.id);
    setRows((rs) => [
      ...rs.filter((r) => r.description.trim() || r.id),
      newRow({
        kind: 'materials',
        supply_id: o.id,
        description: o.description,
        quantity: '1',
        unit: cost?.unit ?? o.unit,
        units_per_box:
          cost?.units_per_box != null ? String(cost.units_per_box) : undefined,
        unit_price: String(o.sell_price),
        unit_cost: cost?.unit_cost,
        markup: cost ? String(cost.markup_percent) : undefined,
      }),
    ]);
    closeSupplies();
  }

  function closeSupplies() {
    setSupplyResults(null);
    setSupplyQuery('');
    setNewSupply(null);
    setSupplyError(null);
  }

  async function saveNewSupply(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (savingSupply) return;
    const form = new FormData(e.currentTarget);
    setSavingSupply(true);
    setSupplyError(null);
    try {
      const res = await createSupplyInlineAction(form);
      if (res.ok) await addSupply(res.supply);
      else setSupplyError(res.error);
    } catch {
      setSupplyError('The supply was not saved. Check your connection.');
    } finally {
      setSavingSupply(false);
    }
  }

  function update(key: string, patch: Partial<Row>) {
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }
  function move(idx: number, dir: -1 | 1) {
    setRows((rs) => {
      const next = rs.slice();
      const j = idx + dir;
      if (j < 0 || j >= next.length) return rs;
      [next[idx], next[j]] = [next[j]!, next[idx]!];
      return next;
    });
  }

  function firstBadNumber(): string | null {
    const hint = 'must be a plain number, like 1200.50 (no commas or $).';
    for (const [name, raw] of [
      ['Labor rate', laborRate],
      ['Surcharge %', surchargePct],
      ['Sales tax %', taxRate],
    ] as const) {
      if (raw.trim() && plainNumber(raw) === null) return `${name} ${hint}`;
    }
    for (const [idx, r] of rows.entries()) {
      if (!r.description.trim()) continue;
      if (!plainNumber(r.quantity)) {
        return `Line ${idx + 1}: enter a quantity above 0, like 1.5.`;
      }
      if (r.supply_id) {
        if (r.markup?.trim() && plainNumber(r.markup) === null) {
          return `Line ${idx + 1}: markup ${hint}`;
        }
        if (r.per_unit) {
          const units = r.units_per_box?.trim() ?? '';
          if (!/^[1-9]\d{0,5}$/.test(units) || Number(units) > 100_000) {
            return `Line ${idx + 1}: enter how many units are in the box, like 50.`;
          }
          if (r.unit_cost && rowPrice(r) === 0) {
            return `Line ${idx + 1}: the price per unit rounds to $0.00. Charge by the box instead.`;
          }
        }
      } else if (plainNumber(r.unit_price) === null) {
        return `Line ${idx + 1}: price ${hint}`;
      }
    }
    if (
      (kind === 'estimate' || depositRequested) &&
      depositChoice === 'fixed' &&
      depositFixed.trim() &&
      plainNumber(depositFixed) === null
    ) {
      return `Deposit ${hint}`;
    }
    return null;
  }

  function save() {
    setError(null);
    if (!customerId) {
      setError('Choose a customer.');
      return;
    }
    // Never save a number other than the one on screen: say which one is wrong.
    const bad = firstBadNumber();
    if (bad) {
      setError(bad);
      return;
    }
    if (depositRequested) {
      if (depositChoice === 'fixed' && !Number(depositFixed)) {
        setError('Enter the deposit amount.');
        return;
      }
      if (depositDueDate && dateValue && depositDueDate > dateValue) {
        setError('The deposit cannot be due after the invoice due date.');
        return;
      }
    }
    const items = rows
      .filter((r) => r.description.trim())
      .map((r) => ({
        id: r.id,
        kind: r.kind,
        description: r.description.trim(),
        details: r.details,
        quantity: r.quantity,
        copied_from: r.copied_from,
        unit: r.per_unit ? 'ea' : r.unit,
        unit_price: String(rowPrice(r)),
        supply_id: r.supply_id,
        // A cleared field means 0, as the totals on screen show.
        markup_percent:
          r.supply_id && r.unit_cost != null ? r.markup || '0' : undefined,
        units_per_box:
          r.unit_cost != null && r.per_unit ? r.units_per_box : undefined,
        per_unit: r.unit_cost != null ? Boolean(r.per_unit) : undefined,
      }));
    const payload: DocumentDraftInput = {
      id: initial.id,
      customer_id: customerId,
      craft_id: craftId || undefined,
      title,
      notes,
      terms,
      tax_rate: taxRate || '0',
      labor_rate: laborRate || '0',
      surcharge_percent: surchargePct || '0',
      items,
    };
    if (kind === 'estimate') {
      payload.valid_until = dateValue;
    } else {
      payload.due_date = dateValue;
      payload.payment_methods = methods;
      payload.deposit_requested = depositRequested;
      payload.deposit_due_date = depositDueDate;
    }
    payload.deposit_mode = depositChoice === 'fixed' ? 'fixed' : 'percent';
    payload.deposit_percent = depositChoice === 'fixed' ? '0' : depositChoice;
    payload.deposit_fixed =
      depositChoice === 'fixed' ? depositFixed || '0' : undefined;
    startTransition(async () => {
      const res =
        kind === 'estimate'
          ? await saveEstimateAction(payload)
          : await saveInvoiceAction(payload);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      router.push(
        `/media/billing/${kind === 'estimate' ? 'estimates' : 'invoices'}/${res.id}?ok=${encodeURIComponent('Saved.')}`,
      );
      router.refresh();
    });
  }

  return (
    <div
      className="border border-[#d7dde4] bg-white"
      data-testid={`${kind}-editor`}
    >
      <div className="grid gap-3 border-b border-[#e3e7ec] p-4 md:grid-cols-4">
        <div className="md:col-span-2">
          <CustomerPicker
            kind={kind}
            selected={customer}
            onSelect={(picked) => {
              setCraftId('');
              if (reuseNote) {
                // Drop the surcharge copied from the customer picked before.
                setSurchargePct(surchargeFor(initial.surcharge_percent));
              }
              setReuseNote(null);
              if (!picked) {
                setCustomer(null);
                setCustomerId('');
                setCraftList([]);
                return;
              }
              setCustomer(picked.customer);
              setCustomerId(picked.customer.id);
              setCraftList(picked.crafts);
              if (picked.crafts.length === 1) setCraftId(picked.crafts[0]!.id);
              // Reuse this customer's last surcharge on a new document. Tax is
              // never copied: it always starts at the default.
              if (picked.last && !initial.id && !initial.copied) {
                const reused = surchargeFor(picked.last.surcharge_percent);
                setSurchargePct(reused);
                setReuseNote(
                  `Surcharge ${reused}% taken from this customer's last document.`,
                );
              }
            }}
          />
          {reuseNote ? (
            <p className="mt-1 text-xs text-[#5b6675]" data-testid="reuse-note">
              {reuseNote}
            </p>
          ) : null}
        </div>
        <div className="md:col-span-2">
          <label className={labelCls} htmlFor="craft">
            Boat / aircraft
          </label>
          <select
            id="craft"
            className={inputCls}
            value={craftId}
            onChange={(e) => setCraftId(e.target.value)}
            disabled={!customerId}
          >
            <option value="">
              {customerCrafts.length ? 'None' : 'None on file'}
            </option>
            {customerCrafts.map((k) => (
              <option key={k.id} value={k.id}>
                {[k.name, [k.year, k.make, k.model].filter(Boolean).join(' ')]
                  .filter(Boolean)
                  .join(' — ')}
              </option>
            ))}
          </select>
          {selectedCraft ? (
            <p
              className="mt-1 text-xs text-[#5b6675]"
              data-testid="craft-details"
            >
              {[
                [selectedCraft.year, selectedCraft.make, selectedCraft.model]
                  .filter(Boolean)
                  .join(' '),
                selectedCraft.length_ft ? `${selectedCraft.length_ft} ft` : '',
                selectedCraft.identifier
                  ? `Reg./HIN ${selectedCraft.identifier}`
                  : '',
                selectedCraft.location,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          ) : null}
        </div>
        <div className="md:col-span-2">
          <label className={labelCls} htmlFor="title">
            Job title
          </label>
          <input
            id="title"
            className={inputCls}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Hull compound, polish and ceramic coat"
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="date">
            {kind === 'estimate' ? 'Valid until' : 'Due date'}
          </label>
          <input
            id="date"
            type="date"
            className={inputCls}
            value={dateValue}
            onChange={(e) => setDateValue(e.target.value)}
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="labor-rate">
            Labor rate $/hour
          </label>
          <input
            id="labor-rate"
            inputMode="decimal"
            className={`${inputCls} read-only:bg-[#f4f6f8]`}
            value={laborRate}
            onChange={(e) => changeLaborRate(e.target.value)}
          />
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px]">
          <thead>
            <tr className="text-[11px] font-semibold tracking-wide text-[#5b6675] uppercase">
              <th className="w-8 px-2 py-2 text-left">#</th>
              <th className="px-2 py-2 text-left">Description</th>
              <th className="w-24 px-2 py-2 text-left">Type</th>
              <th className="w-20 px-2 py-2 text-right">Qty / hours</th>
              <th className="w-16 px-2 py-2 text-left">Unit</th>
              <th className="w-28 px-2 py-2 text-right">Price / rate</th>
              <th className="w-28 px-2 py-2 text-right">Amount</th>
              <th className="w-20" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, idx) => {
              const isLabor = r.kind === 'labor' && !r.supply_id;
              const price = rowPrice(r);
              const amount = lineTotal({
                quantity: Number(r.quantity) || 0,
                unitPrice: price,
              });
              const priceLocked = Boolean(r.supply_id);
              return (
                <tr
                  key={r.key}
                  className="border-t border-[#eef1f4] align-top"
                  data-testid="line-row"
                >
                  <td className="px-2 py-2 text-sm text-[#5b6675]">
                    {idx + 1}
                  </td>
                  <td className="px-2 py-2">
                    <input
                      aria-label={`Line ${idx + 1} description`}
                      className={inputCls}
                      value={r.description}
                      onChange={(e) =>
                        update(r.key, { description: e.target.value })
                      }
                    />
                    <input
                      aria-label={`Line ${idx + 1} details`}
                      className={`${inputCls} mt-1 text-xs`}
                      placeholder="Details (optional)"
                      value={r.details}
                      onChange={(e) =>
                        update(r.key, { details: e.target.value })
                      }
                    />
                  </td>
                  <td className="px-2 py-2">
                    {r.supply_id ? (
                      <>
                        <span
                          className="inline-block pt-1.5 text-sm"
                          data-testid="supply-tag"
                        >
                          Supply
                        </span>
                        {isBoxed(r) ? (
                          <select
                            aria-label={`Line ${idx + 1} charge by`}
                            className={`${inputCls} mt-1 text-xs`}
                            value={r.per_unit ? 'unit' : 'box'}
                            onChange={(e) =>
                              update(r.key, {
                                per_unit: e.target.value === 'unit',
                              })
                            }
                          >
                            <option value="box">By box</option>
                            <option value="unit">Per unit</option>
                          </select>
                        ) : null}
                      </>
                    ) : (
                      <select
                        aria-label={`Line ${idx + 1} type`}
                        className={inputCls}
                        value={r.kind}
                        onChange={(e) =>
                          update(
                            r.key,
                            e.target.value === 'labor'
                              ? {
                                  kind: 'labor',
                                  unit: 'hr',
                                  unit_price: laborRate,
                                }
                              : {
                                  kind: e.target.value,
                                  unit: r.unit === 'hr' ? 'ea' : r.unit,
                                },
                          )
                        }
                      >
                        <option value="labor">Labor</option>
                        <option value="materials">Materials</option>
                        <option value="parts">Parts</option>
                        <option value="other">Other</option>
                      </select>
                    )}
                  </td>
                  <td className="px-2 py-2">
                    <input
                      aria-label={`Line ${idx + 1} quantity`}
                      inputMode="decimal"
                      className={`${inputCls} text-right`}
                      value={r.quantity}
                      onChange={(e) =>
                        update(r.key, { quantity: e.target.value })
                      }
                    />
                  </td>
                  <td className="px-2 py-2">
                    <input
                      aria-label={`Line ${idx + 1} unit`}
                      className={`${inputCls} read-only:bg-[#f4f6f8]`}
                      value={isLabor ? 'hr' : r.per_unit ? 'ea' : r.unit}
                      readOnly={isLabor || Boolean(r.supply_id)}
                      onChange={(e) => update(r.key, { unit: e.target.value })}
                    />
                  </td>
                  <td className="px-2 py-2">
                    <input
                      aria-label={`Line ${idx + 1} price`}
                      inputMode="decimal"
                      className={`${inputCls} text-right read-only:bg-[#f4f6f8]`}
                      value={priceLocked ? price.toFixed(2) : r.unit_price}
                      readOnly={priceLocked}
                      onChange={(e) =>
                        update(r.key, { unit_price: e.target.value })
                      }
                    />
                    {r.supply_id && r.unit_cost != null ? (
                      <div
                        className="mt-1 flex flex-wrap items-center justify-end gap-1 text-xs text-[#5b6675]"
                        data-testid="supply-cost"
                      >
                        cost {formatUsd(r.unit_cost)}{' '}
                        <span className="whitespace-nowrap">
                          +{' '}
                          <input
                            aria-label={`Line ${idx + 1} markup`}
                            inputMode="decimal"
                            className="w-12 border border-[#cbd3dc] px-1 text-right"
                            value={r.markup ?? ''}
                            onChange={(e) =>
                              update(r.key, { markup: e.target.value })
                            }
                          />
                          %
                        </span>
                        {r.per_unit ? (
                          <span className="whitespace-nowrap">
                            ÷{' '}
                            <input
                              aria-label={`Line ${idx + 1} units per box`}
                              inputMode="numeric"
                              className="w-12 border border-[#cbd3dc] px-1 text-right"
                              value={r.units_per_box ?? ''}
                              onChange={(e) =>
                                update(r.key, { units_per_box: e.target.value })
                              }
                            />{' '}
                            per box
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                  </td>
                  <td className="px-2 py-2 pt-3.5 text-right text-sm">
                    {formatUsd(amount)}
                  </td>
                  <td className="px-2 py-2 pt-3 text-right text-xs whitespace-nowrap text-[#5b6675]">
                    <button
                      type="button"
                      className="px-1 hover:text-[#0a1a2f]"
                      onClick={() => move(idx, -1)}
                      aria-label={`Move line ${idx + 1} up`}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="px-1 hover:text-[#0a1a2f]"
                      onClick={() => move(idx, 1)}
                      aria-label={`Move line ${idx + 1} down`}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      className="px-1 hover:text-[#a12a2a]"
                      onClick={() =>
                        setRows((rs) =>
                          rs.length > 1
                            ? rs.filter((x) => x.key !== r.key)
                            : [newRow({ unit_price: laborRate })],
                        )
                      }
                      aria-label={`Remove line ${idx + 1}`}
                    >
                      ✕
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="border-t border-[#eef1f4] px-4 py-2">
        <div className="flex flex-wrap items-center gap-4">
          <button
            type="button"
            className="text-sm font-medium text-[#0066cc] hover:underline"
            onClick={() =>
              setRows((rs) => [...rs, newRow({ unit_price: laborRate })])
            }
          >
            + Add labor
          </button>
          <button
            type="button"
            className="text-sm font-medium text-[#0066cc] hover:underline"
            onClick={() => findSupplies('')}
            data-testid="add-supply"
          >
            + Add supply
          </button>
          <button
            type="button"
            className="text-sm font-medium text-[#0066cc] hover:underline"
            onClick={() =>
              setRows((rs) => [
                ...rs,
                newRow({ kind: 'other', unit: 'ea', unit_price: '' }),
              ])
            }
          >
            + Add other line
          </button>
        </div>
        {supplyResults ? (
          <div
            className="mt-2 max-w-xl border border-[#cbd3dc] bg-white p-2"
            data-testid="supply-picker"
          >
            <input
              aria-label="Search supplies"
              className={inputCls}
              placeholder="Search by description or SKU"
              value={supplyQuery}
              autoFocus
              onChange={(e) => findSupplies(e.target.value)}
            />
            <ul className="mt-1 max-h-60 overflow-auto text-sm">
              {supplyResults.length === 0 ? (
                <li className="px-2 py-1 text-[#5b6675]">
                  No active supplies match.
                </li>
              ) : (
                supplyResults.map((o) => (
                  <li key={o.id}>
                    <button
                      type="button"
                      className="flex w-full justify-between gap-3 px-2 py-1 text-left hover:bg-[#f4f6f8]"
                      onClick={() => addSupply(o)}
                    >
                      <span>
                        {o.description}
                        {o.sku ? (
                          <span className="ml-1 text-xs text-[#5b6675]">
                            {o.sku}
                          </span>
                        ) : null}
                      </span>
                      <span>
                        {formatUsd(o.sell_price)} / {o.unit}
                        {o.units_per_box ? ` of ${o.units_per_box}` : null}
                      </span>
                    </button>
                  </li>
                ))
              )}
            </ul>
            {newSupply ? (
              <form
                onSubmit={saveNewSupply}
                className="mt-2 space-y-3 border-t border-[#e3e7ec] pt-3"
                data-testid="new-supply"
              >
                <p className="text-sm font-semibold">New supply</p>
                <SupplyFields
                  suppliers={newSupply}
                  defaultMarkup={defaultMarkup}
                  allowNewSupplier
                />
                {supplyError ? (
                  <p role="alert" className="text-sm text-[#a12a2a]">
                    {supplyError}
                  </p>
                ) : null}
                <button
                  type="submit"
                  disabled={savingSupply}
                  className="border border-[#0a1a2f] bg-[#0a1a2f] px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
                >
                  {savingSupply ? 'Saving…' : `Save and add to ${kind}`}
                </button>
              </form>
            ) : null}
            <div className="mt-2 flex gap-4">
              {newSupply ? null : (
                <button
                  type="button"
                  className="text-sm font-medium text-[#0066cc] hover:underline"
                  onClick={async () =>
                    setNewSupply(await listSuppliersAction())
                  }
                  data-testid="open-new-supply"
                >
                  + New supply or supplier
                </button>
              )}
              <button
                type="button"
                className="text-xs text-[#5b6675] underline"
                onClick={closeSupplies}
              >
                Close
              </button>
            </div>
          </div>
        ) : null}
      </div>

      <div className="grid gap-4 border-t border-[#e3e7ec] p-4 md:grid-cols-[1fr_300px]">
        <div className="space-y-3">
          <div>
            <label className={labelCls} htmlFor="notes">
              Notes to the customer
            </label>
            <textarea
              id="notes"
              rows={3}
              className={inputCls}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
          <div>
            <label className={labelCls} htmlFor="terms">
              Terms
            </label>
            <textarea
              id="terms"
              rows={2}
              className={inputCls}
              value={terms}
              onChange={(e) => setTerms(e.target.value)}
            />
          </div>
        </div>
        <dl className="space-y-1 text-sm">
          <div className="flex justify-between">
            <dt>Labor</dt>
            <dd data-testid="editor-labor">
              {formatUsd(totals.laborSubtotal)}
            </dd>
          </div>
          <div className="flex justify-between">
            <dt>Supplies</dt>
            <dd data-testid="editor-supplies">
              {formatUsd(totals.suppliesSubtotal)}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2 text-[#5b6675]">
            <dt className="flex items-center gap-1.5">
              <label htmlFor="surcharge">Surcharge</label>
              <input
                id="surcharge"
                inputMode="decimal"
                aria-label="Surcharge percent"
                className="w-14 rounded border border-[#c9d0d8] px-1.5 py-0.5 text-right text-sm"
                value={surchargePct}
                onChange={(e) => setSurchargePct(e.target.value)}
              />
              <span>%</span>
            </dt>
            <dd data-testid="editor-surcharge">
              {formatUsd(totals.surchargeAmount)}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2 text-[#5b6675]">
            <dt className="flex items-center gap-1.5">
              <label htmlFor="tax">Sales tax</label>
              <input
                id="tax"
                inputMode="decimal"
                aria-label="Sales tax percent"
                className="w-14 rounded border border-[#c9d0d8] px-1.5 py-0.5 text-right text-sm read-only:bg-[#f4f6f8]"
                value={taxRate}
                onChange={(e) => setTaxRate(e.target.value)}
              />
              <span>%</span>
            </dt>
            <dd data-testid="editor-tax">{formatUsd(totals.taxAmount)}</dd>
          </div>
          <div className="flex justify-between border-t-2 border-[#0a1a2f] pt-1.5 text-base font-semibold">
            <dt>Total</dt>
            <dd data-testid="editor-total">{formatUsd(totals.total)}</dd>
          </div>
          {kind === 'estimate' ? (
            <div className="mt-3 border-t border-[#e3e7ec] pt-3">
              <label className={labelCls} htmlFor="deposit">
                Deposit to book the work
              </label>
              <div className="flex gap-2">
                <select
                  id="deposit"
                  className={inputCls}
                  value={depositChoice}
                  onChange={(e) => setDepositChoice(e.target.value)}
                >
                  {DEPOSIT_PERCENT_CHOICES.map((p) => (
                    <option key={p} value={String(p)}>
                      {p === 0 ? 'No deposit' : `${p}%`}
                    </option>
                  ))}
                  <option value="fixed">Fixed amount…</option>
                </select>
                {depositChoice === 'fixed' ? (
                  <input
                    aria-label="Fixed deposit amount"
                    inputMode="decimal"
                    className={`${inputCls} w-28 text-right`}
                    value={depositFixed}
                    onChange={(e) => setDepositFixed(e.target.value)}
                    placeholder="0.00"
                  />
                ) : null}
              </div>
              <div className="mt-1.5 flex justify-between">
                <dt>Deposit</dt>
                <dd data-testid="editor-deposit">{formatUsd(deposit)}</dd>
              </div>
            </div>
          ) : null}
        </dl>
      </div>

      {kind === 'invoice' ? (
        <InvoicePaymentFields
          methods={methods}
          onMethods={changeMethods}
          requested={depositRequested}
          onRequested={setDepositRequested}
          choice={depositChoice}
          onChoice={setDepositChoice}
          fixed={depositFixed}
          onFixed={setDepositFixed}
          dueDate={depositDueDate}
          onDueDate={setDepositDueDate}
          invoiceDueDate={dateValue}
          deposit={deposit}
          total={totals.total}
          alreadyPaid={alreadyPaid}
          cardMode={cardMode}
        />
      ) : null}

      <div className="flex items-center gap-3 border-t border-[#e3e7ec] bg-[#fafbfc] px-4 py-3">
        <button
          type="button"
          onClick={save}
          disabled={pending}
          className="inline-flex items-center border border-[#0a1a2f] bg-[#0a1a2f] px-4 py-1.5 text-sm font-semibold text-white hover:bg-[#163254] disabled:opacity-50"
        >
          {pending ? 'Saving…' : 'Save draft'}
        </button>
        <span className="text-xs text-[#5b6675]">
          Totals are checked again by the server when you save.
        </span>
        {error ? (
          <span
            role="alert"
            className="text-sm text-[#a12a2a]"
            data-testid="editor-error"
          >
            {error}
          </span>
        ) : null}
      </div>
    </div>
  );
}
