-- Re-applies the access model after 0007/0008 added tables and functions. Safe to run once, last.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
grant select on public.stores, public.profiles, public.store_settings, public.categories, public.products, public.product_variants,
  public.customers, public.sales, public.sale_items, public.sale_payments, public.shifts,
  public.suppliers, public.variant_costs, public.cost_history, public.price_history, public.purchases, public.purchase_items,
  public.supplier_payments, public.purchase_returns, public.stock_movements, public.stock_counts, public.stock_count_items,
  public.sale_item_costs, public.returns, public.return_items, public.expense_categories, public.expenses, public.shift_cash_events, public.audit_log,
  public.product_images, public.collections, public.product_collections, public.promotions, public.delivery_options, public.storefront_content,
  public.orders, public.order_items, public.stock_reservations, public.payment_attempts, public.order_refunds, public.order_status_history, public.order_notes, public.return_requests
  to authenticated;

revoke execute on all functions in schema public from public, anon, authenticated;
do $$
declare f record;
  anon_fns text[] := array['store_info','store_catalog','store_product','store_collections','store_filters','store_quote','track_order','customer_cancel_order','request_return'];
  svc_fns text[] := array['place_order','payment_config','create_payment_attempt','record_payment_session','find_payment_attempt','order_for_payment','apply_payment_result','sweep_orders','latest_payment_attempt'];
begin
  for f in select p.proname, p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prokind='f' loop
    if f.proname = any(anon_fns) then
      execute format('grant execute on function %s to anon, authenticated', f.sig);
    elsif f.proname = any(svc_fns) then
      if exists (select 1 from pg_roles where rolname='service_role') then execute format('grant execute on function %s to service_role', f.sig); end if;
    elsif f.proname like '\_%' or f.proname = 'provision_owner' then
      null; -- internal only
    else
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end $$;
-- RLS helpers must stay callable by the policies' callers.
grant execute on function public.auth_store(), public.auth_role(), public.is_manager(), public.is_owner() to authenticated;
-- Product photos are public-read; managers write (already set in 0005).
