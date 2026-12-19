-- Card surcharge as a line on the document (owner decision, 2026-12-19).
--
-- The surcharge is part of every estimate and invoice: Subtotal, Tax,
-- Surcharge (x%), Total. It defaults to the Billing settings percentage and
-- staff can change it per document (0 removes it). Stripe Checkout charges
-- the document's own amounts, so payment links no longer add a surcharge of
-- their own and the customer is never charged it twice.

alter table public.billing_estimates
  add column if not exists surcharge_percent numeric(5,2) not null default 0
    check (surcharge_percent >= 0 and surcharge_percent <= 3),
  add column if not exists surcharge_amount numeric(12,2) not null default 0;

alter table public.billing_invoices
  add column if not exists surcharge_percent numeric(5,2) not null default 0
    check (surcharge_percent >= 0 and surcharge_percent <= 3),
  add column if not exists surcharge_amount numeric(12,2) not null default 0;

create or replace function public.billing_default_surcharge(s public.billing_settings)
returns numeric language sql immutable as $$
  select case when s.card_surcharge_enabled then s.card_surcharge_percent else 0 end;
$$;

create or replace function public.billing_recompute_estimate(p_id uuid)
returns public.billing_estimates language plpgsql security definer set search_path = public as $$
declare
  e public.billing_estimates;
  sub numeric; tsub numeric; tax numeric; sur numeric; tot numeric; dep numeric; paid numeric;
begin
  select * into e from public.billing_estimates where id = p_id for update;
  select coalesce(sum(line_total), 0), coalesce(sum(line_total) filter (where taxable), 0)
    into sub, tsub
  from public.billing_line_items where document_type = 'estimate' and document_id = p_id;
  tax := round(tsub * e.tax_rate / 100, 2);
  sur := round((sub + tax) * e.surcharge_percent / 100, 2);
  tot := sub + tax + sur;
  if e.deposit_mode = 'fixed' then
    dep := least(coalesce(e.deposit_fixed, 0), tot);
  else
    dep := round(tot * e.deposit_percent / 100, 2);
  end if;
  select coalesce(sum(public.billing_payment_net_applied(p)), 0) into paid
  from public.billing_payments p where p.estimate_id = p_id;
  update public.billing_estimates
     set subtotal = sub, taxable_subtotal = tsub, tax_amount = tax,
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
  sub numeric; tsub numeric; tax numeric; sur numeric; tot numeric; paid numeric; bal numeric;
  next_status text;
begin
  select * into i from public.billing_invoices where id = p_id for update;
  select coalesce(sum(line_total), 0), coalesce(sum(line_total) filter (where taxable), 0)
    into sub, tsub
  from public.billing_line_items where document_type = 'invoice' and document_id = p_id;
  tax := round(tsub * i.tax_rate / 100, 2);
  sur := round((sub + tax) * i.surcharge_percent / 100, 2);
  tot := sub + tax + sur;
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
     set subtotal = sub, taxable_subtotal = tsub, tax_amount = tax,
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
      number, customer_id, craft_id, title, notes, terms, valid_until, tax_rate,
      surcharge_percent, deposit_mode, deposit_percent, deposit_fixed, created_by
    ) values (
      public.billing_next_number('EST'), cust, craft,
      coalesce(p->>'title', ''), coalesce(p->>'notes', ''),
      coalesce(p->>'terms', s.estimate_terms),
      coalesce(nullif(p->>'valid_until', '')::date, current_date + s.estimate_valid_days),
      coalesce(nullif(p->>'tax_rate', '')::numeric, s.default_tax_rate),
      coalesce(nullif(p->>'surcharge_percent', '')::numeric, public.billing_default_surcharge(s)),
      mode,
      coalesce(nullif(p->>'deposit_percent', '')::numeric, s.default_deposit_percent),
      case when mode = 'fixed' then (p->>'deposit_fixed')::numeric else null end,
      actor
    ) returning * into e;
    perform public.billing_log('estimate', e.id, 'created', actor);
  else
    select * into e from public.billing_estimates where id = eid for update;
    if not found then raise exception 'estimate not found' using errcode = 'P0002'; end if;
    if e.status <> 'draft' then
      raise exception 'only draft estimates can be edited (status %)', e.status using errcode = '22023';
    end if;
    update public.billing_estimates set
      customer_id = cust, craft_id = craft,
      title = coalesce(p->>'title', title), notes = coalesce(p->>'notes', notes),
      terms = coalesce(p->>'terms', terms),
      valid_until = coalesce(nullif(p->>'valid_until', '')::date, valid_until),
      tax_rate = coalesce(nullif(p->>'tax_rate', '')::numeric, tax_rate),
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

