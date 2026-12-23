'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireMediaSession } from '@/lib/media-intelligence/auth/guards';
import { billingErrorMessage, withBillingActor } from '@/lib/billing/db';
import {
  refundPayment,
  sendEstimate,
  sendInvoice,
} from '@/lib/billing/service';
import { pickedDateToTimestamp } from '@/lib/billing/dates';
import {
  decideAccessRequest,
  requestCustomerAccess,
  type AccessOperation,
} from '@/lib/billing/access-requests';
import { normalizeRow, normalizeRows } from '@/lib/billing/db';
import { readSupplyForm } from '@/lib/billing/supply-form';
import type { Craft, Customer } from '@/lib/billing/types';

/*
 * Every action re-resolves the signed session. Role checks live in the
 * database RPCs (media_user_roles), so a forged form cannot raise privileges.
 */

type Result =
  { ok: true; id?: string; message?: string } | { ok: false; error: string };

async function actorOrError() {
  const session = await requireMediaSession();
  if (!session.ok) return { error: session.error } as const;
  return { actor: session.actor } as const;
}

function back(path: string, params: Record<string, string>): never {
  const qs = new URLSearchParams(params).toString();
  redirect(`${path}${qs ? `?${qs}` : ''}`);
}

function str(form: FormData, key: string): string {
  const v = form.get(key);
  return typeof v === 'string' ? v : '';
}

async function rpc<T = Record<string, unknown>>(
  sql: string,
  params: unknown[],
): Promise<{ ok: true; row: T } | { ok: false; error: string }> {
  const s = await actorOrError();
  if ('error' in s) return { ok: false, error: s.error ?? 'Not signed in.' };
  try {
    const row = await withBillingActor(s.actor, async (client) => {
      const res = await client.query(sql, params);
      return res.rows[0] as T;
    });
    return { ok: true, row };
  } catch (error) {
    return { ok: false, error: billingErrorMessage(error) };
  }
}

// ── Settings ───────────────────────────────────────────────────────────────

export async function saveSettingsAction(form: FormData) {
  const payload = {
    company_name: str(form, 'company_name'),
    company_address: str(form, 'company_address'),
    company_phone: str(form, 'company_phone'),
    company_email: str(form, 'company_email'),
    company_website: str(form, 'company_website'),
    default_tax_rate: str(form, 'default_tax_rate'),
    default_deposit_percent: str(form, 'default_deposit_percent'),
    card_surcharge_percent: str(form, 'card_surcharge_percent'),
    card_surcharge_enabled: form.get('card_surcharge_enabled') === 'on',
    payment_instructions: str(form, 'payment_instructions'),
    zelle_contact: str(form, 'zelle_contact'),
    estimate_terms: str(form, 'estimate_terms'),
    invoice_terms: str(form, 'invoice_terms'),
    estimate_valid_days: str(form, 'estimate_valid_days'),
    invoice_due_days: str(form, 'invoice_due_days'),
    default_labor_rate: str(form, 'default_labor_rate'),
    default_markup_percent: str(form, 'default_markup_percent'),
    tax_on_surcharge: form.get('tax_on_surcharge') === 'on',
  };
  const r = await rpc('select * from public.billing_save_settings($1)', [
    JSON.stringify(payload),
  ]);
  revalidatePath('/media/billing', 'layout');
  back(
    '/media/billing/settings',
    r.ok ? { ok: 'Settings saved.' } : { error: r.error },
  );
}

// ── Customers & craft ──────────────────────────────────────────────────────

const CUSTOMER_FIELDS = [
  'display_name',
  'company_name',
  'email',
  'phone',
  'address_line1',
  'address_line2',
  'city',
  'state',
  'postal_code',
  'notes',
] as const;

export async function saveCustomerAction(form: FormData) {
  const id = str(form, 'id');
  const payload: Record<string, string> = id ? { id } : {};
  for (const f of CUSTOMER_FIELDS) payload[f] = str(form, f).trim();
  const r = await rpc<{ id: string }>(
    'select * from public.billing_save_customer($1)',
    [JSON.stringify(payload)],
  );
  if (!r.ok)
    back(id ? `/media/billing/customers/${id}` : '/media/billing/customers', {
      error: r.error,
    });
  revalidatePath('/media/billing', 'layout');
  back(`/media/billing/customers/${r.row.id}`, {
    ok: id ? 'Customer saved.' : 'Customer added.',
  });
}

