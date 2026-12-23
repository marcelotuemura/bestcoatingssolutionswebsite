-- Billing — payment options and deposits on invoices (owner decisions 2026-12-22):
--   * Each invoice says how the customer can pay: card, bank wire, Zelle, check
--     or cash. Bank details are never stored or shown; wire says to call.
--   * Each invoice says whether a deposit is due in advance, and by when. Money
--     already received counts toward it.
--   * A draft can be saved without these answers but not sent. Invoices sent
--     before this change keep null (no answer) and look as they did.
--   * A customer who accepts an estimate online also says how they will pay the
--     deposit (card, Zelle or wire). It is a note for staff, not a payment.
--   * Invoice staff may record bank wires on documents they can already bill.

alter table public.billing_settings
  add column if not exists zelle_contact text not null default '' check (length(zelle_contact) <= 200);
-- The number already printed on every document, now its own field.
update public.billing_settings set zelle_contact = '305-747-8352'
 where id = 1 and zelle_contact = '' and payment_instructions ilike '%zelle%305-747-8352%';
-- Estimates print this text; add bank wire unless the owner has reworded it.
update public.billing_settings
   set payment_instructions = 'Pay by credit card, Zelle: 305-747-8352, or bank wire (call 305-747-8352 for our bank details).'
 where id = 1 and payment_instructions = 'Pay by credit card or Zelle: 305-747-8352';

alter table public.billing_invoices
  add column if not exists payment_methods text[]
    check (payment_methods <@ array['card', 'wire', 'zelle', 'check', 'cash']
           and cardinality(payment_methods) > 0 and array_position(payment_methods, null) is null),
  add column if not exists deposit_requested boolean,
  add column if not exists deposit_mode text not null default 'percent'
    check (deposit_mode in ('percent', 'fixed')),
  add column if not exists deposit_percent numeric(6,2) not null default 50
    check (deposit_percent >= 0 and deposit_percent <= 100),
  add column if not exists deposit_fixed numeric(12,2)
    check (deposit_fixed >= 0 and deposit_fixed <> 'NaN'::numeric),
  add column if not exists deposit_amount numeric(12,2) not null default 0,
  add column if not exists deposit_due_date date;

alter table public.billing_estimates
  add column if not exists deposit_method text
    check (deposit_method in ('card', 'wire', 'zelle'));

create or replace function public.billing_note_deposit_method(p_token text, p_method text)
returns void language plpgsql security definer set search_path = public as $$
declare e public.billing_estimates;
begin
  perform public.billing_require_service();
  if length(coalesce(p_token, '')) < 32 then
    raise exception 'estimate not found' using errcode = 'P0002';
  end if;
  update public.billing_estimates
     set deposit_method = p_method, updated_at = now()
   where public_token = p_token and status = 'accepted' and deposit_amount > deposit_paid
  returning * into e;
  if not found then
    raise exception 'no deposit is due on this estimate' using errcode = '22023';
  end if;
  perform public.billing_log('estimate', e.id, 'deposit_method_chosen', null,
    jsonb_build_object('via', p_method));
end; $$;
revoke all on function public.billing_note_deposit_method(text, text) from public, anon, authenticated;

-- The functions below keep their earlier behaviour plus the rules above.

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
  -- Payment options: null means "not answered yet", which blocks sending.
  if p ? 'payment_methods' then
    update public.billing_invoices set payment_methods = (
      select array_agg(distinct m) from jsonb_array_elements_text(
        case when jsonb_typeof(p->'payment_methods') = 'array' then p->'payment_methods' else '[]'::jsonb end) m)
     where id = i.id;
  end if;
  if p ? 'deposit_requested' then
    if (p->>'deposit_requested')::boolean and coalesce(p->>'deposit_mode', 'percent') = 'fixed'
       and coalesce(nullif(p->>'deposit_fixed', '')::numeric, 0) <= 0 then
      raise exception 'enter the deposit amount' using errcode = '22023';
    end if;
    update public.billing_invoices set
      deposit_requested = (p->>'deposit_requested')::boolean,
      deposit_mode = coalesce(nullif(p->>'deposit_mode', ''), 'percent'),
      deposit_percent = coalesce(nullif(p->>'deposit_percent', '')::numeric, s.default_deposit_percent),
      deposit_fixed = case when p->>'deposit_mode' = 'fixed' then nullif(p->>'deposit_fixed', '')::numeric end,
      deposit_due_date = case when (p->>'deposit_requested')::boolean then nullif(p->>'deposit_due_date', '')::date end
     where id = i.id returning * into i;
    if i.deposit_due_date > i.due_date then
      raise exception 'the deposit cannot be due after the invoice' using errcode = '22023';
    end if;
  end if;
  if p ? 'items' then
    perform public.billing_replace_items('invoice', i.id, p->'items');
  end if;
  return public.billing_recompute_invoice(i.id);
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
         deposit_amount = case
           when not coalesce(i.deposit_requested, false) then 0
           when i.deposit_mode = 'fixed' then least(coalesce(i.deposit_fixed, 0), tot)
           else round(tot * i.deposit_percent / 100, 2) end,
         amount_paid = paid, balance_due = bal, status = next_status,
         paid_at = case when next_status = 'paid' then coalesce(paid_at, now()) else null end,
         updated_at = now()
   where id = p_id
  returning * into i;
  return i;
