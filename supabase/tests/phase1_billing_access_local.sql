-- Phase 1 billing — who sees and changes what (owner decisions 2026-12-19).
-- Invoice staff see only their own documents and customers; other customers
-- need a single-use approved request; owner/administrator see everything;
-- editor/reviewer/viewer have no billing access. Runs after
-- phase1_billing_local.sql (uses its test_helpers).

do $$
declare
  owner1 uuid := '88888888-8888-8888-8888-888888888801';
  admin1 uuid := '99999999-9999-9999-9999-999999999901';
  staff_a uuid := '99999999-9999-9999-9999-999999999902';
  staff_b uuid := '99999999-9999-9999-9999-999999999903';
  editor2 uuid := '99999999-9999-9999-9999-999999999904';
  reviewer2 uuid := '99999999-9999-9999-9999-999999999905';
  cust_a public.billing_customers;
  cust_b public.billing_customers;
  est_a public.billing_estimates;
  est_b public.billing_estimates;
  inv_a public.billing_invoices;
  inv_b public.billing_invoices;
  inv_x public.billing_invoices;
  conv public.billing_invoices;
  conv2 public.billing_invoices;
  pay public.billing_payments;
  req public.billing_access_requests;
  n integer;
  b boolean;
  token_hash text := encode(sha256('approve-link-token-for-test'::bytea), 'hex');
  token_hash2 text := encode(sha256('expired-link-token-for-test'::bytea), 'hex');
  -- 2 h at the staff member's own price of 139.10 = 278.20; tax starts at 0%
  items jsonb := jsonb_build_array(jsonb_build_object(
    'kind', 'labor', 'description', 'Gelcoat repair', 'quantity', 2, 'unit_price', 139.10, 'taxable', false));
