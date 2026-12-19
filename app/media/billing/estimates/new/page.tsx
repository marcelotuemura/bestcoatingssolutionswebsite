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

export default async function NewEstimatePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const access = await requireBillingPage();
  if (!access.canEdit) redirect('/media/billing/estimates');
  const sp = await searchParams;
  if (!isBillingDatabaseConfigured()) {
    return (
      <BillingShell active="estimates" title="New estimate">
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
    <BillingShell active="estimates" title="New estimate">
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
        kind="estimate"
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
          terms: settings.estimate_terms,
          valid_until: addDays(settings.estimate_valid_days),
          deposit_mode: 'percent',
          deposit_percent: settings.default_deposit_percent,
        }}
      />
    </BillingShell>
  );
}
