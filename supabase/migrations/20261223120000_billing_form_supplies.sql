-- Billing — supplies from inside the estimate/invoice form, boxes, copies
-- (owner decisions 2026-12-22):
--   * Everyone who makes estimates and invoices may add supplies (cost, markup)
--     and suppliers. Changing existing ones stays owner/administrator only.
--   * A supply is sold each or by the box. A box says how many units it holds,
--     and a document line may charge by the box or per unit.
--   * Converting an estimate the customer has not accepted needs the name of
--     who agreed. An accepted estimate can still be emailed and stays accepted.
--   * A line copied from an older document uses today's supply cost; a supply
--     no longer on the list keeps the old document's cost.

alter table public.billing_supplies
  add column if not exists units_per_box integer
    check (units_per_box between 1 and 100000);
alter table public.billing_line_costs
  add column if not exists units_per_box integer
    check (units_per_box between 1 and 100000),
  add column if not exists per_unit boolean not null default false;
alter table public.billing_line_costs
  add constraint billing_line_costs_per_unit_needs_box
  check (not per_unit or units_per_box is not null);

-- Sell price; with p_units, the price of one unit out of the box. One division
-- at the end, so the form and the database round the same way.
create or replace function public.billing_supply_price(p_cost numeric, p_markup numeric, p_units integer)
returns numeric language sql immutable set search_path = public as $$
  select round(p_cost * (100 + p_markup) / (100 * coalesce(p_units, 1)), 2);
$$;
revoke all on function public.billing_supply_price(numeric, numeric, integer) from public, anon;
grant execute on function public.billing_supply_price(numeric, numeric, integer) to authenticated, service_role;

-- Result columns change, so these two are dropped and created again.
drop function if exists public.billing_supply_cost(uuid);
create function public.billing_supply_cost(p_supply uuid)
returns table (unit_cost numeric, markup_percent numeric, unit text, units_per_box integer)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.billing_require_staff();
  return query
    select s.unit_cost, public.billing_supply_markup(s, null), s.unit, s.units_per_box
      from public.billing_supplies s
     where s.id = p_supply and s.active;
end; $$;
revoke all on function public.billing_supply_cost(uuid) from public, anon;
grant execute on function public.billing_supply_cost(uuid) to authenticated;

drop function if exists public.billing_search_supplies(text, integer);
create function public.billing_search_supplies(p_query text, p_limit integer default 15)
returns table (id uuid, sku text, description text, unit text, sell_price numeric, units_per_box integer)
language plpgsql stable security definer set search_path = public as $$
declare q text := lower(trim(coalesce(p_query, '')));
begin
  perform public.billing_require_staff();
  return query
    select s.id, s.sku, s.description, s.unit,
           public.billing_sell_price(s.unit_cost, public.billing_supply_markup(s, null)),
           s.units_per_box
      from public.billing_supplies s
     where s.active
       and (q = '' or lower(s.description) like '%' || q || '%' or lower(s.sku) like q || '%')
     order by s.description
     limit least(greatest(coalesce(p_limit, 15), 1), 50);
end; $$;
revoke all on function public.billing_search_supplies(text, integer) from public, anon;
grant execute on function public.billing_search_supplies(text, integer) to authenticated;

-- Supplier names for the "add supply" form. The tables stay manager-only.
create or replace function public.billing_list_suppliers()
returns table (id uuid, name text)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.billing_require_editor();
  return query
    select s.id, s.name from public.billing_suppliers s
     where s.active order by lower(s.name);
end; $$;
revoke all on function public.billing_list_suppliers() from public, anon;
grant execute on function public.billing_list_suppliers() to authenticated;

create or replace function public.billing_save_supplier(p jsonb)
returns public.billing_suppliers language plpgsql security definer set search_path = public as $$
declare actor uuid := public.billing_require_editor(); r public.billing_suppliers;
begin
  if nullif(trim(p->>'name'), '') is null and nullif(p->>'id', '') is null then
    raise exception 'enter the supplier name' using errcode = '22023';
  end if;
  if nullif(p->>'id', '') is null then
    insert into public.billing_suppliers (name) values (trim(p->>'name'))
    on conflict ((lower(name))) do update
      set active = public.billing_suppliers.active or public.billing_is_manager()
    returning * into r;
  else
    perform public.billing_require_manager_only();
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
  -- Anyone who makes estimates and invoices may add; changing needs a manager.
  actor uuid := public.billing_require_editor();
  r public.billing_supplies;
  mk numeric := nullif(p->>'default_markup_percent', '')::numeric;
  upb integer := nullif(p->>'units_per_box', '')::integer;
  u text := coalesce(nullif(trim(p->>'unit'), ''), 'ea');
