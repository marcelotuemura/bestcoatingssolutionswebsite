-- Billing — tax starts at 0%, invoice staff may set rates per document
-- (owner decisions 2026-12-22):
--   * Sales tax defaults to 0% on every new estimate and invoice. Existing
--     documents keep the rate they were saved with.
--   * Invoice staff may change, on their own draft documents: sales tax %,
--     labor rate, a single labor line's price, and supply markup. To do that
--     they can now read the cost and markup of supplies on their documents.
--   * Still owner/administrator only: company-wide defaults (Settings), the
--     supplies catalog and suppliers, margin, refunds and void.

alter table public.billing_settings alter column default_tax_rate set default 0;
alter table public.billing_estimates alter column tax_rate set default 0;
alter table public.billing_invoices alter column tax_rate set default 0;
update public.billing_settings set default_tax_rate = 0, updated_at = now() where id = 1;

-- Postgres sorts NaN above every number, so ">= 0" checks let it through and
-- one such value would turn a total into NaN. Refuse it where people type numbers.
alter table public.billing_estimates
  add constraint billing_estimates_no_nan
  check (labor_rate <> 'NaN'::numeric and (deposit_fixed is null or deposit_fixed <> 'NaN'::numeric));
alter table public.billing_invoices
  add constraint billing_invoices_no_nan check (labor_rate <> 'NaN'::numeric);
alter table public.billing_line_items
  add constraint billing_line_items_no_nan
  check (quantity <> 'NaN'::numeric and unit_price <> 'NaN'::numeric);
alter table public.billing_payments
  add constraint billing_payments_no_nan check (amount <> 'NaN'::numeric);
alter table public.billing_supplies
  add constraint billing_supplies_no_nan check (unit_cost <> 'NaN'::numeric);

-- Copied costs: readable by whoever may see the document the line is on.
drop policy if exists billing_line_costs_manager_select on public.billing_line_costs;
drop policy if exists billing_line_costs_member_select on public.billing_line_costs;
create policy billing_line_costs_member_select on public.billing_line_costs
  for select to authenticated using (exists (
    select 1 from public.billing_line_items li
     where li.id = line_id
       and public.billing_doc_visible(li.document_type, li.document_id)));

-- Cost and markup of one active supply, for the document editor. The catalog
-- table itself (suppliers, full cost list) stays owner/administrator only.
create or replace function public.billing_supply_cost(p_supply uuid)
returns table (unit_cost numeric, markup_percent numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.billing_require_staff();
  return query
    select s.unit_cost, public.billing_supply_markup(s, null)
      from public.billing_supplies s
     where s.id = p_supply and s.active;
end; $$;
revoke all on function public.billing_supply_cost(uuid) from public, anon;
grant execute on function public.billing_supply_cost(uuid) to authenticated;

-- The three functions below are unchanged except that the owner/administrator
-- conditions on tax, labor rate, labor line price and markup are gone, and
-- a typed markup is rounded to the two decimals it is stored with.

create or replace function public.billing_replace_items(
  p_doc_type text, p_doc_id uuid, p_items jsonb
) returns void language plpgsql security definer set search_path = public as $$
declare
  item jsonb;
  pos integer := 0;
  qty numeric;
  price numeric;
  k text;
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
      if nullif(item->>'markup_percent', '') is not null then
        -- Stored with two decimals, so price from the stored value.
        mk := round((item->>'markup_percent')::numeric, 2);
        if mk < 0 or mk > 1000 then raise exception 'markup out of range' using errcode = '22023'; end if;
      end if;
      price := public.billing_sell_price(cost, mk);
    elsif k = 'labor' and nullif(item->>'unit_price', '') is null then
      -- Hours × rate: a line without its own rate uses the document's.
      price := doc_rate;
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
      coalesce(nullif(p->>'tax_rate', '')::numeric, s.default_tax_rate),
      coalesce(nullif(p->>'labor_rate', '')::numeric, s.default_labor_rate),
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
      tax_rate = coalesce(nullif(p->>'tax_rate', '')::numeric, tax_rate),
      labor_rate = coalesce(nullif(p->>'labor_rate', '')::numeric, labor_rate),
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
      coalesce(nullif(p->>'tax_rate', '')::numeric, s.default_tax_rate),
      coalesce(nullif(p->>'labor_rate', '')::numeric, s.default_labor_rate),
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
      tax_rate = coalesce(nullif(p->>'tax_rate', '')::numeric, tax_rate),
      labor_rate = coalesce(nullif(p->>'labor_rate', '')::numeric, labor_rate),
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
