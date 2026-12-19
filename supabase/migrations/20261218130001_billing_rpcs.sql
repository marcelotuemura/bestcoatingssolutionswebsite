-- Phase 1 — Billing RPCs (all writes). SECURITY DEFINER, role-gated.
--
-- Roles (decided by the owner):
--   owner / administrator : everything (send, record payments, refund, void, settings)
--   editor                : create/edit customers, craft, draft estimates,
--                           work orders and draft invoices
--   reviewer / viewer     : read only (RLS select)
-- Customer-facing actions (accept estimate, Stripe webhook) run server-side in
-- service context only and are never granted to anon/authenticated.

-- ── Guards ─────────────────────────────────────────────────────────────────
create or replace function public.billing_require_staff()
returns uuid language plpgsql stable security definer set search_path = public as $$
declare uid uuid := public.media_require_auth();
begin
  if not public.media_is_staff() then
    raise exception 'permission denied: billing staff only' using errcode = '42501';
  end if;
  return uid;
end; $$;

create or replace function public.billing_require_editor()
returns uuid language plpgsql stable security definer set search_path = public as $$
declare uid uuid := public.media_require_auth();
begin
  if not (public.media_has_role('owner'::public.media_role)
       or public.media_has_role('administrator'::public.media_role)
       or public.media_has_role('editor'::public.media_role)) then
    raise exception 'permission denied: billing editor role required' using errcode = '42501';
  end if;
  return uid;
end; $$;

create or replace function public.billing_require_manager()
returns uuid language plpgsql stable security definer set search_path = public as $$
declare uid uuid := public.media_require_auth();
begin
  if not (public.media_has_role('owner'::public.media_role)
       or public.media_has_role('administrator'::public.media_role)) then
    raise exception 'permission denied: owner or administrator required' using errcode = '42501';
  end if;
  return uid;
end; $$;

create or replace function public.billing_require_service()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not public.media_is_service_context() then
    raise exception 'permission denied: service context required' using errcode = '42501';
  end if;
end; $$;

-- Manager, or trusted server code in service context. Returns actor (null for service).
create or replace function public.billing_require_manager_or_service()
returns uuid language plpgsql stable security definer set search_path = public as $$
begin
  if public.media_is_service_context() then
    return null;
  end if;
  return public.billing_require_manager();
end; $$;

-- ── Internals ──────────────────────────────────────────────────────────────
create or replace function public.billing_next_number(p_kind text)
returns text language plpgsql security definer set search_path = public as $$
declare v bigint;
begin
  update public.billing_counters set next_value = next_value + 1
  where kind = p_kind returning next_value - 1 into v;
  if v is null then
    raise exception 'unknown counter %', p_kind using errcode = '22023';
  end if;
  return p_kind || '-' || v::text;
end; $$;

create or replace function public.billing_log(
  p_doc_type text, p_doc_id uuid, p_action text, p_actor uuid, p_detail jsonb default '{}'::jsonb
) returns void language sql security definer set search_path = public as $$
  insert into public.billing_activity (document_type, document_id, action, actor, detail)
  values (p_doc_type, p_doc_id, p_action, p_actor, coalesce(p_detail, '{}'::jsonb));
$$;

-- Amount of a payment still applied to its document after refunds
-- (refunds reduce the applied amount proportionally to amount + surcharge).
create or replace function public.billing_payment_net_applied(p public.billing_payments)
returns numeric language sql immutable as $$
  select case
    when p.refunded_amount <= 0 then p.amount
    when p.refunded_amount >= p.amount + p.surcharge_amount then 0
    else round(p.amount * (1 - p.refunded_amount / (p.amount + p.surcharge_amount)), 2)
  end;
$$;

create or replace function public.billing_replace_items(
  p_doc_type text, p_doc_id uuid, p_items jsonb
) returns void language plpgsql security definer set search_path = public as $$
declare
  item jsonb;
  pos integer := 0;
  qty numeric;
  price numeric;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'items must be an array' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) > 200 then
    raise exception 'too many line items' using errcode = '22023';
  end if;
  delete from public.billing_line_items where document_type = p_doc_type and document_id = p_doc_id;
  for item in select * from jsonb_array_elements(p_items) loop
    qty := coalesce(nullif(item->>'quantity', '')::numeric, 1);
    price := coalesce(nullif(item->>'unit_price', '')::numeric, 0);
    if qty <= 0 then raise exception 'quantity must be positive' using errcode = '22023'; end if;
    if price < 0 then raise exception 'price cannot be negative' using errcode = '22023'; end if;
    insert into public.billing_line_items (
      document_type, document_id, position, kind, description, details,
      quantity, unit, unit_price, taxable, line_total
    ) values (
      p_doc_type, p_doc_id, pos,
      coalesce(nullif(item->>'kind', ''), 'labor'),
      trim(coalesce(item->>'description', '')),
      coalesce(item->>'details', ''),
      round(qty, 3),
      coalesce(nullif(trim(item->>'unit'), ''), 'ea'),
      round(price, 2),
      coalesce((item->>'taxable')::boolean, true),
      round(round(qty, 3) * round(price, 2), 2)
    );
    pos := pos + 1;
  end loop;
