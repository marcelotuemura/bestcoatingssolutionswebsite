import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  acceptEstimateStaffAction,
  convertEstimateToInvoiceAction,
  sendEstimateAction,
  voidEstimateAction,
} from '@/app/media/billing/actions';
import {
  BillingShell,
  DbMissing,
  Flash,
  Panel,
  StatusTag,
  btn,
  btnDanger,
  btnQuiet,
  input,
  label,
} from '@/components/billing/BillingShell';
import {
  ActivityPanel,
  PaymentsPanel,
  RecordPaymentPanel,
} from '@/components/billing/DocPanels';
import { CopyMenu } from '@/components/billing/CopyDocument';
import { DocumentEditor } from '@/components/billing/DocumentEditor';
import { PaperView } from '@/components/billing/PaperView';
import { MarginPanel } from '@/components/billing/MarginPanel';
import { requireBillingPage } from '@/lib/billing/access';
import { billingBaseUrl } from '@/lib/billing/config';
import {
  isBillingDatabaseConfigured,
  withBillingActor,
} from '@/lib/billing/db';
import { formatUsd } from '@/lib/billing/money';
import {
  getLineCosts,
  getMargin,
  getEstimateBundle,
  listCrafts,
  listCustomers,
} from '@/lib/billing/repo';
import { estimatePublicPath } from '@/lib/billing/service';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f-]{36}$/i;