export async function saveCraftAction(form: FormData) {
  const customerId = str(form, 'customer_id');
  const payload: Record<string, string> = {
    customer_id: customerId,
    kind: str(form, 'kind') || 'marine',
    name: str(form, 'name').trim(),
    make: str(form, 'make').trim(),
    model: str(form, 'model').trim(),
    year: str(form, 'year').trim(),
    length_ft: str(form, 'length_ft').trim(),
    identifier: str(form, 'identifier').trim(),
    location: str(form, 'location').trim(),
  };
  const id = str(form, 'id');
  if (id) payload.id = id;
  const r = await rpc('select * from public.billing_save_craft($1)', [
    JSON.stringify(payload),
  ]);
  revalidatePath(`/media/billing/customers/${customerId}`);
  back(
    `/media/billing/customers/${customerId}`,
    r.ok ? { ok: 'Vessel / aircraft saved.' } : { error: r.error },
  );
}

// ── Estimates & invoices (editor posts JSON) ───────────────────────────────

export type DocumentDraftInput = {
  id?: string;
  customer_id: string;
  craft_id?: string;
  title: string;
  notes: string;
  terms: string;
  tax_rate: string;
  /** $/hour for this document. */
  labor_rate?: string;
  surcharge_percent?: string;
  valid_until?: string;
  due_date?: string;
  deposit_mode?: 'percent' | 'fixed';
  deposit_percent?: string;
  deposit_fixed?: string;
  /** Invoices only. Empty / null: not answered yet. */
  payment_methods?: string[];
  deposit_requested?: boolean | null;
  deposit_due_date?: string;
  items: {
    kind: string;
    description: string;
    details: string;
    quantity: string;
    unit: string;
    unit_price: string;
    /** Existing line id, so a copied supply cost / labor rate is kept. */
    id?: string;
    supply_id?: string;
    markup_percent?: string;
    /** Boxed supplies: units in the box, and whether to charge per unit. */
    units_per_box?: string;
    per_unit?: boolean;
    /** Line of the older document this one was copied from. */
    copied_from?: string;
  }[];
};

export async function saveEstimateAction(
  input: DocumentDraftInput,
): Promise<Result> {
  const r = await rpc<{ id: string }>(
    'select * from public.billing_save_estimate($1)',
    [JSON.stringify(input)],
  );
  if (!r.ok) return r;
  revalidatePath('/media/billing', 'layout');
  return { ok: true, id: r.row.id };
}

export async function saveInvoiceAction(
  input: DocumentDraftInput,
): Promise<Result> {
  const r = await rpc<{ id: string }>(
    'select * from public.billing_save_invoice($1)',
    [JSON.stringify(input)],
  );
  if (!r.ok) return r;
  revalidatePath('/media/billing', 'layout');
  return { ok: true, id: r.row.id };
}

export async function sendEstimateAction(form: FormData) {
  const id = str(form, 'id');
  const s = await actorOrError();
  if ('error' in s)
    back(`/media/billing/estimates/${id}`, {
      error: s.error ?? 'Not signed in.',
    });
  let params: Record<string, string>;
  try {
    const r = await sendEstimate(s.actor, id);
    params = r.ok ? { ok: r.message } : { error: r.error };
  } catch (error) {
    params = { error: billingErrorMessage(error) };
  }
  revalidatePath('/media/billing', 'layout');
  back(`/media/billing/estimates/${id}`, params);
}

export async function sendInvoiceAction(form: FormData) {
  const id = str(form, 'id');
  const s = await actorOrError();
  if ('error' in s)
    back(`/media/billing/invoices/${id}`, {
      error: s.error ?? 'Not signed in.',
    });
  let params: Record<string, string>;
  try {
    const r = await sendInvoice(s.actor, id);
    params = r.ok ? { ok: r.message } : { error: r.error };
  } catch (error) {
    params = { error: billingErrorMessage(error) };
  }
  revalidatePath('/media/billing', 'layout');
  back(`/media/billing/invoices/${id}`, params);
}

export async function acceptEstimateStaffAction(form: FormData) {
  const id = str(form, 'id');
  const r = await rpc(
    'select * from public.billing_accept_estimate_staff($1, $2)',
    [id, str(form, 'accepted_name').trim() || 'Accepted by phone'],
  );
  revalidatePath('/media/billing', 'layout');
  back(
    `/media/billing/estimates/${id}`,
    r.ok ? { ok: 'Marked accepted. Work order created.' } : { error: r.error },
  );
}

