-- Billing: clear the Supabase advisor warnings raised by the Phase 1 billing objects.
-- No behaviour change: same function results, same policy logic, extra indexes only.

-- 1. Pin search_path on the pure SQL helpers (advisor 0011 function_search_path_mutable).
alter function public.billing_payment_net_applied(public.billing_payments) set search_path = public;
alter function public.billing_default_surcharge(public.billing_settings) set search_path = public;
alter function public.billing_sell_price(numeric, numeric) set search_path = public;

-- billing_sell_price is only called from billing RPCs and staff sessions; anon never needs it.
revoke all on function public.billing_sell_price(numeric, numeric) from public, anon;
grant execute on function public.billing_sell_price(numeric, numeric) to authenticated, service_role;

-- 2. Cover every billing foreign key with an index (advisor 0001 unindexed_foreign_keys).
create index if not exists billing_access_requests_customer_idx on public.billing_access_requests (customer_id);
create index if not exists billing_estimates_craft_idx          on public.billing_estimates (craft_id);
create index if not exists billing_estimates_work_order_idx     on public.billing_estimates (work_order_id);
create index if not exists billing_invoices_craft_idx           on public.billing_invoices (craft_id);
create index if not exists billing_invoices_estimate_idx        on public.billing_invoices (estimate_id);
create index if not exists billing_line_costs_supply_idx        on public.billing_line_costs (supply_id);
create index if not exists billing_line_items_supply_idx        on public.billing_line_items (supply_id);
create index if not exists billing_payments_customer_idx        on public.billing_payments (customer_id);
create index if not exists billing_payments_link_idx            on public.billing_payments (payment_link_id);
create index if not exists billing_refunds_payment_idx          on public.billing_refunds (payment_id);
create index if not exists billing_supplies_supplier_idx        on public.billing_supplies (supplier_id);
create index if not exists billing_work_orders_craft_idx        on public.billing_work_orders (craft_id);
create index if not exists billing_work_orders_customer_idx     on public.billing_work_orders (customer_id);
create index if not exists billing_work_orders_invoice_idx      on public.billing_work_orders (invoice_id);

-- 3. Evaluate auth.uid() once per statement, not per row (advisor 0003 auth_rls_initplan).
--    Same conditions as 20261219130001_billing_staff_access.sql.
alter policy billing_access_requests_member_select on public.billing_access_requests
  using (public.billing_is_manager() or requester = (select auth.uid()));
alter policy billing_estimates_member_select on public.billing_estimates
  using (public.billing_is_manager() or (public.billing_is_invoice_staff() and created_by = (select auth.uid())));
alter policy billing_invoices_member_select on public.billing_invoices
  using (public.billing_is_manager() or (public.billing_is_invoice_staff() and created_by = (select auth.uid())));
alter policy billing_work_orders_member_select on public.billing_work_orders
  using (public.billing_is_manager() or (public.billing_is_invoice_staff() and created_by = (select auth.uid())));
