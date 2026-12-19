-- Billing access by role and by creator (owner decisions, 2026-12-19).
--
--   owner, administrator ("manager"): see and edit every billing record,
--       record payments, refund, void, settings, approve customer-access
--       requests.
--   invoice_staff: create estimates and invoices, see only the documents
--       they created and the customers they added. Using any other customer
--       needs an access request approved by the owner or an administrator;
--       one approval covers ONE operation and expires after 24 hours.
--       May record cash / check / Zelle payments on their own invoices.
--       No refunds, no void, no settings.
--   editor, reviewer, viewer: no billing access unless also given
--       invoice_staff.
--
-- Every rule is enforced here (RLS for reads, SECURITY DEFINER RPCs for
-- writes). The app's own checks are only for showing or hiding buttons.

-- ── Role helpers ───────────────────────────────────────────────────────────
create or replace function public.billing_is_manager()
returns boolean language sql stable security definer set search_path = public as $$
  select public.media_has_role('owner'::public.media_role)
      or public.media_has_role('administrator'::public.media_role);
$$;

create or replace function public.billing_is_invoice_staff()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from unnest(public.media_current_roles()) as r(role)
    where r.role::text = 'invoice_staff'
  );
$$;

create or replace function public.billing_is_member()
returns boolean language sql stable security definer set search_path = public as $$
  select public.billing_is_manager() or public.billing_is_invoice_staff();
$$;

-- Any billing member (was: any media role).
create or replace function public.billing_require_staff()
returns uuid language plpgsql stable security definer set search_path = public as $$
declare uid uuid := public.media_require_auth();
begin
  if not public.billing_is_member() then
    raise exception 'permission denied: billing staff only' using errcode = '42501';
  end if;
  return uid;
end; $$;

-- Anyone who may create billing documents: owner, administrator, invoice
-- staff (was: owner, administrator, editor). Ownership is checked per call.
create or replace function public.billing_require_editor()
returns uuid language plpgsql stable security definer set search_path = public as $$
declare uid uuid := public.media_require_auth();
begin
  if not public.billing_is_member() then
    raise exception 'permission denied: billing role required' using errcode = '42501';
  end if;
  return uid;
end; $$;

-- ── Customer access requests (one approved operation each) ─────────────────
create table if not exists public.billing_access_requests (
  id uuid primary key default gen_random_uuid(),
  requester uuid not null,
  customer_id uuid not null references public.billing_customers(id) on delete restrict,
  operation text not null
    check (operation in ('create_estimate', 'create_invoice', 'record_payment')),
  note text not null default '' check (length(note) <= 500),
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'denied', 'used', 'expired')),
  created_at timestamptz not null default now(),
  decided_by uuid,
  decided_at timestamptz,
  decided_via text check (decided_via is null or decided_via in ('app', 'email')),
  expires_at timestamptz,             -- approval is valid until this time
  used_at timestamptz,
  used_on_type text check (used_on_type is null or used_on_type in ('estimate', 'invoice', 'payment')),
  used_on_id uuid,
  -- Email Approve/Deny link: only the SHA-256 hash is stored; the link works
  -- once, for a signed-in approver, until email_token_expires_at.
  email_token_hash text unique,
  email_token_expires_at timestamptz,
  email_token_used_at timestamptz
);
create index if not exists billing_access_requests_requester_idx
  on public.billing_access_requests (requester, status);
create index if not exists billing_access_requests_pending_idx
  on public.billing_access_requests (status, created_at) where status = 'pending';

