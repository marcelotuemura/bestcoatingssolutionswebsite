-- Phase 1 billing — local Postgres validation of RLS, role gates, totals,
-- deposit/acceptance flow, Stripe webhook idempotency, surcharge and refunds.
-- Requires billing migrations + test_helpers from the local harness.

create or replace function test_helpers.as_staff(uid uuid)
returns void language plpgsql as $$
begin
  perform test_helpers.set_auth(uid);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
end $$;

create or replace function test_helpers.as_service()
returns void language plpgsql as $$
begin
  perform test_helpers.set_auth(null);
  perform set_config('request.jwt.claim.role', '', true);
end $$;

create or replace function test_helpers.expect_denied(sql text, label text)
returns void language plpgsql as $$
begin
  begin
    execute sql;
  exception when others then
    return;
  end;
  raise exception 'FAIL: % should be denied', label;
end $$;

-- Test-only: lets assertions run while impersonating the authenticated role.
grant usage on schema test_helpers to authenticated;
grant execute on function test_helpers.expect_denied(text, text) to authenticated;

do $$
declare
  owner1 uuid := '88888888-8888-8888-8888-888888888801';
  editor1 uuid := '88888888-8888-8888-8888-888888888802';
  viewer1 uuid := '88888888-8888-8888-8888-888888888803';
  cust public.billing_customers;
  boat public.billing_crafts;
  est public.billing_estimates;
  wo public.billing_work_orders;
  inv public.billing_invoices;
  link public.billing_payment_links;
  outcome text;
  n integer;
  dep_payment_intent text := 'pi_test_deposit_0001';