end; $$;

create or replace function public.billing_recompute_estimate(p_id uuid)
returns public.billing_estimates language plpgsql security definer set search_path = public as $$
declare
  e public.billing_estimates;
  sub numeric; tsub numeric; tax numeric; tot numeric; dep numeric; paid numeric;
begin
  select * into e from public.billing_estimates where id = p_id for update;
  select coalesce(sum(line_total), 0), coalesce(sum(line_total) filter (where taxable), 0)
    into sub, tsub
  from public.billing_line_items where document_type = 'estimate' and document_id = p_id;
  tax := round(tsub * e.tax_rate / 100, 2);
  tot := sub + tax;
  if e.deposit_mode = 'fixed' then
    dep := least(coalesce(e.deposit_fixed, 0), tot);
  else
    dep := round(tot * e.deposit_percent / 100, 2);
  end if;
  select coalesce(sum(public.billing_payment_net_applied(p)), 0) into paid
  from public.billing_payments p where p.estimate_id = p_id;
  update public.billing_estimates
     set subtotal = sub, taxable_subtotal = tsub, tax_amount = tax, total = tot,
         deposit_amount = dep, deposit_paid = paid, updated_at = now()
   where id = p_id
  returning * into e;
  return e;
end; $$;

create or replace function public.billing_recompute_invoice(p_id uuid)
returns public.billing_invoices language plpgsql security definer set search_path = public as $$
declare
  i public.billing_invoices;
  sub numeric; tsub numeric; tax numeric; tot numeric; paid numeric; bal numeric;
  next_status text;
begin
  select * into i from public.billing_invoices where id = p_id for update;
  select coalesce(sum(line_total), 0), coalesce(sum(line_total) filter (where taxable), 0)
    into sub, tsub
  from public.billing_line_items where document_type = 'invoice' and document_id = p_id;
  tax := round(tsub * i.tax_rate / 100, 2);
  tot := sub + tax;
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
     set subtotal = sub, taxable_subtotal = tsub, tax_amount = tax, total = tot,
         amount_paid = paid, balance_due = bal, status = next_status,
         paid_at = case when next_status = 'paid' then coalesce(paid_at, now()) else null end,
         updated_at = now()
   where id = p_id
  returning * into i;
  return i;
end; $$;

-- Create the work order for an accepted estimate (idempotent).
create or replace function public.billing_work_order_from_estimate(p_estimate_id uuid, p_actor uuid)
returns public.billing_work_orders language plpgsql security definer set search_path = public as $$
declare
  e public.billing_estimates;
  w public.billing_work_orders;
begin
  select * into e from public.billing_estimates where id = p_estimate_id for update;
  select * into w from public.billing_work_orders where estimate_id = e.id;
  if found then return w; end if;
  insert into public.billing_work_orders (
    number, estimate_id, customer_id, craft_id, status, title, description, created_by
  ) values (
    public.billing_next_number('WO'), e.id, e.customer_id, e.craft_id, 'open',
    coalesce(nullif(e.title, ''), 'Work for ' || e.number),
    e.notes, p_actor
  ) returning * into w;
  update public.billing_estimates set work_order_id = w.id, updated_at = now() where id = e.id;
  perform public.billing_log('work_order', w.id, 'created_from_estimate', p_actor,
    jsonb_build_object('estimate', e.number));
  return w;
end; $$;

