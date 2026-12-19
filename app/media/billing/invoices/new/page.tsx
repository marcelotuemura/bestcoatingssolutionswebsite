import Link from 'next/link';
import { redirect } from 'next/navigation';
import { BillingShell, DbMissing } from '@/components/billing/BillingShell';
import { DocumentEditor } from '@/components/billing/DocumentEditor';
import { requireBillingPage } from '@/lib/billing/access';
import {
  isBillingDatabaseConfigured,
  withBillingActor,
} from '@/lib/billing/db';
import { getSettings, listCrafts, listCustomers } from '@/lib/billing/repo';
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
  const { settings, customers, crafts } = await withBillingActor(
    access.actor,
    async (c) => ({
      settings: await getSettings(c),
      customers: await listCustomers(c),
      crafts: await listCrafts(c),
    }),
  );

  return (
    <BillingShell active="invoices" title="New invoice">
      {customers.length === 0 ? (
        <p className="mb-4 text-sm">
          Add a customer first under{' '}
          <Link
            className="text-[#0066cc] underline"
            href="/media/billing/customers"
          >
            Customers
          </Link>
          .
        </p>
      ) : null}
      <DocumentEditor
        kind="invoice"
        customers={customers}
        crafts={crafts}
        initial={{
          customer_id:
            sp.customer && customers.some((c) => c.id === sp.customer)
              ? sp.customer
              : '',
          tax_rate: settings.default_tax_rate,
          surcharge_percent: settings.card_surcharge_enabled
            ? settings.card_surcharge_percent
            : 0,
          terms: settings.invoice_terms,
          due_date: addDays(settings.invoice_due_days),
        }}
      />
    </BillingShell>
  );
}
