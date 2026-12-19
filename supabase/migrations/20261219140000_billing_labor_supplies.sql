-- Phase 1 billing — hourly labor, supplies catalog, totals order
-- (owner decisions 2026-12-19):
--   * Labor lines = hours × rate. Rate defaults to $130 (Settings), copied onto
--     each estimate/invoice and each new line. Owner/administrator may change
--     it per document and per line; invoice staff cannot (enforced here).
--   * Supplies catalog (SKU, description, supplier, unit cost, unit, default
--     markup, active). Sell = cost × (1 + markup); markup precedence: line,
--     item default, global (30%). Cost and markup are copied onto the line in
--     billing_line_costs, readable by owner/administrator only.
--   * Totals: labor subtotal, supplies subtotal, surcharge on the subtotal,
--     tax on subtotal + surcharge (setting tax_on_surcharge), total. Tax rate
--     default 7%, per document, owner/administrator only.
--   * Customers never see hours, rate, cost, supplier or markup (app layer
--     strips labor quantity/rate from every customer-facing read).

alter table public.billing_settings
  add column if not exists default_labor_rate numeric(10,2) not null default 130
    check (default_labor_rate >= 0 and default_labor_rate <= 10000),
  add column if not exists default_markup_percent numeric(6,2) not null default 30
    check (default_markup_percent >= 0 and default_markup_percent <= 1000),
  add column if not exists tax_on_surcharge boolean not null default true;

alter table public.billing_estimates
  add column if not exists labor_rate numeric(10,2) not null default 130 check (labor_rate >= 0),
  add column if not exists labor_subtotal numeric(12,2) not null default 0,
  add column if not exists supplies_subtotal numeric(12,2) not null default 0;
alter table public.billing_invoices
  add column if not exists labor_rate numeric(10,2) not null default 130 check (labor_rate >= 0),
  add column if not exists labor_subtotal numeric(12,2) not null default 0,
  add column if not exists supplies_subtotal numeric(12,2) not null default 0;

-- ── Catalog ────────────────────────────────────────────────────────────────
create table if not exists public.billing_suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 120),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index if not exists billing_suppliers_name_idx on public.billing_suppliers (lower(name));