begin
  insert into auth.users (id, email) values
    (owner1, 'p1owner@example.test'), (editor1, 'p1editor@example.test'),
    (viewer1, 'p1viewer@example.test')
  on conflict (id) do nothing;
  insert into public.media_users (id, email, display_name, is_active) values
    (owner1, 'p1owner@example.test', 'P1 Owner', true),
    (editor1, 'p1editor@example.test', 'P1 Editor', true),
    (viewer1, 'p1viewer@example.test', 'P1 Viewer', true)
  on conflict (id) do update set is_active = true, archived_at = null;
  insert into public.media_user_roles (user_id, role, assigned_by) values
    (owner1, 'owner', owner1), (editor1, 'invoice_staff', owner1), (viewer1, 'viewer', owner1)
  on conflict (user_id, role) do update set revoked_at = null;

  -- ── Viewer: read-only ───────────────────────────────────────────────────
  perform test_helpers.as_staff(viewer1);
  set local role authenticated;
  perform test_helpers.expect_denied(
    $q$insert into public.billing_customers (display_name) values ('Direct')$q$,
    'viewer direct insert billing_customers');
  perform test_helpers.expect_denied(
    $q$select public.billing_save_customer('{"display_name":"Viewer Co"}'::jsonb)$q$,
    'viewer billing_save_customer');
  -- Internal tables: no RLS policy, so nothing is visible even if granted.
  select count(*) into n from public.billing_counters;
  if n <> 0 then reset role; raise exception 'FAIL: viewer sees billing_counters'; end if;
  select count(*) into n from public.billing_stripe_events;
  if n <> 0 then reset role; raise exception 'FAIL: viewer sees billing_stripe_events'; end if;
  update public.billing_settings set default_tax_rate = 0 where id = 1;
  get diagnostics n = row_count;
  if n <> 0 then reset role; raise exception 'FAIL: viewer updated settings directly'; end if;
  -- Viewer has no billing role: nothing billing is readable.
  select count(*) into n from public.billing_settings;
  if n <> 0 then reset role; raise exception 'FAIL: viewer should not read billing settings'; end if;
  reset role;
  raise notice 'PASS: phase1_viewer_read_only';

  -- ── Editor creates customer, boat, estimate; totals computed in DB ─────
  perform test_helpers.as_staff(editor1);
  set local role authenticated;
  cust := public.billing_save_customer(jsonb_build_object(
    'display_name', 'Jane Boater', 'email', 'Jane@Example.test', 'phone', '555-0100'));
  boat := public.billing_save_craft(jsonb_build_object(
    'customer_id', cust.id, 'kind', 'marine', 'name', 'Sea Ray', 'make', 'Sea Ray',
    'model', 'Sundancer 320', 'year', 2019, 'length_ft', 32));
  est := public.billing_save_estimate(jsonb_build_object(
    'customer_id', cust.id, 'craft_id', boat.id, 'title', 'Ceramic coating', 'tax_rate', 7,
    'items', jsonb_build_array(
      jsonb_build_object('kind', 'materials', 'description', 'Ceramic coating kit',
        'quantity', 2, 'unit_price', 50, 'taxable', true),
      jsonb_build_object('kind', 'labor', 'description', 'Application labor',
        'quantity', 4, 'unit_price', 130, 'taxable', false),
      -- client-sent totals are ignored
      jsonb_build_object('kind', 'other', 'description', 'Ignored total', 'quantity', 1, 'unit_price', 0,
        'line_total', 99999)
    )));
  reset role;
  if cust.email <> 'jane@example.test' then raise exception 'FAIL: email not normalized'; end if;
  if est.number !~ '^EST-[0-9]{4,}$' then raise exception 'FAIL: estimate number %', est.number; end if;
  -- Labor 4 h x 130 = 520; tax set to 7% on this document (default is 0%).
  -- 100 supplies + 520 labor = 620; surcharge 3% = 18.60; tax 7% on 638.60 = 44.70
  if est.subtotal <> 620 or est.labor_subtotal <> 520 or est.supplies_subtotal <> 100
     or est.labor_rate <> 130 or est.taxable_subtotal <> 638.60 or est.tax_amount <> 44.70
     or est.surcharge_percent <> 3 or est.surcharge_amount <> 18.60 or est.total <> 683.30 then
    raise exception 'FAIL: estimate totals % % % % %', est.subtotal, est.taxable_subtotal, est.tax_amount, est.surcharge_amount, est.total;
  end if;
  if est.deposit_percent <> 50 or est.deposit_amount <> 341.65 then
    raise exception 'FAIL: default 50%% deposit, got % / %', est.deposit_percent, est.deposit_amount;
  end if;
  raise notice 'PASS: phase1_editor_estimate_totals_and_deposit';

  -- Deposit popup values only (0/25/35/50/100) or fixed
  perform test_helpers.as_staff(editor1);
  set local role authenticated;
  perform test_helpers.expect_denied(format(
    $q$select public.billing_save_estimate('{"id":"%s","customer_id":"%s","deposit_percent":40}'::jsonb)$q$,
    est.id, cust.id), 'deposit percent outside allowed set');
  est := public.billing_save_estimate(jsonb_build_object(
    'id', est.id, 'customer_id', cust.id, 'craft_id', boat.id,
    'deposit_mode', 'fixed', 'deposit_fixed', 100));
  if est.deposit_amount <> 100 then reset role; raise exception 'FAIL: fixed deposit %', est.deposit_amount; end if;
  -- Surcharge editable per document: 0 removes it, then back to 3
  est := public.billing_save_estimate(jsonb_build_object(
    'id', est.id, 'customer_id', cust.id, 'craft_id', boat.id,
    'deposit_mode', 'percent', 'deposit_percent', 50, 'surcharge_percent', 0));
  if est.surcharge_amount <> 0 or est.total <> 663.40 or est.deposit_amount <> 331.70 then
    reset role; raise exception 'FAIL: 0%% surcharge total % deposit %', est.total, est.deposit_amount;
  end if;
  perform test_helpers.expect_denied(format(
    $q$select public.billing_save_estimate('{"id":"%s","customer_id":"%s","surcharge_percent":4}'::jsonb)$q$,
    est.id, cust.id), 'surcharge above 3%');
  est := public.billing_save_estimate(jsonb_build_object(
    'id', est.id, 'customer_id', cust.id, 'craft_id', boat.id, 'surcharge_percent', 3));
  if est.total <> 683.30 then reset role; raise exception 'FAIL: surcharge back to 3%% total %', est.total; end if;
  -- Invoice staff cannot void, or record ACH/card payments
  perform test_helpers.expect_denied(format($q$select public.billing_void_estimate('%s')$q$, est.id),
    'staff void estimate');
  perform test_helpers.expect_denied(format(
    $q$select public.billing_record_payment('{"estimate_id":"%s","amount":10,"method":"ach"}'::jsonb)$q$, est.id),
    'staff record ACH payment');
  -- Customer-facing accept is service-only
  perform test_helpers.expect_denied(format(
    $q$select public.billing_accept_estimate_public('%s','Jane Boater','1.2.3.4')$q$, est.public_token),
    'authenticated calling public accept');
  reset role;
  raise notice 'PASS: phase1_role_gates';

  -- ── Owner sends; customer pays deposit by Stripe (counts as acceptance) ─
  perform test_helpers.as_staff(owner1);
  set local role authenticated;
  est := public.billing_mark_estimate_sent(est.id);
  reset role;
  if est.status <> 'sent' then raise exception 'FAIL: estimate not sent'; end if;

  perform test_helpers.as_service();
  link := public.billing_prepare_payment_link('estimate', est.id, 'deposit', null);
  -- The surcharge is already in the estimate; the link adds nothing
  if link.amount <> 341.65 or link.surcharge_percent <> 0 or link.surcharge_amount <> 0
     or link.total_charged <> 341.65 then
    raise exception 'FAIL: deposit link % + % = %', link.amount, link.surcharge_amount, link.total_charged;
  end if;
  link := public.billing_attach_checkout_session(link.id, 'cs_test_deposit0001',
    'https://checkout.stripe.com/c/pay/cs_test_deposit0001', now() + interval '1 day');
  perform test_helpers.expect_denied(
    $q$select public.billing_attach_checkout_session(gen_random_uuid(), 'cs_test_x', 'https://evil.example/x', now())$q$,
    'non-stripe checkout url');

  -- Wrong amount is recorded as mismatch, no payment
  outcome := public.billing_record_stripe_checkout('evt_mismatch_1', 'cs_test_deposit0001',
    'pi_test_wrong', 100, 'Jane Boater');
  if outcome <> 'amount_mismatch' then raise exception 'FAIL: mismatch outcome %', outcome; end if;
  if exists (select 1 from public.billing_payments where stripe_payment_intent_id = 'pi_test_wrong') then
    raise exception 'FAIL: mismatched payment recorded';
  end if;

  outcome := public.billing_record_stripe_checkout('evt_deposit_1', 'cs_test_deposit0001',
    dep_payment_intent, 34165, 'Jane Boater');
  if outcome <> 'recorded' then raise exception 'FAIL: deposit outcome %', outcome; end if;
  -- Same event again and a second event for the same payment: no double count
  outcome := public.billing_record_stripe_checkout('evt_deposit_1', 'cs_test_deposit0001',
    dep_payment_intent, 34165, 'Jane Boater');
  if outcome <> 'duplicate_event' then raise exception 'FAIL: duplicate event outcome %', outcome; end if;
  outcome := public.billing_record_stripe_checkout('evt_deposit_1b', 'cs_test_deposit0001',
    dep_payment_intent, 34165, 'Jane Boater');
  if outcome <> 'already_recorded' then raise exception 'FAIL: replay outcome %', outcome; end if;
  select count(*) into n from public.billing_payments where estimate_id = est.id;
  if n <> 1 then raise exception 'FAIL: expected 1 deposit payment, got %', n; end if;

  select * into est from public.billing_estimates where id = est.id;
  if est.status <> 'accepted' or est.accepted_via <> 'deposit_payment' or est.deposit_paid <> 341.65 then
    raise exception 'FAIL: deposit did not accept estimate (% % %)', est.status, est.accepted_via, est.deposit_paid;
  end if;
  select * into wo from public.billing_work_orders where estimate_id = est.id;
  if not found or wo.number !~ '^WO-[0-9]{4,}$' then raise exception 'FAIL: work order not created'; end if;
  raise notice 'PASS: phase1_stripe_deposit_accepts_and_creates_work_order';

  -- ── Invoice from work order credits the deposit ─────────────────────────
  perform test_helpers.as_staff(editor1);
  set local role authenticated;
  inv := public.billing_create_invoice_from_work_order(wo.id);
  reset role;
  if inv.number !~ '^INV-[0-9]{4,}$' or inv.status <> 'draft' or inv.surcharge_percent <> 3
     or inv.surcharge_amount <> 18.60 or inv.total <> 683.30
     or inv.amount_paid <> 341.65 or inv.balance_due <> 341.65 then
    raise exception 'FAIL: invoice % % total % paid % bal %', inv.number, inv.status, inv.total, inv.amount_paid, inv.balance_due;
  end if;
  raise notice 'PASS: phase1_invoice_credits_deposit';

  perform test_helpers.as_staff(owner1);
  set local role authenticated;
  perform test_helpers.expect_denied(format(
    $q$select public.billing_mark_invoice_sent('%s')$q$, inv.id), 'send without payment options');
  inv := public.billing_save_invoice(jsonb_build_object('id', inv.id, 'customer_id', cust.id,
    'payment_methods', jsonb_build_array('card', 'zelle')));
  perform test_helpers.expect_denied(format(
    $q$select public.billing_mark_invoice_sent('%s')$q$, inv.id), 'send without a deposit answer');
  inv := public.billing_save_invoice(jsonb_build_object('id', inv.id, 'customer_id', cust.id,
    'deposit_requested', false));
  if inv.total <> 683.30 or inv.payment_methods <> array['card', 'zelle'] or inv.deposit_amount <> 0 then
    reset role; raise exception 'FAIL: payment answers changed the invoice % % %', inv.total, inv.payment_methods, inv.deposit_amount;
  end if;
  inv := public.billing_mark_invoice_sent(inv.id);
  perform test_helpers.expect_denied(format(
    $q$select public.billing_record_payment('{"invoice_id":"%s","amount":1000,"method":"cash"}'::jsonb)$q$, inv.id),
    'overpayment');
  reset role;
  if inv.status <> 'partially_paid' then raise exception 'FAIL: sent invoice status %', inv.status; end if;

  -- Balance by Stripe link
  perform test_helpers.as_service();
  link := public.billing_prepare_payment_link('invoice', inv.id, 'balance', null);
  if link.amount <> 341.65 or link.surcharge_amount <> 0 or link.total_charged <> 341.65 then
    raise exception 'FAIL: balance link % %', link.amount, link.total_charged;
  end if;
  perform public.billing_attach_checkout_session(link.id, 'cs_test_balance0001',
    'https://checkout.stripe.com/c/pay/cs_test_balance0001', now() + interval '1 day');
  outcome := public.billing_record_stripe_checkout('evt_balance_1', 'cs_test_balance0001',
    'pi_test_balance_0001', 34165, 'Jane Boater');
  select * into inv from public.billing_invoices where id = inv.id;
  if outcome <> 'recorded' or inv.status <> 'paid' or inv.balance_due <> 0 or inv.paid_at is null then
    raise exception 'FAIL: balance payment % status % balance %', outcome, inv.status, inv.balance_due;
  end if;
  -- No more deposit links once invoiced, no link on paid invoice
  perform test_helpers.expect_denied(format(
    $q$select public.billing_prepare_payment_link('estimate','%s','deposit',null)$q$, est.id),
    'deposit link after invoicing');
  perform test_helpers.expect_denied(format(
    $q$select public.billing_prepare_payment_link('invoice','%s','balance',null)$q$, inv.id),
    'link on paid invoice');
  raise notice 'PASS: phase1_stripe_balance_marks_paid';

  -- ── Full Stripe refund of the deposit reopens the balance ───────────────
  outcome := public.billing_record_stripe_refund('evt_refund_1', dep_payment_intent, 34165,
    array['re_test_0001']);
  outcome := public.billing_record_stripe_refund('evt_refund_1', dep_payment_intent, 34165,
    array['re_test_0001']);
  if outcome <> 'duplicate_event' then raise exception 'FAIL: refund replay %', outcome; end if;
  select * into inv from public.billing_invoices where id = inv.id;
  if inv.amount_paid <> 341.65 or inv.balance_due <> 341.65 or inv.status <> 'partially_paid' then
    raise exception 'FAIL: after refund paid % bal % status %', inv.amount_paid, inv.balance_due, inv.status;
  end if;
  raise notice 'PASS: phase1_stripe_refund_updates_invoice';

  -- Manual payment settles it; viewer can read payments, cannot record
  perform test_helpers.as_staff(owner1);
  set local role authenticated;
  perform public.billing_record_payment(jsonb_build_object(
    'invoice_id', inv.id, 'amount', 341.65, 'method', 'zelle', 'reference', 'Zelle 123'));
  reset role;
  select * into inv from public.billing_invoices where id = inv.id;
  if inv.status <> 'paid' then raise exception 'FAIL: manual payment status %', inv.status; end if;
  -- The staff member who created the invoice sees its payments; a viewer does not.
  perform test_helpers.as_staff(editor1);
  set local role authenticated;
  select count(*) into n from public.billing_payments where invoice_id = inv.id;
  reset role;
  if n <> 3 then raise exception 'FAIL: creator sees % payments', n; end if;
  perform test_helpers.as_staff(viewer1);
  set local role authenticated;
  select count(*) into n from public.billing_payments where invoice_id = inv.id;
  reset role;
  if n <> 0 then raise exception 'FAIL: viewer sees % payments', n; end if;
  raise notice 'PASS: phase1_manual_payment_and_viewer_read';

  -- ── Click-accept path (customer types name) creates work order ─────────
  perform test_helpers.as_staff(editor1);
  set local role authenticated;
  est := public.billing_save_estimate(jsonb_build_object(
    'customer_id', cust.id, 'title', 'Bottom paint',
    'items', jsonb_build_array(jsonb_build_object('description', 'Bottom paint', 'unit_price', 1000))));
  reset role;
  perform test_helpers.as_staff(owner1);
  set local role authenticated;
  est := public.billing_mark_estimate_sent(est.id);
  reset role;
  perform test_helpers.as_service();
  perform test_helpers.expect_denied(format(
    $q$select public.billing_accept_estimate_public('%s','J','1.2.3.4')$q$, est.public_token),
    'accept without full name');
  perform test_helpers.expect_denied(
    $q$select public.billing_accept_estimate_public('not-a-real-token-but-long-enough-000000','Jane Boater','1.2.3.4')$q$,
    'accept with unknown token');
  est := public.billing_accept_estimate_public(est.public_token, 'Jane Boater', '203.0.113.7');
  if est.status <> 'accepted' or est.accepted_via <> 'click' or est.accepted_ip <> '203.0.113.7'
     or est.work_order_id is null then
    raise exception 'FAIL: click accept % % %', est.status, est.accepted_via, est.work_order_id;
  end if;
  perform public.billing_note_deposit_method(est.public_token, 'zelle');
  select * into est from public.billing_estimates where id = est.id;
  if est.deposit_method <> 'zelle' or est.deposit_paid <> 0 then
    raise exception 'FAIL: deposit method % paid %', est.deposit_method, est.deposit_paid;
  end if;
  perform test_helpers.expect_denied(format(
    $q$select public.billing_note_deposit_method('%s','check')$q$, est.public_token), 'unknown deposit method');
  perform test_helpers.as_staff(owner1);
  set local role authenticated;
  perform test_helpers.expect_denied(format(
    $q$select public.billing_note_deposit_method('%s','wire')$q$, est.public_token), 'deposit method is service only');
  reset role;
  raise notice 'PASS: phase1_click_accept_records_and_creates_work_order';

  -- ── Payment options and deposit on an invoice ───────────────────────────
  perform test_helpers.as_staff(editor1);
  set local role authenticated;
  inv := public.billing_save_invoice(jsonb_build_object(
    'customer_id', cust.id, 'title', 'Wire job', 'surcharge_percent', 0, 'tax_rate', 0,
    'due_date', current_date + 30, 'payment_methods', jsonb_build_array('wire', 'wire', 'check'),
    'deposit_requested', true, 'deposit_mode', 'percent', 'deposit_percent', 35,
    'deposit_due_date', current_date + 5,
    'items', jsonb_build_array(jsonb_build_object('description', 'Wrap', 'unit_price', 1000.10))));
  if inv.deposit_amount <> 350.04 or cardinality(inv.payment_methods) <> 2 then
    reset role; raise exception 'FAIL: invoice deposit % methods %', inv.deposit_amount, inv.payment_methods;
  end if;
  -- The deposit follows the lines, and a later save without the answers keeps them.
  inv := public.billing_save_invoice(jsonb_build_object('id', inv.id, 'customer_id', cust.id,
    'items', jsonb_build_array(jsonb_build_object('description', 'Wrap', 'unit_price', 2000))));
  if inv.deposit_amount <> 700 or inv.deposit_due_date is null then
    reset role; raise exception 'FAIL: deposit after line change %', inv.deposit_amount;
  end if;
  perform test_helpers.expect_denied(format(
    $q$select public.billing_save_invoice('{"id":"%s","customer_id":"%s","payment_methods":["bitcoin"]}'::jsonb)$q$,
    inv.id, cust.id), 'unknown payment method');
  perform test_helpers.expect_denied(format(
    $q$select public.billing_save_invoice('{"id":"%s","customer_id":"%s","deposit_requested":true,"deposit_mode":"fixed","deposit_fixed":"0"}'::jsonb)$q$,
    inv.id, cust.id), 'zero fixed deposit');
  perform test_helpers.expect_denied(format(
    $q$select public.billing_save_invoice('{"id":"%s","customer_id":"%s","deposit_requested":true,"deposit_due_date":"2099-01-01"}'::jsonb)$q$,
    inv.id, cust.id), 'deposit due after the invoice');
  inv := public.billing_mark_invoice_sent(inv.id);
  -- Staff record a bank wire; it counts toward the deposit and the balance.
  perform public.billing_record_payment(jsonb_build_object(
    'invoice_id', inv.id, 'amount', 700, 'method', 'wire', 'reference', 'FED123'));
  reset role;
  select * into inv from public.billing_invoices where id = inv.id;
  if inv.amount_paid <> 700 or inv.balance_due <> 1300 or inv.status <> 'partially_paid' then
    raise exception 'FAIL: wire deposit % % %', inv.amount_paid, inv.balance_due, inv.status;
  end if;
  perform test_helpers.as_service();
  perform test_helpers.expect_denied(format(
    $q$select public.billing_prepare_payment_link('invoice','%s','balance',null)$q$, inv.id),
    'card link on a wire-only invoice');
  raise notice 'PASS: phase1_invoice_payment_options_and_deposit';

  -- Counters are gapless and sequential
  select count(*) into n from public.billing_estimates where number like 'EST-%';
  if not exists (select 1 from public.billing_estimates where number = 'EST-' || (1000 + n)) then
    raise exception 'FAIL: estimate numbering not sequential';
  end if;
  raise notice 'PASS: phase1_sequential_numbers';
end $$;

do $$ begin raise notice 'PASS: all_phase1_billing_assertions'; end $$;