export async function voidEstimateAction(form: FormData) {
  const id = str(form, 'id');
  const r = await rpc('select * from public.billing_void_estimate($1)', [id]);
  revalidatePath('/media/billing', 'layout');
  back(
    `/media/billing/estimates/${id}`,
    r.ok ? { ok: 'Estimate voided.' } : { error: r.error },
  );
}

export async function voidInvoiceAction(form: FormData) {
  const id = str(form, 'id');
  const r = await rpc('select * from public.billing_void_invoice($1)', [id]);
  revalidatePath('/media/billing', 'layout');
  back(
    `/media/billing/invoices/${id}`,
    r.ok ? { ok: 'Invoice voided.' } : { error: r.error },
  );
}

// ── Work orders ────────────────────────────────────────────────────────────

export async function saveWorkOrderAction(form: FormData) {
  const id = str(form, 'id');
  const payload: Record<string, string> = {
    title: str(form, 'title'),
    description: str(form, 'description'),
    scheduled_date: str(form, 'scheduled_date'),
  };
  if (id) payload.id = id;
  else {
    payload.customer_id = str(form, 'customer_id');
    payload.craft_id = str(form, 'craft_id');
  }
  const status = str(form, 'status');
  if (status) payload.status = status;
  const r = await rpc<{ id: string }>(
    'select * from public.billing_save_work_order($1)',
    [JSON.stringify(payload)],
  );
  revalidatePath('/media/billing', 'layout');
  if (!r.ok)
    back(
      id ? `/media/billing/work-orders/${id}` : '/media/billing/work-orders',
      { error: r.error },
    );
  back(`/media/billing/work-orders/${r.row.id}`, {
    ok: id ? 'Work order saved.' : 'Work order created.',
  });
}

export async function createInvoiceFromWorkOrderAction(form: FormData) {
  const id = str(form, 'id');
  const r = await rpc<{ id: string }>(
    'select * from public.billing_create_invoice_from_work_order($1)',
    [id],
  );
  revalidatePath('/media/billing', 'layout');
  if (!r.ok) back(`/media/billing/work-orders/${id}`, { error: r.error });
  back(`/media/billing/invoices/${r.row.id}`, {
    ok: 'Invoice created from the work order. Deposits are credited.',
  });
}

// ── Payments ───────────────────────────────────────────────────────────────

export async function recordPaymentAction(form: FormData) {
  const docType = str(form, 'document_type');
  const docId = str(form, 'document_id');
  const path = `/media/billing/${docType === 'estimate' ? 'estimates' : 'invoices'}/${docId}`;
  const payload: Record<string, string> = {
    amount: str(form, 'amount'),
    method: str(form, 'method'),
    reference: str(form, 'reference'),
    note: str(form, 'note'),
    received_at: pickedDateToTimestamp(str(form, 'received_at')),
  };
  if (docType === 'estimate') payload.estimate_id = docId;
  else payload.invoice_id = docId;
  const r = await rpc('select * from public.billing_record_payment($1)', [
    JSON.stringify(payload),
  ]);
  revalidatePath('/media/billing', 'layout');
  back(path, r.ok ? { ok: 'Payment recorded.' } : { error: r.error });
}

export async function refundPaymentAction(form: FormData) {
  const returnTo = str(form, 'return_to');
  const safeReturn = returnTo.startsWith('/media/billing/')
    ? returnTo
    : '/media/billing';
  const s = await actorOrError();
  if ('error' in s) back(safeReturn, { error: s.error ?? 'Not signed in.' });
  let params: Record<string, string>;
  try {
    const r = await refundPayment(
      s.actor,
      str(form, 'payment_id'),
      Number(str(form, 'amount')),
      str(form, 'reason'),
    );
    params = r.ok ? { ok: r.message } : { error: r.error };
  } catch (error) {
    params = { error: billingErrorMessage(error) };
  }
  revalidatePath('/media/billing', 'layout');
  back(safeReturn, params);
}

// ── Customer autofill (editor) ────────────────────────────────────────────

export type CustomerSearchRow = {
  id: string;
  display_name: string;
  city: string;
  accessible: boolean;
  grant_operations: string[];
  company_name: string | null;
  email: string | null;
  phone: string | null;
};

export async function searchCustomersAction(
  query: string,
): Promise<CustomerSearchRow[]> {
  const s = await actorOrError();
  if ('error' in s) return [];
  try {
    return await withBillingActor(s.actor, async (client) => {
      const res = await client.query(
        'select * from public.billing_search_customers($1, 12)',
        [query.slice(0, 100)],
      );
      return res.rows as CustomerSearchRow[];
    });
  } catch {
    return [];
  }
}

