import { redirect } from 'next/navigation';
import { BillingShell, DbMissing } from '@/components/billing/BillingShell';
import { CopyFromPicker } from '@/components/billing/CopyDocument';
import { DocumentEditor } from '@/components/billing/DocumentEditor';
import { requireBillingPage } from '@/lib/billing/access';
import {
  isBillingDatabaseConfigured,
  withBillingActor,
} from '@/lib/billing/db';
import { resolveStripeMode } from '@/lib/billing/config';
import { loadCopy } from '@/lib/billing/load-copy';
import {
  getSettings,
  listCrafts,
  listCustomers,
  listEstimates,
  listInvoices,
} from '@/lib/billing/repo';
import { todayLocal } from '@/lib/billing/dates';

export const dynamic = 'force-dynamic';

function addDays(days: number): string {
  return todayLocal(days);
}

export default async function NewInvoicePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const access = await requireBillingPage();
  if (!access.canEdit) redirect('/media/billing/invoices');
  const sp = await searchParams;
  if (!isBillingDatabaseConfigured()) {
    return (
      <BillingShell active="invoices" title="New invoice">
        <DbMissing />
      </BillingShell>
    );
  }
  const { settings, customers, crafts, estimates, invoices, copy } =
    await withBillingActor(access.actor, async (c) => {
      const settings = await getSettings(c);
      const customers = await listCustomers(c);
      const crafts = await listCrafts(c);
      return {
        settings,
        customers,
        crafts,
        estimates: await listEstimates(c),
        invoices: await listInvoices(c),
        copy: await loadCopy(c, sp.from, {
          target: 'invoice',
          settings,
          customers,
          crafts,
          date: addDays(settings.invoice_due_days),
        }),
      };
    });

  return (
    <BillingShell active="invoices" title="New invoice">
      <CopyFromPicker
        key={sp.from ?? ''}
        estimates={estimates}
        invoices={invoices}
        selected={copy ? sp.from : undefined}
        note={
          copy?.note ??
          (sp.from ? 'That document could not be opened.' : undefined)
        }
      />
      <DocumentEditor
        key={copy ? sp.from : 'blank'}
        costs={copy?.costs}
        cardMode={resolveStripeMode()}
        standardSurcharge={
          settings.card_surcharge_enabled ? settings.card_surcharge_percent : 0
        }
        defaultMarkup={settings.default_markup_percent}
        kind="invoice"
        taxOnSurcharge={settings.tax_on_surcharge}
        customers={customers}
        crafts={crafts}
        initial={
          copy?.initial ?? {
            customer_id:
              sp.customer && customers.some((c) => c.id === sp.customer)
                ? sp.customer
                : '',
            tax_rate: settings.default_tax_rate,
            labor_rate: settings.default_labor_rate,
            surcharge_percent: settings.card_surcharge_enabled
              ? settings.card_surcharge_percent
              : 0,
            terms: settings.invoice_terms,
            due_date: addDays(settings.invoice_due_days),
            deposit_percent: settings.default_deposit_percent,
          }
        }
      />
    </BillingShell>
  );
}
