-- Storefront + online orders. Additive: safe to run after 0001-0006. Shares products/variants/stock with the POS.

alter table public.store_settings
  add column online_orders_enabled boolean not null default false,
  add column cod_enabled boolean not null default false,
  add column online_payment_provider text not null default 'none' check (online_payment_provider in ('none','sslcommerz','mock')),
  add column reservation_minutes int not null default 30 check (reservation_minutes between 5 and 240),
  add column cod_reservation_hours int not null default 48 check (cod_reservation_hours between 1 and 168),
  add column contact_email text,
  add column whatsapp text;

-- Online orders are not rung up by a cashier.
alter table public.sales alter column cashier_id drop not null;
alter table public.sale_payments drop constraint if exists sale_payments_method_check;
alter table public.sale_payments add constraint sale_payments_method_check check (method in ('cash','card','bkash','nagad','exchange_credit','online','cod'));

-- Catalogue publishing
alter table public.products
  add column slug text, add column published boolean not null default false, add column featured boolean not null default false,
  add column compare_at_price numeric(14,2) check (compare_at_price is null or compare_at_price>=0), add column sort_order int not null default 0;
update public.products set slug = lower(product_code) || '-' || trim(both '-' from regexp_replace(lower(name),'[^a-z0-9]+','-','g')) where slug is null;
update public.products set slug = lower(product_code) where slug = lower(product_code) || '-';
alter table public.products alter column slug set not null;
create unique index products_slug_uq on public.products(store_id, slug);
create function public._set_slug() returns trigger language plpgsql as $$
begin
  if new.slug is null or new.slug='' then
    new.slug := lower(new.product_code) || coalesce('-' || nullif(trim(both '-' from regexp_replace(lower(new.name),'[^a-z0-9]+','-','g')),''),'');
  end if; return new;
end $$;
create trigger products_slug before insert on public.products for each row execute function public._set_slug();

create table public.product_images (
  id uuid primary key default gen_random_uuid(), store_id uuid not null references public.stores(id), product_id uuid not null references public.products(id),
  path text not null, alt text, colour text, sort_order int not null default 0, created_at timestamptz not null default now()
);
create index product_images_idx on public.product_images(product_id, sort_order);

create table public.collections (
  id uuid primary key default gen_random_uuid(), store_id uuid not null references public.stores(id),
  slug text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'), name text not null, name_bn text, description text,
  accent text not null default '#A32A1F' check (accent ~ '^#[0-9A-Fa-f]{6}$'), hero_image_path text,
  published boolean not null default false, featured boolean not null default false, sort_order int not null default 0,
  created_at timestamptz not null default now(), unique(store_id, slug)
);
create table public.product_collections (product_id uuid not null references public.products(id), collection_id uuid not null references public.collections(id), primary key(product_id, collection_id));

create table public.promotions (
  id uuid primary key default gen_random_uuid(), store_id uuid not null references public.stores(id), name text not null,
  kind text not null check (kind in ('percent','amount')), value numeric(14,2) not null check (value>0),
  scope text not null default 'all' check (scope in ('all','collection','product')), scope_id uuid,
  starts_at timestamptz, ends_at timestamptz, active boolean not null default true, created_at timestamptz not null default now(),
  check (kind<>'percent' or value<=100), check (scope='all' or scope_id is not null)
);
create table public.delivery_options (
  id uuid primary key default gen_random_uuid(), store_id uuid not null references public.stores(id), name text not null, name_bn text,
  fee numeric(14,2) not null check (fee>=0), free_over numeric(14,2) check (free_over is null or free_over>0), eta_text text,
  active boolean not null default true, sort_order int not null default 0
);
create table public.storefront_content (store_id uuid not null references public.stores(id), key text not null, value jsonb not null, updated_at timestamptz not null default now(), primary key(store_id,key));

-- Orders
create table public.orders (
  id uuid primary key default gen_random_uuid(), store_id uuid not null references public.stores(id),
  order_no text not null, public_token text not null default encode(gen_random_bytes(16),'hex'), idempotency_key text not null,
  status text not null default 'pending_payment' check (status in ('pending_payment','placed','paid','confirmed','processing','packed','shipped','delivered','cancelled','return_requested','returned','refunded')),
  payment_status text not null default 'unpaid' check (payment_status in ('unpaid','pending','paid','failed','refunded','cod')),
  payment_method text not null check (payment_method in ('cod','online')),
  needs_refund boolean not null default false,
  customer_id uuid references public.customers(id), customer_name text not null, phone text not null, email text,
  address text not null, district text not null, area text,
  delivery_option_id uuid references public.delivery_options(id), delivery_option_name text, delivery_fee numeric(14,2) not null default 0,
  subtotal numeric(14,2) not null, discount_total numeric(14,2) not null default 0, items_total numeric(14,2) not null, total numeric(14,2) not null,
  notes text, courier text, tracking_no text, sale_id uuid references public.sales(id), cancelled_reason text,
  expires_at timestamptz, paid_at timestamptz, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique(store_id, order_no), unique(store_id, idempotency_key), unique(public_token),
  check (total>=0 and items_total>=0)
);
create index orders_status_idx on public.orders(store_id, status, created_at desc);
create index orders_phone_idx on public.orders(store_id, phone);
create table public.order_items (
  id uuid primary key default gen_random_uuid(), order_id uuid not null references public.orders(id), store_id uuid not null,
  variant_id uuid not null references public.product_variants(id), product_id uuid not null references public.products(id),
  product_code text not null, product_name text not null, size text, colour text, image_path text,
  quantity int not null check (quantity>0), unit_price numeric(14,2) not null, discount numeric(14,2) not null default 0, line_total numeric(14,2) not null
);
create index order_items_order_idx on public.order_items(order_id);
create table public.stock_reservations (
  id uuid primary key default gen_random_uuid(), store_id uuid not null, order_id uuid not null references public.orders(id),
  variant_id uuid not null references public.product_variants(id), quantity int not null check (quantity>0),
  status text not null default 'active' check (status in ('active','consumed','released')), expires_at timestamptz not null, created_at timestamptz not null default now()
);
create index stock_reservations_variant_idx on public.stock_reservations(variant_id, status, expires_at);
create index stock_reservations_order_idx on public.stock_reservations(order_id);