-- Mark an estimate accepted (+ work order). Caller has already authorized.
create or replace function public.billing_apply_acceptance(
  p_estimate_id uuid, p_name text, p_ip text, p_via text, p_actor uuid
) returns public.billing_estimates language plpgsql security definer set search_path = public as $$
declare e public.billing_estimates;
begin
  select * into e from public.billing_estimates where id = p_estimate_id for update;
  if e.status = 'accepted' then return e; end if;
  if e.status <> 'sent' then
    raise exception 'estimate % cannot be accepted (status %)', e.number, e.status
      using errcode = '22023';
  end if;
  if e.valid_until < current_date and p_via = 'click' then
    raise exception 'estimate % has expired', e.number using errcode = '22023';
  end if;
  update public.billing_estimates
     set status = 'accepted', accepted_at = now(),
         accepted_name = left(coalesce(nullif(trim(p_name), ''), 'Customer'), 200),
         accepted_ip = left(coalesce(p_ip, ''), 100),
         accepted_via = p_via, updated_at = now()
   where id = e.id returning * into e;
  perform public.billing_log('estimate', e.id, 'accepted', p_actor,
    jsonb_build_object('via', p_via, 'name', e.accepted_name));
  perform public.billing_work_order_from_estimate(e.id, p_actor);
  select * into e from public.billing_estimates where id = p_estimate_id;
  return e;
end; $$;

-- ── Settings ───────────────────────────────────────────────────────────────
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
    updated_at = now(), updated_by = actor
  where id = 1 returning * into s;
  return s;
end; $$;

-- ── Customers & craft ──────────────────────────────────────────────────────
create or replace function public.billing_save_customer(p jsonb)
returns public.billing_customers language plpgsql security definer set search_path = public as $$
declare actor uuid := public.billing_require_editor(); c public.billing_customers; cid uuid;
begin
  cid := nullif(p->>'id', '')::uuid;
  if cid is null then
    insert into public.billing_customers (
      display_name, company_name, email, phone, address_line1, address_line2,
      city, state, postal_code, country, notes, created_by
    ) values (
      trim(coalesce(p->>'display_name', '')), coalesce(p->>'company_name', ''),
      lower(trim(coalesce(p->>'email', ''))), coalesce(p->>'phone', ''),
      coalesce(p->>'address_line1', ''), coalesce(p->>'address_line2', ''),
      coalesce(p->>'city', ''), coalesce(p->>'state', ''), coalesce(p->>'postal_code', ''),
      coalesce(nullif(p->>'country', ''), 'US'), coalesce(p->>'notes', ''), actor
    ) returning * into c;
    perform public.billing_log('customer', c.id, 'created', actor);
  else
    update public.billing_customers set
      display_name = trim(coalesce(p->>'display_name', display_name)),
      company_name = coalesce(p->>'company_name', company_name),
      email = lower(trim(coalesce(p->>'email', email))),
      phone = coalesce(p->>'phone', phone),
      address_line1 = coalesce(p->>'address_line1', address_line1),
      address_line2 = coalesce(p->>'address_line2', address_line2),
      city = coalesce(p->>'city', city),
      state = coalesce(p->>'state', state),
      postal_code = coalesce(p->>'postal_code', postal_code),
      country = coalesce(nullif(p->>'country', ''), country),
      notes = coalesce(p->>'notes', notes),
      updated_at = now()
    where id = cid returning * into c;
    if not found then raise exception 'customer not found' using errcode = 'P0002'; end if;
    perform public.billing_log('customer', c.id, 'updated', actor);
  end if;
  return c;
end; $$;

create or replace function public.billing_save_craft(p jsonb)
returns public.billing_crafts language plpgsql security definer set search_path = public as $$
declare actor uuid := public.billing_require_editor(); r public.billing_crafts; rid uuid;
begin
  rid := nullif(p->>'id', '')::uuid;
  if rid is null then
    insert into public.billing_crafts (
      customer_id, kind, name, make, model, year, length_ft, identifier, location, notes, created_by
    ) values (
      (p->>'customer_id')::uuid, coalesce(nullif(p->>'kind', ''), 'marine'),
      coalesce(p->>'name', ''), coalesce(p->>'make', ''), coalesce(p->>'model', ''),
      nullif(p->>'year', '')::integer, nullif(p->>'length_ft', '')::numeric,
      coalesce(p->>'identifier', ''), coalesce(p->>'location', ''), coalesce(p->>'notes', ''), actor
    ) returning * into r;
  else
    update public.billing_crafts set
      kind = coalesce(nullif(p->>'kind', ''), kind),
      name = coalesce(p->>'name', name), make = coalesce(p->>'make', make),
      model = coalesce(p->>'model', model),
      year = case when p ? 'year' then nullif(p->>'year', '')::integer else year end,
      length_ft = case when p ? 'length_ft' then nullif(p->>'length_ft', '')::numeric else length_ft end,
      identifier = coalesce(p->>'identifier', identifier),
      location = coalesce(p->>'location', location), notes = coalesce(p->>'notes', notes),
      updated_at = now()
    where id = rid returning * into r;
    if not found then raise exception 'craft not found' using errcode = 'P0002'; end if;
  end if;
  return r;
