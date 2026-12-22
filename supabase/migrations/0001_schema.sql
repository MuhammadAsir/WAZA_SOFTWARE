-- WAZA schema. Money: numeric(14,2). Average cost: numeric(14,4) (round half away from zero).
create extension if not exists pgcrypto;
create type public.app_role as enum ('owner','manager','cashier');

create table public.stores (id uuid primary key default gen_random_uuid(), name text not null, created_at timestamptz not null default now());

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  store_id uuid references public.stores(id),
  email text, full_name text,
  role public.app_role not null default 'cashier',
  active boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.store_settings (
  store_id uuid primary key references public.stores(id),
  shop_name text not null default 'WAZA', address text, phone text, logo_url text, vat_registration_no text,
  tax_enabled boolean not null default false,
  tax_rate numeric(5,2) not null default 0 check (tax_rate between 0 and 100),
  tax_label text not null default 'VAT',
  invoice_prefix text not null default 'INV',
  cashier_discount_limit numeric(5,2) not null default 10 check (cashier_discount_limit between 0 and 100),
  manager_discount_limit numeric(5,2) not null default 20 check (manager_discount_limit between 0 and 100),
  loyalty_enabled boolean not null default true,
  loyalty_earn_per_100 numeric(6,2) not null default 1,
  point_value numeric(6,2) not null default 1,
  require_open_shift boolean not null default true,
  expense_approval_threshold numeric(14,2),
  receipt_footer text,
  slow_moving_days int not null default 60,
  new_arrival_days int not null default 30
);

create table public.categories (
  id uuid primary key default gen_random_uuid(), store_id uuid not null references public.stores(id),
  name text not null check (length(trim(name))>0), parent_id uuid references public.categories(id),
  created_at timestamptz not null default now()
);
create unique index categories_uq on public.categories(store_id, lower(name), coalesce(parent_id,'00000000-0000-0000-0000-000000000000'));

create table public.suppliers (
  id uuid primary key default gen_random_uuid(), store_id uuid not null references public.stores(id),
  name text not null check (length(trim(name))>0), phone text, email text, address text, notes text,
  active boolean not null default true, created_at timestamptz not null default now()
);

create table public.code_sequences (store_id uuid not null, prefix text not null, last_number int not null default 0, primary key(store_id,prefix));
create table public.code_registry (store_id uuid not null, product_code text not null, created_at timestamptz not null default now(), primary key(store_id,product_code));

create table public.products (
  id uuid primary key default gen_random_uuid(), store_id uuid not null references public.stores(id),
  product_code text not null check (product_code ~ '^[A-Z]{1,6}-[0-9]{1,6}$'),
  name text not null check (length(trim(name))>0), name_bn text,
  category_id uuid references public.categories(id), description text, colour text,
  supplier_id uuid references public.suppliers(id), supplier_product_code text,
  selling_price numeric(14,2) not null check (selling_price>=0),
  low_stock_threshold int not null default 3 check (low_stock_threshold>=0),
  photo_path text, status text not null default 'active' check (status in ('active','archived')),
  arrived_at date not null default current_date,
  created_by uuid, created_at timestamptz not null default now(),
  unique(store_id, product_code)
);
create index products_name_idx on public.products(store_id, lower(name));

create table public.product_variants (
  id uuid primary key default gen_random_uuid(), store_id uuid not null references public.stores(id),
  product_id uuid not null references public.products(id),
  size text, colour text, sku text, barcode text not null,
  price_override numeric(14,2) check (price_override is null or price_override>=0),
  quantity int not null default 0 check (quantity>=0),
  active boolean not null default true,
  unique(store_id, barcode)
);
create unique index variants_uq on public.product_variants(product_id, coalesce(size,''), coalesce(colour,''));
create index variants_product_idx on public.product_variants(product_id);

create table public.variant_costs (variant_id uuid primary key references public.product_variants(id), store_id uuid not null, avg_cost numeric(14,4) not null default 0 check (avg_cost>=0));
create table public.cost_history (id uuid primary key default gen_random_uuid(), store_id uuid not null, variant_id uuid not null references public.product_variants(id), avg_cost numeric(14,4) not null, source text not null, ref_id uuid, created_at timestamptz not null default now());
create table public.price_history (id uuid primary key default gen_random_uuid(), store_id uuid not null, product_id uuid not null references public.products(id), old_price numeric(14,2), new_price numeric(14,2) not null, changed_by uuid, created_at timestamptz not null default now());

