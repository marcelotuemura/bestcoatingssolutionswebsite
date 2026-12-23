-- Phase 1 billing — supplies catalog, hourly labor, totals order (2026-12-19).
-- Runs after phase1_billing_access_local.sql (reuses its users).

do $$
declare
  owner1 uuid := '88888888-8888-8888-8888-888888888801';
  admin1 uuid := '99999999-9999-9999-9999-999999999901';
  staff_a uuid := '99999999-9999-9999-9999-999999999902';
  sup public.billing_suppliers;
  kit public.billing_supplies;
  tape public.billing_supplies;
  staff_b uuid := '99999999-9999-9999-9999-999999999903';
  bad jsonb;
  cust public.billing_customers;
  est public.billing_estimates;
  inv public.billing_invoices;
  line_id uuid;
  r record;
  n integer;
  num numeric;
begin
  -- ── Owner manages the catalog ─────────────────────────────────────────
  perform test_helpers.as_staff(owner1);
  set local role authenticated;
  sup := public.billing_save_supplier('{"name":"West Marine"}'::jsonb);
  kit := public.billing_save_supply(jsonb_build_object(
    'sku', 'CER-KIT', 'description', 'Ceramic coating kit', 'supplier_id', sup.id,
    'unit_cost', 10, 'unit', 'kit'));
  tape := public.billing_save_supply(jsonb_build_object(
    'sku', 'TAPE-2', 'description', 'Masking tape 2in', 'supplier_id', sup.id,
    'unit_cost', 4.99, 'unit', 'roll', 'default_markup_percent', 50));
  reset role;

  -- ── Invoice staff: no catalog table, no catalog edits ─────────────────
  perform test_helpers.as_staff(staff_a);
  set local role authenticated;
  select count(*) into n from public.billing_supplies;
  if n <> 0 then reset role; raise exception 'FAIL: staff reads the supplies catalog'; end if;
  select count(*) into n from public.billing_suppliers;
  if n <> 0 then reset role; raise exception 'FAIL: staff reads suppliers'; end if;
  -- Staff may add (tested below) but never change what is there.
  perform test_helpers.expect_denied(format(
    $q$select public.billing_save_supply('{"id":"%s","unit_cost":1}'::jsonb)$q$, kit.id), 'staff changes supply');
  perform test_helpers.expect_denied(format(
    $q$select public.billing_save_supplier('{"id":"%s","name":"x"}'::jsonb)$q$, sup.id), 'staff changes supplier');
  -- Global 30% markup: 10 → 13.00; item 50%: 4.99 → 7.49 (7.485 rounds up)
  select sell_price into num from public.billing_search_supplies('ceramic') where id = kit.id;
  if num <> 13.00 then reset role; raise exception 'FAIL: kit sell price %', num; end if;
  select sell_price into num from public.billing_search_supplies('TAPE') where id = tape.id;
  if num <> 7.49 then reset role; raise exception 'FAIL: tape sell price %', num; end if;

  cust := public.billing_save_customer('{"display_name":"Supply Test Owner"}'::jsonb);
  -- Defaults: tax 0%, labor $130, markup from the catalog.
  est := public.billing_save_estimate(jsonb_build_object(
    'customer_id', cust.id, 'title', 'Supplies', 'surcharge_percent', 3,
    'items', jsonb_build_array(
      jsonb_build_object('kind', 'labor', 'description', 'Prep and apply', 'quantity', 1.5),
      jsonb_build_object('supply_id', kit.id, 'quantity', 3, 'unit_price', 1))));
  -- 1.5 h × 130 = 195.00; 3 × 13.00 = 39.00 (a typed supply price is ignored);
  -- sub 234.00; surcharge 7.02; tax 0; total 241.02
  if est.labor_rate <> 130 or est.tax_rate <> 0 or est.labor_subtotal <> 195
     or est.supplies_subtotal <> 39 or est.surcharge_amount <> 7.02
     or est.tax_amount <> 0 or est.total <> 241.02 then
    reset role; raise exception 'FAIL: staff default totals % % % % %', est.labor_subtotal,
      est.supplies_subtotal, est.surcharge_amount, est.tax_amount, est.total;
  end if;
  perform test_helpers.expect_denied(format(
    $q$select public.billing_document_margin('estimate', '%s')$q$, est.id), 'staff margin');
  -- Staff reads the cost and markup of a supply, and of lines on own documents.
  select * into r from public.billing_supply_cost(tape.id);
  if r.unit_cost <> 4.99 or r.markup_percent <> 50 then
    reset role; raise exception 'FAIL: supply cost % %', r.unit_cost, r.markup_percent;
  end if;
  select li.id, li.unit_price, li.unit, c.unit_cost, c.markup_percent into r
    from public.billing_line_items li join public.billing_line_costs c on c.line_id = li.id
   where li.document_id = est.id;
  reset role;
  if r.id is null or r.unit_price <> 13 or r.unit <> 'kit' or r.unit_cost <> 10 or r.markup_percent <> 30 then
    raise exception 'FAIL: copied cost % % % %', r.unit_price, r.unit, r.unit_cost, r.markup_percent;
  end if;
  line_id := r.id;
  -- Another staff member sees neither the document nor its costs, and cannot edit it.
  perform test_helpers.as_staff(staff_b);
  set local role authenticated;
  select count(*) into n from public.billing_line_costs;
  if n <> 0 then reset role; raise exception 'FAIL: staff reads costs of another member''s document'; end if;
  begin
    perform public.billing_save_estimate(jsonb_build_object('id', est.id, 'customer_id', cust.id, 'tax_rate', 9));
    n := 1;
  exception when others then n := 0;
  end;
  reset role;
  if n <> 0 then raise exception 'FAIL: staff edits another member''s document'; end if;

  -- Staff sets every rate on their own draft: tax 7%, labor 200, own line price, markup 0%.
  perform test_helpers.as_staff(staff_a);
  set local role authenticated;
  inv := public.billing_save_invoice(jsonb_build_object(
    'customer_id', cust.id, 'title', 'Staff rates', 'labor_rate', 200, 'tax_rate', 7,
    'surcharge_percent', 0,
    'items', jsonb_build_array(
      jsonb_build_object('kind', 'labor', 'description', 'At document rate', 'quantity', 1),
      jsonb_build_object('kind', 'labor', 'description', 'Own price', 'quantity', 2, 'unit_price', 90),
      jsonb_build_object('supply_id', kit.id, 'quantity', 2, 'markup_percent', 0))));
  -- 200 + 180 = 380; 2 × 10.00 = 20; sub 400; tax 28.00; total 428.00
  if inv.labor_rate <> 200 or inv.tax_rate <> 7 or inv.labor_subtotal <> 380
     or inv.supplies_subtotal <> 20 or inv.tax_amount <> 28 or inv.total <> 428 then
    reset role; raise exception 'FAIL: staff rates % % % % %', inv.labor_rate, inv.tax_rate,
      inv.labor_subtotal, inv.supplies_subtotal, inv.total;
  end if;
  inv := public.billing_save_invoice(jsonb_build_object('id', inv.id, 'customer_id', cust.id, 'tax_rate', 0));
  if inv.tax_amount <> 0 or inv.total <> 400 then reset role; raise exception 'FAIL: staff back to 0%% tax %', inv.total; end if;
  -- Markup is priced from the two decimals it is stored with: 10 at 33.335% → 33.34% → 13.33.
  inv := public.billing_save_invoice(jsonb_build_object('id', inv.id, 'customer_id', cust.id,
    'items', jsonb_build_array(jsonb_build_object('supply_id', kit.id, 'quantity', 100, 'markup_percent', 33.335))));
  select c.markup_percent into num from public.billing_line_costs c
    join public.billing_line_items li on li.id = c.line_id where li.document_id = inv.id;
  if num <> 33.34 or inv.total <> 1333 then reset role; raise exception 'FAIL: markup rounding % %', num, inv.total; end if;
  -- Out of range is refused; company-wide defaults stay owner/administrator only.
  begin
    perform public.billing_save_invoice(jsonb_build_object('id', inv.id, 'customer_id', cust.id, 'tax_rate', 31));
    n := 1;
  exception when check_violation then n := 0;
  end;
  if n <> 0 then reset role; raise exception 'FAIL: 31%% tax accepted'; end if;
  for bad in select * from (values
    ('{"labor_rate":"NaN"}'::jsonb), ('{"tax_rate":"NaN"}'),
    ('{"items":[{"kind":"labor","description":"x","quantity":"NaN"}]}'),
    ('{"items":[{"kind":"labor","description":"x","quantity":1,"unit_price":"NaN"}]}')) v(j)
  loop
    begin
      perform public.billing_save_invoice(jsonb_build_object('id', inv.id, 'customer_id', cust.id) || bad);
      n := 1;
    exception when check_violation then n := 0;
    end;
    if n <> 0 then reset role; raise exception 'FAIL: NaN accepted %', bad; end if;
  end loop;
  perform test_helpers.expect_denied(
    $q$select public.billing_save_settings('{"default_tax_rate":7}'::jsonb)$q$, 'staff default tax');
  inv := public.billing_save_invoice(jsonb_build_object('id', inv.id, 'customer_id', cust.id,
    'payment_methods', jsonb_build_array('card', 'zelle'), 'deposit_requested', false));
  inv := public.billing_mark_invoice_sent(inv.id);
  begin
    perform public.billing_save_invoice(jsonb_build_object('id', inv.id, 'customer_id', cust.id, 'tax_rate', 5));
    n := 1;
  exception when others then n := 0;
  end;
  reset role;
  if n <> 0 then raise exception 'FAIL: staff changed rates on a sent invoice'; end if;
  -- A signed-in user with no billing role gets no cost.
  perform test_helpers.as_staff('99999999-9999-9999-9999-999999999904');
  set local role authenticated;
  perform test_helpers.expect_denied(format(
    $q$select * from public.billing_supply_cost('%s')$q$, kit.id), 'editor supply cost');
  reset role;
  if has_function_privilege('anon', 'public.billing_supply_cost(uuid)', 'execute') then
    raise exception 'FAIL: anon can read supply cost';
  end if;
  raise notice 'PASS: billing_staff_rates_and_tax_default_zero';

  -- ── Cost copied at add time: a later catalog change does not move it ──
  perform test_helpers.as_staff(owner1);
  set local role authenticated;
  kit := public.billing_save_supply(jsonb_build_object('id', kit.id, 'unit_cost', 20));
  reset role;
  perform test_helpers.as_staff(staff_a);
  set local role authenticated;
  est := public.billing_save_estimate(jsonb_build_object(
    'id', est.id, 'customer_id', cust.id,
    'items', jsonb_build_array(
      jsonb_build_object('supply_id', kit.id, 'id', line_id, 'quantity', 4),
      jsonb_build_object('supply_id', kit.id, 'quantity', 1))));
  reset role;
  select count(*) into n from public.billing_line_items
   where document_id = est.id and supply_id = kit.id and unit_price = 13 and quantity = 4;
  if n <> 1 then raise exception 'FAIL: kept line lost its copied price'; end if;
  select count(*) into n from public.billing_line_items
   where document_id = est.id and supply_id = kit.id and unit_price = 26 and quantity = 1;
  if n <> 1 then raise exception 'FAIL: new line should use the new cost (26.00)'; end if;
  raise notice 'PASS: billing_supplies_cost_copied_on_add';

  -- ── Owner: per-line markup, labor rate per document and per line ──────
  perform test_helpers.as_staff(admin1);
  set local role authenticated;
  est := public.billing_save_estimate(jsonb_build_object(
    'customer_id', cust.id, 'title', 'Manager', 'labor_rate', 140, 'surcharge_percent', 0,
    'items', jsonb_build_array(
      jsonb_build_object('kind', 'labor', 'description', 'Default rate', 'quantity', 2),
      jsonb_build_object('kind', 'labor', 'description', 'Own rate', 'quantity', 1, 'unit_price', 150),
      jsonb_build_object('supply_id', tape.id, 'quantity', 2, 'markup_percent', 100))));
  select * into r from public.billing_document_margin('estimate', est.id);
  reset role;
  -- 2 × 140 + 150 = 430 labor; tape 4.99 × 2 = 9.98 → 2 × 9.98 = 19.96
  if est.labor_rate <> 140 or est.labor_subtotal <> 430 or est.supplies_subtotal <> 19.96 then
    raise exception 'FAIL: manager rates % % %', est.labor_rate, est.labor_subtotal, est.supplies_subtotal;
  end if;
  if r.supplies_cost <> 9.98 or r.supplies_sell <> 19.96 or r.margin <> 9.98 or r.labor_total <> 430 then
    raise exception 'FAIL: margin % % % %', r.supplies_cost, r.supplies_sell, r.margin, r.labor_total;
  end if;

  -- Conversion keeps the rate and the copied costs.
  perform test_helpers.as_staff(admin1);
  set local role authenticated;
  inv := public.billing_convert_estimate_to_invoice(est.id, 'Supply Test Owner');
  reset role;
  select count(*) into n from public.billing_line_costs c
    join public.billing_line_items li on li.id = c.line_id
   where li.document_type = 'invoice' and li.document_id = inv.id and c.unit_cost = 4.99 and c.markup_percent = 100;
  if inv.labor_rate <> 140 or n <> 1 or inv.total <> est.total then
    raise exception 'FAIL: conversion rate % costs % total % vs %', inv.labor_rate, n, inv.total, est.total;
  end if;
  raise notice 'PASS: billing_supplies_manager_markup_rate_margin';

  -- ── Totals order and rounding to the cent ─────────────────────────────
  -- $1,000 subtotal: surcharge 3% = 30.00, tax 7% of 1,030 = 72.10, total 1,102.10
  perform test_helpers.as_staff(owner1);
  set local role authenticated;
  est := public.billing_save_estimate(jsonb_build_object(
    'customer_id', cust.id, 'title', 'Math', 'surcharge_percent', 3, 'tax_rate', 7,
    'items', jsonb_build_array(jsonb_build_object('kind', 'other', 'description', 'Job', 'unit_price', 1000))));
  if est.subtotal <> 1000 or est.surcharge_amount <> 30.00 or est.taxable_subtotal <> 1030
     or est.tax_amount <> 72.10 or est.total <> 1102.10 then
    reset role;
    raise exception 'FAIL: 1000 → % % % %', est.surcharge_amount, est.taxable_subtotal, est.tax_amount, est.total;
  end if;
  -- Tax editable per document by owner/administrator, including 0.
  est := public.billing_save_estimate(jsonb_build_object('id', est.id, 'customer_id', cust.id, 'tax_rate', 0));
  if est.tax_amount <> 0 or est.total <> 1030 then reset role; raise exception 'FAIL: 0%% tax %', est.total; end if;
  -- Setting switch: tax on the subtotal alone.
  perform public.billing_save_settings('{"tax_on_surcharge": false}'::jsonb);
  est := public.billing_save_estimate(jsonb_build_object('id', est.id, 'customer_id', cust.id, 'tax_rate', 7));
  if est.tax_amount <> 70.00 or est.total <> 1100.00 then
    reset role; raise exception 'FAIL: tax_on_surcharge=false % %', est.tax_amount, est.total;
  end if;
  perform public.billing_save_settings('{"tax_on_surcharge": true}'::jsonb);
  -- Half cents: 0.35 h × 130 = 45.50; surcharge 1.365 → 1.37; tax 7% of 46.87 = 3.2809 → 3.28
  est := public.billing_save_estimate(jsonb_build_object(
    'id', est.id, 'customer_id', cust.id,
    'items', jsonb_build_array(jsonb_build_object('kind', 'labor', 'description', 'Touch-up', 'quantity', 0.35, 'unit_price', 130))));
  reset role;
  if est.subtotal <> 45.50 or est.surcharge_amount <> 1.37 or est.tax_amount <> 3.28 or est.total <> 50.15 then
    raise exception 'FAIL: half-cent rounding % % % %', est.subtotal, est.surcharge_amount, est.tax_amount, est.total;
  end if;
  raise notice 'PASS: billing_totals_order_and_rounding';

  -- Advisor hardening (20261219150000): helpers pin search_path, anon cannot call
  -- billing_sell_price, every billing foreign key is indexed, policies wrap auth.uid().
  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('billing_payment_net_applied', 'billing_default_surcharge', 'billing_sell_price')
      and not coalesce(p.proconfig::text[] && array['search_path=public'], false)
  ) then
    raise exception 'FAIL: billing helper without pinned search_path';
  end if;
  if has_function_privilege('anon', 'public.billing_sell_price(numeric, numeric)', 'EXECUTE') then
    raise exception 'FAIL: anon can execute billing_sell_price';
  end if;
  if exists (
    select 1 from pg_constraint c
    where c.contype = 'f' and c.conrelid::regclass::text like 'billing_%'
      and not exists (
        select 1 from pg_index i
        where i.indrelid = c.conrelid
          and (i.indkey::int2[])[0:array_length(c.conkey, 1) - 1] = c.conkey)
  ) then
    raise exception 'FAIL: unindexed billing foreign key';
  end if;
  if exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename like 'billing_%'
      and qual ~ 'auth\.uid\(\)' and qual !~* 'select auth\.uid\(\)'
  ) then
    raise exception 'FAIL: billing policy calls auth.uid() per row';
  end if;
  raise notice 'PASS: billing_advisor_hardening';

  -- ── Boxes, per-unit charging, staff additions, copies, conversion ─────
  perform test_helpers.as_staff(staff_a);
  set local role authenticated;
  sup := public.billing_save_supplier('{"name":"Staff Supplier"}'::jsonb);
  if not exists (select 1 from public.billing_list_suppliers() l where l.id = sup.id) then
    reset role; raise exception 'FAIL: new supplier not listed';
  end if;
  begin
    perform public.billing_save_supply('{"description":"Gloves","unit":"box","unit_cost":80}'::jsonb);
    raise exception 'FAIL: box saved without units';
  exception when invalid_parameter_value then null; end;
  kit := public.billing_save_supply(jsonb_build_object(
    'sku', 'GLV-50', 'description', 'Nitrile gloves', 'supplier_id', sup.id,
    'unit', 'box', 'units_per_box', 50, 'unit_cost', 80));
  begin
    perform public.billing_save_supply('{"sku":"glv-50","description":"Dup","unit_cost":1}'::jsonb);
    raise exception 'FAIL: duplicate product code';
  exception when invalid_parameter_value then null; end;
  -- By the box: 2 × 104.00. Per unit: 80 / 50 × 1.3 = 2.08; 10 × 2.08.
  est := public.billing_save_estimate(jsonb_build_object(
    'customer_id', cust.id, 'surcharge_percent', 0, 'items', jsonb_build_array(
      jsonb_build_object('supply_id', kit.id, 'quantity', 2),
      jsonb_build_object('supply_id', kit.id, 'quantity', 10, 'per_unit', true))));
  if est.total <> 228.80 then reset role; raise exception 'FAIL: box totals %', est.total; end if;
  if (select string_agg(unit, ',' order by position) from public.billing_line_items
       where document_type = 'estimate' and document_id = est.id) <> 'box,ea' then
    reset role; raise exception 'FAIL: box units';
  end if;
  begin
    perform public.billing_save_estimate(jsonb_build_object('customer_id', cust.id, 'items', jsonb_build_array(
      jsonb_build_object('supply_id', tape.id, 'per_unit', true))));
    raise exception 'FAIL: per unit without a box size';
  exception when invalid_parameter_value then null; end;
  -- A saved line keeps how it is charged.
  select id into line_id from public.billing_line_items
   where document_type = 'estimate' and document_id = est.id and position = 1;
  -- Not accepted: conversion needs a name; nothing changes without one.
  begin
    perform public.billing_convert_estimate_to_invoice(est.id);
    raise exception 'FAIL: unaccepted estimate converted';
  exception when invalid_parameter_value then null; end;
  if (select status from public.billing_estimates where id = est.id) <> 'draft' then
    reset role; raise exception 'FAIL: refused conversion changed the estimate';
  end if;
  inv := public.billing_convert_estimate_to_invoice(est.id, 'Pat Owner');
  est := public.billing_mark_estimate_sent(est.id);
  if est.status <> 'accepted' or est.sent_at is null or est.accepted_name <> 'Pat Owner' then
    reset role; raise exception 'FAIL: sending an accepted estimate % %', est.status, est.accepted_name;
  end if;
  reset role;
  select count(*) into n from public.billing_line_costs c join public.billing_line_items li on li.id = c.line_id
   where li.document_type = 'invoice' and li.document_id = inv.id and c.per_unit and c.units_per_box = 50;
  if n <> 1 or inv.total <> 228.80 then raise exception 'FAIL: per-unit line not carried to the invoice'; end if;
  perform test_helpers.as_staff(owner1);
  set local role authenticated;
  select * into r from public.billing_document_margin('invoice', inv.id);
  -- Cost 2 × 80 + 10 × 80 / 50 = 176
  if r.supplies_cost <> 176 or r.margin <> 52.80 then
    reset role; raise exception 'FAIL: box margin % %', r.supplies_cost, r.margin;
  end if;
  -- Off the list: only a line copied from a visible document may still use it.
  perform public.billing_save_supply(jsonb_build_object('id', kit.id, 'active', false));
  reset role;
  perform test_helpers.as_staff(staff_a);
  set local role authenticated;
  est := public.billing_save_estimate(jsonb_build_object('customer_id', cust.id, 'surcharge_percent', 0,
    'items', jsonb_build_array(jsonb_build_object('supply_id', kit.id, 'copied_from', line_id,
      'quantity', 1, 'per_unit', true, 'markup_percent', 30))));
  if est.total <> 2.08 then reset role; raise exception 'FAIL: copied off-list line %', est.total; end if;
  reset role;
  perform test_helpers.as_staff(staff_b);
  set local role authenticated;
  begin
    cust := public.billing_save_customer('{"display_name":"Staff B Copy"}'::jsonb);
    perform public.billing_save_estimate(jsonb_build_object('customer_id', cust.id,
      'items', jsonb_build_array(jsonb_build_object('supply_id', kit.id, 'copied_from', line_id))));
    raise exception 'FAIL: staff B copied a line of staff A';
  exception when no_data_found then null; end;
  reset role;
  raise notice 'PASS: billing_boxes_copies_conversion';

  raise notice 'PASS: all_billing_supplies_assertions';
end $$;