end; $$;

create or replace function public.billing_check_craft(p_customer uuid, p_craft uuid)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if p_craft is not null and not exists (
    select 1 from public.billing_crafts where id = p_craft and customer_id = p_customer
  ) then
    raise exception 'vessel/aircraft does not belong to this customer' using errcode = '22023';
  end if;
end; $$;

-- ── Estimates ──────────────────────────────────────────────────────────────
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
      deposit_mode, deposit_percent, deposit_fixed, created_by
    ) values (
      public.billing_next_number('EST'), cust, craft,
      coalesce(p->>'title', ''), coalesce(p->>'notes', ''),
      coalesce(p->>'terms', s.estimate_terms),
      coalesce(nullif(p->>'valid_until', '')::date, current_date + s.estimate_valid_days),
      coalesce(nullif(p->>'tax_rate', '')::numeric, s.default_tax_rate),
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

create or replace function public.billing_mark_estimate_sent(p_id uuid)
returns public.billing_estimates language plpgsql security definer set search_path = public as $$
declare actor uuid := public.billing_require_manager(); e public.billing_estimates;
begin
  select * into e from public.billing_estimates where id = p_id for update;
  if not found then raise exception 'estimate not found' using errcode = 'P0002'; end if;
  if e.status not in ('draft', 'sent') then
    raise exception 'estimate % cannot be sent (status %)', e.number, e.status using errcode = '22023';
  end if;
  if e.total <= 0 then
    raise exception 'estimate % has no amount', e.number using errcode = '22023';
  end if;
  update public.billing_estimates set status = 'sent', sent_at = now(), updated_at = now()
   where id = p_id returning * into e;
  perform public.billing_log('estimate', e.id, 'sent', actor);
  return e;
end; $$;

-- Staff records acceptance given by phone / in person.
create or replace function public.billing_accept_estimate_staff(p_id uuid, p_name text)
returns public.billing_estimates language plpgsql security definer set search_path = public as $$
declare actor uuid := public.billing_require_manager();
begin
  return public.billing_apply_acceptance(p_id, p_name, '', 'staff', actor);
end; $$;

-- Customer clicks "Accept" on the public estimate page (server, service context).
create or replace function public.billing_accept_estimate_public(p_token text, p_name text, p_ip text)
returns public.billing_estimates language plpgsql security definer set search_path = public as $$
declare e public.billing_estimates;
begin
  perform public.billing_require_service();
  select * into e from public.billing_estimates where public_token = p_token;
  if not found or length(coalesce(p_token, '')) < 32 then
    raise exception 'estimate not found' using errcode = 'P0002';
  end if;
  if length(trim(coalesce(p_name, ''))) < 2 then
    raise exception 'please type your full name to accept' using errcode = '22023';
  end if;
  return public.billing_apply_acceptance(e.id, p_name, p_ip, 'click', null);
end; $$;

create or replace function public.billing_void_estimate(p_id uuid)
returns public.billing_estimates language plpgsql security definer set search_path = public as $$
declare actor uuid := public.billing_require_manager(); e public.billing_estimates;
begin
  select * into e from public.billing_estimates where id = p_id for update;
  if e.status = 'accepted' or e.deposit_paid > 0 then
    raise exception 'accepted or paid estimates cannot be voided' using errcode = '22023';
  end if;
  update public.billing_estimates set status = 'void', voided_at = now(), updated_at = now()
   where id = p_id returning * into e;
  perform public.billing_log('estimate', e.id, 'voided', actor);
  return e;
end; $$;

-- ── Work orders ────────────────────────────────────────────────────────────
create or replace function public.billing_save_work_order(p jsonb)
returns public.billing_work_orders language plpgsql security definer set search_path = public as $$
declare
  actor uuid := public.billing_require_editor();
  w public.billing_work_orders;
  wid uuid := nullif(p->>'id', '')::uuid;
  next_status text := nullif(p->>'status', '');
begin
  if next_status = 'invoiced' then
    raise exception 'use "create invoice" to invoice a work order' using errcode = '22023';
  end if;
  if wid is null then
    perform public.billing_check_craft((p->>'customer_id')::uuid, nullif(p->>'craft_id', '')::uuid);
    insert into public.billing_work_orders (
      number, customer_id, craft_id, status, title, description, scheduled_date, created_by
    ) values (
      public.billing_next_number('WO'), (p->>'customer_id')::uuid, nullif(p->>'craft_id', '')::uuid,
      coalesce(next_status, 'open'), coalesce(p->>'title', ''), coalesce(p->>'description', ''),
      nullif(p->>'scheduled_date', '')::date, actor
    ) returning * into w;
    perform public.billing_log('work_order', w.id, 'created', actor);
  else
    select * into w from public.billing_work_orders where id = wid for update;
    if not found then raise exception 'work order not found' using errcode = 'P0002'; end if;
    if w.status = 'invoiced' then
      raise exception 'invoiced work orders cannot be changed' using errcode = '22023';
    end if;
    update public.billing_work_orders set
      status = coalesce(next_status, status),
      title = coalesce(p->>'title', title),
      description = coalesce(p->>'description', description),
      scheduled_date = case when p ? 'scheduled_date' then nullif(p->>'scheduled_date', '')::date else scheduled_date end,
      completed_at = case when coalesce(next_status, status) = 'completed' then coalesce(completed_at, now()) else completed_at end,
      updated_at = now()
    where id = wid returning * into w;
    perform public.billing_log('work_order', w.id, 'updated', actor,
      jsonb_build_object('status', w.status));
  end if;
  return w;
end; $$;

-- ── Invoices ───────────────────────────────────────────────────────────────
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
    due_date, tax_rate, created_by
  ) values (
    public.billing_next_number('INV'), w.customer_id, w.craft_id, w.estimate_id, w.id,
    coalesce(nullif(w.title, ''), e.title, ''), coalesce(e.notes, ''), s.invoice_terms,
    current_date + s.invoice_due_days, coalesce(e.tax_rate, s.default_tax_rate), actor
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
      number, customer_id, craft_id, title, notes, terms, due_date, tax_rate, created_by
    ) values (
      public.billing_next_number('INV'), cust, craft,
      coalesce(p->>'title', ''), coalesce(p->>'notes', ''),
      coalesce(p->>'terms', s.invoice_terms),
      coalesce(nullif(p->>'due_date', '')::date, current_date + s.invoice_due_days),
      coalesce(nullif(p->>'tax_rate', '')::numeric, s.default_tax_rate), actor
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
      updated_at = now()
    where id = iid returning * into i;
    perform public.billing_log('invoice', i.id, 'updated', actor);
  end if;
  if p ? 'items' then
    perform public.billing_replace_items('invoice', i.id, p->'items');
  end if;
  return public.billing_recompute_invoice(i.id);
end; $$;

create or replace function public.billing_mark_invoice_sent(p_id uuid)
returns public.billing_invoices language plpgsql security definer set search_path = public as $$
declare actor uuid := public.billing_require_manager(); i public.billing_invoices;
begin
  select * into i from public.billing_invoices where id = p_id for update;
  if not found then raise exception 'invoice not found' using errcode = 'P0002'; end if;
  if i.status = 'void' then
    raise exception 'void invoices cannot be sent' using errcode = '22023';
  end if;
  if i.total <= 0 then
    raise exception 'invoice % has no amount', i.number using errcode = '22023';
  end if;
  update public.billing_invoices
     set status = case when status = 'draft' then 'sent' else status end,
         sent_at = now(), updated_at = now()
   where id = p_id;
  perform public.billing_log('invoice', i.id, 'sent', actor);
  return public.billing_recompute_invoice(p_id);
end; $$;

create or replace function public.billing_void_invoice(p_id uuid)
returns public.billing_invoices language plpgsql security definer set search_path = public as $$
declare actor uuid := public.billing_require_manager(); i public.billing_invoices;
begin
  select * into i from public.billing_invoices where id = p_id for update;
  if i.amount_paid > 0 then
    raise exception 'refund payments before voiding an invoice' using errcode = '22023';
  end if;
  update public.billing_invoices set status = 'void', voided_at = now(), updated_at = now()
   where id = p_id returning * into i;
  perform public.billing_log('invoice', i.id, 'voided', actor);
  return i;
end; $$;

-- ── Payments (manual) ──────────────────────────────────────────────────────
create or replace function public.billing_record_payment(p jsonb)
returns public.billing_payments language plpgsql security definer set search_path = public as $$
declare
  actor uuid := public.billing_require_manager();
  pay public.billing_payments;
  inv public.billing_invoices;
  est public.billing_estimates;
  amt numeric := round((p->>'amount')::numeric, 2);
  m text := coalesce(nullif(p->>'method', ''), 'other');
begin
  if m = 'stripe' then
    raise exception 'Stripe payments are recorded automatically' using errcode = '22023';
  end if;
  if amt is null or amt <= 0 then
    raise exception 'amount must be positive' using errcode = '22023';
  end if;
  if nullif(p->>'invoice_id', '') is not null then
    select * into inv from public.billing_invoices where id = (p->>'invoice_id')::uuid for update;
    if not found then raise exception 'invoice not found' using errcode = 'P0002'; end if;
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
    perform public.billing_recompute_invoice(inv.id);
    perform public.billing_log('invoice', inv.id, 'payment_recorded', actor,
      jsonb_build_object('amount', amt, 'method', m));
  elsif nullif(p->>'estimate_id', '') is not null then
    select * into est from public.billing_estimates where id = (p->>'estimate_id')::uuid for update;
    if not found then raise exception 'estimate not found' using errcode = 'P0002'; end if;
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

-- Manual (non-Stripe) refund, or bookkeeping for a Stripe refund started by staff.
create or replace function public.billing_record_refund(p jsonb)
returns public.billing_refunds language plpgsql security definer set search_path = public as $$
declare
  actor uuid := public.billing_require_manager();
  pay public.billing_payments;
  r public.billing_refunds;
  amt numeric := round((p->>'amount')::numeric, 2);
begin
  select * into pay from public.billing_payments where id = (p->>'payment_id')::uuid for update;
  if not found then raise exception 'payment not found' using errcode = 'P0002'; end if;
  if amt is null or amt <= 0 or amt > pay.amount + pay.surcharge_amount - pay.refunded_amount then
    raise exception 'refund amount is not valid' using errcode = '22023';
  end if;
  if pay.method = 'stripe' then
    -- Stripe refund: amounts are settled by the charge.refunded webhook.
    insert into public.billing_refunds (payment_id, amount, reason, stripe_refund_id, status, created_by)
    values (pay.id, amt, coalesce(p->>'reason', ''), nullif(p->>'stripe_refund_id', ''), 'pending', actor)
    on conflict (stripe_refund_id) do update set reason = excluded.reason
    returning * into r;
  else
    insert into public.billing_refunds (payment_id, amount, reason, status, created_by)
    values (pay.id, amt, coalesce(p->>'reason', ''), 'succeeded', actor)
    returning * into r;
    update public.billing_payments set refunded_amount = refunded_amount + amt where id = pay.id;
    if pay.invoice_id is not null then perform public.billing_recompute_invoice(pay.invoice_id); end if;
    if pay.estimate_id is not null then perform public.billing_recompute_estimate(pay.estimate_id); end if;
  end if;
  perform public.billing_log(
    case when pay.invoice_id is not null then 'invoice' else 'estimate' end,
    coalesce(pay.invoice_id, pay.estimate_id), 'refund_started', actor,
    jsonb_build_object('amount', amt, 'method', pay.method));
  return r;
end; $$;

-- ── Stripe payment links ───────────────────────────────────────────────────
-- Prepare a link row; the app then creates the Stripe Checkout Session and
-- attaches it. purpose: deposit (estimate), balance / partial (invoice).
create or replace function public.billing_prepare_payment_link(
  p_doc_type text, p_doc_id uuid, p_purpose text, p_amount numeric default null
) returns public.billing_payment_links language plpgsql security definer set search_path = public as $$
declare
  actor uuid := public.billing_require_manager_or_service();
  s public.billing_settings;
  e public.billing_estimates;
  i public.billing_invoices;
  amt numeric;
  pct numeric;
  link public.billing_payment_links;
begin
  select * into s from public.billing_settings where id = 1;
  pct := case when s.card_surcharge_enabled then s.card_surcharge_percent else 0 end;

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
    p_doc_type, p_doc_id, p_purpose, amt, pct, round(amt * pct / 100, 2),
    amt + round(amt * pct / 100, 2), actor
  ) returning * into link;
  return link;
