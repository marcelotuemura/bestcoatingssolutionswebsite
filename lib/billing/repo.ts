import 'server-only';
import type { PoolClient } from 'pg';
import { normalizeRow, normalizeRows } from '@/lib/billing/db';
import type {
  ActivityEntry,
  BillingSettings,
  Craft,
  Customer,
  DocumentBundle,
  EmailLogEntry,
  Estimate,
  Invoice,
  LineItem,
  Payment,
  PaymentLink,
  WorkOrder,
} from '@/lib/billing/types';

type Row = Record<string, unknown>;

async function rows<T>(
  client: PoolClient,
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const res = await client.query<Row>(sql, params);
  return normalizeRows<T>(res.rows);
}

async function one<T>(
  client: PoolClient,
  sql: string,
  params: unknown[] = [],
): Promise<T | null> {
  const res = await client.query<Row>(sql, params);
  return res.rows[0] ? normalizeRow<T>(res.rows[0]) : null;
}

export function getSettings(client: PoolClient): Promise<BillingSettings> {
  return one<BillingSettings>(
    client,
    'select * from public.billing_settings where id = 1',
  ).then((s) => {
    if (!s) throw new Error('billing settings row missing');
    return s;
  });
}

export function listCustomers(
  client: PoolClient,
  search = '',
): Promise<(Customer & { craft_count: number; open_balance: number })[]> {
  return rows(
    client,
    `select c.*,
            (select count(*)::int from public.billing_crafts k where k.customer_id = c.id and k.archived_at is null) as craft_count,
            coalesce((select sum(balance_due) from public.billing_invoices i
                      where i.customer_id = c.id and i.status in ('sent','partially_paid')), 0) as open_balance
       from public.billing_customers c
      where c.archived_at is null
        and ($1 = '' or c.display_name ilike '%' || $1 || '%' or c.company_name ilike '%' || $1 || '%'
             or c.email ilike '%' || $1 || '%' or c.phone ilike '%' || $1 || '%')
      order by lower(c.display_name)
      limit 500`,
    [search.trim()],
  );
}

export function getCustomer(client: PoolClient, id: string) {
  return one<Customer>(
    client,
    'select * from public.billing_customers where id = $1',
    [id],
  );
}

export function listCrafts(client: PoolClient, customerId?: string) {
  return rows<Craft>(
    client,
    `select * from public.billing_crafts
      where archived_at is null and ($1::uuid is null or customer_id = $1::uuid)
      order by name, make`,
    [customerId ?? null],
  );
}

const ESTIMATE_LIST = `
  select e.*, c.display_name as customer_name, c.email as customer_email
    from public.billing_estimates e
    join public.billing_customers c on c.id = e.customer_id`;

const INVOICE_LIST = `
  select i.*, c.display_name as customer_name, c.email as customer_email
    from public.billing_invoices i
    join public.billing_customers c on c.id = i.customer_id`;

export function listEstimates(client: PoolClient, customerId?: string) {
  return rows<Estimate>(
    client,
    `${ESTIMATE_LIST}
      where ($1::uuid is null or e.customer_id = $1::uuid)
      order by e.created_at desc limit 500`,
    [customerId ?? null],
  );
}

export function listInvoices(client: PoolClient, customerId?: string) {
  return rows<Invoice>(
    client,
    `${INVOICE_LIST}
      where ($1::uuid is null or i.customer_id = $1::uuid)
      order by i.created_at desc limit 500`,
    [customerId ?? null],
  );
}

export function listWorkOrders(client: PoolClient, customerId?: string) {
  return rows<WorkOrder>(
    client,
    `select w.*, c.display_name as customer_name,
            e.number as estimate_number, i.number as invoice_number
       from public.billing_work_orders w
       join public.billing_customers c on c.id = w.customer_id
       left join public.billing_estimates e on e.id = w.estimate_id
       left join public.billing_invoices i on i.id = w.invoice_id
      where ($1::uuid is null or w.customer_id = $1::uuid)
      order by w.created_at desc limit 500`,
    [customerId ?? null],
  );
}

