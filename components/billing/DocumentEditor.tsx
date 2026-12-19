'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import {
  saveEstimateAction,
  saveInvoiceAction,
  type DocumentDraftInput,
} from '@/app/media/billing/actions';
import {
  DEPOSIT_PERCENT_CHOICES,
  computeDeposit,
  computeTotals,
  formatUsd,
} from '@/lib/billing/money';
import type { Craft, Customer, LineItem } from '@/lib/billing/types';
import { CustomerPicker } from '@/components/billing/CustomerPicker';

const inputCls =
  'w-full border border-[#cbd3dc] bg-white px-2 py-1.5 text-sm text-[#0a1a2f] focus:border-[#0066cc] focus:outline-none';
const labelCls = 'mb-1 block text-xs font-medium text-[#5b6675]';

type Row = {
  key: string;
  kind: string;
  description: string;
  details: string;
  quantity: string;
  unit: string;
  unit_price: string;
  taxable: boolean;
};

let rowSeq = 0;
function newRow(partial: Partial<Row> = {}): Row {
  rowSeq += 1;
  return {
    key: `r${rowSeq}`,
    kind: 'labor',
    description: '',
    details: '',
    quantity: '1',
    unit: 'ea',
    unit_price: '',
    taxable: true,
    ...partial,
  };
}

export type EditorInitial = {
  id?: string;
  customer_id?: string;
  craft_id?: string | null;
  title?: string;
  notes?: string;
  terms?: string;
  tax_rate: number;
  surcharge_percent: number;
  valid_until?: string;
  due_date?: string;
  deposit_mode?: 'percent' | 'fixed';
  deposit_percent?: number;
  deposit_fixed?: number | null;
  items?: LineItem[];
};

export function DocumentEditor({
  kind,
  initial,
  customers,
  crafts,
}: {
  readonly kind: 'estimate' | 'invoice';
  readonly initial: EditorInitial;
  readonly customers: Pick<Customer, 'id' | 'display_name' | 'email'>[];
  readonly crafts: Craft[];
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
      : String(initial.deposit_percent ?? 50),
  );
  const [depositFixed, setDepositFixed] = useState(
    initial.deposit_fixed != null ? String(initial.deposit_fixed) : '',
  );
  const [rows, setRows] = useState<Row[]>(() =>
    initial.items?.length
      ? initial.items.map((i) =>
          newRow({
            kind: i.kind,
            description: i.description,
            details: i.details,
            quantity: String(i.quantity),
            unit: i.unit,
            unit_price: String(i.unit_price),
            taxable: i.taxable,
          }),
        )
      : [newRow()],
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
            unitPrice: Number(r.unit_price) || 0,
            taxable: r.taxable,
          })),
        Number(taxRate) || 0,
        Number(surchargePct) || 0,
      ),
    [rows, taxRate, surchargePct],
  );
  const deposit =
    kind === 'estimate'
      ? computeDeposit(
          totals.total,
          depositChoice === 'fixed' ? 'fixed' : 'percent',
          Number(depositChoice) || 0,
          Number(depositFixed) || 0,
        )
      : 0;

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

  function save() {
    setError(null);
    if (!customerId) {
      setError('Choose a customer.');
      return;
    }
    const items = rows
      .filter((r) => r.description.trim())
      .map((r) => ({
        kind: r.kind,
        description: r.description.trim(),
        details: r.details,
        quantity: r.quantity,
        unit: r.unit,
        unit_price: r.unit_price || '0',
        taxable: r.taxable,
      }));
    const payload: DocumentDraftInput = {
      id: initial.id,
      customer_id: customerId,
      craft_id: craftId || undefined,
      title,
      notes,
      terms,
      tax_rate: taxRate,
      surcharge_percent: surchargePct || '0',
      items,
    };
    if (kind === 'estimate') {
      payload.valid_until = dateValue;
      payload.deposit_mode = depositChoice === 'fixed' ? 'fixed' : 'percent';
      payload.deposit_percent = depositChoice === 'fixed' ? '0' : depositChoice;
      payload.deposit_fixed =
        depositChoice === 'fixed' ? depositFixed || '0' : undefined;
    } else {
      payload.due_date = dateValue;
    }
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
              // Reuse this customer's last tax and surcharge on a new document.
              if (picked.last && !initial.id) {
                setTaxRate(String(picked.last.tax_rate));
                setSurchargePct(String(picked.last.surcharge_percent));
                setReuseNote(
                  `Tax ${picked.last.tax_rate}% and surcharge ${picked.last.surcharge_percent}% taken from this customer's last document.`,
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
          <label className={labelCls} htmlFor="tax">
            Sales tax %
          </label>
          <input
            id="tax"
            inputMode="decimal"
            className={inputCls}
            value={taxRate}
            onChange={(e) => setTaxRate(e.target.value)}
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
              <th className="w-20 px-2 py-2 text-right">Qty</th>
              <th className="w-16 px-2 py-2 text-left">Unit</th>
              <th className="w-28 px-2 py-2 text-right">Price</th>
              <th className="w-12 px-2 py-2 text-center" title="Taxable">
                Tax
              </th>
              <th className="w-28 px-2 py-2 text-right">Amount</th>
              <th className="w-20" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, idx) => {
              const amount =
                (Number(r.quantity) || 0) * (Number(r.unit_price) || 0);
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
                    <select
                      aria-label={`Line ${idx + 1} type`}
                      className={inputCls}
                      value={r.kind}
                      onChange={(e) => update(r.key, { kind: e.target.value })}
                    >
                      <option value="labor">Labor</option>
                      <option value="materials">Materials</option>
                      <option value="parts">Parts</option>
                      <option value="other">Other</option>
                    </select>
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
                      className={inputCls}
                      value={r.unit}
                      onChange={(e) => update(r.key, { unit: e.target.value })}
                    />
                  </td>
                  <td className="px-2 py-2">
                    <input
                      aria-label={`Line ${idx + 1} price`}
                      inputMode="decimal"
                      className={`${inputCls} text-right`}
                      value={r.unit_price}
                      onChange={(e) =>
                        update(r.key, { unit_price: e.target.value })
                      }
                    />
                  </td>
                  <td className="px-2 py-2 text-center">
                    <input
                      aria-label={`Line ${idx + 1} taxable`}
                      type="checkbox"
                      className="mt-2"
                      checked={r.taxable}
                      onChange={(e) =>
                        update(r.key, { taxable: e.target.checked })
                      }
                    />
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
                            : [newRow()],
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
        <button
          type="button"
          className="text-sm font-medium text-[#0066cc] hover:underline"
          onClick={() => setRows((rs) => [...rs, newRow()])}
        >
          + Add line
        </button>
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
            <dt>Subtotal</dt>
            <dd>{formatUsd(totals.subtotal)}</dd>
          </div>
          <div className="flex justify-between text-[#5b6675]">
            <dt>
              Tax {taxRate}% on {formatUsd(totals.taxableSubtotal)}
            </dt>
            <dd>{formatUsd(totals.taxAmount)}</dd>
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