export type EditorCustomer = {
  customer: Customer;
  crafts: Craft[];
  /** Surcharge from this customer's most recent document. */
  last: { surcharge_percent: number } | null;
};

/** Only returns customers the database lets this person see (RLS). */
export async function customerForEditorAction(
  id: string,
): Promise<EditorCustomer | null> {
  const s = await actorOrError();
  if ('error' in s) return null;
  try {
    return await withBillingActor(s.actor, async (client) => {
      const c = await client.query(
        'select * from public.billing_customers where id = $1 and archived_at is null',
        [id],
      );
      if (!c.rows[0]) return null;
      const crafts = await client.query(
        'select * from public.billing_crafts where customer_id = $1 and archived_at is null order by created_at',
        [id],
      );
      const last = await client.query(
        `select surcharge_percent from (
           select surcharge_percent, created_at from public.billing_invoices where customer_id = $1
           union all
           select surcharge_percent, created_at from public.billing_estimates where customer_id = $1
         ) d order by created_at desc limit 1`,
        [id],
      );
      return {
        customer: normalizeRow<Customer>(c.rows[0]),
        crafts: normalizeRows<Craft>(crafts.rows),
        last: last.rows[0]
          ? {
              surcharge_percent: Number(last.rows[0].surcharge_percent),
            }
          : null,
      };
    });
  } catch {
    return null;
  }
}

/** New customer typed into the editor: saved for next time. */
export async function createCustomerInlineAction(
  input: Record<string, string>,
): Promise<Result> {
  const payload: Record<string, string> = {};
  for (const f of CUSTOMER_FIELDS) payload[f] = (input[f] ?? '').trim();
  const r = await rpc<{ id: string }>(
    'select * from public.billing_save_customer($1)',
    [JSON.stringify(payload)],
  );
  if (!r.ok) return r;
  revalidatePath('/media/billing', 'layout');
  return { ok: true, id: r.row.id };
}

// ── Customer-access requests ──────────────────────────────────────────────

const OPERATIONS: readonly AccessOperation[] = [
  'create_estimate',
  'create_invoice',
  'record_payment',
];

export async function requestCustomerAccessAction(input: {
  customerId: string;
  operation: string;
  note: string;
}): Promise<Result> {
  const s = await actorOrError();
  if ('error' in s) return { ok: false, error: s.error ?? 'Not signed in.' };
  const op = OPERATIONS.find((o) => o === input.operation);
  if (!op) return { ok: false, error: 'Unknown operation.' };
  try {
    const r = await requestCustomerAccess(
      s.actor,
      input.customerId,
      op,
      input.note.slice(0, 500),
    );
    revalidatePath('/media/billing', 'layout');
    return {
      ok: true,
      id: r.id,
      message:
        r.emailed > 0
          ? 'Request sent. The owner and administrators were emailed; you will get an email with the answer.'
          : 'Request is waiting for the owner or an administrator.',
    };
  } catch (error) {
    return { ok: false, error: billingErrorMessage(error) };
  }
}

export async function decideAccessRequestAction(form: FormData) {
  const s = await actorOrError();
  if ('error' in s)
    back('/media/billing', { error: s.error ?? 'Not signed in.' });
  const approve = str(form, 'decision') === 'approve';
  const token = str(form, 'token');
  const returnTo = '/media/billing';
  try {
    const r = await decideAccessRequest(s.actor, {
      id: token ? undefined : str(form, 'id'),
      token: token || undefined,
      approve,
    });
    revalidatePath('/media/billing', 'layout');
    back(returnTo, {
      ok: `Request ${r.status} for ${r.customerName}. The requester was notified.`,
    });
  } catch (error) {
    if ((error as { digest?: string })?.digest?.startsWith('NEXT_REDIRECT'))
      throw error;
    back(returnTo, { error: billingErrorMessage(error) });
  }
}

// ── Estimate → invoice in one click ───────────────────────────────────────

export async function convertEstimateToInvoiceAction(form: FormData) {
  const id = str(form, 'id');
  const r = await rpc<{ id: string; number: string }>(
    'select * from public.billing_convert_estimate_to_invoice($1, $2)',
    [id, str(form, 'accepted_name').trim() || null],
  );
  revalidatePath('/media/billing', 'layout');
  if (!r.ok) back(`/media/billing/estimates/${id}`, { error: r.error });
  back(`/media/billing/invoices/${r.row.id}`, {
    ok: `Invoice ${r.row.number} created from the estimate. Any deposit is credited.`,
  });
}

// ── Supplies (catalog search for the editor; catalog edits) ───────────────