end; $$;

create or replace function public.billing_attach_checkout_session(
  p_link_id uuid, p_session_id text, p_url text, p_expires_at timestamptz
) returns public.billing_payment_links language plpgsql security definer set search_path = public as $$
declare link public.billing_payment_links;
begin
  perform public.billing_require_manager_or_service();
  if p_session_id !~ '^cs_(test|live)_[A-Za-z0-9]+$' then
    raise exception 'invalid checkout session id' using errcode = '22023';
  end if;
  if p_url !~ '^https://checkout\.stripe\.com/' then
    raise exception 'invalid checkout url' using errcode = '22023';
  end if;
  update public.billing_payment_links
     set stripe_checkout_session_id = p_session_id, url = p_url,
         expires_at = p_expires_at, status = 'open'
   where id = p_link_id and status = 'pending'
  returning * into link;
  if not found then raise exception 'payment link not found or already attached' using errcode = 'P0002'; end if;
  return link;
end; $$;

-- Webhook: checkout.session.completed (service only, idempotent).
create or replace function public.billing_record_stripe_checkout(
  p_event_id text, p_session_id text, p_payment_intent_id text,
  p_amount_total_cents bigint, p_customer_name text
) returns text language plpgsql security definer set search_path = public as $$
declare
  link public.billing_payment_links;
  pay public.billing_payments;
  e public.billing_estimates;
  i public.billing_invoices;
  cust uuid;