create table public.purchases (
  id uuid primary key default gen_random_uuid(), store_id uuid not null references public.stores(id),
  supplier_id uuid not null references public.suppliers(id), reference text, purchase_date date not null default current_date,
  total numeric(14,2) not null check (total>=0), paid_amount numeric(14,2) not null default 0 check (paid_amount>=0),
  notes text, received_by uuid, idempotency_key text, created_at timestamptz not null default now(),
  check (paid_amount<=total), unique(store_id, idempotency_key)
);
create table public.purchase_items (
  id uuid primary key default gen_random_uuid(), purchase_id uuid not null references public.purchases(id), store_id uuid not null,
  variant_id uuid not null references public.product_variants(id), quantity int not null check (quantity>0),
  unit_cost numeric(14,4) not null check (unit_cost>=0), line_total numeric(14,2) not null
);
create table public.supplier_payments (
  id uuid primary key default gen_random_uuid(), store_id uuid not null, supplier_id uuid not null references public.suppliers(id),
  purchase_id uuid not null references public.purchases(id), amount numeric(14,2) not null check (amount>0),
  method text not null check (method in ('cash','card','bkash','nagad','bank')), reference text, paid_by uuid,
  idempotency_key text, created_at timestamptz not null default now(), unique(store_id, idempotency_key)
);
create table public.purchase_returns (
  id uuid primary key default gen_random_uuid(), store_id uuid not null, supplier_id uuid not null references public.suppliers(id),
  variant_id uuid not null references public.product_variants(id), quantity int not null check (quantity>0),
  credit_amount numeric(14,2) not null default 0 check (credit_amount>=0), reason text, created_by uuid, created_at timestamptz not null default now()
);

create table public.stock_movements (
  id uuid primary key default gen_random_uuid(), store_id uuid not null, variant_id uuid not null references public.product_variants(id),
  qty_before int not null, qty_change int not null, qty_after int not null, unit_cost numeric(14,4),
  reason_type text not null, reason text, ref_type text, ref_id uuid, user_id uuid, created_at timestamptz not null default now()
);
create index stock_movements_variant_idx on public.stock_movements(variant_id, created_at);

create table public.stock_counts (
  id uuid primary key default gen_random_uuid(), store_id uuid not null, status text not null default 'pending' check (status in ('pending','applied','rejected')),
  note text, created_by uuid, created_at timestamptz not null default now(), applied_by uuid, applied_at timestamptz
);
create table public.stock_count_items (
  id uuid primary key default gen_random_uuid(), count_id uuid not null references public.stock_counts(id), store_id uuid not null,
  variant_id uuid not null references public.product_variants(id), system_qty int not null, counted_qty int not null check (counted_qty>=0)
);

create table public.customers (
  id uuid primary key default gen_random_uuid(), store_id uuid not null references public.stores(id),
  name text not null check (length(trim(name))>0), phone text, notes text,
  loyalty_points int not null default 0 check (loyalty_points>=0),
  total_spent numeric(14,2) not null default 0, visit_count int not null default 0,
  created_at timestamptz not null default now()
);
create unique index customers_phone_uq on public.customers(store_id, phone) where phone is not null;

create table public.shifts (
  id uuid primary key default gen_random_uuid(), store_id uuid not null references public.stores(id),
  opened_by uuid not null, opened_at timestamptz not null default now(), opening_cash numeric(14,2) not null check (opening_cash>=0),
  status text not null default 'open' check (status in ('open','closed')),
  closed_by uuid, closed_at timestamptz, expected_cash numeric(14,2), counted_cash numeric(14,2), difference numeric(14,2),
  reconciliation jsonb, close_note text
);
create unique index one_open_shift on public.shifts(store_id) where status='open';
create table public.shift_cash_events (
  id uuid primary key default gen_random_uuid(), store_id uuid not null, shift_id uuid not null references public.shifts(id),
  kind text not null check (kind in ('withdrawal','deposit')), amount numeric(14,2) not null check (amount>0), note text, user_id uuid, created_at timestamptz not null default now()
);

create table public.counters (store_id uuid not null, name text not null, last_value bigint not null default 0, primary key(store_id,name));

