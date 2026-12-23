import { notFound } from 'next/navigation';
import { saveSettingsAction } from '@/app/media/billing/actions';
import {
  BillingShell,
  DbMissing,
  Flash,
  Panel,
  btn,
  input,
  label,
} from '@/components/billing/BillingShell';
import { requireBillingPage } from '@/lib/billing/access';
import { resolveEmailMode, resolveStripeMode } from '@/lib/billing/config';
import {
  isBillingDatabaseConfigured,
  withBillingActor,
} from '@/lib/billing/db';
import { DEPOSIT_PERCENT_CHOICES } from '@/lib/billing/money';
import { getSettings } from '@/lib/billing/repo';

export const dynamic = 'force-dynamic';

export default async function BillingSettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const access = await requireBillingPage();
  const sp = await searchParams;
  if (!isBillingDatabaseConfigured()) {
    return (
      <BillingShell active="settings" title="Billing settings">
        <DbMissing />
      </BillingShell>
    );
  }
  const s = await withBillingActor(access.actor, (c) => getSettings(c));
  // Settings hold the markup and rates: owner/administrator only.
  if (!access.canManage) notFound();
  const ro = !access.canManage;
  const stripeMode = resolveStripeMode();
  const emailMode = resolveEmailMode();

  return (
    <BillingShell
      active="settings"
      title="Billing settings"
      notice={<Flash ok={sp.ok} error={sp.error} />}
    >
      {ro ? (
        <p className="mb-4 text-sm text-[#5b6675]">
          Only the owner or an administrator can change these.
        </p>
      ) : null}
      <form action={saveSettingsAction}>
        <fieldset disabled={ro} className="grid gap-5 lg:grid-cols-2">
          <Panel title="Company (printed on documents)">
            <div className="space-y-2">
              {(
                [
                  ['company_name', 'Name', s.company_name],
                  ['company_address', 'Address', s.company_address],
                  ['company_phone', 'Phone', s.company_phone],
                  ['company_email', 'Email', s.company_email],
                  ['company_website', 'Website', s.company_website],
                ] as const
              ).map(([name, l, v]) => (
                <div key={name}>
                  <label className={label} htmlFor={name}>
                    {l}
                  </label>
                  <input
                    id={name}
                    name={name}
                    defaultValue={v}
                    className={input}
                  />
                </div>
              ))}
            </div>
          </Panel>

          <Panel title="Defaults">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className={label} htmlFor="default_tax_rate">
                  Sales tax %
                </label>
                <input
                  id="default_tax_rate"
                  name="default_tax_rate"
                  defaultValue={s.default_tax_rate}
                  inputMode="decimal"
                  className={input}
                />
              </div>
              <div>
                <label className={label} htmlFor="default_labor_rate">
                  Labor rate $/hour
                </label>
                <input
                  id="default_labor_rate"
                  name="default_labor_rate"
                  defaultValue={s.default_labor_rate}
                  inputMode="decimal"
                  className={input}
                />
              </div>
              <div>
                <label className={label} htmlFor="default_markup_percent">
                  Supplies markup %
                </label>
                <input
                  id="default_markup_percent"
                  name="default_markup_percent"
                  defaultValue={s.default_markup_percent}
                  inputMode="decimal"
                  className={input}
                />
              </div>
              <label className="col-span-2 flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  name="tax_on_surcharge"
                  defaultChecked={s.tax_on_surcharge}
                />
                Charge sales tax on the surcharge too (tax = (subtotal +
                surcharge) × tax %)
              </label>
              <div>
                <label className={label} htmlFor="default_deposit_percent">
                  Deposit on new estimates
                </label>
                <select
                  id="default_deposit_percent"
                  name="default_deposit_percent"
                  defaultValue={String(s.default_deposit_percent)}
                  className={input}
                >
                  {DEPOSIT_PERCENT_CHOICES.map((p) => (
                    <option key={p} value={String(p)}>
                      {p === 0 ? 'No deposit' : `${p}%`}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={label} htmlFor="estimate_valid_days">
                  Estimates valid (days)
                </label>
                <input
                  id="estimate_valid_days"
                  name="estimate_valid_days"
                  defaultValue={s.estimate_valid_days}
                  inputMode="numeric"
                  className={input}
                />
              </div>
              <div>
                <label className={label} htmlFor="invoice_due_days">
                  Invoices due in (days)
                </label>
                <input
                  id="invoice_due_days"
                  name="invoice_due_days"
                  defaultValue={s.invoice_due_days}
                  inputMode="numeric"
                  className={input}
                />
              </div>
            </div>
            <div className="mt-4 border-t border-[#eef1f4] pt-3">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  name="card_surcharge_enabled"
                  defaultChecked={s.card_surcharge_enabled}
                />
                Add a surcharge line to new estimates and invoices
              </label>
              <div className="mt-2 w-40">
                <label className={label} htmlFor="card_surcharge_percent">
                  Default surcharge % (max 3)
                </label>
                <input
                  id="card_surcharge_percent"
                  name="card_surcharge_percent"
                  defaultValue={s.card_surcharge_percent}
                  inputMode="decimal"
                  className={input}
                />
              </div>
              <p className="mt-2 text-xs text-[#5b6675]">
                Default only: the line appears under Tax on each estimate and
                invoice, and staff can change the % on each one (0 removes it).
                Changing it here does not change documents already created.
              </p>
            </div>
          </Panel>

          <Panel title="Payment instructions">
            <textarea
              name="payment_instructions"
              defaultValue={s.payment_instructions}
              rows={6}
              className={input}
              aria-label="Payment instructions"
            />
            <p className="mt-1 text-xs text-[#5b6675]">
              Printed on estimates. Invoices print the payment types chosen on
              each one instead. Do not type bank account numbers here: customers
              paying by wire are asked to call you.
            </p>
            <div className="mt-3 max-w-xs">
              <label className={label} htmlFor="zelle_contact">
                Zelle phone or email (printed when an invoice takes Zelle)
              </label>
              <input
                id="zelle_contact"
                name="zelle_contact"
                defaultValue={s.zelle_contact}
                className={input}
              />
            </div>
          </Panel>

          <Panel title="Standard terms">
            <label className={label} htmlFor="estimate_terms">
              Estimate terms
            </label>
            <textarea
              id="estimate_terms"
              name="estimate_terms"
              defaultValue={s.estimate_terms}
              rows={3}
              className={input}
            />
            <label className={`${label} mt-2`} htmlFor="invoice_terms">
              Invoice terms
            </label>
            <textarea
              id="invoice_terms"
              name="invoice_terms"
              defaultValue={s.invoice_terms}
              rows={3}
              className={input}
            />
          </Panel>
        </fieldset>
        {ro ? null : (
          <button type="submit" className={btn}>
            Save settings
          </button>
        )}
      </form>

      <Panel title="Connections">
        <dl className="grid gap-2 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-[#5b6675]">Card payments (Stripe)</dt>
            <dd data-testid="stripe-mode">
              {stripeMode === 'off' &&
                'Off — add STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET'}
              {stripeMode === 'test' &&
                'Test mode (sk_test key) — no real charges'}
              {stripeMode === 'fake' &&
                'Local test stand-in (automated tests only)'}
              {stripeMode === 'live' && 'Live'}
            </dd>
          </div>
          <div>
            <dt className="text-[#5b6675]">Email (Resend)</dt>
            <dd data-testid="email-mode">
              {emailMode === 'test'
                ? 'Test mode — emails are logged, not delivered'
                : `Live — from ${process.env.BILLING_EMAIL_FROM}`}
            </dd>
          </div>
        </dl>
      </Panel>
    </BillingShell>
  );
}