begin
  if upb is not null then u := 'box'; end if;
  if nullif(p->>'sku', '') is not null and exists (
    select 1 from public.billing_supplies x
     where lower(x.sku) = lower(trim(p->>'sku'))
       and x.id is distinct from nullif(p->>'id', '')::uuid) then
    raise exception 'a supply with product code % already exists', trim(p->>'sku') using errcode = '22023';
  end if;
  if nullif(p->>'id', '') is null then
    if lower(u) = 'box' and upb is null then
      raise exception 'enter how many units are in each box' using errcode = '22023';
    end if;
    insert into public.billing_supplies (
      sku, description, supplier_id, unit_cost, unit, units_per_box, default_markup_percent, active, created_by
    ) values (
      trim(coalesce(p->>'sku', '')), trim(coalesce(p->>'description', '')),
      nullif(p->>'supplier_id', '')::uuid, round((p->>'unit_cost')::numeric, 2),
      u, upb, mk,
      coalesce((p->>'active')::boolean, true), actor
    ) returning * into r;
  else
    perform public.billing_require_manager_only();
    update public.billing_supplies set
      sku = trim(coalesce(p->>'sku', sku)),
      description = coalesce(nullif(trim(p->>'description'), ''), description),
      supplier_id = case when p ? 'supplier_id' then nullif(p->>'supplier_id', '')::uuid else supplier_id end,
      unit_cost = coalesce(round(nullif(p->>'unit_cost', '')::numeric, 2), unit_cost),
      unit = case when upb is not null then 'box' else coalesce(nullif(trim(p->>'unit'), ''), unit) end,
      units_per_box = case when p ? 'units_per_box' then upb else units_per_box end,
      default_markup_percent = case when p ? 'default_markup_percent' then mk else default_markup_percent end,
      active = coalesce((p->>'active')::boolean, active),
      updated_at = now()
    where id = (p->>'id')::uuid returning * into r;
    if not found then raise exception 'supply not found' using errcode = 'P0002'; end if;
  end if;
  return r;
end; $$;

create or replace function public.billing_document_margin(p_doc_type text, p_doc_id uuid)
returns table (supplies_cost numeric, supplies_sell numeric, labor_total numeric, margin numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.billing_require_manager_only();
  return query
    select coalesce(sum(round(li.quantity * c.unit_cost / case when c.per_unit then c.units_per_box else 1 end, 2)), 0),
           coalesce(sum(li.line_total) filter (where c.line_id is not null), 0),
           coalesce((select sum(l2.line_total) from public.billing_line_items l2
                      where l2.document_type = p_doc_type and l2.document_id = p_doc_id
                        and l2.kind = 'labor'), 0),
           coalesce(sum(li.line_total) filter (where c.line_id is not null), 0)
             - coalesce(sum(round(li.quantity * c.unit_cost / case when c.per_unit then c.units_per_box else 1 end, 2)), 0)
      from public.billing_line_items li
      left join public.billing_line_costs c on c.line_id = li.id
     where li.document_type = p_doc_type and li.document_id = p_doc_id;
end; $$;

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
  upb integer;
  per_unit boolean;
  src record;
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
           'unit_cost', c.unit_cost, 'markup_percent', c.markup_percent,
           'units_per_box', c.units_per_box, 'per_unit', c.per_unit)), '{}'::jsonb)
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
    cost := null; mk := null; upb := null; per_unit := false;
    if qty <= 0 then raise exception 'quantity must be positive' using errcode = '22023'; end if;
    if price < 0 then raise exception 'price cannot be negative' using errcode = '22023'; end if;

    if sid is not null then
      -- Supply: price always computed here from the copied cost and markup.
      if k = 'labor' then k := 'materials'; end if;
      select * into sp from public.billing_supplies where id = sid;
      if old is not null and (old->>'supply_id')::uuid = sid and old->>'unit_cost' is not null then
        cost := (old->>'unit_cost')::numeric;
        mk := (old->>'markup_percent')::numeric;
        upb := (old->>'units_per_box')::integer;
        per_unit := coalesce((old->>'per_unit')::boolean, false);
      elsif sp.active then
        cost := sp.unit_cost;
        mk := public.billing_supply_markup(sp, null);
        upb := sp.units_per_box;
      else
        -- No longer on the list: a line copied from an older document keeps
        -- that document's cost, if this person may see it.
        select c.unit_cost, c.markup_percent, c.units_per_box into src
          from public.billing_line_items li
          join public.billing_line_costs c on c.line_id = li.id
         where li.id = nullif(item->>'copied_from', '')::uuid
           and li.supply_id = sid
           and public.billing_doc_visible(li.document_type, li.document_id);
        if not found then
          raise exception 'supply not found' using errcode = 'P0002';
        end if;
        cost := src.unit_cost; mk := src.markup_percent; upb := src.units_per_box;
      end if;
      if nullif(item->>'markup_percent', '') is not null then
        -- Stored with two decimals, so price from the stored value.
        mk := round((item->>'markup_percent')::numeric, 2);
        if mk < 0 or mk > 1000 then raise exception 'markup out of range' using errcode = '22023'; end if;
      end if;
      upb := coalesce(nullif(item->>'units_per_box', '')::integer, upb);
      per_unit := coalesce((item->>'per_unit')::boolean, per_unit);
      if upb is not null and (upb < 1 or upb > 100000) then
        raise exception 'units per box must be between 1 and 100000' using errcode = '22023';
      end if;
      if per_unit and upb is null then
        raise exception 'enter how many units are in the box to charge per unit' using errcode = '22023';
      end if;
      price := public.billing_supply_price(cost, mk, case when per_unit then upb end);
      if per_unit and price = 0 and cost > 0 then
        raise exception 'the price per unit rounds to $0.00; charge by the box' using errcode = '22023';
      end if;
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
           when per_unit then 'ea'
           else coalesce(nullif(trim(item->>'unit'), ''), sp.unit, 'ea') end,
      round(price, 2),
      true,
      round(round(qty, 3) * round(price, 2), 2),
      sid
    ) returning id into new_id;
    if sid is not null then
      insert into public.billing_line_costs (line_id, supply_id, unit_cost, markup_percent, units_per_box, per_unit)
      values (new_id, sid, cost, mk, upb, per_unit);
    end if;
    sp := null;
    pos := pos + 1;
  end loop;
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
    insert into public.billing_line_costs (line_id, supply_id, unit_cost, markup_percent, units_per_box, per_unit)
    select n.id, c.supply_id, c.unit_cost, c.markup_percent, c.units_per_box, c.per_unit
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