-- Customer the current user may USE (put on a new document) without asking.
create or replace function public.billing_customer_owned(p_customer uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.billing_is_manager() or exists (
    select 1 from public.billing_customers c
    where c.id = p_customer and c.created_by = auth.uid()
  );
$$;

-- An approved, unused, unexpired grant for this user/customer/operation.
create or replace function public.billing_open_grant(p_customer uuid, p_operation text)
returns public.billing_access_requests language sql stable security definer set search_path = public as $$
  select * from public.billing_access_requests
  where requester = auth.uid() and customer_id = p_customer and operation = p_operation
    and status = 'approved' and used_at is null and expires_at > now()
  order by decided_at
  limit 1;
$$;

-- Customer the current user may SEE: their own, one they hold an open grant
-- for, or one that is on a document they created.
create or replace function public.billing_customer_visible(p_customer uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.billing_is_manager()
    or (public.billing_is_invoice_staff() and (
      exists (select 1 from public.billing_customers c
              where c.id = p_customer and c.created_by = auth.uid())
      or exists (select 1 from public.billing_access_requests r
                 where r.requester = auth.uid() and r.customer_id = p_customer
                   and r.status = 'approved' and r.used_at is null and r.expires_at > now())
      or exists (select 1 from public.billing_estimates e
                 where e.customer_id = p_customer and e.created_by = auth.uid())
      or exists (select 1 from public.billing_invoices i
                 where i.customer_id = p_customer and i.created_by = auth.uid())
    ));
$$;

-- Use a customer for one operation. Own customer (or manager): free.
-- Otherwise the matching grant is consumed, or the call is refused.
create or replace function public.billing_use_customer(
  p_customer uuid, p_operation text, p_used_type text, p_used_id uuid
) returns void language plpgsql security definer set search_path = public as $$
declare g public.billing_access_requests;
begin
  if public.billing_customer_owned(p_customer) then return; end if;
  g := public.billing_open_grant(p_customer, p_operation);
  if g.id is null then
    raise exception 'permission denied: ask the owner or an administrator for access to this customer'
      using errcode = '42501';
  end if;
  update public.billing_access_requests
     set status = 'used', used_at = now(), used_on_type = p_used_type, used_on_id = p_used_id
   where id = g.id;
  perform public.billing_log('access_request', g.id, 'used', auth.uid(),
    jsonb_build_object('operation', p_operation, 'on', p_used_type, 'id', p_used_id));
end; $$;

-- Document created by the current user, or the user is a manager.
create or replace function public.billing_doc_visible(p_type text, p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.billing_is_manager() or (public.billing_is_invoice_staff() and (
    (p_type = 'estimate' and exists (select 1 from public.billing_estimates
       where id = p_id and created_by = auth.uid()))
    or (p_type = 'invoice' and exists (select 1 from public.billing_invoices
       where id = p_id and created_by = auth.uid()))
    or (p_type = 'work_order' and exists (select 1 from public.billing_work_orders
       where id = p_id and created_by = auth.uid()))
    or (p_type = 'customer' and public.billing_customer_visible(p_id))
    or (p_type = 'access_request' and exists (select 1 from public.billing_access_requests
       where id = p_id and requester = auth.uid()))
    -- receipts are logged against the estimate or invoice id
    or (p_type = 'receipt' and (
         exists (select 1 from public.billing_estimates where id = p_id and created_by = auth.uid())
      or exists (select 1 from public.billing_invoices where id = p_id and created_by = auth.uid())))
  ));
$$;

create or replace function public.billing_require_doc(p_type text, p_id uuid)
returns uuid language plpgsql stable security definer set search_path = public as $$
declare uid uuid := public.billing_require_staff();
begin
  if not public.billing_doc_visible(p_type, p_id) then
    -- Same answer as "not found": no hint that the document exists.
    raise exception '% not found', replace(p_type, '_', ' ') using errcode = 'P0002';
  end if;
  return uid;
end; $$;

-- ── Row level security: reads ──────────────────────────────────────────────
do $$
declare t text;
begin
  foreach t in array array[
    'billing_settings', 'billing_customers', 'billing_crafts',
    'billing_estimates', 'billing_work_orders', 'billing_invoices',
    'billing_line_items', 'billing_payments', 'billing_refunds',
    'billing_payment_links', 'billing_email_log', 'billing_activity'
  ] loop
    execute format('drop policy if exists %I on public.%I', t || '_staff_select', t);
    execute format('drop policy if exists %I on public.%I', t || '_member_select', t);
  end loop;
end $$;

alter table public.billing_access_requests enable row level security;
revoke all on table public.billing_access_requests from public, anon;
revoke insert, update, delete on table public.billing_access_requests from authenticated;
grant select on table public.billing_access_requests to authenticated;
drop policy if exists billing_access_requests_member_select on public.billing_access_requests;
create policy billing_access_requests_member_select on public.billing_access_requests
  for select to authenticated
  using (public.billing_is_manager() or requester = auth.uid());

create policy billing_settings_member_select on public.billing_settings
  for select to authenticated using (public.billing_is_member());
create policy billing_customers_member_select on public.billing_customers
  for select to authenticated using (public.billing_customer_visible(id));
create policy billing_crafts_member_select on public.billing_crafts
  for select to authenticated using (public.billing_customer_visible(customer_id));
create policy billing_estimates_member_select on public.billing_estimates
  for select to authenticated
  using (public.billing_is_manager() or (public.billing_is_invoice_staff() and created_by = auth.uid()));
create policy billing_invoices_member_select on public.billing_invoices
  for select to authenticated
  using (public.billing_is_manager() or (public.billing_is_invoice_staff() and created_by = auth.uid()));
create policy billing_work_orders_member_select on public.billing_work_orders
  for select to authenticated
  using (public.billing_is_manager() or (public.billing_is_invoice_staff() and created_by = auth.uid()));
create policy billing_line_items_member_select on public.billing_line_items
  for select to authenticated using (public.billing_doc_visible(document_type, document_id));
create policy billing_payments_member_select on public.billing_payments
  for select to authenticated
  using (public.billing_is_manager()
      or (invoice_id is not null and public.billing_doc_visible('invoice', invoice_id))
      or (estimate_id is not null and public.billing_doc_visible('estimate', estimate_id)));
create policy billing_refunds_member_select on public.billing_refunds
  for select to authenticated
  using (public.billing_is_manager() or exists (
    select 1 from public.billing_payments p where p.id = payment_id
      and ((p.invoice_id is not null and public.billing_doc_visible('invoice', p.invoice_id))
        or (p.estimate_id is not null and public.billing_doc_visible('estimate', p.estimate_id)))));
create policy billing_payment_links_member_select on public.billing_payment_links
  for select to authenticated using (public.billing_doc_visible(document_type, document_id));
create policy billing_email_log_member_select on public.billing_email_log
  for select to authenticated using (public.billing_doc_visible(document_type, document_id));
create policy billing_activity_member_select on public.billing_activity
  for select to authenticated using (public.billing_doc_visible(document_type, document_id));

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
    -- Staff edit only customers they added.
    if not public.billing_customer_owned(cid) then
      raise exception 'customer not found' using errcode = 'P0002';
    end if;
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
declare actor uuid := public.billing_require_editor(); r public.billing_crafts; rid uuid; cust uuid;
begin
  rid := nullif(p->>'id', '')::uuid;
  if rid is null then
    cust := (p->>'customer_id')::uuid;
  else
    select customer_id into cust from public.billing_crafts where id = rid;
  end if;
  if cust is null or not public.billing_customer_owned(cust) then
    raise exception 'customer not found' using errcode = 'P0002';
  end if;
  if rid is null then
    insert into public.billing_crafts (
      customer_id, kind, name, make, model, year, length_ft, identifier, location, notes, created_by
    ) values (
      cust, coalesce(nullif(p->>'kind', ''), 'marine'),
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
  end if;
  return r;
end; $$;

-- Customer search for the editor's autofill. Customers the caller may use
-- come back in full; others show only name and city, so staff can ask for
-- access without seeing contact details. Others match on name only, so a
-- phone or email search cannot confirm who a number belongs to.
create or replace function public.billing_search_customers(p_query text, p_limit integer default 12)
returns table (
  id uuid, display_name text, city text, accessible boolean, grant_operations text[],
  company_name text, email text, phone text
) language plpgsql stable security definer set search_path = public as $$
declare
  q text := lower(trim(coalesce(p_query, '')));
  lim integer := least(greatest(coalesce(p_limit, 12), 1), 50);
begin
  perform public.billing_require_staff();
  if length(q) < 2 then return; end if;
  return query
  with candidates as (
    select c.*,
      public.billing_customer_owned(c.id) as owned,
      array(select r.operation from public.billing_access_requests r
            where r.requester = auth.uid() and r.customer_id = c.id and r.status = 'approved'
              and r.used_at is null and r.expires_at > now()) as ops
    from public.billing_customers c
    where c.archived_at is null
  )
  select c.id, c.display_name, c.city,
         (c.owned or cardinality(c.ops) > 0) as accessible, c.ops,
         case when c.owned or cardinality(c.ops) > 0 then c.company_name end,
         case when c.owned or cardinality(c.ops) > 0 then c.email end,
         case when c.owned or cardinality(c.ops) > 0 then c.phone end
  from candidates c
  where lower(c.display_name) like '%' || q || '%'
     or ((c.owned or cardinality(c.ops) > 0) and (
          lower(c.company_name) like '%' || q || '%'
       or lower(c.email) like '%' || q || '%'
       or regexp_replace(c.phone, '\D', '', 'g') like '%' || nullif(regexp_replace(q, '\D', '', 'g'), '') || '%'))
  order by (c.owned or cardinality(c.ops) > 0) desc, lower(c.display_name)
  limit lim;
end; $$;

create or replace function public.billing_request_customer_access(
  p_customer uuid, p_operation text, p_note text, p_email_token_hash text
) returns public.billing_access_requests language plpgsql security definer set search_path = public as $$
declare
  actor uuid := public.billing_require_staff();
  r public.billing_access_requests;
begin
  if public.billing_is_manager() then
    raise exception 'owners and administrators do not need access requests' using errcode = '22023';
  end if;
  if p_operation not in ('create_estimate', 'create_invoice', 'record_payment') then
    raise exception 'unknown operation' using errcode = '22023';
  end if;
  if not exists (select 1 from public.billing_customers where id = p_customer and archived_at is null) then
    raise exception 'customer not found' using errcode = 'P0002';
  end if;
  if public.billing_customer_owned(p_customer) then
    raise exception 'you already have access to this customer' using errcode = '22023';
  end if;
  -- One open request per customer and operation at a time.
  select * into r from public.billing_access_requests
   where requester = actor and customer_id = p_customer and operation = p_operation
     and status = 'pending';
  if found then return r; end if;
  if (select count(*) from public.billing_access_requests
      where requester = actor and created_at > now() - interval '1 hour') >= 20 then
    raise exception 'too many access requests in the last hour' using errcode = '22023';
  end if;
  insert into public.billing_access_requests (
    requester, customer_id, operation, note, email_token_hash, email_token_expires_at
  ) values (
    actor, p_customer, p_operation, left(coalesce(p_note, ''), 500),
    nullif(p_email_token_hash, ''), now() + interval '72 hours'
  ) returning * into r;
  perform public.billing_log('access_request', r.id, 'requested', actor,
    jsonb_build_object('customer', p_customer, 'operation', p_operation));
  return r;
end; $$;

create or replace function public.billing_decide_access_request(p_id uuid, p_approve boolean)
returns public.billing_access_requests language plpgsql security definer set search_path = public as $$
declare actor uuid := public.billing_require_manager(); r public.billing_access_requests;
begin
  select * into r from public.billing_access_requests where id = p_id for update;
  if not found then raise exception 'request not found' using errcode = 'P0002'; end if;
  if r.status <> 'pending' then
    raise exception 'this request was already %', r.status using errcode = '22023';
  end if;
  update public.billing_access_requests set
    status = case when p_approve then 'approved' else 'denied' end,
    decided_by = actor, decided_at = now(), decided_via = 'app',
    expires_at = case when p_approve then now() + interval '24 hours' end,
    email_token_used_at = coalesce(email_token_used_at, now())
  where id = p_id returning * into r;
  perform public.billing_log('access_request', r.id, r.status, actor,
    jsonb_build_object('via', 'app'));
  return r;
end; $$;

-- Email link: the token is single-use and expires; a signed-in owner or
-- administrator must still be the one deciding.
create or replace function public.billing_decide_access_request_by_token(
  p_token_hash text, p_approve boolean
) returns public.billing_access_requests language plpgsql security definer set search_path = public as $$
declare actor uuid := public.billing_require_manager(); r public.billing_access_requests;
begin
  select * into r from public.billing_access_requests
   where email_token_hash = p_token_hash and length(coalesce(p_token_hash, '')) = 64
   for update;
  if not found then raise exception 'this link is not valid' using errcode = 'P0002'; end if;
  if r.email_token_used_at is not null then
    raise exception 'this link was already used' using errcode = '22023';
  end if;
  if r.email_token_expires_at < now() then
    raise exception 'this link has expired' using errcode = '22023';
  end if;
  if r.status <> 'pending' then
    raise exception 'this request was already %', r.status using errcode = '22023';
  end if;
  update public.billing_access_requests set
    status = case when p_approve then 'approved' else 'denied' end,
    decided_by = actor, decided_at = now(), decided_via = 'email',
    expires_at = case when p_approve then now() + interval '24 hours' end,
    email_token_used_at = now()
  where id = r.id returning * into r;
  perform public.billing_log('access_request', r.id, r.status, actor,
    jsonb_build_object('via', 'email'));
  return r;
end; $$;

-- Read a request by its email token (to show the confirm page). Managers only.
create or replace function public.billing_access_request_by_token(p_token_hash text)
returns public.billing_access_requests language plpgsql stable security definer set search_path = public as $$
declare r public.billing_access_requests;
begin
  perform public.billing_require_manager();
  select * into r from public.billing_access_requests
   where email_token_hash = p_token_hash and length(coalesce(p_token_hash, '')) = 64;
  return r;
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

create or replace function public.billing_mark_estimate_sent(p_id uuid)
returns public.billing_estimates language plpgsql security definer set search_path = public as $$
declare actor uuid := public.billing_require_doc('estimate', p_id); e public.billing_estimates;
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

create or replace function public.billing_accept_estimate_staff(p_id uuid, p_name text)
returns public.billing_estimates language plpgsql security definer set search_path = public as $$
declare actor uuid := public.billing_require_doc('estimate', p_id);
begin
  return public.billing_apply_acceptance(p_id, p_name, '', 'staff', actor);
end; $$;

-- One click: estimate → invoice. Accepts the estimate if it is not yet
-- (recorded as accepted by staff), creates its work order, then the invoice
-- with the same customer, vessel, lines, tax and surcharge, crediting any
-- deposit. Converting again returns the same invoice: one invoice per
-- estimate (work orders are unique per estimate, invoices per work order).
create or replace function public.billing_convert_estimate_to_invoice(p_id uuid)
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
  if e.status = 'draft' then
    update public.billing_estimates set status = 'sent', updated_at = now() where id = e.id;
  end if;
  if e.status <> 'accepted' then
    perform public.billing_apply_acceptance(e.id, 'Converted to invoice', '', 'staff', actor);
  end if;
  w := public.billing_work_order_from_estimate(e.id, actor);
  return public.billing_invoice_from_work_order_internal(w.id, actor);
end; $$;

-- ── Work orders & invoices ─────────────────────────────────────────────────
-- A work order and invoice made from an estimate belong to whoever created
-- the estimate, even when the deposit webhook or a manager triggers them, so
-- staff keep seeing their own job from estimate to invoice.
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
    e.notes, coalesce(e.created_by, p_actor)
  ) returning * into w;
  update public.billing_estimates set work_order_id = w.id, updated_at = now() where id = e.id;
  perform public.billing_log('work_order', w.id, 'created_from_estimate', p_actor,
    jsonb_build_object('estimate', e.number));
  return w;
end; $$;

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
    if not public.billing_customer_owned((p->>'customer_id')::uuid) then
      raise exception 'customer not found' using errcode = 'P0002';
    end if;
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
    perform public.billing_require_doc('work_order', wid);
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

-- Shared by "create invoice" on a work order and estimate conversion. The
-- invoice belongs to the person who created it.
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
    due_date, tax_rate, surcharge_percent, created_by
  ) values (
    public.billing_next_number('INV'), w.customer_id, w.craft_id, w.estimate_id, w.id,
    coalesce(nullif(w.title, ''), e.title, ''), coalesce(e.notes, ''), s.invoice_terms,
    current_date + s.invoice_due_days, coalesce(e.tax_rate, s.default_tax_rate),
    coalesce(e.surcharge_percent, public.billing_default_surcharge(s)),
    coalesce(w.created_by, p_actor)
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

create or replace function public.billing_create_invoice_from_work_order(p_work_order_id uuid)
returns public.billing_invoices language plpgsql security definer set search_path = public as $$
declare actor uuid := public.billing_require_doc('work_order', p_work_order_id);
begin
  return public.billing_invoice_from_work_order_internal(p_work_order_id, actor);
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
  update public.billing_invoices
     set status = case when status = 'draft' then 'sent' else status end,
         sent_at = now(), updated_at = now()
   where id = p_id;
  perform public.billing_log('invoice', i.id, 'sent', actor);
  return public.billing_recompute_invoice(p_id);
end; $$;

-- ── Payments ───────────────────────────────────────────────────────────────
-- Managers: any method on any document. Invoice staff: cash, check or Zelle,
-- on documents they created, or once on another customer's document with an
-- approved "record_payment" request. Refunds stay manager-only.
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
  if not mgr and m not in ('cash', 'check', 'zelle') then
    raise exception 'permission denied: staff can record cash, check or Zelle payments'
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

-- Consume a specific grant (no "owned customer" shortcut): used where the
-- document, not the customer, decides ownership.
create or replace function public.billing_use_customer_grant(
  p_customer uuid, p_operation text, p_used_type text, p_used_id uuid
) returns void language plpgsql security definer set search_path = public as $$
declare g public.billing_access_requests;
begin
  g := public.billing_open_grant(p_customer, p_operation);
  if g.id is null then
    raise exception 'permission denied: ask the owner or an administrator for access to this customer'
      using errcode = '42501';
  end if;
  update public.billing_access_requests
     set status = 'used', used_at = now(), used_on_type = p_used_type, used_on_id = p_used_id
   where id = g.id;
  perform public.billing_log('access_request', g.id, 'used', auth.uid(),
    jsonb_build_object('operation', p_operation, 'on', p_used_type, 'id', p_used_id));
end; $$;

-- Payment links: managers and server code, or staff on their own documents.
create or replace function public.billing_require_link_actor(p_doc_type text, p_doc_id uuid)
returns uuid language plpgsql stable security definer set search_path = public as $$
begin
  if public.media_is_service_context() then return null; end if;
  return public.billing_require_doc(p_doc_type, p_doc_id);
end; $$;

create or replace function public.billing_log_email(
  p_doc_type text, p_doc_id uuid, p_to text, p_subject text,
  p_provider text, p_message_id text, p_status text, p_error text
) returns public.billing_email_log language plpgsql security definer set search_path = public as $$
declare actor uuid := public.billing_require_link_actor(
  case when p_doc_type = 'receipt' then 'invoice' else p_doc_type end, p_doc_id);
  r public.billing_email_log;
begin
  insert into public.billing_email_log (
    document_type, document_id, to_email, subject, provider, provider_message_id, status, error, created_by
  ) values (p_doc_type, p_doc_id, p_to, p_subject, p_provider, p_message_id, p_status, p_error, actor)
  returning * into r;
  perform public.billing_log(p_doc_type, p_doc_id, 'email_' || p_status, actor,
    jsonb_build_object('to', p_to, 'provider', p_provider));
  return r;
end; $$;

-- Access-request emails are logged against the request.
alter table public.billing_email_log drop constraint if exists billing_email_log_document_type_check;
alter table public.billing_email_log add constraint billing_email_log_document_type_check
  check (document_type in ('estimate', 'invoice', 'receipt', 'access_request'));

create or replace function public.billing_log_access_email(
  p_request uuid, p_to text, p_subject text, p_provider text, p_message_id text,
  p_status text, p_error text
) returns void language plpgsql security definer set search_path = public as $$
declare actor uuid := public.billing_require_staff();
begin
  if not public.billing_doc_visible('access_request', p_request) then
    raise exception 'request not found' using errcode = 'P0002';
  end if;
  insert into public.billing_email_log (
    document_type, document_id, to_email, subject, provider, provider_message_id, status, error, created_by
  ) values ('access_request', p_request, p_to, p_subject, p_provider, p_message_id, p_status, p_error, actor);
end; $$;

-- Who gets the request emails: active owners and administrators.
create or replace function public.billing_approver_emails()
returns table (email text) language sql stable security definer set search_path = public as $$
  select distinct u.email
  from public.media_users u
  join public.media_user_roles r on r.user_id = u.id
  where r.revoked_at is null and u.is_active and u.archived_at is null
    and r.role::text in ('owner', 'administrator')
    and u.email not like '%@media.local'
    and public.billing_is_member();
$$;

-- Requester's email, for the outcome message. Managers only.
create or replace function public.billing_requester_email(p_request uuid)
returns text language sql stable security definer set search_path = public as $$
  select u.email from public.billing_access_requests r
  join public.media_users u on u.id = r.requester
  where r.id = p_request and public.billing_is_manager() and u.email not like '%@media.local';
$$;

-- ── Grants ─────────────────────────────────────────────────────────────────
do $$
declare f text;
begin
  for f in
    select p.oid::regprocedure::text
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'billing\_%'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;

-- Used inside RLS policies, so the signed-in role must be able to call them.
grant execute on function public.billing_is_manager() to authenticated;
grant execute on function public.billing_is_invoice_staff() to authenticated;
grant execute on function public.billing_is_member() to authenticated;
grant execute on function public.billing_customer_visible(uuid) to authenticated;
grant execute on function public.billing_doc_visible(text, uuid) to authenticated;
grant execute on function public.billing_payment_net_applied(public.billing_payments) to authenticated;

-- Staff-callable RPCs (each checks its own role and ownership).
grant execute on function public.billing_save_settings(jsonb) to authenticated;
grant execute on function public.billing_save_customer(jsonb) to authenticated;
grant execute on function public.billing_save_craft(jsonb) to authenticated;
grant execute on function public.billing_search_customers(text, integer) to authenticated;
grant execute on function public.billing_request_customer_access(uuid, text, text, text) to authenticated;
grant execute on function public.billing_decide_access_request(uuid, boolean) to authenticated;
grant execute on function public.billing_decide_access_request_by_token(text, boolean) to authenticated;
grant execute on function public.billing_access_request_by_token(text) to authenticated;
grant execute on function public.billing_approver_emails() to authenticated;
grant execute on function public.billing_requester_email(uuid) to authenticated;
grant execute on function public.billing_log_access_email(uuid, text, text, text, text, text, text) to authenticated;
grant execute on function public.billing_save_estimate(jsonb) to authenticated;
grant execute on function public.billing_mark_estimate_sent(uuid) to authenticated;
grant execute on function public.billing_accept_estimate_staff(uuid, text) to authenticated;
grant execute on function public.billing_convert_estimate_to_invoice(uuid) to authenticated;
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
-- Service-only functions (accept by token, Stripe webhook) stay ungranted.