export function getWorkOrder(client: PoolClient, id: string) {
  return one<WorkOrder>(
    client,
    `select w.*, c.display_name as customer_name,
            e.number as estimate_number, i.number as invoice_number
       from public.billing_work_orders w
       join public.billing_customers c on c.id = w.customer_id
       left join public.billing_estimates e on e.id = w.estimate_id
       left join public.billing_invoices i on i.id = w.invoice_id
      where w.id = $1`,
    [id],
  );
}

export type DashboardSummary = {
  openInvoices: number;
  openBalance: number;
  overdueInvoices: number;
  estimatesAwaiting: number;
  activeWorkOrders: number;
  paidLast30: number;
};

export function getDashboard(client: PoolClient): Promise<DashboardSummary> {
  return one<Record<string, unknown>>(
    client,
    `select
       (select count(*) from public.billing_invoices where status in ('sent','partially_paid'))::int as open_invoices,
       (select coalesce(sum(balance_due),0) from public.billing_invoices where status in ('sent','partially_paid')) as open_balance,
       (select count(*) from public.billing_invoices where status in ('sent','partially_paid') and due_date < current_date)::int as overdue_invoices,
       (select count(*) from public.billing_estimates where status = 'sent')::int as estimates_awaiting,
       (select count(*) from public.billing_work_orders where status in ('open','scheduled','in_progress','completed'))::int as active_work_orders,
       (select coalesce(sum(amount + surcharge_amount - refunded_amount),0) from public.billing_payments where received_at > now() - interval '30 days') as paid_last_30`,
  ).then((r) => ({
    openInvoices: Number(r?.open_invoices ?? 0),
    openBalance: Number(r?.open_balance ?? 0),
    overdueInvoices: Number(r?.overdue_invoices ?? 0),
    estimatesAwaiting: Number(r?.estimates_awaiting ?? 0),
    activeWorkOrders: Number(r?.active_work_orders ?? 0),
    paidLast30: Number(r?.paid_last_30 ?? 0),
  }));
}

async function bundle<
  T extends { id: string; customer_id: string; craft_id: string | null },
>(
  client: PoolClient,
  type: 'estimate' | 'invoice',
  doc: T,
): Promise<DocumentBundle<T>> {
  // One pg client runs one query at a time, so read sequentially.
  const customer = await getCustomer(client, doc.customer_id);
  const craft = doc.craft_id
    ? await one<Craft>(
        client,
        'select * from public.billing_crafts where id = $1',
        [doc.craft_id],
      )
    : null;
  const items = await rows<LineItem>(
    client,
    `select * from public.billing_line_items
          where document_type = $1 and document_id = $2 order by position`,
    [type, doc.id],
  );
  const payments = await rows<Payment>(
    client,
    type === 'invoice'
      ? 'select * from public.billing_payments where invoice_id = $1 order by received_at'
      : 'select * from public.billing_payments where estimate_id = $1 order by received_at',
    [doc.id],
  );
  const links = await rows<PaymentLink>(
    client,
    `select * from public.billing_payment_links
          where document_type = $1 and document_id = $2 order by created_at desc`,
    [type, doc.id],
  );
  const activity = await rows<ActivityEntry>(
    client,
    `select id, action, detail, created_at from public.billing_activity
          where document_id = $1 order by created_at desc, id desc limit 100`,
    [doc.id],
  );
  const emails = await rows<EmailLogEntry>(
    client,
    `select * from public.billing_email_log
          where document_id = $1 order by created_at desc limit 50`,
    [doc.id],
  );
  const settings = await getSettings(client);
  if (!customer) throw new Error('customer missing for document');
  return {
    doc,
    customer,
    craft,
    items,
    payments,
    links,
    activity,
    emails,
    settings,
  };
}

export async function getEstimateBundle(client: PoolClient, id: string) {
  const doc = await one<Estimate>(client, `${ESTIMATE_LIST} where e.id = $1`, [
    id,
  ]);
  return doc ? bundle(client, 'estimate', doc) : null;
}

export async function getInvoiceBundle(client: PoolClient, id: string) {
  const doc = await one<Invoice>(client, `${INVOICE_LIST} where i.id = $1`, [
    id,
  ]);
  return doc ? bundle(client, 'invoice', doc) : null;
}