create table public.payment_attempts (
  id uuid primary key default gen_random_uuid(), store_id uuid not null, order_id uuid not null references public.orders(id),
  provider text not null, tran_id text not null unique, amount numeric(14,2) not null, currency text not null default 'BDT',
  status text not null default 'initiated' check (status in ('initiated','redirected','pending','success','failed','cancelled','mismatch')),
  session_key text, val_id text, bank_tran_id text, gateway_response jsonb, created_at timestamptz not null default now(), completed_at timestamptz
);
create index payment_attempts_order_idx on public.payment_attempts(order_id);
create table public.payment_events (
  id uuid primary key default gen_random_uuid(), store_id uuid, provider text not null, event_key text not null, attempt_id uuid references public.payment_attempts(id),
  result text, payload jsonb, created_at timestamptz not null default now(), unique(provider, event_key)
);
create table public.order_refunds (
  id uuid primary key default gen_random_uuid(), store_id uuid not null, order_id uuid not null references public.orders(id), amount numeric(14,2) not null check (amount>0),
  method text not null, reference text, provider_refund_id text, status text not null default 'recorded', created_by uuid, created_at timestamptz not null default now()
);
create table public.order_status_history (
  id uuid primary key default gen_random_uuid(), order_id uuid not null references public.orders(id), store_id uuid not null,
  from_status text, to_status text not null, user_id uuid, note text, created_at timestamptz not null default now()
);
create table public.order_notes (id uuid primary key default gen_random_uuid(), order_id uuid not null references public.orders(id), store_id uuid not null, user_id uuid, note text not null, created_at timestamptz not null default now());
create table public.return_requests (
  id uuid primary key default gen_random_uuid(), order_id uuid not null references public.orders(id), store_id uuid not null, reason text not null,
  status text not null default 'requested' check (status in ('requested','approved','rejected')), handled_by uuid, created_at timestamptz not null default now()
);
create table public.rate_hits (key text not null, at timestamptz not null default now());
create index rate_hits_idx on public.rate_hits(key, at);

-- immutability of financial/audit trails
create trigger order_history_immutable before update or delete on public.order_status_history for each row execute function public._deny_change();
create trigger order_items_immutable before update or delete on public.order_items for each row execute function public._deny_change();
create function public._guard_payment_events() returns trigger language plpgsql as $$
begin
  if tg_op='DELETE' then raise exception 'IMMUTABLE_RECORD: payment events cannot be deleted' using errcode='42501'; end if;
  if (to_jsonb(new) - 'result') <> (to_jsonb(old) - 'result') then raise exception 'IMMUTABLE_RECORD: payment events cannot be edited' using errcode='42501'; end if;
  return new;
end $$;
create trigger payment_events_guard before update or delete on public.payment_events for each row execute function public._guard_payment_events();
create trigger order_refunds_immutable before update or delete on public.order_refunds for each row execute function public._deny_change();
create trigger orders_nodelete before delete on public.orders for each row execute function public._deny_change();
create trigger payment_attempts_nodelete before delete on public.payment_attempts for each row execute function public._deny_change();

-- RLS: nothing here is readable by the public; managers/owners read orders and storefront config.
do $$
declare t text;
begin
  foreach t in array array['product_images','collections','promotions','delivery_options','storefront_content','orders','order_items','stock_reservations','payment_attempts','order_refunds','order_status_history','order_notes','return_requests'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select to authenticated using (store_id = public.auth_store() and public.is_manager())', t||'_read', t);
  end loop;
  foreach t in array array['product_collections','payment_events','rate_hits'] loop execute format('alter table public.%I enable row level security', t); end loop;
end $$;
create policy product_collections_read on public.product_collections for select to authenticated using (public.is_manager());
-- Cashiers may see product photos (needed to recognise items at the till).
create policy product_images_cashier_read on public.product_images for select to authenticated using (store_id = public.auth_store());