begin
  perform public.billing_require_service();
  insert into public.billing_stripe_events (event_id, type)
  values (p_event_id, 'checkout.session.completed')
  on conflict (event_id) do nothing;
  if not found then
    return 'duplicate_event';
  end if;

  select * into link from public.billing_payment_links
   where stripe_checkout_session_id = p_session_id for update;
  if not found then
    update public.billing_stripe_events set processed_at = now(), outcome = 'unknown_session'
     where event_id = p_event_id;
    return 'unknown_session';
  end if;
  if p_amount_total_cents <> round(link.total_charged * 100) then
    -- Recorded (not raised) so it is visible to staff and Stripe stops retrying.
    update public.billing_stripe_events
       set processed_at = now(),
           outcome = format('amount_mismatch: got %s cents, expected %s',
                            p_amount_total_cents, round(link.total_charged * 100))
     where event_id = p_event_id;
    perform public.billing_log(link.document_type, link.document_id, 'stripe_amount_mismatch', null,
      jsonb_build_object('session', p_session_id, 'cents', p_amount_total_cents));
    return 'amount_mismatch';
  end if;
  if exists (select 1 from public.billing_payments where stripe_payment_intent_id = p_payment_intent_id) then
    update public.billing_stripe_events set processed_at = now(), outcome = 'already_recorded'
     where event_id = p_event_id;
    return 'already_recorded';
  end if;

  if link.document_type = 'estimate' then
    select * into e from public.billing_estimates where id = link.document_id for update;
    cust := e.customer_id;
    insert into public.billing_payments (
      customer_id, estimate_id, invoice_id, purpose, method, amount, surcharge_amount,
      reference, stripe_checkout_session_id, stripe_payment_intent_id, payment_link_id
    ) values (
      cust, e.id,
      (select id from public.billing_invoices where estimate_id = e.id and status <> 'void' limit 1),
      'deposit', 'stripe', link.amount, link.surcharge_amount,
      'Stripe ' || p_payment_intent_id, p_session_id, p_payment_intent_id, link.id
    ) returning * into pay;
    -- Paying the deposit counts as accepting the estimate (owner decision).
    if e.status = 'sent' then
      perform public.billing_apply_acceptance(e.id, coalesce(nullif(p_customer_name, ''), 'Customer (card payment)'),
        '', 'deposit_payment', null);
    end if;
    perform public.billing_recompute_estimate(e.id);
    if pay.invoice_id is not null then perform public.billing_recompute_invoice(pay.invoice_id); end if;
    perform public.billing_log('estimate', e.id, 'deposit_paid_stripe', null,
      jsonb_build_object('amount', link.amount, 'surcharge', link.surcharge_amount));
  else
    select * into i from public.billing_invoices where id = link.document_id for update;
    insert into public.billing_payments (
      customer_id, invoice_id, estimate_id, purpose, method, amount, surcharge_amount,
      reference, stripe_checkout_session_id, stripe_payment_intent_id, payment_link_id
    ) values (
      i.customer_id, i.id, i.estimate_id, 'payment', 'stripe', link.amount, link.surcharge_amount,
      'Stripe ' || p_payment_intent_id, p_session_id, p_payment_intent_id, link.id
    ) returning * into pay;
    perform public.billing_recompute_invoice(i.id);
    perform public.billing_log('invoice', i.id, 'paid_stripe', null,
      jsonb_build_object('amount', link.amount, 'surcharge', link.surcharge_amount));
  end if;

  update public.billing_payment_links set status = 'completed', completed_at = now() where id = link.id;
  update public.billing_stripe_events set processed_at = now(), outcome = 'recorded'
   where event_id = p_event_id;
  return 'recorded';