create or replace function public.billing_mark_estimate_sent(p_id uuid)
returns public.billing_estimates language plpgsql security definer set search_path = public as $$
declare actor uuid := public.billing_require_doc('estimate', p_id); e public.billing_estimates;
begin
  select * into e from public.billing_estimates where id = p_id for update;
  if not found then raise exception 'estimate not found' using errcode = 'P0002'; end if;
  if e.status not in ('draft', 'sent', 'accepted') then
    raise exception 'estimate % cannot be sent (status %)', e.number, e.status using errcode = '22023';
  end if;
  if e.total <= 0 then
    raise exception 'estimate % has no amount', e.number using errcode = '22023';
  end if;
  update public.billing_estimates set
         status = case when status = 'accepted' then 'accepted' else 'sent' end, sent_at = now(), updated_at = now()
   where id = p_id returning * into e;
  perform public.billing_log('estimate', e.id, 'sent', actor);
  return e;
end; $$;

drop function if exists public.billing_convert_estimate_to_invoice(uuid);
create or replace function public.billing_convert_estimate_to_invoice(
  p_id uuid, p_accepted_name text default null
)
returns public.billing_invoices language plpgsql security definer set search_path = public as $$
declare
  actor uuid := public.billing_require_doc('estimate', p_id);
  e public.billing_estimates;
  w public.billing_work_orders;
  i public.billing_invoices;
begin
  select * into e from public.billing_estimates where id = p_id for update;
  if not found then raise exception 'estimate not found' using errcode = 'P0002'; end if;
  if e.status in ('declined', 'void') then
    raise exception 'a % estimate cannot be invoiced', e.status using errcode = '22023';
  end if;
  if e.total <= 0 then
    raise exception 'estimate % has no amount', e.number using errcode = '22023';
  end if;
  if e.work_order_id is not null then
    select * into w from public.billing_work_orders where id = e.work_order_id;
    if w.invoice_id is not null then
      select * into i from public.billing_invoices where id = w.invoice_id;
      return i;
    end if;
  end if;
  if e.status <> 'accepted' and nullif(trim(p_accepted_name), '') is null then
    raise exception 'confirm that the customer agreed to estimate % first', e.number using errcode = '22023';
  end if;
  if e.status = 'draft' then
    update public.billing_estimates set status = 'sent', updated_at = now() where id = e.id;
  end if;
  if e.status <> 'accepted' then
    perform public.billing_apply_acceptance(e.id, p_accepted_name, '', 'staff', actor);
  end if;
  w := public.billing_work_order_from_estimate(e.id, actor);
  return public.billing_invoice_from_work_order_internal(w.id, actor);
end; $$;
revoke all on function public.billing_convert_estimate_to_invoice(uuid, text) from public, anon;
grant execute on function public.billing_convert_estimate_to_invoice(uuid, text) to authenticated;
