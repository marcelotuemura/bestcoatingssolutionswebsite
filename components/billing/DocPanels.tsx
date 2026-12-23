import {
  recordPaymentAction,
  refundPaymentAction,
} from '@/app/media/billing/actions';
import {
  Panel,
  btnQuiet,
  input,
  label,
} from '@/components/billing/BillingShell';
import { formatUsd } from '@/lib/billing/money';
import type {
  ActivityEntry,
  EmailLogEntry,
  Payment,
} from '@/lib/billing/types';
import { localDate, localDateTime } from '@/lib/billing/dates';

const METHOD_LABEL: Record<string, string> = {
  cash: 'Cash',
  check: 'Check',
  zelle: 'Zelle',
  wire: 'Bank wire',
  ach: 'ACH / bank transfer',
  card_manual: 'Card (terminal)',
  stripe: 'Card (Stripe)',
  other: 'Other',
};

export function PaymentsPanel({
  payments,
  canManage,
  returnTo,
}: {
  readonly payments: Payment[];
  readonly canManage: boolean;
  readonly returnTo: string;
}) {
  return (
    <Panel title="Payments">
      {payments.length === 0 ? (
        <p className="text-sm text-[#5b6675]">No payments yet.</p>
      ) : (
        <ul
          className="-my-2 divide-y divide-[#eef1f4] text-sm"
          data-testid="payments-table"
        >
          {payments.map((p) => {
            const refundable =
              p.amount + p.surcharge_amount - p.refunded_amount;
            const ref = p.stripe_payment_intent_id
              ? `…${p.stripe_payment_intent_id.slice(-8)}`
              : p.reference;
            return (
              <li key={p.id} className="py-2">
                <div className="flex justify-between gap-2">
                  <span className="font-medium">
                    {p.purpose === 'deposit' ? 'Deposit' : 'Payment'} ·{' '}
                    {METHOD_LABEL[p.method] ?? p.method}
                  </span>
                  <span className="font-semibold">{formatUsd(p.amount)}</span>
                </div>
                <div className="flex justify-between gap-2 text-xs text-[#5b6675]">
                  <span>
                    {localDate(p.received_at)}
                    {ref ? ` · ${ref}` : ''}
                  </span>
                  {p.surcharge_amount ? (
                    <span>+ {formatUsd(p.surcharge_amount)} surcharge</span>
                  ) : null}
                </div>
                {p.refunded_amount ? (
                  <p className="text-xs text-[#a12a2a]">
                    Refunded {formatUsd(p.refunded_amount)}
                  </p>
                ) : null}
                {canManage && refundable > 0 ? (
                  <details className="mt-1">
                    <summary className="cursor-pointer text-xs text-[#a12a2a]">
                      Refund
                    </summary>
                    <form
                      action={refundPaymentAction}
                      className="mt-2 space-y-2"
                    >
                      <input type="hidden" name="payment_id" value={p.id} />
                      <input type="hidden" name="return_to" value={returnTo} />
                      <div>
                        <label className={label} htmlFor={`refund-${p.id}`}>
                          Amount (max {formatUsd(refundable)}, includes
                          surcharge)
                        </label>
                        <input
                          id={`refund-${p.id}`}
                          name="amount"
                          defaultValue={refundable.toFixed(2)}
                          inputMode="decimal"
                          className={input}
                        />
                      </div>
                      <input
                        name="reason"
                        placeholder="Reason"
                        className={input}
                        aria-label="Refund reason"
                      />
                      <button type="submit" className={btnQuiet}>
                        {p.method === 'stripe'
                          ? 'Refund to card'
                          : 'Record refund'}
                      </button>
                    </form>
                  </details>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

export function RecordPaymentPanel({
  documentType,
  documentId,
  suggested,
  staffOnly = false,
  defaultMethod = 'check',
}: {
  readonly documentType: 'estimate' | 'invoice';
  readonly documentId: string;
  readonly suggested: number;
  /** Invoice staff: cash, check, Zelle and bank wire only (enforced in DB). */
  readonly staffOnly?: boolean;
  readonly defaultMethod?: string;
}) {
  return (
    <Panel
      title={
        documentType === 'estimate'
          ? 'Record a deposit received'
          : 'Record a payment received'
      }
    >
      <form action={recordPaymentAction} className="grid grid-cols-2 gap-2">
        <input type="hidden" name="document_type" value={documentType} />
        <input type="hidden" name="document_id" value={documentId} />
        <div>
          <label className={label} htmlFor="pay-amount">
            Amount
          </label>
          <input
            id="pay-amount"
            name="amount"
            defaultValue={suggested > 0 ? suggested.toFixed(2) : ''}
            inputMode="decimal"
            required
            className={input}
          />
        </div>
        <div>
          <label className={label} htmlFor="pay-method">
            Method
          </label>
          <select
            id="pay-method"
            name="method"
            className={input}
            defaultValue={defaultMethod}
          >
            <option value="check">Check</option>
            <option value="zelle">Zelle</option>
            <option value="wire">Bank wire</option>
            {staffOnly ? null : (
              <option value="ach">ACH / bank transfer</option>
            )}
            <option value="cash">Cash</option>
            {staffOnly ? null : (
              <>
                <option value="card_manual">Card (terminal)</option>
                <option value="other">Other</option>
              </>
            )}
          </select>
        </div>
        <div>
          <label className={label} htmlFor="pay-ref">
            Reference / check no.
          </label>
          <input id="pay-ref" name="reference" className={input} />
        </div>
        <div>
          <label className={label} htmlFor="pay-date">
            Received
          </label>
          <input
            id="pay-date"
            name="received_at"
            type="date"
            className={input}
          />
        </div>
        <div className="col-span-2">
          <button type="submit" className={btnQuiet}>
            Record payment
          </button>
        </div>
      </form>
    </Panel>
  );
}

const ACTION_LABEL: Record<string, string> = {
  deposit_method_chosen: 'Customer chose how to pay the deposit',
  created: 'Created',
  updated: 'Edited',
  sent: 'Marked sent',
  accepted: 'Accepted',
  voided: 'Voided',
  created_from_estimate: 'Work order created from estimate',
  created_from_work_order: 'Invoice created from work order',
  payment_recorded: 'Payment recorded',
  deposit_recorded: 'Deposit recorded',
  deposit_paid_stripe: 'Deposit paid by card',
  paid_stripe: 'Paid by card',
  refund_started: 'Refund started',
  refunded_stripe: 'Card refund confirmed',
  stripe_amount_mismatch: 'Stripe amount did not match — check Stripe',
  email_sent: 'Email delivered',
  email_test_logged: 'Email logged (test mode, not delivered)',
  email_failed: 'Email failed',
};

export function ActivityPanel({
  activity,
  emails,
}: {
  readonly activity: ActivityEntry[];
  readonly emails: EmailLogEntry[];
}) {
  return (
    <Panel title="Activity">
      <ol className="space-y-1.5 text-sm" data-testid="activity">
        {activity.map((a) => (
          <li key={a.id} className="flex justify-between gap-3">
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {ACTION_LABEL[a.action] ?? a.action}
              {typeof a.detail?.via === 'string'
                ? ` (${String(a.detail.via).replace('_', ' ')})`
                : ''}
              {typeof a.detail?.to === 'string'
                ? ` — ${String(a.detail.to)}`
                : ''}
            </span>
            <time className="shrink-0 text-xs text-[#5b6675]">
              {localDateTime(a.created_at)}
            </time>
          </li>
        ))}
      </ol>
      {emails.some((e) => e.status === 'failed') ? (
        <p className="mt-3 text-xs text-[#a12a2a]">
          Last email error: {emails.find((e) => e.status === 'failed')?.error}
        </p>
      ) : null}
    </Panel>
  );
}