end; $$;

-- Webhook: charge.refunded (service only, idempotent). amount_refunded is cumulative.
create or replace function public.billing_record_stripe_refund(
  p_event_id text, p_payment_intent_id text, p_amount_refunded_cents bigint, p_refund_ids text[]
) returns text language plpgsql security definer set search_path = public as $$
declare pay public.billing_payments; total_refunded numeric;
begin
  perform public.billing_require_service();
  insert into public.billing_stripe_events (event_id, type)
  values (p_event_id, 'charge.refunded')
  on conflict (event_id) do nothing;
  if not found then return 'duplicate_event'; end if;

  select * into pay from public.billing_payments
   where stripe_payment_intent_id = p_payment_intent_id for update;
  if not found then
    update public.billing_stripe_events set processed_at = now(), outcome = 'unknown_payment'
     where event_id = p_event_id;
    return 'unknown_payment';
  end if;
  total_refunded := least(round(p_amount_refunded_cents / 100.0, 2), pay.amount + pay.surcharge_amount);
  update public.billing_payments set refunded_amount = greatest(refunded_amount, total_refunded)
   where id = pay.id;
  update public.billing_refunds set status = 'succeeded'
   where payment_id = pay.id and stripe_refund_id = any (coalesce(p_refund_ids, array[]::text[]));
  -- Refunds issued from the Stripe dashboard have no row yet.
  insert into public.billing_refunds (payment_id, amount, reason, stripe_refund_id, status)
  select pay.id, 0, 'Recorded from Stripe', rid, 'succeeded'
  from unnest(coalesce(p_refund_ids, array[]::text[])) rid
  on conflict (stripe_refund_id) do nothing;
  if pay.invoice_id is not null then perform public.billing_recompute_invoice(pay.invoice_id); end if;
  if pay.estimate_id is not null then perform public.billing_recompute_estimate(pay.estimate_id); end if;
  perform public.billing_log(
    case when pay.invoice_id is not null then 'invoice' else 'estimate' end,
    coalesce(pay.invoice_id, pay.estimate_id), 'refunded_stripe', null,
    jsonb_build_object('refunded_total', total_refunded));
  update public.billing_stripe_events set processed_at = now(), outcome = 'recorded'
   where event_id = p_event_id;
  return 'recorded';
