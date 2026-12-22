-- Helpers used by RLS. SECURITY DEFINER so they can read profiles without recursion.
create function public.auth_store() returns uuid language sql stable security definer set search_path=public as
$$ select store_id from public.profiles where id=auth.uid() and active $$;
create function public.auth_role() returns public.app_role language sql stable security definer set search_path=public as
$$ select role from public.profiles where id=auth.uid() and active $$;
create function public.is_manager() returns boolean language sql stable security definer set search_path=public as
$$ select coalesce((select role in ('owner','manager') from public.profiles where id=auth.uid() and active), false) $$;
create function public.is_owner() returns boolean language sql stable security definer set search_path=public as
$$ select coalesce((select role='owner' from public.profiles where id=auth.uid() and active), false) $$;

do $$
declare t text;
begin
  -- Tables every active staff member may read.
  foreach t in array array['store_settings','categories','products','product_variants','customers','sales','sale_items','sale_payments','shifts'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select to authenticated using (store_id = public.auth_store())', t||'_read', t);
  end loop;
  -- Manager/owner only (costs, suppliers, stock history, returns, expenses).
  foreach t in array array['suppliers','variant_costs','cost_history','price_history','purchases','purchase_items','supplier_payments','purchase_returns','stock_movements','stock_counts','stock_count_items','sale_item_costs','returns','return_items','expense_categories','expenses','shift_cash_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select to authenticated using (store_id = public.auth_store() and public.is_manager())', t||'_read', t);
  end loop;
  -- No client access at all (internal only).
  foreach t in array array['code_sequences','code_registry','counters','ai_requests','approval_pins'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

alter table public.stores enable row level security;
create policy stores_read on public.stores for select to authenticated using (id = public.auth_store());
alter table public.profiles enable row level security;
create policy profiles_read on public.profiles for select to authenticated using (id = auth.uid() or (store_id = public.auth_store() and public.is_manager()));
alter table public.audit_log enable row level security;
create policy audit_read on public.audit_log for select to authenticated using (store_id = public.auth_store() and public.is_owner());

-- Clients never write tables directly: every mutation goes through a validated RPC.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
grant select on public.stores, public.profiles, public.store_settings, public.categories, public.products, public.product_variants,
  public.customers, public.sales, public.sale_items, public.sale_payments, public.shifts,
  public.suppliers, public.variant_costs, public.cost_history, public.price_history, public.purchases, public.purchase_items,
  public.supplier_payments, public.purchase_returns, public.stock_movements, public.stock_counts, public.stock_count_items,
  public.sale_item_costs, public.returns, public.return_items, public.expense_categories, public.expenses, public.shift_cash_events,
  public.audit_log to authenticated;
-- Cashiers pass RLS on products etc. but must never see cost tables: those policies require is_manager().
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function public.auth_store(), public.auth_role(), public.is_manager(), public.is_owner() to authenticated;