end; $$;

create or replace function public.billing_mark_invoice_sent(p_id uuid)
returns public.billing_invoices language plpgsql security definer set search_path = public as $$
declare actor uuid := public.billing_require_doc('invoice', p_id); i public.billing_invoices;
begin
  select * into i from public.billing_invoices where id = p_id for update;
  if not found then raise exception 'invoice not found' using errcode = 'P0002'; end if;
  if i.status = 'void' then
    raise exception 'void invoices cannot be sent' using errcode = '22023';
  end if;
  if i.total <= 0 then
    raise exception 'invoice % has no amount', i.number using errcode = '22023';
  end if;
  if i.status = 'draft' and i.payment_methods is null then
    raise exception 'choose how the customer can pay invoice %, save it, then send', i.number using errcode = '22023';
  end if;
  if i.status = 'draft' and i.deposit_requested is null then
    raise exception 'choose whether invoice % asks for a deposit, save it, then send', i.number using errcode = '22023';
  end if;
  if i.status = 'draft' and i.deposit_requested and i.deposit_amount <= 0 then
    raise exception 'the deposit on invoice % is $0.00', i.number using errcode = '22023';
  end if;
  update public.billing_invoices
     set status = case when status = 'draft' then 'sent' else status end,
         sent_at = now(), updated_at = now()
   where id = p_id;
  perform public.billing_log('invoice', i.id, 'sent', actor);
  return public.billing_recompute_invoice(p_id);
end; $$;

create or replace function public.billing_record_payment(p jsonb)
returns public.billing_payments language plpgsql security definer set search_path = public as $$
declare
  actor uuid := public.billing_require_staff();
  mgr boolean := public.billing_is_manager();
  pay public.billing_payments;
  inv public.billing_invoices;
  est public.billing_estimates;
  amt numeric := round((p->>'amount')::numeric, 2);
  m text := coalesce(nullif(p->>'method', ''), 'other');