export type SupplyOption = {
  id: string;
  sku: string;
  description: string;
  unit: string;
  sell_price: number;
  units_per_box: number | null;
};

/** Sell price only; cost and markup come from supplyCostAction. */
export async function searchSuppliesAction(
  query: string,
): Promise<SupplyOption[]> {
  const s = await actorOrError();
  if ('error' in s) return [];
  try {
    return await withBillingActor(s.actor, async (client) => {
      const res = await client.query(
        'select * from public.billing_search_supplies($1, 15)',
        [query.slice(0, 100)],
      );
      return res.rows.map((r) => ({ ...r, sell_price: Number(r.sell_price) }));
    });
  } catch {
    return [];
  }
}

export type SupplyCost = {
  unit_cost: number;
  markup_percent: number;
  unit: string;
  units_per_box: number | null;
};

/** Cost and effective markup of one supply, for anyone who may edit billing. */
export async function supplyCostAction(id: string): Promise<SupplyCost | null> {
  const s = await actorOrError();
  if ('error' in s) return null;
  try {
    return await withBillingActor(s.actor, async (client) => {
      const res = await client.query(
        'select * from public.billing_supply_cost($1)',
        [id],
      );
      const r = res.rows[0];
      return r
        ? {
            unit_cost: Number(r.unit_cost),
            markup_percent: Number(r.markup_percent),
            unit: r.unit as string,
            units_per_box: r.units_per_box as number | null,
          }
        : null;
    });
  } catch {
    return null;
  }
}

/** Active supplier names, for the "add supply" form. */
export async function listSuppliersAction(): Promise<
  { id: string; name: string }[]
> {
  const s = await actorOrError();
  if ('error' in s) return [];
  try {
    return await withBillingActor(s.actor, async (client) => {
      const res = await client.query(
        'select id, name from public.billing_list_suppliers()',
      );
      return res.rows as { id: string; name: string }[];
    });
  } catch {
    return [];
  }
}

/**
 * New supply typed into the document form, with its supplier if that is new
 * too. One transaction: either both are saved or neither.
 */
export async function createSupplyInlineAction(
  form: FormData,
): Promise<{ ok: true; supply: SupplyOption } | { ok: false; error: string }> {
  const s = await actorOrError();
  if ('error' in s) return { ok: false, error: s.error ?? 'Not signed in.' };
  const read = readSupplyForm((name) => str(form, name), { isNew: true });
  if (!read.ok) return read;
  const { payload } = read;
  const newSupplier = str(form, 'new_supplier').trim();
  if (payload.supplier_id === 'new' && !newSupplier) {
    return { ok: false, error: 'Enter the supplier name.' };
  }
  try {
    const supply = await withBillingActor(s.actor, async (client) => {
      if (payload.supplier_id === 'new') {
        const res = await client.query(
          'select id from public.billing_save_supplier($1)',
          [JSON.stringify({ name: newSupplier })],
        );
        payload.supplier_id = res.rows[0].id as string;
      }
      const res = await client.query(
        'select id, sku, description, unit, units_per_box from public.billing_save_supply($1)',
        [JSON.stringify(payload)],
      );
      return { ...res.rows[0], sell_price: 0 } as SupplyOption;
    });
    // Not revalidated: that would refresh the form being filled in.
    return { ok: true, supply };
  } catch (error) {
    return { ok: false, error: billingErrorMessage(error) };
  }
}

export async function saveSupplyAction(form: FormData) {
  const id = str(form, 'id');
  const read = readSupplyForm((name) => str(form, name), { isNew: !id });
  if (!read.ok) {
    back('/media/billing/supplies', {
      ...(id ? { edit: id } : {}),
      error: read.error,
    });
  }
  const payload: Record<string, string | boolean> = {
    ...read.payload,
    active: form.get('active') === 'on',
  };
  if (id) payload.id = id;
  const r = await rpc('select * from public.billing_save_supply($1)', [
    JSON.stringify(payload),
  ]);
  revalidatePath('/media/billing/supplies');
  back(
    '/media/billing/supplies',
    r.ok ? { ok: 'Supply saved.' } : { error: r.error },
  );
}

export async function saveSupplierAction(form: FormData) {
  const r = await rpc('select * from public.billing_save_supplier($1)', [
    JSON.stringify({ name: str(form, 'name').trim() }),
  ]);
  revalidatePath('/media/billing/supplies');
  back(
    '/media/billing/supplies',
    r.ok ? { ok: 'Supplier added.' } : { error: r.error },
  );
}