export default async function EstimatePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const access = await requireBillingPage();
  const { id } = await params;
  const sp = await searchParams;
  if (!isBillingDatabaseConfigured()) {
    return (
      <BillingShell active="estimates" title="Estimate">
        <DbMissing />
      </BillingShell>
    );
  }
  if (!UUID.test(id)) notFound();
  const data = await withBillingActor(access.actor, async (c) => {
    const bundle = await getEstimateBundle(c, id);
    if (!bundle) return null;
    const editing = bundle.doc.status === 'draft' && access.canEdit;
    const inv = await c.query(
      'select id, number from public.billing_invoices where estimate_id = $1 limit 1',
      [id],
    );
    const costs = editing ? await getLineCosts(c, 'estimate', id) : {};
    const margin = access.canManage ? await getMargin(c, 'estimate', id) : null;
    return {
      bundle,
      costs,
      margin,
      invoice: (inv.rows[0] ?? null) as { id: string; number: string } | null,
      customers: editing ? await listCustomers(c) : [],
      crafts: editing ? await listCrafts(c) : [],
    };
  });
  if (!data) notFound();
  const { bundle, costs, margin, customers, crafts, invoice } = data;
  const e = bundle.doc;
  const editing = e.status === 'draft' && access.canEdit && sp.view !== 'paper';
  const publicUrl = `${billingBaseUrl()}${estimatePublicPath(e.public_token)}`;

  return (
    <BillingShell
      active="estimates"
      title={`Estimate ${e.number}`}
      notice={<Flash ok={sp.ok} error={sp.error} />}
      actions={
        <>
          <StatusTag status={e.status} />
          <a
            href={`/media/billing/estimates/${e.id}/pdf`}
            className={btnQuiet}
            target="_blank"
            rel="noreferrer"
          >
            PDF
          </a>
          <CopyMenu type="estimate" id={e.id} />
          {e.status === 'draft' && access.canEdit ? (
            <Link
              href={
                editing
                  ? `/media/billing/estimates/${e.id}?view=paper`
                  : `/media/billing/estimates/${e.id}`
              }
              className={btnQuiet}
            >
              {editing ? 'Preview' : 'Edit'}
            </Link>
          ) : null}
          {invoice ? (
            <Link
              href={`/media/billing/invoices/${invoice.id}`}
              className={btnQuiet}
              data-testid="open-invoice"
            >
              Open invoice {invoice.number}
            </Link>
          ) : access.canEdit &&
            e.status !== 'void' &&
            e.status !== 'declined' &&
            e.total > 0 ? (
            e.status === 'accepted' ? (
              <form action={convertEstimateToInvoiceAction}>
                <input type="hidden" name="id" value={e.id} />
                <button
                  type="submit"
                  className={btn}
                  data-testid="convert-to-invoice"
                >
                  Convert to invoice
                </button>
              </form>
            ) : (
              <Link
                href={`/media/billing/estimates/${e.id}?view=paper&convert=1`}
                className={btn}
                data-testid="convert-to-invoice"
              >
                Convert to invoice
              </Link>
            )
          ) : null}
          {access.canEdit &&
          ['draft', 'sent', 'accepted'].includes(e.status) ? (
            <form action={sendEstimateAction}>
              <input type="hidden" name="id" value={e.id} />
              <button type="submit" className={btn} data-testid="send-estimate">
                {e.sent_at
                  ? 'Send again'
                  : e.status === 'accepted'
                    ? 'Email a copy to customer'
                    : 'Send to customer'}
              </button>
            </form>
          ) : null}
        </>
      }
    >
      {sp.convert &&
      !invoice &&
      access.canEdit &&
      (e.status === 'draft' || e.status === 'sent') ? (
        <form
          action={convertEstimateToInvoiceAction}
          className="mb-5 max-w-xl space-y-3 border-l-4 border-[#c48a1c] bg-white p-4"
          data-testid="convert-confirm"
        >
          <input type="hidden" name="id" value={e.id} />
          <p className="text-sm">
            <strong>Did the customer agree to this estimate?</strong> They have
            not accepted it online
            {e.sent_at ? '' : ', and it was never emailed to them'}. Creating
            the invoice marks {e.number} as accepted.
          </p>
          <div>
            <label className={label} htmlFor="accepted_name">
              Who agreed
            </label>
            <input
              id="accepted_name"
              name="accepted_name"
              required
              defaultValue={bundle.customer.display_name}
              className={input}
            />
          </div>
          <div className="flex gap-2">
            <button
              type="submit"
              className={btn}
              data-testid="convert-confirmed"
            >
              Yes, they agreed. Create invoice
            </button>
            <Link
              href={`/media/billing/estimates/${e.id}`}
              className={btnQuiet}
            >
              Not yet
            </Link>
          </div>
        </form>
      ) : null}
      {e.deposit_method &&
      !invoice &&
      e.status === 'accepted' &&
      e.deposit_amount - e.deposit_paid > 0 ? (
        <p
          className="mb-4 border-l-4 border-[#c48a1c] bg-white px-3 py-2 text-sm"
          data-testid="deposit-choice"
        >
          The customer chose to pay the{' '}
          {formatUsd(e.deposit_amount - e.deposit_paid)} deposit by{' '}
          <strong>
            {
              { card: 'credit card', zelle: 'Zelle', wire: 'bank wire' }[
                e.deposit_method
              ]
            }
          </strong>
          .{' '}
          {e.deposit_method === 'card'
            ? 'It has not been paid yet.'
            : 'It is not paid until you record it here.'}
        </p>
      ) : null}
      {e.work_order_id ? (
        <p className="mb-4 text-sm">
          Work order:{' '}
          <Link
            href={`/media/billing/work-orders/${e.work_order_id}`}
            className="font-medium text-[#0066cc] underline"
            data-testid="work-order-link"
          >
            open work order
          </Link>
        </p>
      ) : null}

      {editing ? (
        <DocumentEditor
          // Saving gives every line a new id. Start the editor afresh then, or
          // a second save would send old ids and lose the copied supply costs.
          key={bundle.items[0]?.id ?? 'empty'}
          kind="estimate"
          costs={costs}
          defaultMarkup={bundle.settings.default_markup_percent}
          taxOnSurcharge={bundle.settings.tax_on_surcharge}
          customers={customers}
          crafts={crafts}
          initial={{
            id: e.id,
            customer_id: e.customer_id,
            craft_id: e.craft_id,
            title: e.title,
            notes: e.notes,
            terms: e.terms,
            tax_rate: e.tax_rate,
            labor_rate: e.labor_rate,
            surcharge_percent: e.surcharge_percent,
            valid_until: e.valid_until,
            deposit_mode: e.deposit_mode,
            deposit_percent: e.deposit_percent,
            deposit_fixed: e.deposit_fixed,
            items: bundle.items,
          }}
        />
      ) : (
        <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
          <PaperView kind="estimate" bundle={bundle} />
          <div>
            {e.status !== 'draft' ? (
              <Panel title="Customer link">
                <p className="mb-2 text-xs text-[#5b6675]">
                  {e.sent_at
                    ? 'The customer can open the estimate here. The link was in the email.'
                    : 'Not emailed yet. The customer can open the estimate here.'}
                </p>
                <input
                  readOnly
                  value={publicUrl}
                  className={`${input} text-xs`}
                  aria-label="Customer link"
                  data-testid="estimate-public-url"
                />
              </Panel>
            ) : null}
            {e.deposit_amount > 0 ? (
              <Panel title="Deposit">
                <p className="text-sm">
                  {formatUsd(e.deposit_paid)} of {formatUsd(e.deposit_amount)}{' '}
                  received
                </p>
              </Panel>
            ) : null}
            {access.canEdit && e.status === 'sent' && !sp.convert ? (
              <Panel title="Accepted by phone or in person?">
                <form action={acceptEstimateStaffAction} className="space-y-2">
                  <input type="hidden" name="id" value={e.id} />
                  <label className={label} htmlFor="accepted_name">
                    Who accepted
                  </label>
                  <input
                    id="accepted_name"
                    name="accepted_name"
                    placeholder={bundle.customer.display_name}
                    className={input}
                  />
                  <button type="submit" className={btnQuiet}>
                    Mark accepted
                  </button>
                </form>
              </Panel>
            ) : null}
            {access.canEdit &&
            (e.status === 'sent' || e.status === 'accepted') &&
            e.deposit_amount - e.deposit_paid > 0 ? (
              <RecordPaymentPanel
                documentType="estimate"
                documentId={e.id}
                suggested={e.deposit_amount - e.deposit_paid}
                staffOnly={access.isStaffOnly}
                defaultMethod={
                  e.deposit_method && e.deposit_method !== 'card'
                    ? e.deposit_method
                    : undefined
                }
              />
            ) : null}
            <PaymentsPanel
              payments={bundle.payments}
              canManage={access.canManage}
              returnTo={`/media/billing/estimates/${e.id}`}
            />
            {margin ? <MarginPanel margin={margin} /> : null}
            <ActivityPanel activity={bundle.activity} emails={bundle.emails} />
            {access.canManage &&
            e.status !== 'void' &&
            e.status !== 'accepted' &&
            e.deposit_paid === 0 ? (
              <form action={voidEstimateAction}>
                <input type="hidden" name="id" value={e.id} />
                <button type="submit" className={btnDanger}>
                  Void estimate
                </button>
              </form>
            ) : null}
          </div>
        </div>
      )}
    </BillingShell>
  );
}
