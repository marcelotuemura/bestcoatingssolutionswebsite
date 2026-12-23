import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  sendInvoiceAction,
  voidInvoiceAction,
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
import { PartialLinkBuilder } from '@/components/billing/PartialLinkBuilder';
import { requireBillingPage } from '@/lib/billing/access';
import { acceptsCard, depositDue } from '@/lib/billing/payment-options';
import { billingBaseUrl, resolveStripeMode } from '@/lib/billing/config';
import {
  isBillingDatabaseConfigured,
  withBillingActor,
} from '@/lib/billing/db';
import {
  getLineCosts,
  getMargin,
  getInvoiceBundle,
  listCrafts,
  listCustomers,
} from '@/lib/billing/repo';
import { formatUsd } from '@/lib/billing/money';
import { invoicePayPath, invoicePublicPath } from '@/lib/billing/service';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f-]{36}$/i;

export default async function InvoicePage({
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
      <BillingShell active="invoices" title="Invoice">
        <DbMissing />
      </BillingShell>
    );
  }
  if (!UUID.test(id)) notFound();
  const data = await withBillingActor(access.actor, async (c) => {
    const bundle = await getInvoiceBundle(c, id);
    if (!bundle) return null;
    const editing = bundle.doc.status === 'draft' && access.canEdit;
    const costs = editing ? await getLineCosts(c, 'invoice', id) : {};
    const margin = access.canManage ? await getMargin(c, 'invoice', id) : null;
    return {
      bundle,
      costs,
      margin,
      customers: editing ? await listCustomers(c) : [],
      crafts: editing ? await listCrafts(c) : [],
    };
  });
  if (!data) notFound();
  const { bundle, costs, margin, customers, crafts } = data;
  const inv = bundle.doc;
  const editing =
    inv.status === 'draft' && access.canEdit && sp.view !== 'paper';
  const base = billingBaseUrl();
  const open = inv.status === 'sent' || inv.status === 'partially_paid';

  return (
    <BillingShell
      active="invoices"
      title={`Invoice ${inv.number}`}
      notice={<Flash ok={sp.ok} error={sp.error} />}
      actions={
        <>
          <StatusTag status={inv.status} />
          <a
            href={`/media/billing/invoices/${inv.id}/pdf`}
            className={btnQuiet}
            target="_blank"
            rel="noreferrer"
          >
            PDF
          </a>
          <CopyMenu type="invoice" id={inv.id} />
          {inv.status === 'draft' && access.canEdit ? (
            <Link
              href={
                editing
                  ? `/media/billing/invoices/${inv.id}?view=paper`
                  : `/media/billing/invoices/${inv.id}`
              }
              className={btnQuiet}
            >
              {editing ? 'Preview' : 'Edit'}
            </Link>
          ) : null}
          {access.canEdit && (inv.status === 'draft' || open) ? (
            <form action={sendInvoiceAction}>
              <input type="hidden" name="id" value={inv.id} />
              <button type="submit" className={btn} data-testid="send-invoice">
                {inv.status === 'draft' ? 'Send to customer' : 'Send again'}
              </button>
            </form>
          ) : null}
        </>
      }
    >
      {inv.work_order_id ? (
        <p className="mb-4 text-sm">
          From{' '}
          <Link
            href={`/media/billing/work-orders/${inv.work_order_id}`}
            className="font-medium text-[#0066cc] underline"
          >
            work order
          </Link>
          {inv.estimate_id ? (
            <>
              {' '}
              and{' '}
              <Link
                href={`/media/billing/estimates/${inv.estimate_id}`}
                className="font-medium text-[#0066cc] underline"
              >
                estimate
              </Link>
            </>
          ) : null}
          .
          {inv.status === 'draft'
            ? ' Edit the line items if the final work differed from the estimate.'
            : ''}
        </p>
      ) : null}

      {editing && inv.amount_paid > 0 ? (
        <p
          className="mb-3 border-l-4 border-[#0066cc] bg-white px-3 py-2 text-sm"
          data-testid="credited-note"
        >
          {formatUsd(inv.amount_paid)} already received (deposit / payments) is
          credited. Balance due after these lines: total minus{' '}
          {formatUsd(inv.amount_paid)}.
        </p>
      ) : null}
      {editing ? (
        <DocumentEditor
          // Saving gives every line a new id. Start the editor afresh then, or
          // a second save would send old ids and lose the copied supply costs.
          key={bundle.items[0]?.id ?? 'empty'}
          kind="invoice"
          costs={costs}
          cardMode={resolveStripeMode()}
          standardSurcharge={
            bundle.settings.card_surcharge_enabled
              ? bundle.settings.card_surcharge_percent
              : 0
          }
          alreadyPaid={inv.amount_paid}
          defaultMarkup={bundle.settings.default_markup_percent}
          taxOnSurcharge={bundle.settings.tax_on_surcharge}
          customers={customers}
          crafts={crafts}
          initial={{
            id: inv.id,
            customer_id: inv.customer_id,
            craft_id: inv.craft_id,
            title: inv.title,
            notes: inv.notes,
            terms: inv.terms,
            tax_rate: inv.tax_rate,
            labor_rate: inv.labor_rate,
            surcharge_percent: inv.surcharge_percent,
            due_date: inv.due_date,
            payment_methods: inv.payment_methods,
            deposit_requested: inv.deposit_requested,
            deposit_mode: inv.deposit_mode,
            deposit_percent: inv.deposit_percent,
            deposit_fixed: inv.deposit_fixed,
            deposit_due_date: inv.deposit_due_date,
            items: bundle.items,
          }}
        />
      ) : (
        <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
          <PaperView kind="invoice" bundle={bundle} />
          <div>
            {inv.status !== 'draft' ? (
              <Panel title="Customer links">
                <label
                  className="mb-1 block text-xs text-[#5b6675]"
                  htmlFor="inv-view"
                >
                  View invoice
                </label>
                <input
                  id="inv-view"
                  readOnly
                  value={`${base}${invoicePublicPath(inv.public_token)}`}
                  className={`${input} text-xs`}
                  data-testid="invoice-public-url"
                />
                {open && acceptsCard(inv) ? (
                  <>
                    <label
                      className="mt-2 mb-1 block text-xs text-[#5b6675]"
                      htmlFor="inv-pay"
                    >
                      Pay full balance by card
                    </label>
                    <input
                      id="inv-pay"
                      readOnly
                      value={`${base}${invoicePayPath(inv.public_token)}`}
                      className={`${input} text-xs`}
                    />
                    <PartialLinkBuilder
                      baseLink={`${base}${invoicePayPath(inv.public_token)}`}
                      max={inv.balance_due}
                    />
                  </>
                ) : null}
              </Panel>
            ) : null}
            {access.canEdit && open ? (
              <RecordPaymentPanel
                documentType="invoice"
                documentId={inv.id}
                suggested={depositDue(inv) || inv.balance_due}
                defaultMethod={inv.payment_methods?.find((m) => m !== 'card')}
                staffOnly={access.isStaffOnly}
              />
            ) : null}
            <PaymentsPanel
              payments={bundle.payments}
              canManage={access.canManage}
              returnTo={`/media/billing/invoices/${inv.id}`}
            />
            {margin ? <MarginPanel margin={margin} /> : null}
            <ActivityPanel activity={bundle.activity} emails={bundle.emails} />
            {access.canManage &&
            inv.status !== 'void' &&
            inv.amount_paid === 0 ? (
              <form action={voidInvoiceAction}>
                <input type="hidden" name="id" value={inv.id} />
                <button type="submit" className={btnDanger}>
                  Void invoice
                </button>
              </form>
            ) : null}
          </div>
        </div>
      )}
    </BillingShell>
  );
}
