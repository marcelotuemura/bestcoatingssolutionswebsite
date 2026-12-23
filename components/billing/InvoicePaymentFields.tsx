'use client';

import { DEPOSIT_PERCENT_CHOICES, formatUsd } from '@/lib/billing/money';
import { PAYMENT_OPTIONS } from '@/lib/billing/payment-options';
import type { PaymentOption } from '@/lib/billing/types';

const inputCls =
  'w-full border border-[#cbd3dc] bg-white px-2 py-1.5 text-sm text-[#0a1a2f] focus:border-[#0066cc] focus:outline-none';
const labelCls = 'mb-1 block text-xs font-medium text-[#5b6675]';

/** The two questions every invoice answers before it can be sent. */
export function InvoicePaymentFields({
  methods,
  onMethods,
  requested,
  onRequested,
  choice,
  onChoice,
  fixed,
  onFixed,
  dueDate,
  onDueDate,
  invoiceDueDate,
  deposit,
  total,
  alreadyPaid,
  cardMode,
}: {
  readonly methods: PaymentOption[];
  readonly onMethods: (next: PaymentOption[]) => void;
  readonly requested: boolean | null;
  readonly onRequested: (next: boolean) => void;
  readonly choice: string;
  readonly onChoice: (next: string) => void;
  readonly fixed: string;
  readonly onFixed: (next: string) => void;
  readonly dueDate: string;
  readonly onDueDate: (next: string) => void;
  readonly invoiceDueDate: string;
  readonly deposit: number;
  readonly total: number;
  readonly alreadyPaid: number;
  readonly cardMode: string;
}) {
  const percents = DEPOSIT_PERCENT_CHOICES.filter((p) => p > 0).map(String);
  // A default set in Settings may not be one of the usual choices.
  if (choice !== 'fixed' && !percents.includes(choice)) percents.push(choice);
  const missing = methods.length === 0 || requested === null;

  return (
    <div
      className="grid gap-6 border-t border-[#e3e7ec] p-4 md:grid-cols-2"
      data-testid="invoice-payment"
    >
      <fieldset>
        <legend className="mb-2 text-sm font-semibold">
          How can the customer pay?
        </legend>
        <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
          {PAYMENT_OPTIONS.map((o) => (
            <label key={o.value} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={methods.includes(o.value)}
                onChange={(e) =>
                  onMethods(
                    e.target.checked
                      ? [...methods, o.value]
                      : methods.filter((m) => m !== o.value),
                  )
                }
              />
              {o.label}
            </label>
          ))}
        </div>
        <div className="mt-2 space-y-1 text-xs text-[#5b6675]">
          {methods.length > 0 && !methods.includes('card') ? (
            <p>No card on this invoice, so the surcharge was set to 0%.</p>
          ) : null}
          {methods.includes('wire') ? (
            <p>
              Bank wire: the customer is asked to call for the bank details.
              They are never printed or emailed.
            </p>
          ) : null}
          {methods.includes('card') && cardMode === 'off' ? (
            <p className="text-[#8a5a00]">
              Online card payment is not switched on, so the customer will not
              get a pay button.
            </p>
          ) : null}
          {methods.includes('card') && cardMode === 'test' ? (
            <p className="text-[#8a5a00]">
              Card payments are in test mode: real cards will not work yet.
            </p>
          ) : null}
        </div>
      </fieldset>

      <fieldset>
        <legend className="mb-2 text-sm font-semibold">
          Charge a deposit in advance?
        </legend>
        <div className="space-y-2 text-sm">
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name="deposit_requested"
              checked={requested === false}
              onChange={() => onRequested(false)}
            />
            No, the full amount is due on the due date
          </label>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name="deposit_requested"
              checked={requested === true}
              onChange={() => onRequested(true)}
            />
            Yes, ask for a deposit first
          </label>
        </div>
        {requested ? (
          <div className="mt-3 space-y-3">
            <div className="flex flex-wrap gap-3">
              <div className="w-40">
                <label className={labelCls} htmlFor="inv-deposit">
                  Deposit
                </label>
                <select
                  id="inv-deposit"
                  className={inputCls}
                  value={choice}
                  onChange={(e) => onChoice(e.target.value)}
                >
                  {percents.map((p) => (
                    <option key={p} value={p}>
                      {p}%
                    </option>
                  ))}
                  <option value="fixed">Fixed amount…</option>
                </select>
              </div>
              {choice === 'fixed' ? (
                <div className="w-28">
                  <label className={labelCls} htmlFor="inv-deposit-fixed">
                    Deposit amount
                  </label>
                  <input
                    id="inv-deposit-fixed"
                    inputMode="decimal"
                    className={`${inputCls} text-right`}
                    value={fixed}
                    onChange={(e) => onFixed(e.target.value)}
                    placeholder="0.00"
                  />
                </div>
              ) : null}
              <div className="w-40">
                <label className={labelCls} htmlFor="inv-deposit-due">
                  Deposit due by
                </label>
                <input
                  id="inv-deposit-due"
                  type="date"
                  className={inputCls}
                  value={dueDate}
                  max={invoiceDueDate || undefined}
                  onChange={(e) => onDueDate(e.target.value)}
                />
              </div>
            </div>
            <p className="text-sm">
              Deposit{' '}
              <strong data-testid="invoice-deposit">
                {formatUsd(deposit)}
              </strong>
              , then{' '}
              <strong data-testid="invoice-rest">
                {formatUsd(total - deposit)}
              </strong>{' '}
              by the invoice due date.
            </p>
            {alreadyPaid > 0 ? (
              <p className="text-xs text-[#5b6675]">
                {formatUsd(alreadyPaid)} already received counts toward this
                deposit.
              </p>
            ) : null}
          </div>
        ) : null}
      </fieldset>
      {missing ? (
        <p
          className="text-xs text-[#8a5a00] md:col-span-2"
          data-testid="payment-needed"
        >
          You can save a draft now, but both questions must be answered before
          the invoice can be sent.
        </p>
      ) : null}
    </div>
  );
}
