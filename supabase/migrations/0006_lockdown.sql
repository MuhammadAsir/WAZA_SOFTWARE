-- Final lockdown (runs last so it also covers objects created by earlier migrations).
-- Supabase auto-grants new objects to anon/authenticated; remove that and grant only what clients need.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
grant select on public.stores, public.profiles, public.store_settings, public.categories, public.products, public.product_variants,
  public.customers, public.sales, public.sale_items, public.sale_payments, public.shifts,
  public.suppliers, public.variant_costs, public.cost_history, public.price_history, public.purchases, public.purchase_items,
  public.supplier_payments, public.purchase_returns, public.stock_movements, public.stock_counts, public.stock_count_items,
  public.sale_item_costs, public.returns, public.return_items, public.expense_categories, public.expenses, public.shift_cash_events,
  public.audit_log to authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid=p.pronamespace
           where n.nspname='public' and p.proname not like '\_%' and p.proname not in ('provision_owner') and p.prokind='f' loop
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
end $$;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