begin
  if m = 'stripe' then
    raise exception 'Stripe payments are recorded automatically' using errcode = '22023';
  end if;
  if not mgr and m not in ('cash', 'check', 'zelle', 'wire') then
    raise exception 'permission denied: staff can record cash, check, Zelle or wire payments'
      using errcode = '42501';
  end if;
  if amt is null or amt <= 0 then
    raise exception 'amount must be positive' using errcode = '22023';
  end if;
  if nullif(p->>'invoice_id', '') is not null then
    select * into inv from public.billing_invoices where id = (p->>'invoice_id')::uuid for update;
    if not found then raise exception 'invoice not found' using errcode = 'P0002'; end if;
    -- Someone else's invoice: allowed only with an open record_payment grant.
    if not mgr and inv.created_by is distinct from actor
       and (public.billing_open_grant(inv.customer_id, 'record_payment')).id is null then
      raise exception 'invoice not found' using errcode = 'P0002';
    end if;
    if inv.status in ('draft', 'void') then
      raise exception 'send the invoice before recording payments' using errcode = '22023';
    end if;
    if amt > inv.balance_due then
      raise exception 'amount exceeds balance due (%)', inv.balance_due using errcode = '22023';
    end if;
    insert into public.billing_payments (
      customer_id, invoice_id, estimate_id, purpose, method, amount, reference, note,
      received_at, recorded_by
    ) values (
      inv.customer_id, inv.id, inv.estimate_id, 'payment', m, amt,
      coalesce(p->>'reference', ''), coalesce(p->>'note', ''),
      coalesce(nullif(p->>'received_at', '')::timestamptz, now()), actor
    ) returning * into pay;
    if not mgr and inv.created_by is distinct from actor then
      perform public.billing_use_customer_grant(inv.customer_id, 'record_payment', 'payment', pay.id);
    end if;
    perform public.billing_recompute_invoice(inv.id);
    perform public.billing_log('invoice', inv.id, 'payment_recorded', actor,
      jsonb_build_object('amount', amt, 'method', m));
  elsif nullif(p->>'estimate_id', '') is not null then
    select * into est from public.billing_estimates where id = (p->>'estimate_id')::uuid for update;
    if not found then raise exception 'estimate not found' using errcode = 'P0002'; end if;
    if not mgr and est.created_by is distinct from actor then
      raise exception 'estimate not found' using errcode = 'P0002';
    end if;
    if est.status not in ('sent', 'accepted') then
      raise exception 'deposits can only be recorded on sent or accepted estimates' using errcode = '22023';
    end if;
    if amt > est.total - est.deposit_paid then
      raise exception 'amount exceeds estimate total' using errcode = '22023';
    end if;
    insert into public.billing_payments (
      customer_id, estimate_id, invoice_id, purpose, method, amount, reference, note,
      received_at, recorded_by
    ) values (
      est.customer_id, est.id,
      (select id from public.billing_invoices where estimate_id = est.id and status <> 'void' limit 1),
      'deposit', m, amt, coalesce(p->>'reference', ''), coalesce(p->>'note', ''),
      coalesce(nullif(p->>'received_at', '')::timestamptz, now()), actor
    ) returning * into pay;
    perform public.billing_apply_acceptance(est.id, coalesce(p->>'accepted_name', 'Deposit received'), '', 'staff', actor);
    perform public.billing_recompute_estimate(est.id);
    perform public.billing_log('estimate', est.id, 'deposit_recorded', actor,
      jsonb_build_object('amount', amt, 'method', m));
  else
    raise exception 'invoice_id or estimate_id required' using errcode = '22023';
  end if;
  return pay;
end; $$;

create or replace function public.billing_prepare_payment_link(
  p_doc_type text, p_doc_id uuid, p_purpose text, p_amount numeric default null
) returns public.billing_payment_links language plpgsql security definer set search_path = public as $$
declare
  actor uuid := public.billing_require_manager_or_service();
  e public.billing_estimates;
  i public.billing_invoices;
  amt numeric;
  link public.billing_payment_links;
begin
  if p_doc_type = 'estimate' and p_purpose = 'deposit' then
    select * into e from public.billing_estimates where id = p_doc_id;
    if not found then raise exception 'estimate not found' using errcode = 'P0002'; end if;
    if e.status not in ('sent', 'accepted') then
      raise exception 'estimate is not open for payment' using errcode = '22023';
    end if;
    if e.work_order_id is not null and exists (
      select 1 from public.billing_invoices where work_order_id = e.work_order_id
    ) then
      raise exception 'this estimate has been invoiced; pay the invoice instead' using errcode = '22023';
    end if;
    amt := round(e.deposit_amount - e.deposit_paid, 2);
  elsif p_doc_type = 'invoice' and p_purpose in ('balance', 'partial') then
    select * into i from public.billing_invoices where id = p_doc_id;
    if not found then raise exception 'invoice not found' using errcode = 'P0002'; end if;
    if i.status not in ('sent', 'partially_paid') then
      raise exception 'invoice is not open for payment' using errcode = '22023';
    end if;
    if i.payment_methods is not null and not ('card' = any (i.payment_methods)) then
      raise exception 'this invoice does not take card payments' using errcode = '22023';
    end if;
    if p_purpose = 'balance' then
      amt := i.balance_due;
    else
      amt := round(p_amount, 2);
      if amt is null or amt <= 0 or amt > i.balance_due then
        raise exception 'partial amount must be between 0 and the balance due' using errcode = '22023';
      end if;
    end if;
  else
    raise exception 'unsupported payment link' using errcode = '22023';
  end if;

  if amt is null or amt < 0.50 then
    raise exception 'nothing to pay on this document' using errcode = '22023';
  end if;

  insert into public.billing_payment_links (
    document_type, document_id, purpose, amount, surcharge_percent, surcharge_amount,
    total_charged, created_by
  ) values (
    p_doc_type, p_doc_id, p_purpose, amt, 0, 0, amt, actor
  ) returning * into link;
  return link;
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
    zelle_contact = coalesce(trim(p->>'zelle_contact'), zelle_contact),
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