end; $$;

-- ── Email log ──────────────────────────────────────────────────────────────
create or replace function public.billing_log_email(
  p_doc_type text, p_doc_id uuid, p_to text, p_subject text,
  p_provider text, p_message_id text, p_status text, p_error text
) returns public.billing_email_log language plpgsql security definer set search_path = public as $$
declare actor uuid := public.billing_require_manager_or_service(); r public.billing_email_log;
begin
  insert into public.billing_email_log (
    document_type, document_id, to_email, subject, provider, provider_message_id, status, error, created_by
  ) values (p_doc_type, p_doc_id, p_to, p_subject, p_provider, p_message_id, p_status, p_error, actor)
  returning * into r;
  perform public.billing_log(p_doc_type, p_doc_id, 'email_' || p_status, actor,
    jsonb_build_object('to', p_to, 'provider', p_provider));
  return r;
end; $$;

-- ── Grants ─────────────────────────────────────────────────────────────────
do $$
declare
  f text;
begin
  -- Everything starts locked down.
  for f in
    select p.oid::regprocedure::text
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'billing\_%'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;

-- Staff-callable RPCs (each checks its own role).
grant execute on function public.billing_save_settings(jsonb) to authenticated;
grant execute on function public.billing_save_customer(jsonb) to authenticated;
grant execute on function public.billing_save_craft(jsonb) to authenticated;
grant execute on function public.billing_save_estimate(jsonb) to authenticated;
grant execute on function public.billing_mark_estimate_sent(uuid) to authenticated;
grant execute on function public.billing_accept_estimate_staff(uuid, text) to authenticated;
grant execute on function public.billing_void_estimate(uuid) to authenticated;
grant execute on function public.billing_save_work_order(jsonb) to authenticated;
grant execute on function public.billing_create_invoice_from_work_order(uuid) to authenticated;
grant execute on function public.billing_save_invoice(jsonb) to authenticated;
grant execute on function public.billing_mark_invoice_sent(uuid) to authenticated;
grant execute on function public.billing_void_invoice(uuid) to authenticated;
grant execute on function public.billing_record_payment(jsonb) to authenticated;
grant execute on function public.billing_record_refund(jsonb) to authenticated;
grant execute on function public.billing_prepare_payment_link(text, uuid, text, numeric) to authenticated;
grant execute on function public.billing_attach_checkout_session(uuid, text, text, timestamptz) to authenticated;
grant execute on function public.billing_log_email(text, uuid, text, text, text, text, text, text) to authenticated;
-- Read helper used by RLS-visible views/queries.
grant execute on function public.billing_payment_net_applied(public.billing_payments) to authenticated;
-- Service-only (accept by token, Stripe webhook) are intentionally NOT granted.