/**
 * What a customer may see: labor lines keep their description and total but
 * lose hours and rate; no supply ids, no document labor rate, no internal
 * settings or activity. Used for every customer-facing read.
 */
export function customerSafeBundle<T extends { labor_rate: number }>(
  b: DocumentBundle<T>,
): DocumentBundle<T> {
  return {
    ...b,
    doc: { ...b.doc, labor_rate: 0 },
    items: b.items.map((item) =>
      item.kind === 'labor'
        ? { ...item, quantity: 0, unit: '', unit_price: 0, supply_id: null }
        : { ...item, supply_id: null },
    ),
    settings: {
      ...b.settings,
      default_labor_rate: 0,
      default_markup_percent: 0,
    },
    activity: [],
    emails: [],
  };
}

/** Customer-facing lookups by secret token (service context only). */
export async function getEstimateBundleByToken(
  client: PoolClient,
  token: string,
) {
  if (!/^[0-9a-f]{64}$/.test(token)) return null;
  const doc = await one<Estimate>(
    client,
    `${ESTIMATE_LIST} where e.public_token = $1 and e.status <> 'draft'`,
    [token],
  );
  return doc ? customerSafeBundle(await bundle(client, 'estimate', doc)) : null;
}

export async function getInvoiceBundleByToken(
  client: PoolClient,
  token: string,
) {
  if (!/^[0-9a-f]{64}$/.test(token)) return null;
  const doc = await one<Invoice>(
    client,
    `${INVOICE_LIST} where i.public_token = $1 and i.status <> 'draft'`,
    [token],
  );
  return doc ? customerSafeBundle(await bundle(client, 'invoice', doc)) : null;
}

export function getPaymentLink(client: PoolClient, id: string) {
  return one<PaymentLink>(
    client,
    'select * from public.billing_payment_links where id = $1',
    [id],
  );
}

export function getPayment(client: PoolClient, id: string) {
  return one<Payment & { customer_id: string }>(
    client,
    'select * from public.billing_payments where id = $1',
    [id],
  );
}

/** Copied supply costs by line id. RLS returns rows only for documents the user may see. */
export async function getLineCosts(
  client: PoolClient,
  type: 'estimate' | 'invoice',
  id: string,
): Promise<Record<string, SupplyLineCost>> {
  const res = await client.query(
    `select c.line_id, c.unit_cost, c.markup_percent, c.units_per_box, c.per_unit
       from public.billing_line_costs c
       join public.billing_line_items li on li.id = c.line_id
      where li.document_type = $1 and li.document_id = $2`,
    [type, id],
  );
  return Object.fromEntries(
    res.rows.map((r) => [
      r.line_id as string,
      {
        unit_cost: Number(r.unit_cost),
        markup_percent: Number(r.markup_percent),
        units_per_box: r.units_per_box as number | null,
        per_unit: r.per_unit as boolean,
      },
    ]),
  );
}

type SupplyLineCost = {
  unit_cost: number;
  markup_percent: number;
  units_per_box: number | null;
  per_unit: boolean;
};

/** An invoiced estimate no longer takes a deposit; the invoice is paid. */
export async function isEstimateInvoiced(
  client: PoolClient,
  estimateId: string,
): Promise<boolean> {
  const res = await client.query(
    'select 1 from public.billing_invoices where estimate_id = $1 limit 1',
    [estimateId],
  );
  return res.rows.length > 0;
}

export type Margin = {
  supplies_cost: number;
  supplies_sell: number;
  labor_total: number;
  margin: number;
};

/** Owner/administrator only (the RPC refuses everyone else). */
export async function getMargin(
  client: PoolClient,
  type: 'estimate' | 'invoice',
  id: string,
): Promise<Margin> {
  const res = await client.query(
    'select * from public.billing_document_margin($1, $2)',
    [type, id],
  );
  const r = res.rows[0] ?? {};
  return {
    supplies_cost: Number(r.supplies_cost ?? 0),
    supplies_sell: Number(r.supplies_sell ?? 0),
    labor_total: Number(r.labor_total ?? 0),
    margin: Number(r.margin ?? 0),
  };
}
