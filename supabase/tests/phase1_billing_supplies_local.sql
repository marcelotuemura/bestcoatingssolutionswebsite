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

  -- ── Invoice staff: no costs, no catalog edits, sell price only ────────
  perform test_helpers.as_staff(staff_a);
  set local role authenticated;
  select count(*) into n from public.billing_supplies;
  if n <> 0 then reset role; raise exception 'FAIL: staff reads supplies (costs)'; end if;
  select count(*) into n from public.billing_suppliers;
  if n <> 0 then reset role; raise exception 'FAIL: staff reads suppliers'; end if;
  perform test_helpers.expect_denied(
    $q$select public.billing_save_supply('{"description":"x","unit_cost":1}'::jsonb)$q$, 'staff saves supply');
  perform test_helpers.expect_denied(
    $q$select public.billing_save_supplier('{"name":"x"}'::jsonb)$q$, 'staff saves supplier');
  -- Global 30% markup: 10 → 13.00; item 50%: 4.99 → 7.49 (7.485 rounds up)
  select sell_price into num from public.billing_search_supplies('ceramic') where id = kit.id;
  if num <> 13.00 then reset role; raise exception 'FAIL: kit sell price %', num; end if;
  select sell_price into num from public.billing_search_supplies('TAPE') where id = tape.id;
  if num <> 7.49 then reset role; raise exception 'FAIL: tape sell price %', num; end if;

  cust := public.billing_save_customer('{"display_name":"Supply Test Owner"}'::jsonb);
  -- Staff tries to set the labor rate, the line rate, the tax and a supply price/markup.
  est := public.billing_save_estimate(jsonb_build_object(
    'customer_id', cust.id, 'title', 'Supplies', 'labor_rate', 200, 'tax_rate', 0,
    'surcharge_percent', 3,
    'items', jsonb_build_array(
      jsonb_build_object('kind', 'labor', 'description', 'Prep and apply', 'quantity', 1.5, 'unit_price', 500),
      jsonb_build_object('supply_id', kit.id, 'quantity', 3, 'unit_price', 1, 'markup_percent', 0))));
  perform test_helpers.expect_denied(format(
    $q$select public.billing_document_margin('estimate', '%s')$q$, est.id), 'staff margin');
  select count(*) into n from public.billing_line_costs;
  if n <> 0 then reset role; raise exception 'FAIL: staff reads line costs'; end if;
  reset role;
  -- 1.5 h × 130 = 195.00; 3 × 13.00 = 39.00; sub 234.00; surcharge 7.02;
  -- tax 7% of 241.02 = 16.8714 → 16.87; total 257.89
  if est.labor_rate <> 130 or est.tax_rate <> 7 then
    raise exception 'FAIL: staff changed rate % or tax %', est.labor_rate, est.tax_rate;
  end if;
  if est.labor_subtotal <> 195 or est.supplies_subtotal <> 39 or est.surcharge_amount <> 7.02
     or est.tax_amount <> 16.87 or est.total <> 257.89 then
    raise exception 'FAIL: staff estimate totals % % % % %', est.labor_subtotal,
      est.supplies_subtotal, est.surcharge_amount, est.tax_amount, est.total;
  end if;
  select li.id, li.unit_price, li.unit, c.unit_cost, c.markup_percent into r
    from public.billing_line_items li join public.billing_line_costs c on c.line_id = li.id
   where li.document_id = est.id;
  if r.unit_price <> 13 or r.unit <> 'kit' or r.unit_cost <> 10 or r.markup_percent <> 30 then
    raise exception 'FAIL: copied cost % % % %', r.unit_price, r.unit, r.unit_cost, r.markup_percent;
  end if;
  line_id := r.id;
  select unit, unit_price into r from public.billing_line_items
   where document_id = est.id and kind = 'labor';
  if r.unit <> 'hr' or r.unit_price <> 130 then raise exception 'FAIL: labor line % %', r.unit, r.unit_price; end if;
  raise notice 'PASS: billing_supplies_staff_sell_price_only';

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
  inv := public.billing_convert_estimate_to_invoice(est.id);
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

  raise notice 'PASS: all_billing_supplies_assertions';
end $$;