create table if not exists public.billing_supplies (
  id uuid primary key default gen_random_uuid(),
  sku text not null default '' check (length(sku) <= 60),
  description text not null check (length(trim(description)) between 1 and 300),
  supplier_id uuid references public.billing_suppliers(id) on delete set null,
  unit_cost numeric(12,2) not null check (unit_cost >= 0),
  unit text not null default 'ea' check (length(unit) between 1 and 20),
  default_markup_percent numeric(6,2) check (default_markup_percent >= 0 and default_markup_percent <= 1000),
  active boolean not null default true,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists billing_supplies_sku_idx
  on public.billing_supplies (lower(sku)) where sku <> '';

alter table public.billing_line_items
  add column if not exists supply_id uuid references public.billing_supplies(id) on delete set null;

-- Internal cost of a supply line, copied when the line was added.
create table if not exists public.billing_line_costs (
  line_id uuid primary key references public.billing_line_items(id) on delete cascade,
  supply_id uuid references public.billing_supplies(id) on delete set null,
  unit_cost numeric(12,2) not null check (unit_cost >= 0),
  markup_percent numeric(6,2) not null check (markup_percent >= 0)
);

alter table public.billing_suppliers enable row level security;
alter table public.billing_supplies enable row level security;
alter table public.billing_line_costs enable row level security;
alter table public.billing_suppliers force row level security;
alter table public.billing_supplies force row level security;
alter table public.billing_line_costs force row level security;
revoke all on public.billing_suppliers, public.billing_supplies, public.billing_line_costs from public, anon, authenticated;
grant select on public.billing_suppliers, public.billing_supplies, public.billing_line_costs to authenticated;
drop policy if exists billing_suppliers_manager_select on public.billing_suppliers;
create policy billing_suppliers_manager_select on public.billing_suppliers
  for select to authenticated using (public.billing_is_manager());
drop policy if exists billing_supplies_manager_select on public.billing_supplies;
create policy billing_supplies_manager_select on public.billing_supplies
  for select to authenticated using (public.billing_is_manager());
drop policy if exists billing_line_costs_manager_select on public.billing_line_costs;
create policy billing_line_costs_manager_select on public.billing_line_costs
  for select to authenticated using (public.billing_is_manager());

create or replace function public.billing_require_manager_only()
returns uuid language plpgsql stable security definer set search_path = public as $$
declare actor uuid := public.billing_require_staff();
begin
  if not public.billing_is_manager() then
    raise exception 'owner or administrator required' using errcode = '42501';
  end if;
  return actor;
end; $$;

create or replace function public.billing_save_supplier(p jsonb)
returns public.billing_suppliers language plpgsql security definer set search_path = public as $$
declare actor uuid := public.billing_require_manager_only(); r public.billing_suppliers;
begin
  if nullif(p->>'id', '') is null then
    insert into public.billing_suppliers (name) values (trim(p->>'name'))
    on conflict ((lower(name))) do update set active = true
    returning * into r;
  else
    update public.billing_suppliers
       set name = coalesce(nullif(trim(p->>'name'), ''), name),
           active = coalesce((p->>'active')::boolean, active)
     where id = (p->>'id')::uuid returning * into r;
    if not found then raise exception 'supplier not found' using errcode = 'P0002'; end if;
  end if;
  return r;
end; $$;

create or replace function public.billing_save_supply(p jsonb)
returns public.billing_supplies language plpgsql security definer set search_path = public as $$
declare
  actor uuid := public.billing_require_manager_only();
  r public.billing_supplies;
  mk numeric := nullif(p->>'default_markup_percent', '')::numeric;
begin
  if nullif(p->>'id', '') is null then
    insert into public.billing_supplies (
      sku, description, supplier_id, unit_cost, unit, default_markup_percent, active, created_by
    ) values (
      trim(coalesce(p->>'sku', '')), trim(coalesce(p->>'description', '')),
      nullif(p->>'supplier_id', '')::uuid, round((p->>'unit_cost')::numeric, 2),
      coalesce(nullif(trim(p->>'unit'), ''), 'ea'), mk,
      coalesce((p->>'active')::boolean, true), actor
    ) returning * into r;
  else
    update public.billing_supplies set
      sku = trim(coalesce(p->>'sku', sku)),
      description = coalesce(nullif(trim(p->>'description'), ''), description),
      supplier_id = case when p ? 'supplier_id' then nullif(p->>'supplier_id', '')::uuid else supplier_id end,
      unit_cost = coalesce(round(nullif(p->>'unit_cost', '')::numeric, 2), unit_cost),
      unit = coalesce(nullif(trim(p->>'unit'), ''), unit),
      default_markup_percent = case when p ? 'default_markup_percent' then mk else default_markup_percent end,
      active = coalesce((p->>'active')::boolean, active),
      updated_at = now()
    where id = (p->>'id')::uuid returning * into r;
    if not found then raise exception 'supply not found' using errcode = 'P0002'; end if;
  end if;
  return r;
end; $$;

create or replace function public.billing_supply_markup(sp public.billing_supplies, p_line_markup numeric)
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(p_line_markup, sp.default_markup_percent,
    (select default_markup_percent from public.billing_settings where id = 1), 30);
$$;

create or replace function public.billing_sell_price(p_cost numeric, p_markup numeric)
returns numeric language sql immutable as $$
  select round(p_cost * (1 + p_markup / 100), 2);
$$;

-- Anyone with billing access may pick a supply, but only sees the sell price.
create or replace function public.billing_search_supplies(p_query text, p_limit integer default 15)
returns table (id uuid, sku text, description text, unit text, sell_price numeric)
language plpgsql stable security definer set search_path = public as $$
declare q text := lower(trim(coalesce(p_query, '')));
begin
  perform public.billing_require_staff();
  return query
    select s.id, s.sku, s.description, s.unit,
           public.billing_sell_price(s.unit_cost, public.billing_supply_markup(s, null))
      from public.billing_supplies s
     where s.active
       and (q = '' or lower(s.description) like '%' || q || '%' or lower(s.sku) like q || '%')
     order by s.description
     limit least(greatest(coalesce(p_limit, 15), 1), 50);
end; $$;

-- Margin summary for one document: owner/administrator only.
create or replace function public.billing_document_margin(p_doc_type text, p_doc_id uuid)
returns table (supplies_cost numeric, supplies_sell numeric, labor_total numeric, margin numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.billing_require_manager_only();
  return query
    select coalesce(sum(round(li.quantity * c.unit_cost, 2)), 0),
           coalesce(sum(li.line_total) filter (where c.line_id is not null), 0),
           coalesce((select sum(l2.line_total) from public.billing_line_items l2
                      where l2.document_type = p_doc_type and l2.document_id = p_doc_id
                        and l2.kind = 'labor'), 0),
           coalesce(sum(li.line_total) filter (where c.line_id is not null), 0)
             - coalesce(sum(round(li.quantity * c.unit_cost, 2)), 0)
      from public.billing_line_items li
      left join public.billing_line_costs c on c.line_id = li.id
     where li.document_type = p_doc_type and li.document_id = p_doc_id;
end; $$;

-- ── Line writer: labor rate rule, supply pricing, cost copy ───────────────
create or replace function public.billing_replace_items(
  p_doc_type text, p_doc_id uuid, p_items jsonb
) returns void language plpgsql security definer set search_path = public as $$
declare
  item jsonb;
  pos integer := 0;
  qty numeric;
  price numeric;
  k text;
  mgr boolean := public.billing_is_manager() or auth.uid() is null;
  doc_rate numeric;
  old_lines jsonb;
  old jsonb;
  sp public.billing_supplies;
  cost numeric;
  mk numeric;
  new_id uuid;
  sid uuid;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'items must be an array' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) > 200 then
    raise exception 'too many line items' using errcode = '22023';
  end if;
  if p_doc_type = 'estimate' then
    select labor_rate into doc_rate from public.billing_estimates where id = p_doc_id;
  else
    select labor_rate into doc_rate from public.billing_invoices where id = p_doc_id;
  end if;
  -- Existing lines (with copied cost) keyed by id, so a re-save keeps them.
  select coalesce(jsonb_object_agg(li.id::text, jsonb_build_object(
           'kind', li.kind, 'unit_price', li.unit_price, 'supply_id', li.supply_id,
           'unit_cost', c.unit_cost, 'markup_percent', c.markup_percent)), '{}'::jsonb)
    into old_lines
    from public.billing_line_items li
    left join public.billing_line_costs c on c.line_id = li.id
   where li.document_type = p_doc_type and li.document_id = p_doc_id;
  delete from public.billing_line_items where document_type = p_doc_type and document_id = p_doc_id;

  for item in select * from jsonb_array_elements(p_items) loop
    qty := coalesce(nullif(item->>'quantity', '')::numeric, 1);
    price := coalesce(nullif(item->>'unit_price', '')::numeric, 0);
    k := coalesce(nullif(item->>'kind', ''), 'labor');
    old := old_lines -> coalesce(item->>'id', '');
    sid := nullif(item->>'supply_id', '')::uuid;
    cost := null; mk := null;
    if qty <= 0 then raise exception 'quantity must be positive' using errcode = '22023'; end if;
    if price < 0 then raise exception 'price cannot be negative' using errcode = '22023'; end if;

    if sid is not null then
      -- Supply: price always computed here from the copied cost and markup.
      if k = 'labor' then k := 'materials'; end if;
      select * into sp from public.billing_supplies where id = sid;
      if old is not null and (old->>'supply_id')::uuid = sid and old->>'unit_cost' is not null then
        cost := (old->>'unit_cost')::numeric;
        mk := (old->>'markup_percent')::numeric;
      else
        if sp.id is null or not sp.active then
          raise exception 'supply not found' using errcode = 'P0002';
        end if;
        cost := sp.unit_cost;
        mk := public.billing_supply_markup(sp, null);
      end if;
      if mgr and nullif(item->>'markup_percent', '') is not null then
        mk := (item->>'markup_percent')::numeric;
        if mk < 0 or mk > 1000 then raise exception 'markup out of range' using errcode = '22023'; end if;
      end if;
      price := public.billing_sell_price(cost, mk);
    elsif k = 'labor' then
      -- Hours × rate. Invoice staff cannot set the rate.
      if not mgr then
        if old is not null and old->>'kind' = 'labor' and old->>'supply_id' is null then
          price := (old->>'unit_price')::numeric;
        else
          price := doc_rate;
        end if;
      elsif nullif(item->>'unit_price', '') is null then
        price := doc_rate;
      end if;
    end if;

    insert into public.billing_line_items (
      document_type, document_id, position, kind, description, details,
      quantity, unit, unit_price, taxable, line_total, supply_id
    ) values (
      p_doc_type, p_doc_id, pos, k,
      trim(coalesce(nullif(trim(item->>'description'), ''), sp.description, '')),
      coalesce(item->>'details', ''),
      round(qty, 3),
      case when k = 'labor' and sid is null then 'hr'
           else coalesce(nullif(trim(item->>'unit'), ''), sp.unit, 'ea') end,
      round(price, 2),
      true,
      round(round(qty, 3) * round(price, 2), 2),
      sid
    ) returning id into new_id;
    if sid is not null then
      insert into public.billing_line_costs (line_id, supply_id, unit_cost, markup_percent)
      values (new_id, sid, cost, mk);
    end if;
    sp := null;
    pos := pos + 1;
  end loop;
end; $$;

create or replace function public.billing_recompute_estimate(p_id uuid)
returns public.billing_estimates language plpgsql security definer set search_path = public as $$
declare
  e public.billing_estimates;
  sub numeric; lab numeric; tsub numeric; tos boolean; tax numeric; sur numeric; tot numeric; dep numeric; paid numeric;
begin
  select * into e from public.billing_estimates where id = p_id for update;
  select coalesce(sum(line_total), 0), coalesce(sum(line_total) filter (where kind = 'labor'), 0)
    into sub, lab
  from public.billing_line_items where document_type = 'estimate' and document_id = p_id;
  select tax_on_surcharge into tos from public.billing_settings where id = 1;
  -- Labor + supplies → surcharge → tax (on subtotal + surcharge by default) → total.
  sur := round(sub * e.surcharge_percent / 100, 2);
  tsub := sub + case when coalesce(tos, true) then sur else 0 end;
  tax := round(tsub * e.tax_rate / 100, 2);
  tot := sub + sur + tax;
  if e.deposit_mode = 'fixed' then
    dep := least(coalesce(e.deposit_fixed, 0), tot);
  else
    dep := round(tot * e.deposit_percent / 100, 2);
  end if;
  select coalesce(sum(public.billing_payment_net_applied(p)), 0) into paid
  from public.billing_payments p where p.estimate_id = p_id;
  update public.billing_estimates
     set subtotal = sub, labor_subtotal = lab, supplies_subtotal = sub - lab,
         taxable_subtotal = tsub, tax_amount = tax,
         surcharge_amount = sur, total = tot,
         deposit_amount = dep, deposit_paid = paid, updated_at = now()
   where id = p_id
  returning * into e;
  return e;
end; $$;

create or replace function public.billing_recompute_invoice(p_id uuid)
returns public.billing_invoices language plpgsql security definer set search_path = public as $$
declare
  i public.billing_invoices;
  sub numeric; lab numeric; tsub numeric; tos boolean; tax numeric; sur numeric; tot numeric; paid numeric; bal numeric;
  next_status text;
begin
  select * into i from public.billing_invoices where id = p_id for update;
  select coalesce(sum(line_total), 0), coalesce(sum(line_total) filter (where kind = 'labor'), 0)
    into sub, lab
  from public.billing_line_items where document_type = 'invoice' and document_id = p_id;
  select tax_on_surcharge into tos from public.billing_settings where id = 1;
  -- Labor + supplies → surcharge → tax (on subtotal + surcharge by default) → total.
  sur := round(sub * i.surcharge_percent / 100, 2);
  tsub := sub + case when coalesce(tos, true) then sur else 0 end;
  tax := round(tsub * i.tax_rate / 100, 2);
  tot := sub + sur + tax;
  select coalesce(sum(public.billing_payment_net_applied(p)), 0) into paid
  from public.billing_payments p where p.invoice_id = p_id;
  bal := tot - paid;
  next_status := i.status;
  if i.status not in ('draft', 'void') then
    if tot > 0 and bal <= 0 then next_status := 'paid';
    elsif paid > 0 then next_status := 'partially_paid';
    else next_status := 'sent';
    end if;
  end if;
  update public.billing_invoices
     set subtotal = sub, labor_subtotal = lab, supplies_subtotal = sub - lab,
         taxable_subtotal = tsub, tax_amount = tax,
         surcharge_amount = sur, total = tot,
         amount_paid = paid, balance_due = bal, status = next_status,
         paid_at = case when next_status = 'paid' then coalesce(paid_at, now()) else null end,
         updated_at = now()
   where id = p_id
  returning * into i;
  return i;
end; $$;

create or replace function public.billing_save_estimate(p jsonb)
returns public.billing_estimates language plpgsql security definer set search_path = public as $$
declare
  actor uuid := public.billing_require_editor();
  s public.billing_settings;
  e public.billing_estimates;
  eid uuid := nullif(p->>'id', '')::uuid;
  cust uuid := (p->>'customer_id')::uuid;
  craft uuid := nullif(p->>'craft_id', '')::uuid;
  mode text := coalesce(nullif(p->>'deposit_mode', ''), 'percent');
begin
  select * into s from public.billing_settings where id = 1;
  if not exists (select 1 from public.billing_customers where id = cust and archived_at is null) then
    raise exception 'customer not found' using errcode = 'P0002';
  end if;
  perform public.billing_check_craft(cust, craft);
  if mode = 'fixed' and coalesce(nullif(p->>'deposit_fixed', '')::numeric, -1) < 0 then
    raise exception 'fixed deposit amount required' using errcode = '22023';
  end if;

  if eid is null then
    insert into public.billing_estimates (
      number, customer_id, craft_id, title, notes, terms, valid_until, tax_rate, labor_rate,
      surcharge_percent, deposit_mode, deposit_percent, deposit_fixed, created_by
    ) values (
      public.billing_next_number('EST'), cust, craft,
      coalesce(p->>'title', ''), coalesce(p->>'notes', ''),
      coalesce(p->>'terms', s.estimate_terms),
      coalesce(nullif(p->>'valid_until', '')::date, current_date + s.estimate_valid_days),
      case when public.billing_is_manager() then coalesce(nullif(p->>'tax_rate', '')::numeric, s.default_tax_rate) else s.default_tax_rate end,
      case when public.billing_is_manager() then coalesce(nullif(p->>'labor_rate', '')::numeric, s.default_labor_rate) else s.default_labor_rate end,
      coalesce(nullif(p->>'surcharge_percent', '')::numeric, public.billing_default_surcharge(s)),
      mode,
      coalesce(nullif(p->>'deposit_percent', '')::numeric, s.default_deposit_percent),
      case when mode = 'fixed' then (p->>'deposit_fixed')::numeric else null end,
      actor
    ) returning * into e;
    perform public.billing_use_customer(cust, 'create_estimate', 'estimate', e.id);
    perform public.billing_log('estimate', e.id, 'created', actor);
  else
    perform public.billing_require_doc('estimate', eid);
    select * into e from public.billing_estimates where id = eid for update;
    if not found then raise exception 'estimate not found' using errcode = 'P0002'; end if;
    if e.status <> 'draft' then
      raise exception 'only draft estimates can be edited (status %)', e.status using errcode = '22023';
    end if;
    if cust <> e.customer_id then
      perform public.billing_use_customer(cust, 'create_estimate', 'estimate', e.id);
    end if;
    update public.billing_estimates set
      customer_id = cust, craft_id = craft,
      title = coalesce(p->>'title', title), notes = coalesce(p->>'notes', notes),
      terms = coalesce(p->>'terms', terms),
      valid_until = coalesce(nullif(p->>'valid_until', '')::date, valid_until),
      tax_rate = case when public.billing_is_manager() then coalesce(nullif(p->>'tax_rate', '')::numeric, tax_rate) else tax_rate end,
      labor_rate = case when public.billing_is_manager() then coalesce(nullif(p->>'labor_rate', '')::numeric, labor_rate) else labor_rate end,
      surcharge_percent = coalesce(nullif(p->>'surcharge_percent', '')::numeric, surcharge_percent),
      deposit_mode = mode,
      deposit_percent = coalesce(nullif(p->>'deposit_percent', '')::numeric, deposit_percent),
      deposit_fixed = case when mode = 'fixed' then (p->>'deposit_fixed')::numeric else null end,
      updated_at = now()
    where id = eid returning * into e;
    perform public.billing_log('estimate', e.id, 'updated', actor);
  end if;
  if p ? 'items' then
    perform public.billing_replace_items('estimate', e.id, p->'items');
  end if;
  return public.billing_recompute_estimate(e.id);
end; $$;

create or replace function public.billing_save_invoice(p jsonb)
returns public.billing_invoices language plpgsql security definer set search_path = public as $$
declare
  actor uuid := public.billing_require_editor();
  s public.billing_settings;
  i public.billing_invoices;
  iid uuid := nullif(p->>'id', '')::uuid;
  cust uuid := (p->>'customer_id')::uuid;
  craft uuid := nullif(p->>'craft_id', '')::uuid;
begin
  select * into s from public.billing_settings where id = 1;
  if not exists (select 1 from public.billing_customers where id = cust and archived_at is null) then
    raise exception 'customer not found' using errcode = 'P0002';
  end if;
  perform public.billing_check_craft(cust, craft);
  if iid is null then
    insert into public.billing_invoices (
      number, customer_id, craft_id, title, notes, terms, due_date, tax_rate, labor_rate,
      surcharge_percent, created_by
    ) values (
      public.billing_next_number('INV'), cust, craft,
      coalesce(p->>'title', ''), coalesce(p->>'notes', ''),
      coalesce(p->>'terms', s.invoice_terms),
      coalesce(nullif(p->>'due_date', '')::date, current_date + s.invoice_due_days),
      case when public.billing_is_manager() then coalesce(nullif(p->>'tax_rate', '')::numeric, s.default_tax_rate) else s.default_tax_rate end,
      case when public.billing_is_manager() then coalesce(nullif(p->>'labor_rate', '')::numeric, s.default_labor_rate) else s.default_labor_rate end,
      coalesce(nullif(p->>'surcharge_percent', '')::numeric, public.billing_default_surcharge(s)),
      actor
    ) returning * into i;
    perform public.billing_use_customer(cust, 'create_invoice', 'invoice', i.id);
    perform public.billing_log('invoice', i.id, 'created', actor);
  else
    perform public.billing_require_doc('invoice', iid);
    select * into i from public.billing_invoices where id = iid for update;
    if not found then raise exception 'invoice not found' using errcode = 'P0002'; end if;
    if i.status <> 'draft' then
      raise exception 'only draft invoices can be edited (status %)', i.status using errcode = '22023';
    end if;
    if i.customer_id <> cust and i.work_order_id is not null then
      raise exception 'customer of a work-order invoice cannot change' using errcode = '22023';
    end if;
    if cust <> i.customer_id then
      perform public.billing_use_customer(cust, 'create_invoice', 'invoice', i.id);
    end if;
    update public.billing_invoices set
      customer_id = cust, craft_id = craft,
      title = coalesce(p->>'title', title), notes = coalesce(p->>'notes', notes),
      terms = coalesce(p->>'terms', terms),
      due_date = coalesce(nullif(p->>'due_date', '')::date, due_date),
      tax_rate = case when public.billing_is_manager() then coalesce(nullif(p->>'tax_rate', '')::numeric, tax_rate) else tax_rate end,
      labor_rate = case when public.billing_is_manager() then coalesce(nullif(p->>'labor_rate', '')::numeric, labor_rate) else labor_rate end,
      surcharge_percent = coalesce(nullif(p->>'surcharge_percent', '')::numeric, surcharge_percent),
      updated_at = now()
    where id = iid returning * into i;
    perform public.billing_log('invoice', i.id, 'updated', actor);
  end if;
  if p ? 'items' then
    perform public.billing_replace_items('invoice', i.id, p->'items');
  end if;
  return public.billing_recompute_invoice(i.id);
end; $$;

create or replace function public.billing_invoice_from_work_order_internal(p_work_order_id uuid, p_actor uuid)
returns public.billing_invoices language plpgsql security definer set search_path = public as $$
declare
  s public.billing_settings;
  w public.billing_work_orders;
  e public.billing_estimates;
  i public.billing_invoices;
begin
  select * into s from public.billing_settings where id = 1;
  select * into w from public.billing_work_orders where id = p_work_order_id for update;
  if not found then raise exception 'work order not found' using errcode = 'P0002'; end if;
  if w.invoice_id is not null then
    select * into i from public.billing_invoices where id = w.invoice_id;
    return i;
  end if;
  if w.status = 'cancelled' then
    raise exception 'cancelled work orders cannot be invoiced' using errcode = '22023';
  end if;
  if w.estimate_id is not null then
    select * into e from public.billing_estimates where id = w.estimate_id;
  end if;

  insert into public.billing_invoices (
    number, customer_id, craft_id, estimate_id, work_order_id, title, notes, terms,
    due_date, tax_rate, labor_rate, surcharge_percent, created_by
  ) values (
    public.billing_next_number('INV'), w.customer_id, w.craft_id, w.estimate_id, w.id,
    coalesce(nullif(w.title, ''), e.title, ''), coalesce(e.notes, ''), s.invoice_terms,
    current_date + s.invoice_due_days, coalesce(e.tax_rate, s.default_tax_rate),
    coalesce(e.labor_rate, s.default_labor_rate),
    coalesce(e.surcharge_percent, public.billing_default_surcharge(s)),
    coalesce(w.created_by, p_actor)
  ) returning * into i;

  if e.id is not null then
    insert into public.billing_line_items (
      document_type, document_id, position, kind, description, details,
      quantity, unit, unit_price, taxable, line_total, supply_id
    )
    select 'invoice', i.id, position, kind, description, details,
           quantity, unit, unit_price, taxable, line_total, supply_id
    from public.billing_line_items
    where document_type = 'estimate' and document_id = e.id;
    -- Supply cost and markup copied when the line was added travel along.
    insert into public.billing_line_costs (line_id, supply_id, unit_cost, markup_percent)
    select n.id, c.supply_id, c.unit_cost, c.markup_percent
      from public.billing_line_items o
      join public.billing_line_costs c on c.line_id = o.id
      join public.billing_line_items n
        on n.document_type = 'invoice' and n.document_id = i.id and n.position = o.position
     where o.document_type = 'estimate' and o.document_id = e.id;
    update public.billing_payments set invoice_id = i.id
     where estimate_id = e.id and invoice_id is null;
  end if;

  update public.billing_work_orders
     set invoice_id = i.id, status = 'invoiced', updated_at = now()
   where id = w.id;
  perform public.billing_log('invoice', i.id, 'created_from_work_order', p_actor,
    jsonb_build_object('work_order', w.number, 'estimate', e.number));
  return public.billing_recompute_invoice(i.id);
end; $$;

create or replace function public.billing_save_settings(p jsonb)
returns public.billing_settings language plpgsql security definer set search_path = public as $$
declare actor uuid := public.billing_require_manager(); s public.billing_settings;
begin
  update public.billing_settings set
    company_name = coalesce(p->>'company_name', company_name),
    company_address = coalesce(p->>'company_address', company_address),
    company_phone = coalesce(p->>'company_phone', company_phone),
    company_email = coalesce(p->>'company_email', company_email),
    company_website = coalesce(p->>'company_website', company_website),
    default_tax_rate = coalesce((p->>'default_tax_rate')::numeric, default_tax_rate),
    default_deposit_percent = coalesce((p->>'default_deposit_percent')::numeric, default_deposit_percent),
    card_surcharge_percent = coalesce((p->>'card_surcharge_percent')::numeric, card_surcharge_percent),
    card_surcharge_enabled = coalesce((p->>'card_surcharge_enabled')::boolean, card_surcharge_enabled),
    payment_instructions = coalesce(p->>'payment_instructions', payment_instructions),
    estimate_terms = coalesce(p->>'estimate_terms', estimate_terms),
    invoice_terms = coalesce(p->>'invoice_terms', invoice_terms),
    estimate_valid_days = coalesce((p->>'estimate_valid_days')::integer, estimate_valid_days),
    invoice_due_days = coalesce((p->>'invoice_due_days')::integer, invoice_due_days),
    default_labor_rate = coalesce(nullif(p->>'default_labor_rate', '')::numeric, default_labor_rate),
    default_markup_percent = coalesce(nullif(p->>'default_markup_percent', '')::numeric, default_markup_percent),
    tax_on_surcharge = coalesce((p->>'tax_on_surcharge')::boolean, tax_on_surcharge),
    updated_at = now(), updated_by = actor
  where id = 1 returning * into s;
  return s;
end; $$;

revoke all on function public.billing_require_manager_only() from public, anon;
revoke all on function public.billing_supply_markup(public.billing_supplies, numeric) from public, anon, authenticated;
revoke all on function public.billing_replace_items(text, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.billing_invoice_from_work_order_internal(uuid, uuid) from public, anon, authenticated;
grant execute on function public.billing_save_supplier(jsonb) to authenticated;
grant execute on function public.billing_save_supply(jsonb) to authenticated;
grant execute on function public.billing_search_supplies(text, integer) to authenticated;
grant execute on function public.billing_document_margin(text, uuid) to authenticated;
grant execute on function public.billing_sell_price(numeric, numeric) to authenticated;
grant execute on function public.billing_save_settings(jsonb) to authenticated;
grant execute on function public.billing_save_estimate(jsonb) to authenticated;
grant execute on function public.billing_save_invoice(jsonb) to authenticated;
revoke all on function public.billing_save_supplier(jsonb) from public, anon;
revoke all on function public.billing_save_supply(jsonb) from public, anon;
revoke all on function public.billing_search_supplies(text, integer) from public, anon;
revoke all on function public.billing_document_margin(text, uuid) from public, anon;
