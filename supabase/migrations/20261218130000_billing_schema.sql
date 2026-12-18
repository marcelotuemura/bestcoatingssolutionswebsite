-- Phase 1 — Billing: customers, craft, estimates, work orders, invoices,
-- line items, payments, Stripe payment links, settings, activity.
--
-- Access model
--   * Staff (any media role) may SELECT through RLS.
--   * No direct INSERT/UPDATE/DELETE for anon/authenticated: every write goes
--     through SECURITY DEFINER RPCs in 20261218130001_billing_rpcs.sql.
--   * Totals are always computed in the database, never trusted from clients.
--   * Customer-facing (public token) reads/writes run server-side in service
--     context only.

-- ── Settings (singleton) ───────────────────────────────────────────────────
create table if not exists public.billing_settings (
  id smallint primary key default 1 check (id = 1),
  company_name text not null default 'Best Coatings Solutions',
  company_address text not null default 'Fort Lauderdale, FL',
  company_phone text not null default '305-747-8352',
  company_email text not null default 'info@bestcoatingssolutions.com',
  company_website text not null default 'https://bestcoatingssolutions.com',
  default_tax_rate numeric(6,3) not null default 7.000
    check (default_tax_rate >= 0 and default_tax_rate <= 30),
  default_deposit_percent numeric(5,2) not null default 50
    check (default_deposit_percent in (0, 25, 35, 50, 100)),
  card_surcharge_percent numeric(5,2) not null default 3.00
    check (card_surcharge_percent >= 0 and card_surcharge_percent <= 3),
  card_surcharge_enabled boolean not null default true,
  payment_instructions text not null default
    'Payment instructions have not been set yet. Please contact us to arrange payment.',
  estimate_terms text not null default '',
  invoice_terms text not null default '',
  estimate_valid_days integer not null default 30 check (estimate_valid_days between 1 and 365),
  invoice_due_days integer not null default 30 check (invoice_due_days between 0 and 365),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
insert into public.billing_settings (id) values (1) on conflict (id) do nothing;

-- Gapless document numbers: INV-1001, EST-1001, WO-1001
create table if not exists public.billing_counters (
  kind text primary key check (kind in ('INV', 'EST', 'WO')),
  next_value bigint not null default 1001 check (next_value > 0)
);
insert into public.billing_counters (kind) values ('INV'), ('EST'), ('WO')
on conflict (kind) do nothing;

-- ── Customers & craft ──────────────────────────────────────────────────────
create table if not exists public.billing_customers (
  id uuid primary key default gen_random_uuid(),
  display_name text not null check (length(trim(display_name)) between 1 and 200),
  company_name text not null default '',
  email text not null default '' check (email = '' or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone text not null default '',
  address_line1 text not null default '',
  address_line2 text not null default '',
  city text not null default '',
  state text not null default '',
  postal_code text not null default '',
  country text not null default 'US',
  notes text not null default '',
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now()
);
create index if not exists billing_customers_name_idx on public.billing_customers (lower(display_name));

create table if not exists public.billing_crafts (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.billing_customers(id) on delete restrict,
  kind text not null default 'marine' check (kind in ('marine', 'aviation', 'other')),
  name text not null default '',
  make text not null default '',
  model text not null default '',
  year integer check (year is null or year between 1900 and 2100),
  length_ft numeric(6,1) check (length_ft is null or length_ft > 0),
  identifier text not null default '', -- HIN, registration or tail number
  location text not null default '',   -- marina / slip / hangar
  notes text not null default '',
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now()
);
create index if not exists billing_crafts_customer_idx on public.billing_crafts (customer_id);

-- ── Documents ──────────────────────────────────────────────────────────────
create table if not exists public.billing_estimates (
  id uuid primary key default gen_random_uuid(),
  number text not null unique,
  customer_id uuid not null references public.billing_customers(id) on delete restrict,
  craft_id uuid references public.billing_crafts(id) on delete restrict,
  status text not null default 'draft'
    check (status in ('draft', 'sent', 'accepted', 'declined', 'void')),
  title text not null default '',
  notes text not null default '',
  terms text not null default '',
  issue_date date not null default current_date,
  valid_until date not null default (current_date + 30),
  tax_rate numeric(6,3) not null default 7.000 check (tax_rate >= 0 and tax_rate <= 30),
  subtotal numeric(12,2) not null default 0,
  taxable_subtotal numeric(12,2) not null default 0,
  tax_amount numeric(12,2) not null default 0,
  total numeric(12,2) not null default 0,
  deposit_mode text not null default 'percent' check (deposit_mode in ('percent', 'fixed')),
  deposit_percent numeric(5,2) not null default 50
    check (deposit_percent in (0, 25, 35, 50, 100)),
  deposit_fixed numeric(12,2) check (deposit_fixed is null or deposit_fixed >= 0),
  deposit_amount numeric(12,2) not null default 0,
  deposit_paid numeric(12,2) not null default 0,
  public_token text not null unique
    default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  sent_at timestamptz,
  accepted_at timestamptz,
  accepted_name text,
  accepted_ip text,
  accepted_via text check (accepted_via is null or accepted_via in ('click', 'deposit_payment', 'staff')),
  declined_at timestamptz,
  voided_at timestamptz,
  work_order_id uuid,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now()
);
create index if not exists billing_estimates_customer_idx on public.billing_estimates (customer_id);

create table if not exists public.billing_work_orders (
  id uuid primary key default gen_random_uuid(),
  number text not null unique,
  estimate_id uuid unique references public.billing_estimates(id) on delete restrict,
  customer_id uuid not null references public.billing_customers(id) on delete restrict,
  craft_id uuid references public.billing_crafts(id) on delete restrict,
  status text not null default 'open'
    check (status in ('open', 'scheduled', 'in_progress', 'completed', 'invoiced', 'cancelled')),
  title text not null default '',
  description text not null default '',
  scheduled_date date,
  completed_at timestamptz,
  invoice_id uuid,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now()
);
alter table public.billing_estimates
  drop constraint if exists billing_estimates_work_order_fk;
alter table public.billing_estimates
  add constraint billing_estimates_work_order_fk
  foreign key (work_order_id) references public.billing_work_orders(id) on delete restrict;

create table if not exists public.billing_invoices (
  id uuid primary key default gen_random_uuid(),
  number text not null unique,
  customer_id uuid not null references public.billing_customers(id) on delete restrict,
  craft_id uuid references public.billing_crafts(id) on delete restrict,
  estimate_id uuid references public.billing_estimates(id) on delete restrict,
  work_order_id uuid unique references public.billing_work_orders(id) on delete restrict,
  status text not null default 'draft'
    check (status in ('draft', 'sent', 'partially_paid', 'paid', 'void')),
  title text not null default '',
  notes text not null default '',
  terms text not null default '',
  issue_date date not null default current_date,
  due_date date not null default (current_date + 30),
  tax_rate numeric(6,3) not null default 7.000 check (tax_rate >= 0 and tax_rate <= 30),
  subtotal numeric(12,2) not null default 0,
  taxable_subtotal numeric(12,2) not null default 0,
  tax_amount numeric(12,2) not null default 0,
  total numeric(12,2) not null default 0,
  amount_paid numeric(12,2) not null default 0,
  balance_due numeric(12,2) not null default 0,
  public_token text not null unique
    default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  sent_at timestamptz,
  paid_at timestamptz,
  voided_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now()
);
create index if not exists billing_invoices_customer_idx on public.billing_invoices (customer_id);
alter table public.billing_work_orders
  drop constraint if exists billing_work_orders_invoice_fk;
alter table public.billing_work_orders
  add constraint billing_work_orders_invoice_fk
  foreign key (invoice_id) references public.billing_invoices(id) on delete restrict;

create table if not exists public.billing_line_items (
  id uuid primary key default gen_random_uuid(),
  document_type text not null check (document_type in ('estimate', 'invoice')),
  document_id uuid not null,
  position integer not null check (position >= 0),
  kind text not null default 'labor' check (kind in ('labor', 'parts', 'materials', 'other')),
  description text not null check (length(trim(description)) between 1 and 500),
  details text not null default '',
  quantity numeric(12,3) not null default 1 check (quantity > 0),
  unit text not null default 'ea',
  unit_price numeric(12,2) not null default 0 check (unit_price >= 0),
  taxable boolean not null default true,
  line_total numeric(12,2) not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists billing_line_items_doc_idx
  on public.billing_line_items (document_type, document_id, position);

-- ── Payments & Stripe ──────────────────────────────────────────────────────
create table if not exists public.billing_payments (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.billing_customers(id) on delete restrict,
  estimate_id uuid references public.billing_estimates(id) on delete restrict,
  invoice_id uuid references public.billing_invoices(id) on delete restrict,
  purpose text not null check (purpose in ('deposit', 'payment')),
  method text not null
    check (method in ('cash', 'check', 'zelle', 'wire', 'ach', 'card_manual', 'stripe', 'other')),
  amount numeric(12,2) not null check (amount > 0),          -- applied to the document
  surcharge_amount numeric(12,2) not null default 0 check (surcharge_amount >= 0),
  refunded_amount numeric(12,2) not null default 0 check (refunded_amount >= 0),
  reference text not null default '',
  note text not null default '',
  received_at timestamptz not null default now(),
  stripe_checkout_session_id text unique,
  stripe_payment_intent_id text unique,
  payment_link_id uuid,
  recorded_by uuid,
  created_at timestamptz not null default now(),
  check (estimate_id is not null or invoice_id is not null),
  check (refunded_amount <= amount + surcharge_amount)
);
create index if not exists billing_payments_invoice_idx on public.billing_payments (invoice_id);
create index if not exists billing_payments_estimate_idx on public.billing_payments (estimate_id);

create table if not exists public.billing_refunds (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.billing_payments(id) on delete restrict,
  amount numeric(12,2) not null check (amount >= 0), -- 0 = amount unknown (dashboard refund)
  reason text not null default '',
  stripe_refund_id text unique,
  status text not null default 'succeeded' check (status in ('pending', 'succeeded', 'failed')),
  created_at timestamptz not null default now(),
  created_by uuid
);

create table if not exists public.billing_payment_links (
  id uuid primary key default gen_random_uuid(),
  document_type text not null check (document_type in ('estimate', 'invoice')),
  document_id uuid not null,
  purpose text not null check (purpose in ('deposit', 'balance', 'partial')),
  amount numeric(12,2) not null check (amount > 0),
  surcharge_percent numeric(5,2) not null default 0,
  surcharge_amount numeric(12,2) not null default 0,
  total_charged numeric(12,2) not null,
  currency text not null default 'usd',
  stripe_checkout_session_id text unique,
  url text,
  status text not null default 'pending'
    check (status in ('pending', 'open', 'completed', 'expired', 'cancelled')),
  created_at timestamptz not null default now(),
  created_by uuid,
  expires_at timestamptz,
  completed_at timestamptz,
  check (total_charged = amount + surcharge_amount)
);
create index if not exists billing_payment_links_doc_idx
  on public.billing_payment_links (document_type, document_id);
alter table public.billing_payments
  drop constraint if exists billing_payments_link_fk;
alter table public.billing_payments
  add constraint billing_payments_link_fk
  foreign key (payment_link_id) references public.billing_payment_links(id) on delete restrict;

-- Webhook idempotency: one row per Stripe event id
create table if not exists public.billing_stripe_events (
  event_id text primary key,
  type text not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  outcome text not null default ''
);

create table if not exists public.billing_email_log (
  id uuid primary key default gen_random_uuid(),
  document_type text not null check (document_type in ('estimate', 'invoice', 'receipt')),
  document_id uuid not null,
  to_email text not null,
  subject text not null,
  provider text not null check (provider in ('resend', 'test')),
  provider_message_id text,
  status text not null check (status in ('sent', 'test_logged', 'failed')),
  error text,
  created_at timestamptz not null default now(),
  created_by uuid
);
create index if not exists billing_email_log_doc_idx on public.billing_email_log (document_type, document_id);

create table if not exists public.billing_activity (
  id bigint generated always as identity primary key,
  document_type text not null,
  document_id uuid not null,
  action text not null,
  actor uuid,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists billing_activity_doc_idx on public.billing_activity (document_type, document_id, created_at);

-- ── Row level security ─────────────────────────────────────────────────────
do $$
declare
  t text;
begin
  foreach t in array array[
    'billing_settings', 'billing_counters', 'billing_customers', 'billing_crafts',
    'billing_estimates', 'billing_work_orders', 'billing_invoices',
    'billing_line_items', 'billing_payments', 'billing_refunds',
    'billing_payment_links', 'billing_stripe_events', 'billing_email_log',
    'billing_activity'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon', t);
    execute format('revoke insert, update, delete on table public.%I from authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || '_staff_select', t);
  end loop;
end $$;

-- Staff read (any media role). Internal tables stay invisible.
do $$
declare
  t text;
begin
  foreach t in array array[
    'billing_settings', 'billing_customers', 'billing_crafts',
    'billing_estimates', 'billing_work_orders', 'billing_invoices',
    'billing_line_items', 'billing_payments', 'billing_refunds',
    'billing_payment_links', 'billing_email_log', 'billing_activity'
  ] loop
    execute format('grant select on table public.%I to authenticated', t);
    execute format(
      'create policy %I on public.%I for select to authenticated using (public.media_is_staff())',
      t || '_staff_select', t
    );
  end loop;
end $$;
-- Counters and raw Stripe events: no client access at all.
revoke all on table public.billing_counters from authenticated;
revoke all on table public.billing_stripe_events from authenticated;