create table public.sales (
  id uuid primary key default gen_random_uuid(), store_id uuid not null references public.stores(id),
  invoice_no text not null, idempotency_key text not null,
  order_type text not null default 'in_store' check (order_type in ('in_store','online')),
  customer_id uuid references public.customers(id), cashier_id uuid not null, shift_id uuid references public.shifts(id),
  subtotal numeric(14,2) not null default 0, line_discount_total numeric(14,2) not null default 0,
  order_discount_total numeric(14,2) not null default 0, loyalty_discount numeric(14,2) not null default 0,
  discount_total numeric(14,2) not null default 0, net_amount numeric(14,2) not null default 0,
  tax_rate numeric(5,2) not null default 0, tax_amount numeric(14,2) not null default 0, total numeric(14,2) not null default 0,
  cash_tendered numeric(14,2) not null default 0, change_given numeric(14,2) not null default 0,
  loyalty_earned int not null default 0, loyalty_redeemed int not null default 0,
  exchange_credit numeric(14,2) not null default 0, return_id uuid,
  print_count int not null default 0, created_at timestamptz not null default now(),
  unique(store_id, invoice_no), unique(store_id, idempotency_key)
);
create index sales_created_idx on public.sales(store_id, created_at);
create table public.sale_items (
  id uuid primary key default gen_random_uuid(), sale_id uuid not null references public.sales(id), store_id uuid not null,
  variant_id uuid not null references public.product_variants(id), product_id uuid not null references public.products(id),
  product_code text not null, product_name text not null, size text, colour text, barcode text not null,
  quantity int not null check (quantity>0), unit_price numeric(14,2) not null,
  line_gross numeric(14,2) not null, line_discount numeric(14,2) not null default 0,
  order_discount_alloc numeric(14,2) not null default 0, loyalty_alloc numeric(14,2) not null default 0,
  line_net numeric(14,2) not null default 0, line_tax numeric(14,2) not null default 0, line_paid numeric(14,2) not null default 0,
  returned_qty int not null default 0, refunded_amount numeric(14,2) not null default 0,
  check (returned_qty<=quantity), check (refunded_amount<=line_paid)
);
create index sale_items_sale_idx on public.sale_items(sale_id);
create table public.sale_item_costs (sale_item_id uuid primary key references public.sale_items(id), store_id uuid not null, unit_cost numeric(14,4) not null, cost_total numeric(14,2) not null);
create table public.sale_payments (
  id uuid primary key default gen_random_uuid(), sale_id uuid not null references public.sales(id), store_id uuid not null,
  method text not null check (method in ('cash','card','bkash','nagad','exchange_credit')), amount numeric(14,2) not null check (amount>=0),
  reference text, created_at timestamptz not null default now()
);

create table public.returns (
  id uuid primary key default gen_random_uuid(), store_id uuid not null references public.stores(id), sale_id uuid not null references public.sales(id),
  return_no text not null, idempotency_key text not null, refund_amount numeric(14,2) not null, refund_net numeric(14,2) not null, refund_tax numeric(14,2) not null,
  credit_applied numeric(14,2) not null default 0, cash_refund numeric(14,2) not null default 0, refund_method text,
  loyalty_restored int not null default 0, loyalty_reversed int not null default 0,
  reason text, shift_id uuid references public.shifts(id), exchange_sale_id uuid references public.sales(id),
  created_by uuid, created_at timestamptz not null default now(),
  unique(store_id, return_no), unique(store_id, idempotency_key)
);
create table public.return_items (
  id uuid primary key default gen_random_uuid(), return_id uuid not null references public.returns(id), store_id uuid not null,
  sale_item_id uuid not null references public.sale_items(id), variant_id uuid not null, quantity int not null check (quantity>0),
  refund_amount numeric(14,2) not null, refund_net numeric(14,2) not null, refund_tax numeric(14,2) not null,
  resellable boolean not null, unit_cost numeric(14,4) not null, cost_restored numeric(14,2) not null default 0, reason text
);

create table public.expense_categories (id uuid primary key default gen_random_uuid(), store_id uuid not null references public.stores(id), name text not null, unique(store_id,name));
create table public.expenses (
  id uuid primary key default gen_random_uuid(), store_id uuid not null references public.stores(id),
  category_id uuid references public.expense_categories(id), description text not null, amount numeric(14,2) not null check (amount>0),
  expense_date date not null default current_date, method text not null check (method in ('cash','card','bkash','nagad','bank')),
  reference text, attachment_path text, shift_id uuid references public.shifts(id), created_by uuid, approved_by uuid, idempotency_key text,
  created_at timestamptz not null default now(), unique(store_id, idempotency_key)
);