begin
  insert into auth.users (id, email) values
    (admin1, 'acc-admin@example.test'), (staff_a, 'acc-staff-a@example.test'),
    (staff_b, 'acc-staff-b@example.test'), (editor2, 'acc-editor@example.test'),
    (reviewer2, 'acc-reviewer@example.test')
  on conflict (id) do nothing;
  insert into public.media_users (id, email, display_name, is_active) values
    (admin1, 'acc-admin@example.test', 'Admin', true),
    (staff_a, 'acc-staff-a@example.test', 'Staff A', true),
    (staff_b, 'acc-staff-b@example.test', 'Staff B', true),
    (editor2, 'acc-editor@example.test', 'Editor', true),
    (reviewer2, 'acc-reviewer@example.test', 'Reviewer', true)
  on conflict (id) do update set is_active = true, archived_at = null;
  insert into public.media_user_roles (user_id, role, assigned_by) values
    (admin1, 'administrator', owner1), (staff_a, 'invoice_staff', owner1),
    (staff_b, 'invoice_staff', owner1), (editor2, 'editor', owner1),
    (reviewer2, 'reviewer', owner1)
  on conflict (user_id, role) do update set revoked_at = null;

  -- ── Each staff member creates their own customer and documents ─────────
  perform test_helpers.as_staff(staff_a);
  set local role authenticated;
  cust_a := public.billing_save_customer(jsonb_build_object(
    'display_name', 'Alpha Marine Owner', 'email', 'alpha@example.test', 'phone', '954-555-0101',
    'city', 'Fort Lauderdale'));
  est_a := public.billing_save_estimate(jsonb_build_object(
    'customer_id', cust_a.id, 'title', 'A estimate', 'items', items, 'surcharge_percent', 0));
  est_a := public.billing_mark_estimate_sent(est_a.id);
  inv_a := public.billing_save_invoice(jsonb_build_object(
    'customer_id', cust_a.id, 'title', 'A direct invoice', 'items', items, 'surcharge_percent', 0,
    'payment_methods', jsonb_build_array('card', 'zelle'), 'deposit_requested', false));
  inv_a := public.billing_mark_invoice_sent(inv_a.id);
  reset role;
  if inv_a.estimate_id is not null or inv_a.tax_rate <> 0 or inv_a.total <> 278.20 then
    raise exception 'FAIL: direct invoice without estimate (% %)', inv_a.estimate_id, inv_a.total;
  end if;
  raise notice 'PASS: billing_access_direct_invoice';

  perform test_helpers.as_staff(staff_b);
  set local role authenticated;
  cust_b := public.billing_save_customer(jsonb_build_object(
    'display_name', 'Bravo Yacht Owner', 'email', 'bravo@example.test', 'phone', '305-555-0202',
    'city', 'Miami', 'address_line1', '1 Secret Dock'));
  est_b := public.billing_save_estimate(jsonb_build_object(
    'customer_id', cust_b.id, 'title', 'B estimate', 'items', items));
  est_b := public.billing_mark_estimate_sent(est_b.id);
  inv_b := public.billing_save_invoice(jsonb_build_object(
    'customer_id', cust_b.id, 'title', 'B invoice', 'items', items,
    'payment_methods', jsonb_build_array('card', 'zelle'), 'deposit_requested', false));
  inv_b := public.billing_mark_invoice_sent(inv_b.id);
  reset role;

  -- ── Staff A cannot read, change or convert Staff B's records ──────────
  perform test_helpers.as_staff(staff_a);
  set local role authenticated;
  select count(*) into n from public.billing_estimates where id = est_b.id;
  if n <> 0 then reset role; raise exception 'FAIL: staff A reads B estimate'; end if;
  select count(*) into n from public.billing_invoices where id = inv_b.id;
  if n <> 0 then reset role; raise exception 'FAIL: staff A reads B invoice'; end if;
  select count(*) into n from public.billing_line_items where document_id in (est_b.id, inv_b.id);
  if n <> 0 then reset role; raise exception 'FAIL: staff A reads B line items'; end if;
  select count(*) into n from public.billing_customers where id = cust_b.id;
  if n <> 0 then reset role; raise exception 'FAIL: staff A reads B customer'; end if;
  select count(*) into n from public.billing_activity where document_id in (est_b.id, inv_b.id);
  if n <> 0 then reset role; raise exception 'FAIL: staff A reads B activity'; end if;
  select count(*) into n from public.billing_invoices;
  if n <> 1 then reset role; raise exception 'FAIL: staff A invoice list has % rows', n; end if;
  perform test_helpers.expect_denied(format(
    $q$select public.billing_save_invoice('{"id":"%s","customer_id":"%s","title":"x"}'::jsonb)$q$,
    inv_b.id, cust_b.id), 'staff A updates B invoice');
  perform test_helpers.expect_denied(format(
    $q$select public.billing_save_estimate('{"id":"%s","customer_id":"%s","title":"x"}'::jsonb)$q$,
    est_b.id, cust_b.id), 'staff A updates B estimate');
  perform test_helpers.expect_denied(format(
    $q$select public.billing_convert_estimate_to_invoice('%s')$q$, est_b.id), 'staff A converts B estimate');
  perform test_helpers.expect_denied(format(
    $q$select public.billing_mark_invoice_sent('%s')$q$, inv_b.id), 'staff A sends B invoice');
  perform test_helpers.expect_denied(format(
    $q$select public.billing_record_payment('{"invoice_id":"%s","amount":10,"method":"cash"}'::jsonb)$q$,
    inv_b.id), 'staff A records payment on B invoice');
  perform test_helpers.expect_denied(format(
    $q$select public.billing_save_customer('{"id":"%s","display_name":"Hijack"}'::jsonb)$q$,
    cust_b.id), 'staff A edits B customer');
  perform test_helpers.expect_denied(format(
    $q$select public.billing_save_craft('{"customer_id":"%s","name":"Sneaky"}'::jsonb)$q$,
    cust_b.id), 'staff A adds craft to B customer');
  perform test_helpers.expect_denied(format(
    $q$select public.billing_save_invoice('{"customer_id":"%s","title":"x"}'::jsonb)$q$, cust_b.id),
    'staff A invoices B customer without approval');
  reset role;
  raise notice 'PASS: billing_access_staff_isolated';

  -- ── Staff: payments on own invoice only, cash/check/Zelle, no refunds ──
  perform test_helpers.as_staff(staff_a);
  set local role authenticated;
  pay := public.billing_record_payment(jsonb_build_object(
    'invoice_id', inv_a.id, 'amount', 50, 'method', 'check', 'reference', 'Check 1001'));
  if pay.recorded_by <> staff_a then reset role; raise exception 'FAIL: recorded_by not logged'; end if;
  perform test_helpers.expect_denied(format(
    $q$select public.billing_record_refund('{"payment_id":"%s","amount":10}'::jsonb)$q$, pay.id),
    'staff refund');
  perform test_helpers.expect_denied(format(
    $q$select public.billing_void_invoice('%s')$q$, inv_a.id), 'staff void invoice');
  perform test_helpers.expect_denied(
    $q$select public.billing_save_settings('{"default_tax_rate":0}'::jsonb)$q$, 'staff settings');
  reset role;
  raise notice 'PASS: billing_access_staff_payments_no_refunds';

  -- ── Owner and administrator see and edit everything ───────────────────
  foreach b in array array[true, false] loop
    perform test_helpers.as_staff(case when b then admin1 else owner1 end);
    set local role authenticated;
    select count(*) into n from public.billing_invoices where id in (inv_a.id, inv_b.id);
    if n <> 2 then reset role; raise exception 'FAIL: manager sees % of 2 invoices', n; end if;
    select count(*) into n from public.billing_customers where id in (cust_a.id, cust_b.id);
    if n <> 2 then reset role; raise exception 'FAIL: manager sees % of 2 customers', n; end if;
    perform public.billing_record_refund(jsonb_build_object('payment_id', pay.id, 'amount', 1));
    reset role;
  end loop;
  perform test_helpers.as_staff(admin1);
  set local role authenticated;
  inv_x := public.billing_save_invoice(jsonb_build_object(
    'customer_id', cust_b.id, 'title', 'Admin edit of B draft'));
  reset role;
  raise notice 'PASS: billing_access_managers_see_all';

  -- ── Editor and reviewer have no billing access ────────────────────────
  foreach b in array array[true, false] loop
    perform test_helpers.as_staff(case when b then editor2 else reviewer2 end);
    set local role authenticated;
    select count(*) into n from public.billing_invoices;
    if n <> 0 then reset role; raise exception 'FAIL: editor/reviewer reads invoices'; end if;
    select count(*) into n from public.billing_customers;
    if n <> 0 then reset role; raise exception 'FAIL: editor/reviewer reads customers'; end if;
    perform test_helpers.expect_denied(
      $q$select public.billing_save_customer('{"display_name":"Nope"}'::jsonb)$q$, 'editor/reviewer customer');
    perform test_helpers.expect_denied(
      $q$select * from public.billing_search_customers('alpha')$q$, 'editor/reviewer search');
    reset role;
  end loop;
  raise notice 'PASS: billing_access_other_roles_denied';

  -- ── Search: others show name + city only, match on name only ──────────
  perform test_helpers.as_staff(staff_a);
  set local role authenticated;
  select count(*) into n from public.billing_search_customers('bravo yacht')
   where id = cust_b.id and not accessible and email is null and phone is null and company_name is null
     and city = 'Miami';
  if n <> 1 then reset role; raise exception 'FAIL: limited search row for B customer'; end if;
  select count(*) into n from public.billing_search_customers('305-555-0202');
  if n <> 0 then reset role; raise exception 'FAIL: phone search reveals another customer'; end if;
  select count(*) into n from public.billing_search_customers('954-555-0101') where id = cust_a.id and accessible;
  if n <> 1 then reset role; raise exception 'FAIL: own customer by phone'; end if;
  reset role;
  raise notice 'PASS: billing_access_search_limited';

  -- ── Request → approve → one use → used up ─────────────────────────────
  perform test_helpers.as_staff(staff_a);
  set local role authenticated;
  req := public.billing_request_customer_access(cust_b.id, 'create_invoice', 'Bravo called, needs bottom paint', token_hash);
  if req.status <> 'pending' then reset role; raise exception 'FAIL: request status %', req.status; end if;
  perform test_helpers.expect_denied(format(
    $q$select public.billing_decide_access_request('%s', true)$q$, req.id), 'staff approves own request');
  perform test_helpers.expect_denied(format(
    $q$select public.billing_decide_access_request_by_token('%s', true)$q$, token_hash), 'staff uses email link');
  select count(*) into n from public.billing_customers where id = cust_b.id;
  if n <> 0 then reset role; raise exception 'FAIL: pending request reveals customer'; end if;
  reset role;

  -- Approver uses the email link once; the same link cannot be replayed.
  perform test_helpers.as_staff(admin1);
  set local role authenticated;
  req := public.billing_decide_access_request_by_token(token_hash, true);
  if req.status <> 'approved' or req.decided_via <> 'email' or req.decided_by <> admin1 then
    reset role; raise exception 'FAIL: email approval % % %', req.status, req.decided_via, req.decided_by;
  end if;
  perform test_helpers.expect_denied(format(
    $q$select public.billing_decide_access_request_by_token('%s', false)$q$, token_hash), 'email link replay');
  perform test_helpers.expect_denied(format(
    $q$select public.billing_decide_access_request('%s', false)$q$, req.id), 'decide twice');
  reset role;

  perform test_helpers.as_staff(staff_a);
  set local role authenticated;
  select count(*) into n from public.billing_customers where id = cust_b.id;
  if n <> 1 then reset role; raise exception 'FAIL: approved grant should show customer for autofill'; end if;
  -- Wrong operation does not use it
  perform test_helpers.expect_denied(format(
    $q$select public.billing_save_estimate('{"customer_id":"%s","title":"x"}'::jsonb)$q$, cust_b.id),
    'grant for invoice used for estimate');
  inv_x := public.billing_save_invoice(jsonb_build_object(
    'customer_id', cust_b.id, 'title', 'A invoice for B via approval', 'items', items));
  perform test_helpers.expect_denied(format(
    $q$select public.billing_save_invoice('{"customer_id":"%s","title":"second"}'::jsonb)$q$, cust_b.id),
    'grant reused for a second invoice');
  reset role;
  select * into req from public.billing_access_requests where id = req.id;
  if req.status <> 'used' or req.used_on_id <> inv_x.id then
    raise exception 'FAIL: grant not used up (% %)', req.status, req.used_on_id;
  end if;
  select count(*) into n from public.billing_activity
   where document_type = 'access_request' and document_id = req.id
     and action in ('requested', 'approved', 'used');
  if n <> 3 then raise exception 'FAIL: access request log has % of 3 entries', n; end if;
  raise notice 'PASS: billing_access_request_single_use';

  -- ── Expired approval and expired email link are refused ───────────────
  perform test_helpers.as_staff(staff_a);
  set local role authenticated;
  req := public.billing_request_customer_access(cust_b.id, 'create_estimate', '', token_hash2);
  reset role;
  update public.billing_access_requests set email_token_expires_at = now() - interval '1 minute'
   where id = req.id;
  perform test_helpers.as_staff(admin1);
  set local role authenticated;
  perform test_helpers.expect_denied(format(
    $q$select public.billing_decide_access_request_by_token('%s', true)$q$, token_hash2), 'expired email link');
  req := public.billing_decide_access_request(req.id, true);
  reset role;
  update public.billing_access_requests set expires_at = now() - interval '1 minute' where id = req.id;
  perform test_helpers.as_staff(staff_a);
  set local role authenticated;
  perform test_helpers.expect_denied(format(
    $q$select public.billing_save_estimate('{"customer_id":"%s","title":"late"}'::jsonb)$q$, cust_b.id),
    'expired approval');
  perform test_helpers.expect_denied(
    format($q$select public.billing_request_customer_access('%s', 'create_invoice', '', null)$q$, cust_a.id),
    'request for own customer');
  reset role;
  perform test_helpers.as_staff(admin1);
  set local role authenticated;
  perform test_helpers.expect_denied(
    format($q$select public.billing_request_customer_access('%s', 'create_invoice', '', null)$q$, cust_a.id),
    'manager request');
  reset role;
  raise notice 'PASS: billing_access_expiry';

  -- ── Denied request stays denied ───────────────────────────────────────
  perform test_helpers.as_staff(staff_b);
  set local role authenticated;
  req := public.billing_request_customer_access(cust_a.id, 'create_invoice', '', null);
  reset role;
  perform test_helpers.as_staff(owner1);
  set local role authenticated;
  req := public.billing_decide_access_request(req.id, false);
  reset role;
  perform test_helpers.as_staff(staff_b);
  set local role authenticated;
  perform test_helpers.expect_denied(format(
    $q$select public.billing_save_invoice('{"customer_id":"%s","title":"x"}'::jsonb)$q$, cust_a.id),
    'denied request');
  reset role;
  raise notice 'PASS: billing_access_denied_request';

  -- ── One-click conversion, deposit credited, once only ─────────────────
  perform test_helpers.as_staff(staff_a);
  set local role authenticated;
  perform public.billing_record_payment(jsonb_build_object(
    'estimate_id', est_a.id, 'amount', 80, 'method', 'zelle'));
  conv := public.billing_convert_estimate_to_invoice(est_a.id, 'Customer');
  conv2 := public.billing_convert_estimate_to_invoice(est_a.id);
  reset role;
  if conv.id <> conv2.id then raise exception 'FAIL: estimate converted twice'; end if;
  if conv.estimate_id <> est_a.id or conv.customer_id <> cust_a.id or conv.total <> 278.20
     or conv.amount_paid <> 80 or conv.balance_due <> 198.20 or conv.created_by <> staff_a then
    raise exception 'FAIL: conversion % % % % % %', conv.estimate_id, conv.customer_id, conv.total,
      conv.amount_paid, conv.balance_due, conv.created_by;
  end if;
  select count(*) into n from public.billing_line_items where document_type = 'invoice' and document_id = conv.id;
  if n <> 1 then raise exception 'FAIL: converted lines %', n; end if;
  select count(*) into n from public.billing_invoices where estimate_id = est_a.id;
  if n <> 1 then raise exception 'FAIL: % invoices for one estimate', n; end if;
  raise notice 'PASS: billing_access_convert_once';

  raise notice 'PASS: all_billing_access_assertions';
end $$;