create or replace function public.billing_create_invoice_from_work_order(p_work_order_id uuid)
returns public.billing_invoices language plpgsql security definer set search_path = public as $$
declare
  actor uuid := public.billing_require_editor();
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
    due_date, tax_rate, surcharge_percent, created_by
  ) values (
    public.billing_next_number('INV'), w.customer_id, w.craft_id, w.estimate_id, w.id,
    coalesce(nullif(w.title, ''), e.title, ''), coalesce(e.notes, ''), s.invoice_terms,
    current_date + s.invoice_due_days, coalesce(e.tax_rate, s.default_tax_rate),
    coalesce(e.surcharge_percent, public.billing_default_surcharge(s)), actor
  ) returning * into i;

  if e.id is not null then
    insert into public.billing_line_items (
      document_type, document_id, position, kind, description, details,
      quantity, unit, unit_price, taxable, line_total
    )
    select 'invoice', i.id, position, kind, description, details,
           quantity, unit, unit_price, taxable, line_total
    from public.billing_line_items
    where document_type = 'estimate' and document_id = e.id;
    -- Deposits paid on the estimate are credited to this invoice.
    update public.billing_payments set invoice_id = i.id
     where estimate_id = e.id and invoice_id is null;
  end if;

  update public.billing_work_orders
     set invoice_id = i.id, status = 'invoiced', updated_at = now()
   where id = w.id;
  perform public.billing_log('invoice', i.id, 'created_from_work_order', actor,
    jsonb_build_object('work_order', w.number));
  return public.billing_recompute_invoice(i.id);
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
      number, customer_id, craft_id, title, notes, terms, due_date, tax_rate,
      surcharge_percent, created_by
    ) values (
      public.billing_next_number('INV'), cust, craft,
      coalesce(p->>'title', ''), coalesce(p->>'notes', ''),
      coalesce(p->>'terms', s.invoice_terms),
      coalesce(nullif(p->>'due_date', '')::date, current_date + s.invoice_due_days),
      coalesce(nullif(p->>'tax_rate', '')::numeric, s.default_tax_rate),
      coalesce(nullif(p->>'surcharge_percent', '')::numeric, public.billing_default_surcharge(s)),
      actor
    ) returning * into i;
    perform public.billing_log('invoice', i.id, 'created', actor);
  else
    select * into i from public.billing_invoices where id = iid for update;
    if not found then raise exception 'invoice not found' using errcode = 'P0002'; end if;
    if i.status <> 'draft' then
      raise exception 'only draft invoices can be edited (status %)', i.status using errcode = '22023';
    end if;
    if i.customer_id <> cust and i.work_order_id is not null then
      raise exception 'customer of a work-order invoice cannot change' using errcode = '22023';
    end if;
    update public.billing_invoices set
      customer_id = cust, craft_id = craft,
      title = coalesce(p->>'title', title), notes = coalesce(p->>'notes', notes),
      terms = coalesce(p->>'terms', terms),
      due_date = coalesce(nullif(p->>'due_date', '')::date, due_date),
      tax_rate = coalesce(nullif(p->>'tax_rate', '')::numeric, tax_rate),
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

-- Payment links charge the document's amounts as they are. The surcharge is
-- already inside the document total, so the link's own surcharge is 0.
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