create table public.audit_log (
  id uuid primary key default gen_random_uuid(), store_id uuid, user_id uuid, action text not null, entity text, entity_id uuid,
  details jsonb, created_at timestamptz not null default now()
);
create index audit_created_idx on public.audit_log(store_id, created_at desc);
create table public.ai_requests (id uuid primary key default gen_random_uuid(), user_id uuid not null, kind text not null default 'ai', created_at timestamptz not null default now());
create index ai_requests_idx on public.ai_requests(user_id, kind, created_at);
create table public.approval_pins (store_id uuid primary key references public.stores(id), pin_hash text not null, updated_at timestamptz not null default now());

-- Immutability guards (defence in depth; clients also have no write grants).
create function public._deny_change() returns trigger language plpgsql as $$ begin raise exception 'IMMUTABLE_RECORD: % on % is not allowed', tg_op, tg_table_name using errcode='42501'; end $$;
create trigger audit_immutable before update or delete on public.audit_log for each row execute function public._deny_change();
create trigger movements_immutable before update or delete on public.stock_movements for each row execute function public._deny_change();
create trigger sales_nodelete before delete on public.sales for each row execute function public._deny_change();
create trigger sale_items_nodelete before delete on public.sale_items for each row execute function public._deny_change();
create trigger sale_pay_immutable before update or delete on public.sale_payments for each row execute function public._deny_change();
create trigger returns_nodelete before delete on public.returns for each row execute function public._deny_change();
create function public._guard_returns() returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('waza.sale_write', true),'')='on' then return new; end if;
  raise exception 'IMMUTABLE_RECORD: returns cannot be edited' using errcode='42501';
end $$;
create trigger returns_guard before update on public.returns for each row execute function public._guard_returns();
create trigger return_items_immutable before update or delete on public.return_items for each row execute function public._deny_change();
create trigger sale_costs_immutable before update or delete on public.sale_item_costs for each row execute function public._deny_change();
create trigger purchase_items_immutable before update or delete on public.purchase_items for each row execute function public._deny_change();
create trigger supplier_pay_immutable before update or delete on public.supplier_payments for each row execute function public._deny_change();

create function public._guard_sales() returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('waza.sale_write', true),'')='on' then return new; end if;
  if (to_jsonb(new) - 'print_count') <> (to_jsonb(old) - 'print_count') then raise exception 'IMMUTABLE_RECORD: completed sales cannot be edited' using errcode='42501'; end if;
  return new;
end $$;
create trigger sales_guard before update on public.sales for each row execute function public._guard_sales();
create function public._guard_sale_items() returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('waza.sale_write', true),'')='on' then return new; end if;
  if (to_jsonb(new) - 'returned_qty' - 'refunded_amount') <> (to_jsonb(old) - 'returned_qty' - 'refunded_amount') then raise exception 'IMMUTABLE_RECORD: sale lines cannot be edited' using errcode='42501'; end if;
  return new;
end $$;
create trigger sale_items_guard before update on public.sale_items for each row execute function public._guard_sale_items();
create function public._guard_product_code() returns trigger language plpgsql as $$
begin if new.product_code<>old.product_code then raise exception 'PRODUCT_CODE_IMMUTABLE'; end if; return new; end $$;
create trigger product_code_guard before update on public.products for each row execute function public._guard_product_code();
create function public._guard_shift() returns trigger language plpgsql as $$
begin if old.status='closed' then raise exception 'SHIFT_CLOSED: closed shifts cannot be modified' using errcode='42501'; end if; return new; end $$;
create trigger shift_guard before update on public.shifts for each row execute function public._guard_shift();

-- New signups are inactive until an owner approves them.
create function public._handle_new_user() returns trigger language plpgsql security definer set search_path=public as $$
begin
  insert into public.profiles(id, email, full_name, store_id) values (new.id, new.email, coalesce(new.raw_user_meta_data->>'full_name', new.email), (select id from public.stores order by created_at limit 1));
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public._handle_new_user();
