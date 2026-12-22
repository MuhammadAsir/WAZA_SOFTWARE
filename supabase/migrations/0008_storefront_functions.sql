-- ===== Storefront & online-order functions =====
-- Public reads are exposed as narrow SECURITY DEFINER functions; no table is readable by the public.
-- Service-only functions (called by the Edge Function with the service key) are NOT granted to anon/authenticated.

create function public._store_id() returns uuid language sql stable security definer set search_path=public as $$ select id from public.stores order by created_at limit 1 $$;
create function public._reserved(p_variant uuid) returns int language sql stable security definer set search_path=public as
$$ select coalesce(sum(quantity),0)::int from public.stock_reservations where variant_id=p_variant and status='active' and expires_at>now() $$;
create function public._avail(p_variant uuid) returns int language sql stable security definer set search_path=public as
$$ select coalesce((select greatest(0, quantity - public._reserved(id)) from public.product_variants where id=p_variant),0) $$;
create function public._size_rank(p_size text) returns int language sql immutable as $$
  select coalesce(array_position(array['XXS','XS','S','M','L','XL','XXL','3XL','4XL','FREESIZE','FREE SIZE'], upper(coalesce(p_size,''))),
    100 + coalesce(nullif(regexp_replace(coalesce(p_size,''),'[^0-9]','','g'),'')::int, 0)) $$;
create function public._norm_phone(p text) returns text language sql immutable as $$
  select case
    when d ~ '^8801[3-9][0-9]{8}$' then substr(d,3)
    when d ~ '^01[3-9][0-9]{8}$' then d
    else null end
  from (select regexp_replace(coalesce(p,''),'[^0-9]','','g') d) t $$;
create function public._rl(p_key text, p_limit int, p_window interval) returns boolean language plpgsql security definer set search_path=public as $$
declare c int;
begin
  select count(*) into c from public.rate_hits where key=p_key and at>now()-p_window;
  if c>=p_limit then return false; end if;
  insert into public.rate_hits(key) values (p_key);
  if random()<0.02 then delete from public.rate_hits where at<now()-interval '2 days'; end if;
  return true;
end $$;

create function public._promo_price(p_product uuid, p_base numeric) returns numeric language sql stable security definer set search_path=public as $$
  select least(p_base, coalesce(min(greatest(0, round(case when pr.kind='percent' then p_base*(1-pr.value/100) else p_base-pr.value end, 2))), p_base))
  from public.promotions pr
  where pr.active and (pr.starts_at is null or pr.starts_at<=now()) and (pr.ends_at is null or pr.ends_at>now())
    and (pr.scope='all' or (pr.scope='product' and pr.scope_id=p_product)
         or (pr.scope='collection' and exists (select 1 from public.product_collections pc where pc.product_id=p_product and pc.collection_id=pr.scope_id))) $$;

create function public._order_event(p_order uuid, p_from text, p_to text, p_user uuid, p_note text) returns void language plpgsql security definer set search_path=public as $$
begin
  insert into public.order_status_history(order_id,store_id,from_status,to_status,user_id,note) select p_order, store_id, p_from, p_to, p_user, p_note from public.orders where id=p_order;
  update public.orders set updated_at=now() where id=p_order;
end $$;

create function public._product_card(p_id uuid) returns jsonb language sql stable security definer set search_path=public as $$
  select jsonb_build_object(
    'id',p.id,'slug',p.slug,'code',p.product_code,'name',p.name,'name_bn',p.name_bn,'colour',p.colour,'featured',p.featured,'compare_at',p.compare_at_price,
    'category',(select c.name from public.categories c where c.id=p.category_id),
    'images',coalesce((select jsonb_agg(i.path order by i.sort_order,i.created_at) from (select path,sort_order,created_at from public.product_images where product_id=p.id order by sort_order,created_at limit 2) i),
                      case when p.photo_path is not null then jsonb_build_array(p.photo_path) else '[]'::jsonb end),
    'base_price',(select min(coalesce(pv.price_override,p.selling_price)) from public.product_variants pv where pv.product_id=p.id and pv.active),
    'price',(select min(public._promo_price(p.id, coalesce(pv.price_override,p.selling_price))) from public.product_variants pv where pv.product_id=p.id and pv.active),
    'sizes',coalesce((select jsonb_agg(jsonb_build_object('size',z.size,'available',z.av) order by z.rk) from
        (select coalesce(pv.size,'One size') size, bool_or(public._avail(pv.id)>0) av, min(public._size_rank(pv.size)) rk from public.product_variants pv where pv.product_id=p.id and pv.active group by coalesce(pv.size,'One size')) z),'[]'::jsonb),
    'colours',coalesce((select jsonb_agg(distinct x) from (select coalesce(pv.colour,p.colour) x from public.product_variants pv where pv.product_id=p.id and pv.active) q where x is not null),'[]'::jsonb),
    'in_stock',exists (select 1 from public.product_variants pv where pv.product_id=p.id and pv.active and public._avail(pv.id)>0))
  from public.products p where p.id=p_id $$;

create function public.store_info() returns jsonb language plpgsql stable security definer set search_path=public as $$
declare s public.store_settings; sid uuid:=public._store_id();
begin
  if sid is null then return null; end if;
  select * into s from public.store_settings where store_id=sid;
  return jsonb_build_object('shop_name',s.shop_name,'phone',s.phone,'address',s.address,'email',s.contact_email,'whatsapp',s.whatsapp,
    'online_orders_enabled',s.online_orders_enabled,'cod_enabled',s.cod_enabled,'online_payments',s.online_payment_provider<>'none','payment_provider',s.online_payment_provider,
    'reservation_minutes',s.reservation_minutes,
    'delivery',coalesce((select jsonb_agg(jsonb_build_object('id',d.id,'name',d.name,'name_bn',d.name_bn,'fee',d.fee,'free_over',d.free_over,'eta',d.eta_text) order by d.sort_order,d.name) from public.delivery_options d where d.store_id=sid and d.active),'[]'::jsonb),
    'content',coalesce((select jsonb_object_agg(c.key,c.value) from public.storefront_content c where c.store_id=sid),'{}'::jsonb));
end $$;

create function public.store_collections() returns jsonb language sql stable security definer set search_path=public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'slug',c.slug,'name',c.name,'name_bn',c.name_bn,'description',c.description,'accent',c.accent,'hero',c.hero_image_path,'featured',c.featured,
    'count',(select count(*) from public.product_collections pc join public.products p on p.id=pc.product_id where pc.collection_id=c.id and p.published and p.status='active')) order by c.sort_order,c.name),'[]'::jsonb)
  from public.collections c where c.store_id=public._store_id() and c.published $$;

create function public.store_filters() returns jsonb language sql stable security definer set search_path=public as $$
  select jsonb_build_object(
    'sizes',coalesce((select jsonb_agg(z.size order by z.rk) from (select pv.size, min(public._size_rank(pv.size)) rk from public.product_variants pv join public.products p on p.id=pv.product_id where p.store_id=public._store_id() and p.published and p.status='active' and pv.active and pv.size is not null group by pv.size) z),'[]'::jsonb),
    'colours',coalesce((select jsonb_agg(distinct x) from (select coalesce(pv.colour,p.colour) x from public.product_variants pv join public.products p on p.id=pv.product_id where p.store_id=public._store_id() and p.published and p.status='active' and pv.active) q where x is not null),'[]'::jsonb),
    'categories',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'parent_id',c.parent_id) order by c.name) from public.categories c where c.store_id=public._store_id()
        and exists (select 1 from public.products p where p.published and p.status='active' and (p.category_id=c.id or p.category_id in (select id from public.categories k where k.parent_id=c.id)))),'[]'::jsonb)) $$;

create function public.store_catalog(p jsonb default '{}') returns jsonb language plpgsql stable security definer set search_path=public as $$
declare sid uuid:=public._store_id(); q text:=nullif(trim(coalesce(p->>'q','')),''); lim int:=least(greatest(coalesce((p->>'limit')::int,24),1),48); off int:=greatest(coalesce((p->>'offset')::int,0),0);
  srt text:=coalesce(p->>'sort','newest'); coll uuid; cat uuid; tot int; items jsonb;
begin
  if sid is null then return jsonb_build_object('total',0,'items','[]'::jsonb); end if;
  if nullif(p->>'collection','') is not null then
    select id into coll from public.collections where store_id=sid and slug=p->>'collection' and published;
    if coll is null then return jsonb_build_object('total',0,'items','[]'::jsonb); end if;
  end if;
  if nullif(p->>'category','') is not null then
    select id into cat from public.categories where store_id=sid and (id::text=p->>'category' or lower(name)=lower(p->>'category')) limit 1;
    if cat is null then return jsonb_build_object('total',0,'items','[]'::jsonb); end if;
  end if;
  with base as (
    select p2.id, p2.name, p2.created_at, p2.featured, p2.sort_order,
      (select min(public._promo_price(p2.id, coalesce(pv.price_override,p2.selling_price))) from public.product_variants pv where pv.product_id=p2.id and pv.active) net_price
    from public.products p2
    where p2.store_id=sid and p2.published and p2.status='active'
      and exists (select 1 from public.product_variants pv where pv.product_id=p2.id and pv.active)
      and (q is null or position(lower(q) in lower(p2.name))>0 or position(lower(q) in lower(coalesce(p2.name_bn,'')))>0 or position(lower(q) in lower(p2.product_code))>0
           or position(lower(q) in lower(coalesce(p2.colour,'')))>0 or position(lower(q) in lower(coalesce(p2.description,'')))>0)
      and (coll is null or exists (select 1 from public.product_collections pc where pc.product_id=p2.id and pc.collection_id=coll))
      and (cat is null or p2.category_id=cat or p2.category_id in (select k.id from public.categories k where k.parent_id=cat))
      and (nullif(p->>'size','') is null or exists (select 1 from public.product_variants pv where pv.product_id=p2.id and pv.active and upper(coalesce(pv.size,'One size'))=upper(p->>'size') and public._avail(pv.id)>0))
      and (nullif(p->>'colour','') is null or lower(coalesce(p2.colour,''))=lower(p->>'colour') or exists (select 1 from public.product_variants pv where pv.product_id=p2.id and pv.active and lower(coalesce(pv.colour,''))=lower(p->>'colour')))
      and (not coalesce((p->>'featured')::boolean,false) or p2.featured)
  )
  select (select count(*) from base), coalesce((select jsonb_agg(public._product_card(x.id) order by x.rn) from (
      select b.id, row_number() over (order by
        case when srt='price_asc' then b.net_price end asc nulls last, case when srt='price_desc' then b.net_price end desc nulls last,
        case when srt='name' then b.name end asc, case when srt='featured' then (case when b.featured then 0 else 1 end) end asc,
        b.sort_order asc, b.created_at desc) rn from base b order by rn limit lim offset off) x),'[]'::jsonb)
  into tot, items;
  return jsonb_build_object('total',tot,'items',items);
end $$;

create function public.store_product(p_slug text) returns jsonb language plpgsql stable security definer set search_path=public as $$
declare pr public.products; sid uuid:=public._store_id();
begin
  select * into pr from public.products where store_id=sid and slug=p_slug and published and status='active';
  if not found then return null; end if;
  return jsonb_build_object(
    'product', public._product_card(pr.id) || jsonb_build_object('description',pr.description),
    'images', coalesce((select jsonb_agg(jsonb_build_object('path',i.path,'alt',i.alt,'colour',i.colour) order by i.sort_order,i.created_at) from public.product_images i where i.product_id=pr.id),
                       case when pr.photo_path is not null then jsonb_build_array(jsonb_build_object('path',pr.photo_path)) else '[]'::jsonb end),
    'variants', coalesce((select jsonb_agg(jsonb_build_object('id',pv.id,'size',pv.size,'colour',coalesce(pv.colour,pr.colour),'available',least(public._avail(pv.id),10),
        'price',coalesce(pv.price_override,pr.selling_price),'sale_price',public._promo_price(pr.id,coalesce(pv.price_override,pr.selling_price))) order by public._size_rank(pv.size), pv.colour)
        from public.product_variants pv where pv.product_id=pr.id and pv.active),'[]'::jsonb),
    'collections', coalesce((select jsonb_agg(jsonb_build_object('slug',c.slug,'name',c.name)) from public.product_collections pc join public.collections c on c.id=pc.collection_id where pc.product_id=pr.id and c.published),'[]'::jsonb),
    'related', coalesce((select jsonb_agg(public._product_card(r.id)) from (
        select p3.id from public.products p3 where p3.id<>pr.id and p3.store_id=sid and p3.published and p3.status='active'
          and exists (select 1 from public.product_variants v where v.product_id=p3.id and v.active)
          and (p3.category_id is not distinct from pr.category_id or exists (select 1 from public.product_collections a join public.product_collections b on b.collection_id=a.collection_id where a.product_id=pr.id and b.product_id=p3.id))
        order by p3.featured desc, p3.created_at desc limit 4) r),'[]'::jsonb),
    'size_guide', (select value from public.storefront_content where store_id=sid and key='size_guide'));
end $$;

-- Authoritative price/stock quote (used by the cart display and by place_order).
create function public._quote(p_items jsonb, p_delivery uuid) returns jsonb language plpgsql stable security definer set search_path=public as $$
declare sid uuid:=public._store_id(); lines jsonb:='[]'::jsonb; sub numeric:=0; disc numeric:=0; allok boolean:=true; fee numeric:=0; dname text; opt public.delivery_options;
  it record; rec record; base numeric; net numeric; av int; lok boolean; issue text;
begin
  if jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)=0 or jsonb_array_length(p_items)>20 then
    return jsonb_build_object('lines','[]'::jsonb,'subtotal',0,'discount',0,'items_total',0,'delivery_fee',0,'total',0,'ok',false);
  end if;
  for it in select (x->>'variant_id')::uuid vid, sum(greatest(coalesce((x->>'quantity')::int,0),0))::int qty from jsonb_array_elements(p_items) x group by 1 order by 1 loop
    select pv.id, pv.size, pv.colour vcolour, pv.active vactive, pv.price_override, pr.id pid, pr.product_code, pr.name, pr.slug, pr.selling_price, pr.published, pr.status, pr.colour pcolour,
      coalesce((select i.path from public.product_images i where i.product_id=pr.id order by (case when i.colour is not null and lower(i.colour)=lower(coalesce(pv.colour,pr.colour,'')) then 0 else 1 end), i.sort_order limit 1), pr.photo_path) img
      into rec from public.product_variants pv join public.products pr on pr.id=pv.product_id where pv.id=it.vid and pr.store_id=sid;
    if not found or not rec.published or rec.status<>'active' or not rec.vactive then
      lines := lines || jsonb_build_object('variant_id',it.vid,'ok',false,'issue','unavailable','quantity',it.qty); allok:=false; continue;
    end if;
    base := coalesce(rec.price_override, rec.selling_price); net := public._promo_price(rec.pid, base); av := public._avail(it.vid);
    lok := it.qty between 1 and 10 and av>=it.qty;
    issue := case when it.qty<1 or it.qty>10 then 'quantity' when av<it.qty then 'stock' end;
    lines := lines || jsonb_build_object('variant_id',it.vid,'slug',rec.slug,'code',rec.product_code,'name',rec.name,'size',rec.size,'colour',coalesce(rec.vcolour,rec.pcolour),'image',rec.img,
      'quantity',it.qty,'available',least(av,10),'unit_price',base,'price',net,'line_total',round(net*it.qty,2),'ok',lok,'issue',issue);
    sub := sub + base*it.qty; disc := disc + (base-net)*it.qty; if not lok then allok:=false; end if;
  end loop;
  if p_delivery is not null then
    select * into opt from public.delivery_options where id=p_delivery and active and store_id=sid;
    if found then fee := case when opt.free_over is not null and (sub-disc)>=opt.free_over then 0 else opt.fee end; dname := opt.name; end if;
  end if;
  return jsonb_build_object('lines',lines,'subtotal',round(sub,2),'discount',round(disc,2),'items_total',round(sub-disc,2),'delivery_fee',fee,'delivery_name',dname,'total',round(sub-disc+fee,2),'ok',allok and jsonb_array_length(lines)>0);
end $$;

create function public.store_quote(p jsonb) returns jsonb language sql stable security definer set search_path=public as
$$ select public._quote(p->'items', nullif(p->>'delivery_option_id','')::uuid) $$;

-- ===== Reservations, expiry and fulfilment (internal) =====
create function public._sweep_expired() returns int language plpgsql security definer set search_path=public as $$
declare o record; n int:=0;
begin
  for o in select id, status, payment_method from public.orders where status in ('pending_payment','placed') and expires_at is not null and expires_at<now() order by id for update skip locked loop
    update public.stock_reservations set status='released' where order_id=o.id and status='active';
    update public.orders set status='cancelled', cancelled_reason=case when o.payment_method='cod' then 'not_confirmed_in_time' else 'payment_timeout' end where id=o.id;
    perform public._order_event(o.id, o.status, 'cancelled', null, case when o.payment_method='cod' then 'Not confirmed in time; stock released' else 'Payment not completed in time; stock released' end);
    n:=n+1;
  end loop;
  return n;
end $$;

-- Turns an order's reserved stock into a real sale + stock deduction. Returns false (and changes nothing) if stock is no longer free.
create function public._try_fulfil(p_order uuid, p_user uuid) returns boolean language plpgsql security definer set search_path=public as $$
declare o public.orders; it record; free int; sid uuid; inv text; sale uuid; cost numeric; sitem uuid; ocount int;
begin
  perform set_config('waza.sale_write','on',true);
  select * into o from public.orders where id=p_order for update;
  if o.sale_id is not null then return true; end if;
  perform 1 from public.product_variants where id in (select variant_id from public.order_items where order_id=p_order) order by id for update;
  for it in select variant_id, quantity from public.order_items where order_id=p_order loop
    select pv.quantity - coalesce((select sum(r.quantity) from public.stock_reservations r where r.variant_id=pv.id and r.status='active' and r.expires_at>now() and r.order_id<>p_order),0) into free
      from public.product_variants pv where pv.id=it.variant_id;
    if free is null or free<it.quantity then return false; end if;
  end loop;
  sid := o.store_id;
  inv := (select invoice_prefix from public.store_settings where store_id=sid) || '-' || lpad(public._next_counter(sid,'invoice')::text,6,'0');
  insert into public.sales(store_id,invoice_no,idempotency_key,order_type,customer_id,cashier_id,shift_id,subtotal,line_discount_total,order_discount_total,discount_total,net_amount,tax_rate,tax_amount,total,cash_tendered,change_given)
  values (sid,inv,'order:'||o.id,'online',o.customer_id,p_user,null,o.subtotal,o.discount_total,0,o.discount_total,o.items_total,0,0,o.items_total,0,0) returning id into sale;
  for it in select * from public.order_items where order_id=p_order order by id loop
    select coalesce(avg_cost,0) into cost from public.variant_costs where variant_id=it.variant_id;
    insert into public.sale_items(sale_id,store_id,variant_id,product_id,product_code,product_name,size,colour,barcode,quantity,unit_price,line_gross,line_discount,line_net,line_tax,line_paid)
    values (sale,sid,it.variant_id,it.product_id,it.product_code,it.product_name,it.size,it.colour,(select barcode from public.product_variants where id=it.variant_id),it.quantity,it.unit_price,round(it.unit_price*it.quantity,2),it.discount,it.line_total,0,it.line_total) returning id into sitem;
    insert into public.sale_item_costs(sale_item_id,store_id,unit_cost,cost_total) values (sitem,sid,cost,round(it.quantity*cost,2));
    perform public._move_stock(sid,it.variant_id,-it.quantity,'online_sale','Online order '||o.order_no,'order',o.id,p_user);
  end loop;
  insert into public.sale_payments(sale_id,store_id,method,amount,reference) values (sale,sid,case o.payment_method when 'cod' then 'cod' else 'online' end,o.items_total,o.order_no);
  update public.stock_reservations set status='consumed' where order_id=p_order and status='active';
  update public.orders set sale_id=sale where id=p_order;
  if o.customer_id is not null then update public.customers set total_spent=total_spent+o.items_total, visit_count=visit_count+1 where id=o.customer_id; end if;
  return true;
end $$;

create function public._find_order_verified(p jsonb) returns uuid language plpgsql security definer set search_path=public as $$
declare oid uuid; ph text; ono text; k text;
begin
  if nullif(p->>'token','') is not null then
    if p->>'token' !~ '^[0-9a-f]{32}$' then return null; end if;
    select id into oid from public.orders where public_token=p->>'token'; return oid;
  end if;
  ono := upper(trim(coalesce(p->>'order_no',''))); ph := public._norm_phone(p->>'phone'); k := 'track:'||ono;
  if ono='' or ph is null then return null; end if;
  if (select count(*) from public.rate_hits where key=k and at>now()-interval '1 hour')>=8 then return null; end if;
  select id into oid from public.orders where order_no=ono and right(phone,10)=right(ph,10);
  if oid is null then insert into public.rate_hits(key) values (k); end if;
  return oid;
end $$;

create function public._order_public(p_order uuid) returns jsonb language sql stable security definer set search_path=public as $$
  select jsonb_build_object('order_no',o.order_no,'status',o.status,'payment_status',o.payment_status,'payment_method',o.payment_method,'created_at',o.created_at,'paid_at',o.paid_at,
    'customer_name',o.customer_name,'phone_masked',left(o.phone,3)||'****'||right(o.phone,3),'address',o.address,'district',o.district,'area',o.area,
    'subtotal',o.subtotal,'discount_total',o.discount_total,'delivery_fee',o.delivery_fee,'delivery_option',o.delivery_option_name,'total',o.total,'courier',o.courier,'tracking_no',o.tracking_no,
    'expires_at',o.expires_at,'needs_payment',(o.status='pending_payment' and o.payment_method='online' and o.expires_at>now()),
    'can_cancel',o.status in ('placed','pending_payment'),'can_request_return',(o.status='delivered' and not exists (select 1 from public.return_requests r where r.order_id=o.id)),
    'return_request',(select r.status from public.return_requests r where r.order_id=o.id order by r.created_at desc limit 1),
    'items',coalesce((select jsonb_agg(jsonb_build_object('name',i.product_name,'size',i.size,'colour',i.colour,'quantity',i.quantity,'unit_price',i.unit_price,'discount',i.discount,'line_total',i.line_total,'image',i.image_path) order by i.product_name) from public.order_items i where i.order_id=o.id),'[]'::jsonb),
    'timeline',coalesce((select jsonb_agg(jsonb_build_object('status',h.to_status,'at',h.created_at) order by h.created_at) from public.order_status_history h where h.order_id=o.id),'[]'::jsonb))
  from public.orders o where o.id=p_order $$;

-- ===== Public order access (no login). Wrong guesses are rate limited and never reveal whether an order exists. =====
create function public.track_order(p jsonb) returns jsonb language plpgsql security definer set search_path=public as $$
declare oid uuid:=public._find_order_verified(p);
begin
  if oid is null then return jsonb_build_object('ok',false,'error','NOT_FOUND'); end if;
  return jsonb_build_object('ok',true,'order',public._order_public(oid));
end $$;

create function public.customer_cancel_order(p jsonb) returns jsonb language plpgsql security definer set search_path=public as $$
declare oid uuid:=public._find_order_verified(p); o public.orders;
begin
  if oid is null then return jsonb_build_object('ok',false,'error','NOT_FOUND'); end if;
  select * into o from public.orders where id=oid for update;
  if o.status not in ('placed','pending_payment') then return jsonb_build_object('ok',false,'error','NOT_CANCELLABLE'); end if;
  update public.stock_reservations set status='released' where order_id=oid and status='active';
  update public.orders set status='cancelled', cancelled_reason='customer_cancelled' where id=oid;
  perform public._order_event(oid, o.status, 'cancelled', null, 'Cancelled by customer');
  return jsonb_build_object('ok',true,'order',public._order_public(oid));
end $$;

create function public.request_return(p jsonb) returns jsonb language plpgsql security definer set search_path=public as $$
declare oid uuid:=public._find_order_verified(p); o public.orders; rsn text:=trim(coalesce(p->>'reason',''));
begin
  if oid is null then return jsonb_build_object('ok',false,'error','NOT_FOUND'); end if;
  if length(rsn)<3 or length(rsn)>500 then return jsonb_build_object('ok',false,'error','REASON_REQUIRED'); end if;
  select * into o from public.orders where id=oid for update;
  if o.status<>'delivered' or exists (select 1 from public.return_requests where order_id=oid) then return jsonb_build_object('ok',false,'error','NOT_ELIGIBLE'); end if;
  insert into public.return_requests(order_id,store_id,reason) values (oid,o.store_id,rsn);
  update public.orders set status='return_requested' where id=oid;
  perform public._order_event(oid,'delivered','return_requested',null,'Return requested by customer');
  return jsonb_build_object('ok',true,'order',public._order_public(oid));
end $$;

-- ===== Checkout (service role only; called by the storefront Edge Function) =====
create function public.place_order(p jsonb) returns jsonb language plpgsql security definer set search_path=public as $$
declare sid uuid:=public._store_id(); s public.store_settings; key text:=p->>'idempotency_key'; ex public.orders; pm text:=p->>'payment_method';
  nm text:=trim(coalesce(p#>>'{customer,name}','')); ph text:=public._norm_phone(p#>>'{customer,phone}'); em text:=nullif(trim(coalesce(p#>>'{customer,email}','')),'');
  addr text:=trim(coalesce(p#>>'{address,line}','')); dist text:=trim(coalesce(p#>>'{address,district}','')); area text:=nullif(trim(coalesce(p#>>'{address,area}','')),'');
  opt public.delivery_options; q jsonb; l jsonb; oid uuid; ono text; cust uuid; exp timestamptz; msg text:=''; iphash text:=coalesce(nullif(p->>'ip_hash',''),'unknown');
begin
  if sid is null then raise exception 'STORE_CLOSED: the store is not set up yet'; end if;
  select * into s from public.store_settings where store_id=sid;
  if not s.online_orders_enabled then raise exception 'STORE_CLOSED: online ordering is not available right now'; end if;
  if key is null or length(key)<8 then raise exception 'VALIDATION: idempotency_key required'; end if;
  select * into ex from public.orders where store_id=sid and idempotency_key=key;
  if found then return jsonb_build_object('order_id',ex.id,'order_no',ex.order_no,'public_token',ex.public_token,'status',ex.status,'payment_method',ex.payment_method,'total',ex.total,'expires_at',ex.expires_at,'duplicate',true); end if;
  if pm='cod' and not s.cod_enabled then raise exception 'VALIDATION: cash on delivery is not available'; end if;
  if pm='online' and s.online_payment_provider='none' then raise exception 'VALIDATION: online payment is not available'; end if;
  if pm not in ('cod','online') then raise exception 'VALIDATION: choose a payment method'; end if;
  if length(nm)<2 or length(nm)>80 then raise exception 'VALIDATION: please enter your full name'; end if;
  if ph is null then raise exception 'VALIDATION: enter a valid Bangladeshi mobile number (01XXXXXXXXX)'; end if;
  if em is not null and em !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then raise exception 'VALIDATION: the email address does not look right'; end if;
  if length(addr)<5 or length(addr)>300 then raise exception 'VALIDATION: please enter your delivery address'; end if;
  if length(dist)<2 or length(dist)>60 then raise exception 'VALIDATION: please enter your district'; end if;
  if length(coalesce(p->>'notes',''))>500 then raise exception 'VALIDATION: note is too long'; end if;
  if not public._rl('order:ip:'||iphash, 12, interval '1 hour') then raise exception 'RATE_LIMITED: too many orders from this connection, try again later'; end if;
  if not public._rl('order:phone:'||ph, 6, interval '1 hour') then raise exception 'RATE_LIMITED: too many orders for this number, try again later'; end if;
  select * into opt from public.delivery_options where id=nullif(p->>'delivery_option_id','')::uuid and store_id=sid and active;
  if not found then raise exception 'VALIDATION: choose a delivery option'; end if;
  perform public._sweep_expired();
  -- Serialise against other checkouts and POS sales for the same variants, then price/stock-check under the lock.
  perform 1 from public.product_variants where id in (select (x->>'variant_id')::uuid from jsonb_array_elements(p->'items') x) order by id for update;
  q := public._quote(p->'items', opt.id);
  if not (q->>'ok')::boolean then
    for l in select * from jsonb_array_elements(q->'lines') loop
      if not (l->>'ok')::boolean then msg := msg || coalesce(l->>'name','An item') || ' ' || coalesce(l->>'size','') || ' (' || coalesce(l->>'issue','unavailable') || '); '; end if;
    end loop;
    raise exception 'ITEM_UNAVAILABLE: %', msg using errcode='23514';
  end if;
  if pm='online' and s.online_payment_provider='sslcommerz' and ((q->>'total')::numeric<10 or (q->>'total')::numeric>500000) then
    raise exception 'VALIDATION: online payment supports totals from ৳10 to ৳500,000'; end if;
  ono := 'WZ-' || lpad(public._next_counter(sid,'order')::text,6,'0');
  exp := now() + case when pm='cod' then make_interval(hours=>s.cod_reservation_hours) else make_interval(mins=>s.reservation_minutes) end;
  select id into cust from public.customers where store_id=sid and right(regexp_replace(coalesce(phone,''),'[^0-9]','','g'),10)=right(ph,10) limit 1;
  if cust is null then insert into public.customers(store_id,name,phone,notes) values (sid,nm,ph,'Created from an online order') returning id into cust; end if;
  insert into public.orders(store_id,order_no,idempotency_key,status,payment_status,payment_method,customer_id,customer_name,phone,email,address,district,area,delivery_option_id,delivery_option_name,delivery_fee,
    subtotal,discount_total,items_total,total,notes,expires_at)
  values (sid,ono,key,case when pm='cod' then 'placed' else 'pending_payment' end,case when pm='cod' then 'cod' else 'unpaid' end,pm,cust,nm,ph,em,addr,dist,area,opt.id,opt.name,(q->>'delivery_fee')::numeric,
    (q->>'subtotal')::numeric,(q->>'discount')::numeric,(q->>'items_total')::numeric,(q->>'total')::numeric,nullif(trim(coalesce(p->>'notes','')),''),exp) returning id into oid;
  for l in select * from jsonb_array_elements(q->'lines') loop
    insert into public.order_items(order_id,store_id,variant_id,product_id,product_code,product_name,size,colour,image_path,quantity,unit_price,discount,line_total)
    select oid,sid,(l->>'variant_id')::uuid,pv.product_id,l->>'code',l->>'name',l->>'size',l->>'colour',l->>'image',(l->>'quantity')::int,(l->>'unit_price')::numeric,
      round(((l->>'unit_price')::numeric-(l->>'price')::numeric)*(l->>'quantity')::int,2),(l->>'line_total')::numeric from public.product_variants pv where pv.id=(l->>'variant_id')::uuid;
    insert into public.stock_reservations(store_id,order_id,variant_id,quantity,expires_at) values (sid,oid,(l->>'variant_id')::uuid,(l->>'quantity')::int,exp);
  end loop;
  perform public._order_event(oid,null,case when pm='cod' then 'placed' else 'pending_payment' end,null,'Order placed online');
  perform public._audit(sid,null,'order.place','order',oid,jsonb_build_object('order_no',ono,'total',q->'total','method',pm));
  return jsonb_build_object('order_id',oid,'order_no',ono,'public_token',(select public_token from public.orders where id=oid),'status',case when pm='cod' then 'placed' else 'pending_payment' end,'payment_method',pm,'total',(q->>'total')::numeric,'expires_at',exp,'duplicate',false);
exception when unique_violation then
  select * into ex from public.orders where store_id=sid and idempotency_key=key;
  if not found then raise; end if;
  return jsonb_build_object('order_id',ex.id,'order_no',ex.order_no,'public_token',ex.public_token,'status',ex.status,'payment_method',ex.payment_method,'total',ex.total,'expires_at',ex.expires_at,'duplicate',true);
end $$;

create function public.payment_config() returns jsonb language sql stable security definer set search_path=public as
$$ select jsonb_build_object('provider',online_payment_provider,'online_orders_enabled',online_orders_enabled,'reservation_minutes',reservation_minutes) from public.store_settings where store_id=public._store_id() $$;

create function public.create_payment_attempt(p_order uuid) returns jsonb language plpgsql security definer set search_path=public, extensions as $$
declare o public.orders; s public.store_settings; n int; tran text; aid uuid; prov text;
begin
  select * into o from public.orders where id=p_order for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  select * into s from public.store_settings where store_id=o.store_id; prov := s.online_payment_provider;
  if o.payment_method<>'online' or prov='none' then raise exception 'VALIDATION: this order is not payable online'; end if;
  if o.status<>'pending_payment' then raise exception 'ORDER_NOT_PAYABLE: order is %', o.status; end if;
  if o.expires_at<now() then raise exception 'ORDER_EXPIRED: this order has expired, please place it again'; end if;
  select count(*) into n from public.payment_attempts where order_id=p_order;
  if n>=5 then raise exception 'VALIDATION: too many payment attempts for this order'; end if;
  tran := 'WZ' || encode(gen_random_bytes(9),'hex');
  update public.stock_reservations set expires_at=greatest(expires_at, now()+make_interval(mins=>s.reservation_minutes)) where order_id=p_order and status='active';
  update public.orders set expires_at=greatest(expires_at, now()+make_interval(mins=>s.reservation_minutes)), payment_status='pending' where id=p_order;
  insert into public.payment_attempts(store_id,order_id,provider,tran_id,amount) values (o.store_id,p_order,prov,tran,o.total) returning id into aid;
  return jsonb_build_object('attempt_id',aid,'tran_id',tran,'provider',prov,'amount',o.total,'currency','BDT','order_no',o.order_no,'public_token',o.public_token,
    'customer',jsonb_build_object('name',o.customer_name,'phone',o.phone,'email',o.email,'address',o.address,'district',o.district),
    'items',(select coalesce(jsonb_agg(jsonb_build_object('name',i.product_name,'quantity',i.quantity,'amount',i.line_total)),'[]'::jsonb) from public.order_items i where i.order_id=p_order),
    'delivery_fee',o.delivery_fee);
end $$;

create function public.record_payment_session(p_attempt uuid, p_session_key text, p_ok boolean, p_raw jsonb) returns void language plpgsql security definer set search_path=public as $$
begin
  update public.payment_attempts set session_key=p_session_key, status=case when p_ok then 'redirected' else 'failed' end, gateway_response=p_raw,
    completed_at=case when p_ok then null else now() end where id=p_attempt and status='initiated';
  if not p_ok then update public.orders set payment_status='failed' where id=(select order_id from public.payment_attempts where id=p_attempt) and payment_status<>'paid'; end if;
end $$;

create function public.find_payment_attempt(p_tran_id text) returns jsonb language sql stable security definer set search_path=public as $$
  select jsonb_build_object('attempt_id',a.id,'tran_id',a.tran_id,'order_id',a.order_id,'provider',a.provider,'amount',a.amount,'currency',a.currency,'status',a.status,'session_key',a.session_key,
    'order_no',o.order_no,'public_token',o.public_token,'order_status',o.status,'payment_status',o.payment_status,'bank_tran_id',a.bank_tran_id)
  from public.payment_attempts a join public.orders o on o.id=a.order_id where a.tran_id=p_tran_id $$;

create function public.order_for_payment(p_order_no text, p_token text) returns jsonb language sql stable security definer set search_path=public as $$
  select jsonb_build_object('order_id',o.id,'order_no',o.order_no,'status',o.status,'payment_method',o.payment_method,'total',o.total,
    'latest_tran_id',(select a.tran_id from public.payment_attempts a where a.order_id=o.id order by a.created_at desc limit 1),
    'latest_attempt_status',(select a.status from public.payment_attempts a where a.order_id=o.id order by a.created_at desc limit 1),
    'bank_tran_id',(select a.bank_tran_id from public.payment_attempts a where a.order_id=o.id and a.status='success' order by a.created_at desc limit 1))
  from public.orders o where o.order_no=upper(p_order_no) and o.public_token=p_token $$;

-- Verified gateway result -> order state. Idempotent per (provider,event_key). Never trusts amounts from the browser.
create function public.apply_payment_result(p jsonb) returns jsonb language plpgsql security definer set search_path=public as $$
declare att public.payment_attempts; o public.orders; st text:=p->>'status'; ekey text:=p->>'event_key'; prov text:=p->>'provider'; eid uuid; amt numeric; fulfilled boolean; clean jsonb;
begin
  if st not in ('success','failed','cancelled','pending') or ekey is null or prov is null then raise exception 'VALIDATION: bad payment result'; end if;
  select * into att from public.payment_attempts where tran_id=p->>'tran_id' and provider=prov for update;
  if not found then return jsonb_build_object('ok',false,'error','UNKNOWN_TRANSACTION'); end if;
  clean := p - 'raw';  -- raw gateway payloads are stored separately and already sanitised by the caller
  begin
    insert into public.payment_events(store_id,provider,event_key,attempt_id,result,payload) values (att.store_id,prov,ekey,att.id,'received',coalesce(p->'raw',clean)) returning id into eid;
  exception when unique_violation then
    select * into o from public.orders where id=att.order_id;
    return jsonb_build_object('ok',true,'duplicate',true,'order_no',o.order_no,'order_status',o.status,'payment_status',o.payment_status,'public_token',o.public_token);
  end;
  select * into o from public.orders where id=att.order_id for update;
  if st='success' then
    amt := nullif(p->>'amount','')::numeric;
    if amt is distinct from att.amount or att.amount is distinct from o.total or coalesce(p->>'currency','BDT')<>att.currency then
      update public.payment_attempts set status='mismatch', gateway_response=coalesce(p->'raw',clean), completed_at=now() where id=att.id;
      insert into public.order_notes(order_id,store_id,note) values (o.id,o.store_id,'PAYMENT MISMATCH: gateway reported '||coalesce(p->>'amount','?')||' '||coalesce(p->>'currency','?')||' but the order total is '||o.total||'. Not marked paid; verify in the gateway panel.');
      update public.payment_events set result='mismatch' where id=eid;
      return jsonb_build_object('ok',false,'error','MISMATCH','order_no',o.order_no,'order_status',o.status,'payment_status',o.payment_status,'public_token',o.public_token);
    end if;
    update public.payment_attempts set status='success', val_id=p->>'val_id', bank_tran_id=p->>'bank_tran_id', gateway_response=coalesce(p->'raw',clean), completed_at=now() where id=att.id;
    if o.payment_status='paid' then
      update public.orders set needs_refund=true where id=o.id;
      insert into public.order_notes(order_id,store_id,note) values (o.id,o.store_id,'DUPLICATE PAYMENT received for transaction '||att.tran_id||'. Refund the extra payment.');
      update public.payment_events set result='duplicate_payment' where id=eid;
    else
      fulfilled := public._try_fulfil(o.id, null);
      if fulfilled then
        update public.orders set status='paid', payment_status='paid', paid_at=now(), needs_refund=false where id=o.id;
        perform public._order_event(o.id, o.status, 'paid', null, 'Payment verified with the gateway');
        update public.payment_events set result='paid' where id=eid;
      else
        update public.orders set status='cancelled', payment_status='paid', paid_at=now(), needs_refund=true, cancelled_reason='paid_but_out_of_stock' where id=o.id;
        update public.stock_reservations set status='released' where order_id=o.id and status='active';
        perform public._order_event(o.id, o.status, 'cancelled', null, 'Payment received but stock was no longer available. Refund required.');
        update public.payment_events set result='paid_out_of_stock' where id=eid;
      end if;
      if coalesce(p->>'risk_level','0')='1' then
        insert into public.order_notes(order_id,store_id,note) values (o.id,o.store_id,'Gateway flagged this payment as risky (risk_level=1). Verify before shipping.');
      end if;
    end if;
  elsif st in ('failed','cancelled') then
    update public.payment_attempts set status=st, gateway_response=coalesce(p->'raw',clean), completed_at=now() where id=att.id and status not in ('success');
    if o.payment_status<>'paid' then update public.orders set payment_status='failed' where id=o.id; end if;
    update public.payment_events set result=st where id=eid;
  else
    update public.payment_attempts set status='pending' where id=att.id and status in ('initiated','redirected');
    if o.payment_status<>'paid' then update public.orders set payment_status='pending' where id=o.id; end if;
    update public.payment_events set result='pending' where id=eid;
  end if;
  select * into o from public.orders where id=att.order_id;
  return jsonb_build_object('ok',true,'duplicate',false,'order_no',o.order_no,'order_status',o.status,'payment_status',o.payment_status,'public_token',o.public_token);
end $$;

create function public.sweep_orders() returns int language sql security definer set search_path=public as $$ select public._sweep_expired() $$;
create function public.staff_sweep() returns int language plpgsql security definer set search_path=public as $$
begin perform public._me('manager'); return public._sweep_expired(); end $$;

-- ===== Staff: online order management =====
create function public._return_all(p_order uuid, p_resellable boolean, p_reason text) returns void language plpgsql security definer set search_path=public as $$
declare o public.orders; items jsonb;
begin
  select * into o from public.orders where id=p_order;
  if o.sale_id is null then return; end if;
  select coalesce(jsonb_agg(jsonb_build_object('sale_item_id',id,'quantity',quantity-returned_qty,'resellable',p_resellable)),'[]'::jsonb) into items from public.sale_items where sale_id=o.sale_id and quantity>returned_qty;
  if jsonb_array_length(items)=0 then return; end if;
  perform public.process_return(jsonb_build_object('sale_id',o.sale_id,'idempotency_key','order-return:'||o.id||':'||extract(epoch from clock_timestamp())::bigint,'refund_method','online','reason',p_reason,'items',items));
end $$;

create function public.staff_set_order_status(p_order uuid, p_to text, p_note text default null) returns jsonb language plpgsql security definer set search_path=public as $$
declare me public.profiles; o public.orders; ok boolean; stock_taken boolean;
begin
  me:=public._me('manager');
  select * into o from public.orders where id=p_order and store_id=me.store_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  ok := case o.status
    when 'placed' then p_to in ('confirmed','cancelled')
    when 'pending_payment' then p_to in ('cancelled')
    when 'paid' then p_to in ('confirmed','cancelled')
    when 'confirmed' then p_to in ('processing','cancelled')
    when 'processing' then p_to in ('packed','cancelled')
    when 'packed' then p_to in ('shipped','cancelled')
    when 'shipped' then p_to in ('delivered')
    when 'delivered' then p_to in ('returned')
    when 'return_requested' then p_to in ('delivered','returned')
    else false end;
  if not ok then raise exception 'INVALID_TRANSITION: % -> % is not allowed', o.status, p_to; end if;
  stock_taken := o.sale_id is not null;
  if p_to='confirmed' and o.status='placed' then
    if not public._try_fulfil(o.id, me.id) then raise exception 'INSUFFICIENT_STOCK: stock is no longer available for this order'; end if;
  elsif p_to='cancelled' then
    if stock_taken then
      perform public._return_all(o.id, true, coalesce(p_note,'Online order cancelled'));
      if o.payment_status='paid' then update public.orders set needs_refund=true where id=o.id; end if;
    else
      update public.stock_reservations set status='released' where order_id=o.id and status='active';
    end if;
    update public.orders set cancelled_reason=coalesce(p_note,'cancelled_by_staff') where id=o.id;
  elsif p_to='delivered' and o.payment_method='cod' and o.payment_status='cod' then
    update public.orders set payment_status='paid', paid_at=now() where id=o.id;
  end if;
  update public.orders set status=p_to where id=o.id;
  perform public._order_event(o.id, o.status, p_to, me.id, p_note);
  perform public._audit(me.store_id,me.id,'order.status','order',o.id,jsonb_build_object('from',o.status,'to',p_to));
  return jsonb_build_object('ok',true,'status',p_to);
end $$;

create function public.staff_return_order(p_order uuid, p_resellable boolean, p_reason text) returns jsonb language plpgsql security definer set search_path=public as $$
declare me public.profiles; o public.orders;
begin
  me:=public._me('manager');
  select * into o from public.orders where id=p_order and store_id=me.store_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if o.status not in ('delivered','return_requested','shipped') then raise exception 'INVALID_TRANSITION: only shipped or delivered orders can be returned'; end if;
  perform public._return_all(o.id, coalesce(p_resellable,true), coalesce(nullif(trim(p_reason),''),'Online order returned'));
  update public.orders set status='returned', needs_refund=(payment_status='paid') where id=o.id;
  update public.return_requests set status='approved', handled_by=me.id where order_id=o.id and status='requested';
  perform public._order_event(o.id,o.status,'returned',me.id,p_reason);
  perform public._audit(me.store_id,me.id,'order.return','order',o.id,null);
  return jsonb_build_object('ok',true);
end $$;

create function public.staff_record_refund(p jsonb) returns jsonb language plpgsql security definer set search_path=public as $$
declare me public.profiles; o public.orders; amt numeric:=(p->>'amount')::numeric; done numeric;
begin
  me:=public._me('manager');
  select * into o from public.orders where id=(p->>'order_id')::uuid and store_id=me.store_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if o.payment_status<>'paid' then raise exception 'VALIDATION: nothing was paid on this order'; end if;
  if amt is null or amt<=0 then raise exception 'VALIDATION: refund amount'; end if;
  select coalesce(sum(amount),0) into done from public.order_refunds where order_id=o.id;
  if done+amt>o.total then raise exception 'OVERPAYMENT: refunds cannot exceed the order total (%).', o.total; end if;
  insert into public.order_refunds(store_id,order_id,amount,method,reference,provider_refund_id,status,created_by)
  values (me.store_id,o.id,amt,coalesce(p->>'method','manual'),p->>'reference',p->>'provider_refund_id',coalesce(p->>'status','recorded'),me.id);
  if done+amt>=o.total or coalesce((p->>'final')::boolean,false) then
    update public.orders set needs_refund=false, payment_status='refunded', status=case when status in ('cancelled','returned') then 'refunded' else status end where id=o.id;
    perform public._order_event(o.id,o.status,case when o.status in ('cancelled','returned') then 'refunded' else o.status end,me.id,'Refund recorded');
  else update public.orders set needs_refund=false where id=o.id; end if;
  perform public._audit(me.store_id,me.id,'order.refund','order',o.id,jsonb_build_object('amount',amt,'method',p->>'method'));
  return jsonb_build_object('ok',true);
end $$;

create function public.staff_add_order_note(p_order uuid, p_note text) returns void language plpgsql security definer set search_path=public as $$
declare me public.profiles;
begin me:=public._me('manager');
  if length(trim(coalesce(p_note,'')))<1 then raise exception 'VALIDATION: note is empty'; end if;
  insert into public.order_notes(order_id,store_id,user_id,note) select id,store_id,me.id,trim(p_note) from public.orders where id=p_order and store_id=me.store_id;
  if not found then raise exception 'NOT_FOUND'; end if;
end $$;

create function public.staff_set_shipping(p_order uuid, p_courier text, p_tracking text) returns void language plpgsql security definer set search_path=public as $$
declare me public.profiles;
begin me:=public._me('manager');
  update public.orders set courier=nullif(trim(p_courier),''), tracking_no=nullif(trim(p_tracking),''), updated_at=now() where id=p_order and store_id=me.store_id;
  if not found then raise exception 'NOT_FOUND'; end if;
  perform public._audit(me.store_id,me.id,'order.shipping','order',p_order,jsonb_build_object('courier',p_courier,'tracking',p_tracking));
end $$;

-- ===== Staff: storefront content =====
create function public.set_product_storefront(p_id uuid, p jsonb) returns void language plpgsql security definer set search_path=public as $$
declare me public.profiles; pr public.products; pub boolean; imgs int; cid uuid;
begin
  me:=public._me('manager');
  select * into pr from public.products where id=p_id and store_id=me.store_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  pub := coalesce((p->>'published')::boolean, pr.published);
  select count(*) into imgs from public.product_images where product_id=p_id;
  if pub and imgs=0 and pr.photo_path is null then raise exception 'VALIDATION: add at least one photo before publishing'; end if;
  if pub and not exists (select 1 from public.product_variants where product_id=p_id and active) then raise exception 'VALIDATION: add at least one active size before publishing'; end if;
  if pub and pr.status<>'active' then raise exception 'VALIDATION: restore the product before publishing'; end if;
  update public.products set published=pub, featured=coalesce((p->>'featured')::boolean,featured),
    compare_at_price=case when p ? 'compare_at_price' then nullif(p->>'compare_at_price','')::numeric else compare_at_price end, sort_order=coalesce((p->>'sort_order')::int,sort_order) where id=p_id;
  if p ? 'collection_ids' then
    delete from public.product_collections where product_id=p_id;
    for cid in select (x)::uuid from jsonb_array_elements_text(p->'collection_ids') x loop
      insert into public.product_collections(product_id,collection_id) select p_id,id from public.collections where id=cid and store_id=me.store_id on conflict do nothing;
    end loop;
  end if;
  perform public._audit(me.store_id,me.id,'product.storefront','product',p_id,p);
end $$;

create function public.add_product_image(p_product uuid, p_path text, p_alt text, p_colour text) returns uuid language plpgsql security definer set search_path=public as $$
declare me public.profiles; r uuid; n int;
begin
  me:=public._me('manager');
  if not exists (select 1 from public.products where id=p_product and store_id=me.store_id) then raise exception 'NOT_FOUND'; end if;
  if p_path is null or length(p_path)<3 or p_path ~ '[^A-Za-z0-9._/-]' then raise exception 'VALIDATION: bad image path'; end if;
  select coalesce(max(sort_order),-1)+1 into n from public.product_images where product_id=p_product;
  insert into public.product_images(store_id,product_id,path,alt,colour,sort_order) values (me.store_id,p_product,p_path,nullif(trim(p_alt),''),nullif(trim(p_colour),''),n) returning id into r;
  return r;
end $$;

create function public.update_product_image(p_id uuid, p jsonb) returns void language plpgsql security definer set search_path=public as $$
declare me public.profiles;
begin me:=public._me('manager');
  update public.product_images set alt=case when p ? 'alt' then nullif(trim(p->>'alt'),'') else alt end, colour=case when p ? 'colour' then nullif(trim(p->>'colour'),'') else colour end,
    sort_order=coalesce((p->>'sort_order')::int,sort_order) where id=p_id and store_id=me.store_id;
  if not found then raise exception 'NOT_FOUND'; end if;
end $$;

create function public.delete_product_image(p_id uuid) returns text language plpgsql security definer set search_path=public as $$
declare me public.profiles; r text;
begin me:=public._me('manager');
  delete from public.product_images where id=p_id and store_id=me.store_id returning path into r;
  if r is null then raise exception 'NOT_FOUND'; end if; return r;
end $$;

create function public.upsert_collection(p jsonb) returns uuid language plpgsql security definer set search_path=public as $$
declare me public.profiles; r uuid; sl text;
begin
  me:=public._me('manager');
  if nullif(trim(p->>'name'),'') is null then raise exception 'VALIDATION: name required'; end if;
  sl := lower(coalesce(nullif(trim(p->>'slug'),''), regexp_replace(lower(p->>'name'),'[^a-z0-9]+','-','g')));
  sl := trim(both '-' from sl);
  if sl !~ '^[a-z0-9]+(-[a-z0-9]+)*$' then raise exception 'VALIDATION: slug must use letters, numbers and dashes (type an English slug)'; end if;
  if p->>'id' is null then
    insert into public.collections(store_id,slug,name,name_bn,description,accent,hero_image_path,published,featured,sort_order)
    values (me.store_id,sl,trim(p->>'name'),p->>'name_bn',p->>'description',coalesce(nullif(p->>'accent',''),'#A32A1F'),nullif(p->>'hero_image_path',''),coalesce((p->>'published')::boolean,false),coalesce((p->>'featured')::boolean,false),coalesce((p->>'sort_order')::int,0)) returning id into r;
  else
    update public.collections set slug=sl,name=trim(p->>'name'),name_bn=p->>'name_bn',description=p->>'description',accent=coalesce(nullif(p->>'accent',''),accent),hero_image_path=coalesce(nullif(p->>'hero_image_path',''),hero_image_path),
      published=coalesce((p->>'published')::boolean,published),featured=coalesce((p->>'featured')::boolean,featured),sort_order=coalesce((p->>'sort_order')::int,sort_order)
    where id=(p->>'id')::uuid and store_id=me.store_id returning id into r;
    if r is null then raise exception 'NOT_FOUND'; end if;
  end if;
  perform public._audit(me.store_id,me.id,'collection.save','collection',r,null); return r;
end $$;

create function public.delete_collection(p_id uuid) returns void language plpgsql security definer set search_path=public as $$
declare me public.profiles;
begin me:=public._me('manager');
  delete from public.product_collections where collection_id=p_id and collection_id in (select id from public.collections where store_id=me.store_id);
  delete from public.promotions where scope='collection' and scope_id=p_id and store_id=me.store_id;
  delete from public.collections where id=p_id and store_id=me.store_id;
  perform public._audit(me.store_id,me.id,'collection.delete','collection',p_id,null);
end $$;

create function public.upsert_promotion(p jsonb) returns uuid language plpgsql security definer set search_path=public as $$
declare me public.profiles; r uuid;
begin
  me:=public._me('manager');
  if nullif(trim(p->>'name'),'') is null then raise exception 'VALIDATION: name required'; end if;
  if p->>'id' is null then
    insert into public.promotions(store_id,name,kind,value,scope,scope_id,starts_at,ends_at,active)
    values (me.store_id,trim(p->>'name'),p->>'kind',(p->>'value')::numeric,coalesce(p->>'scope','all'),nullif(p->>'scope_id','')::uuid,nullif(p->>'starts_at','')::timestamptz,nullif(p->>'ends_at','')::timestamptz,coalesce((p->>'active')::boolean,true)) returning id into r;
  else
    update public.promotions set name=trim(p->>'name'),kind=p->>'kind',value=(p->>'value')::numeric,scope=coalesce(p->>'scope','all'),scope_id=nullif(p->>'scope_id','')::uuid,
      starts_at=nullif(p->>'starts_at','')::timestamptz,ends_at=nullif(p->>'ends_at','')::timestamptz,active=coalesce((p->>'active')::boolean,active) where id=(p->>'id')::uuid and store_id=me.store_id returning id into r;
    if r is null then raise exception 'NOT_FOUND'; end if;
  end if;
  perform public._audit(me.store_id,me.id,'promotion.save','promotion',r,p); return r;
end $$;

create function public.delete_promotion(p_id uuid) returns void language plpgsql security definer set search_path=public as $$
declare me public.profiles;
begin me:=public._me('manager'); delete from public.promotions where id=p_id and store_id=me.store_id; perform public._audit(me.store_id,me.id,'promotion.delete','promotion',p_id,null); end $$;

create function public.upsert_delivery_option(p jsonb) returns uuid language plpgsql security definer set search_path=public as $$
declare me public.profiles; r uuid;
begin
  me:=public._me('manager');
  if nullif(trim(p->>'name'),'') is null then raise exception 'VALIDATION: name required'; end if;
  if p->>'id' is null then
    insert into public.delivery_options(store_id,name,name_bn,fee,free_over,eta_text,active,sort_order)
    values (me.store_id,trim(p->>'name'),p->>'name_bn',(p->>'fee')::numeric,nullif(p->>'free_over','')::numeric,p->>'eta_text',coalesce((p->>'active')::boolean,true),coalesce((p->>'sort_order')::int,0)) returning id into r;
  else
    update public.delivery_options set name=trim(p->>'name'),name_bn=p->>'name_bn',fee=(p->>'fee')::numeric,free_over=nullif(p->>'free_over','')::numeric,eta_text=p->>'eta_text',
      active=coalesce((p->>'active')::boolean,active),sort_order=coalesce((p->>'sort_order')::int,sort_order) where id=(p->>'id')::uuid and store_id=me.store_id returning id into r;
    if r is null then raise exception 'NOT_FOUND'; end if;
  end if;
  perform public._audit(me.store_id,me.id,'delivery.save','delivery_option',r,p); return r;
end $$;

create function public.set_storefront_content(p_key text, p_value jsonb) returns void language plpgsql security definer set search_path=public as $$
declare me public.profiles;
begin
  me:=public._me('manager');
  if p_key not in ('home','about','contact','delivery_policy','return_policy','privacy','terms','size_guide','announcement') then raise exception 'VALIDATION: unknown content key'; end if;
  if length(p_value::text)>20000 then raise exception 'VALIDATION: content is too long'; end if;
  insert into public.storefront_content(store_id,key,value) values (me.store_id,p_key,p_value) on conflict (store_id,key) do update set value=excluded.value, updated_at=now();
  perform public._audit(me.store_id,me.id,'content.save','storefront_content',null,jsonb_build_object('key',p_key));
end $$;

-- ===== Patched existing functions (POS respects online reservations; returns accept 'online'; settings cover the storefront) =====
create or replace function public._create_sale(me public.profiles, p jsonb, p_credit numeric, p_return uuid) returns uuid language plpgsql security definer set search_path=public as $$
declare
  s public.store_settings; sid uuid; inv text; it record; v record; ids uuid[]:=array[]::uuid[]; sub numeric:=0; ld_tot numeric:=0;
  base numeric; od numeric:=0; odt text; odv numeric; lp int:=0; loy numeric:=0; cust public.customers; shift uuid;
  line record; i int; n int; a_od numeric; a_loy numeric; rem_od numeric; rem_loy numeric; basesum numeric; tot_net numeric:=0; tot_tax numeric:=0;
  v_total numeric; due numeric; credit_used numeric:=0; pm record; cash_in numeric:=0; noncash numeric:=0; cash_need numeric; limit_pct numeric; pct numeric;
  earned int:=0; cost numeric; sale_net numeric;
begin
  perform set_config('waza.sale_write','on',true);
  select * into s from public.store_settings where store_id=me.store_id;
  if jsonb_array_length(coalesce(p->'items','[]'))=0 then raise exception 'VALIDATION: cart is empty'; end if;
  shift := _open_shift(me.store_id);
  if shift is null and s.require_open_shift then raise exception 'NO_OPEN_SHIFT: open a cash shift before selling'; end if;
  if nullif(p->>'customer_id','') is not null then
    select * into cust from public.customers where id=(p->>'customer_id')::uuid and store_id=me.store_id for update;
    if not found then raise exception 'VALIDATION: customer not found'; end if;
  end if;
  inv := s.invoice_prefix||'-'||lpad(_next_counter(me.store_id,'invoice')::text,6,'0');
  insert into public.sales(store_id,invoice_no,idempotency_key,order_type,customer_id,cashier_id,shift_id,tax_rate,exchange_credit,return_id)
  values (me.store_id,inv,p->>'idempotency_key',coalesce(p->>'order_type','in_store'),cust.id,me.id,shift,case when s.tax_enabled then s.tax_rate else 0 end,0,p_return) returning id into sid;

  for it in select (x->>'variant_id')::uuid vid, sum((x->>'quantity')::int)::int qty, sum(coalesce((x->>'line_discount')::numeric,0)) ld
            from jsonb_array_elements(p->'items') x group by 1 order by 1 loop
    if it.qty<=0 or it.ld<0 then raise exception 'VALIDATION: bad cart line'; end if;
    select pv.*, pr.selling_price, pr.status pstatus, pr.product_code, pr.name pname into v
      from public.product_variants pv join public.products pr on pr.id=pv.product_id where pv.id=it.vid and pv.store_id=me.store_id for update of pv;
    if not found then raise exception 'VALIDATION: unknown item'; end if;
    if v.pstatus<>'active' or not v.active then raise exception 'ITEM_UNAVAILABLE: % is archived', v.product_code; end if;
    if v.quantity - public._reserved(it.vid) < it.qty then raise exception 'INSUFFICIENT_STOCK: % size % has % left (some units may be reserved by online orders)', v.product_code, coalesce(v.size,'-'), greatest(0, v.quantity - public._reserved(it.vid)) using errcode='23514'; end if;
    declare price numeric := coalesce(v.price_override, v.selling_price); gross numeric := coalesce(v.price_override, v.selling_price)*it.qty; sid2 uuid;
    begin
      if it.ld>gross then raise exception 'VALIDATION: line discount exceeds line total'; end if;
      select avg_cost into cost from public.variant_costs where variant_id=it.vid;
      insert into public.sale_items(sale_id,store_id,variant_id,product_id,product_code,product_name,size,colour,barcode,quantity,unit_price,line_gross,line_discount)
      values (sid,me.store_id,it.vid,v.product_id,v.product_code,v.pname,v.size,v.colour,v.barcode,it.qty,price,gross,it.ld) returning id into sid2;
      insert into public.sale_item_costs(sale_item_id,store_id,unit_cost,cost_total) values (sid2,me.store_id,coalesce(cost,0),round(it.qty*coalesce(cost,0),2));
      perform _move_stock(me.store_id,it.vid,-it.qty,'sale','Sale '||inv,'sale',sid,me.id);
      ids := ids||sid2; sub:=sub+gross; ld_tot:=ld_tot+it.ld;
    end;
  end loop;

  base := sub-ld_tot;
  odt := p#>>'{discount,type}'; odv := coalesce((p#>>'{discount,value}')::numeric,0);
  if odv<0 then raise exception 'VALIDATION: discount negative'; end if;
  if odt='percent' then if odv>100 then raise exception 'VALIDATION: discount over 100%%'; end if; od:=round(base*odv/100,2);
  elsif odt='amount' then od:=odv; elsif odt is not null then raise exception 'VALIDATION: discount type'; end if;
  if od>base then raise exception 'VALIDATION: discount exceeds total'; end if;
  lp := coalesce((p->>'loyalty_redeem')::int,0);
  if lp<0 then raise exception 'VALIDATION: points'; end if;
  if lp>0 then
    if cust.id is null or not s.loyalty_enabled then raise exception 'VALIDATION: loyalty not available'; end if;
    if lp>cust.loyalty_points then raise exception 'VALIDATION: not enough loyalty points'; end if;
    loy := lp*s.point_value; if loy>base-od then raise exception 'VALIDATION: points value exceeds bill'; end if;
  end if;

  limit_pct := case me.role when 'owner' then 100 when 'manager' then s.manager_discount_limit else s.cashier_discount_limit end;
  basesum := base; rem_od:=od; rem_loy:=loy; n:=array_length(ids,1);
  for i in 1..n loop
    select * into line from public.sale_items where id=ids[i];
    if i=n then a_od:=rem_od; a_loy:=rem_loy;
    else a_od:= case when basesum=0 then 0 else round(od*(line.line_gross-line.line_discount)/basesum,2) end;
         a_loy:=case when basesum=0 then 0 else round(loy*(line.line_gross-line.line_discount)/basesum,2) end; end if;
    rem_od:=rem_od-a_od; rem_loy:=rem_loy-a_loy;
    sale_net := line.line_gross-line.line_discount-a_od-a_loy;
    pct := case when line.line_gross=0 then 0 else (line.line_discount+a_od)/line.line_gross*100 end;
    if pct>limit_pct+0.0001 and not _override_ok(me,p) then raise exception 'OWNER_APPROVAL_REQUIRED: discount % %% exceeds your limit of % %%', round(pct,2), limit_pct; end if;
    select cost_total into cost from public.sale_item_costs where sale_item_id=ids[i];
    if sale_net<cost and not _override_ok(me,p) then raise exception 'OWNER_APPROVAL_REQUIRED: selling below cost'; end if;
    update public.sale_items set order_discount_alloc=a_od, loyalty_alloc=a_loy, line_net=sale_net,
      line_tax=case when s.tax_enabled then round(sale_net*s.tax_rate/100,2) else 0 end,
      line_paid=sale_net+case when s.tax_enabled then round(sale_net*s.tax_rate/100,2) else 0 end where id=ids[i];
    tot_net:=tot_net+sale_net; tot_tax:=tot_tax+case when s.tax_enabled then round(sale_net*s.tax_rate/100,2) else 0 end;
  end loop;
  v_total := tot_net+tot_tax;

  credit_used := least(coalesce(p_credit,0), v_total);
  due := v_total-credit_used;
  for pm in select x->>'method' m, (x->>'amount')::numeric a, nullif(trim(x->>'reference'),'') r from jsonb_array_elements(coalesce(p->'payments','[]')) x loop
    if pm.m not in ('cash','card','bkash','nagad') or pm.a is null or pm.a<=0 then raise exception 'VALIDATION: bad payment'; end if;
    if pm.m in ('bkash','nagad') and pm.r is null then raise exception 'VALIDATION: % transaction reference required', pm.m; end if;
    if pm.m='cash' then cash_in:=cash_in+pm.a; else noncash:=noncash+pm.a; insert into public.sale_payments(sale_id,store_id,method,amount,reference) values (sid,me.store_id,pm.m,pm.a,pm.r); end if;
  end loop;
  if noncash>due then raise exception 'VALIDATION: card/mobile payments exceed amount due'; end if;
  cash_need := due-noncash;
  if cash_in<cash_need then raise exception 'PAYMENT_SHORT: % still due', cash_need-cash_in; end if;
  if cash_need>0 then insert into public.sale_payments(sale_id,store_id,method,amount) values (sid,me.store_id,'cash',cash_need); end if;
  if credit_used>0 then insert into public.sale_payments(sale_id,store_id,method,amount) values (sid,me.store_id,'exchange_credit',credit_used); end if;

  if cust.id is not null and s.loyalty_enabled then earned := floor(v_total/100*s.loyalty_earn_per_100); end if;
  update public.sales set subtotal=sub,line_discount_total=ld_tot,order_discount_total=od,loyalty_discount=loy,discount_total=ld_tot+od+loy,
    net_amount=tot_net,tax_amount=tot_tax,total=v_total,cash_tendered=cash_in,change_given=cash_in-cash_need,loyalty_earned=earned,loyalty_redeemed=lp,exchange_credit=credit_used where id=sid;
  if cust.id is not null then
    update public.customers set total_spent=total_spent+v_total, visit_count=visit_count+1, loyalty_points=loyalty_points-lp+earned where id=cust.id;
  end if;
  perform _audit(me.store_id,me.id,'sale.complete','sale',sid,jsonb_build_object('invoice',inv,'total',v_total,'discount',ld_tot+od));
  return sid;
end $$;

create or replace function public.process_return(p jsonb) returns jsonb language plpgsql security definer set search_path=public as $$
declare
  me public.profiles; s public.sales; rid uuid; key text; ex uuid; x record; si public.sale_items; remaining int; ra numeric; rn numeric; rt numeric;
  tot_ref numeric:=0; tot_net numeric:=0; tot_tax numeric:=0; uc numeric; restored numeric:=0; prev_rev int; prev_earn int; rev_pts int; rest_pts int;
  esid uuid; credit_used numeric:=0; cash_ref numeric; shift uuid; st public.store_settings; cust uuid; rno text; rmethod text; xs jsonb;
begin
  me:=_me('manager'); key:=p->>'idempotency_key'; perform _rate(me.id,'return',30); perform set_config('waza.sale_write','on',true);
  if key is null or length(key)<8 then raise exception 'VALIDATION: idempotency_key required'; end if;
  select id into ex from public.returns where store_id=me.store_id and idempotency_key=key;
  if ex is not null then return jsonb_build_object('return_id',ex,'duplicate',true); end if;
  select * into s from public.sales where id=(p->>'sale_id')::uuid and store_id=me.store_id for update;
  if not found then raise exception 'NOT_FOUND: invoice'; end if;
  select * into st from public.store_settings where store_id=me.store_id;
  rmethod := coalesce(p->>'refund_method','cash');
  if rmethod not in ('cash','card','bkash','nagad','online') then raise exception 'VALIDATION: refund rmethod'; end if;
  rno := 'RET-'||lpad(_next_counter(me.store_id,'return')::text,6,'0');
  shift := _open_shift(me.store_id);
  insert into public.returns(store_id,sale_id,return_no,idempotency_key,refund_amount,refund_net,refund_tax,reason,created_by,refund_method,shift_id)
  values (me.store_id,s.id,rno,key,0,0,0,p->>'reason',me.id,rmethod,shift) returning id into rid;

  for x in select (i->>'sale_item_id')::uuid sid, sum((i->>'quantity')::int)::int q, bool_and(coalesce((i->>'resellable')::boolean,true)) rs, max(i->>'reason') rsn
           from jsonb_array_elements(coalesce(p->'items','[]')) i group by 1 order by 1 loop
    select * into si from public.sale_items where id=x.sid and sale_id=s.id for update;
    if not found then raise exception 'VALIDATION: item not on this invoice'; end if;
    remaining := si.quantity-si.returned_qty;
    if x.q<=0 or x.q>remaining then raise exception 'RETURN_EXCEEDS_SOLD: only % left to return', remaining; end if;
    ra := case when x.q=remaining then si.line_paid-si.refunded_amount else least(round(si.line_paid*x.q/si.quantity,2), si.line_paid-si.refunded_amount) end;
    rn := case when si.line_paid=0 then 0 else round(ra*si.line_net/si.line_paid,2) end; rt := ra-rn;
    select unit_cost into uc from public.sale_item_costs where sale_item_id=si.id;
    if x.rs then
      perform _apply_avg(me.store_id,si.variant_id,x.q,uc,'return',rid);
      perform _move_stock(me.store_id,si.variant_id,x.q,'return','Return '||rno,'return',rid,me.id);
    end if;
    update public.sale_items set returned_qty=returned_qty+x.q, refunded_amount=refunded_amount+ra where id=si.id;
    insert into public.return_items(return_id,store_id,sale_item_id,variant_id,quantity,refund_amount,refund_net,refund_tax,resellable,unit_cost,cost_restored,reason)
    values (rid,me.store_id,si.id,si.variant_id,x.q,ra,rn,rt,x.rs,uc,case when x.rs then round(x.q*uc,2) else 0 end,x.rsn);
    tot_ref:=tot_ref+ra; tot_net:=tot_net+rn; tot_tax:=tot_tax+rt;
    restored := restored + (si.loyalty_alloc*x.q/si.quantity);
  end loop;
  if tot_ref=0 and jsonb_array_length(coalesce(p->'items','[]'))=0 then raise exception 'VALIDATION: nothing to return'; end if;

  -- loyalty reversal (capped by what the sale actually earned/redeemed)
  rest_pts:=0; rev_pts:=0;
  if s.customer_id is not null then
    select coalesce(sum(loyalty_restored),0), coalesce(sum(loyalty_reversed),0) into prev_rev, prev_earn from public.returns where sale_id=s.id and id<>rid;
    rest_pts := least(floor(restored/greatest(st.point_value,0.01))::int, s.loyalty_redeemed-prev_rev);
    rev_pts := least(round(s.loyalty_earned*tot_ref/nullif(s.total,0))::int, s.loyalty_earned-prev_earn);
    update public.customers set total_spent=greatest(0,total_spent-tot_ref), loyalty_points=greatest(0,loyalty_points+rest_pts-rev_pts) where id=s.customer_id;
  end if;

  if jsonb_array_length(coalesce(p->'exchange_items','[]'))>0 then
    xs := jsonb_build_object('idempotency_key',key||':exchange','items',p->'exchange_items','payments',coalesce(p->'payments','[]'),'customer_id',s.customer_id,'order_type',s.order_type);
    esid := _create_sale(me,xs,tot_ref,rid);
    select coalesce(sum(amount),0) into credit_used from public.sale_payments where sale_id=esid and method='exchange_credit';
  end if;
  cash_ref := tot_ref-credit_used;
  if cash_ref>0 and rmethod='cash' and shift is null and st.require_open_shift then raise exception 'NO_OPEN_SHIFT: open a cash shift to pay a cash refund'; end if;
  update public.returns set refund_amount=tot_ref,refund_net=tot_net,refund_tax=tot_tax,credit_applied=credit_used,cash_refund=cash_ref,
    loyalty_restored=rest_pts,loyalty_reversed=rev_pts,exchange_sale_id=esid where id=rid;
  perform _audit(me.store_id,me.id,'return.process','return',rid,jsonb_build_object('no',rno,'refund',tot_ref,'exchange_sale',esid));
  return jsonb_build_object('return_id',rid,'return_no',rno,'refund_amount',tot_ref,'cash_refund',cash_ref,'exchange_sale_id',esid,'duplicate',false);
exception when unique_violation then
  select id into ex from public.returns where store_id=me.store_id and idempotency_key=key;
  if ex is null then raise; end if;
  return jsonb_build_object('return_id',ex,'duplicate',true);
end $$;

create or replace function public.update_settings(p jsonb) returns void language plpgsql security definer set search_path=public as $$
declare me public.profiles;
begin me:=_me('owner');
  update public.store_settings set
    shop_name=coalesce(p->>'shop_name',shop_name), address=coalesce(p->>'address',address), phone=coalesce(p->>'phone',phone), logo_url=coalesce(p->>'logo_url',logo_url),
    vat_registration_no=coalesce(p->>'vat_registration_no',vat_registration_no), tax_enabled=coalesce((p->>'tax_enabled')::boolean,tax_enabled),
    tax_rate=coalesce((p->>'tax_rate')::numeric,tax_rate), tax_label=coalesce(p->>'tax_label',tax_label), invoice_prefix=coalesce(p->>'invoice_prefix',invoice_prefix),
    cashier_discount_limit=coalesce((p->>'cashier_discount_limit')::numeric,cashier_discount_limit), manager_discount_limit=coalesce((p->>'manager_discount_limit')::numeric,manager_discount_limit),
    loyalty_enabled=coalesce((p->>'loyalty_enabled')::boolean,loyalty_enabled), require_open_shift=coalesce((p->>'require_open_shift')::boolean,require_open_shift),
    expense_approval_threshold=case when p ? 'expense_approval_threshold' then (p->>'expense_approval_threshold')::numeric else expense_approval_threshold end,
    receipt_footer=coalesce(p->>'receipt_footer',receipt_footer), slow_moving_days=coalesce((p->>'slow_moving_days')::int,slow_moving_days), new_arrival_days=coalesce((p->>'new_arrival_days')::int,new_arrival_days),
    online_orders_enabled=coalesce((p->>'online_orders_enabled')::boolean,online_orders_enabled), cod_enabled=coalesce((p->>'cod_enabled')::boolean,cod_enabled),
    online_payment_provider=coalesce(p->>'online_payment_provider',online_payment_provider), reservation_minutes=coalesce((p->>'reservation_minutes')::int,reservation_minutes),
    cod_reservation_hours=coalesce((p->>'cod_reservation_hours')::int,cod_reservation_hours), contact_email=coalesce(p->>'contact_email',contact_email), whatsapp=coalesce(p->>'whatsapp',whatsapp)
  where store_id=me.store_id;
  perform _audit(me.store_id,me.id,'settings.update','settings',null,p);
end $$;

create function public.staff_check() returns boolean language plpgsql security definer set search_path=public as $$
begin perform public._me('manager'); return true; end $$;

create function public.latest_payment_attempt(p_order uuid) returns jsonb language sql stable security definer set search_path=public as $$
  select public.find_payment_attempt(a.tran_id) from public.payment_attempts a where a.order_id=p_order order by a.created_at desc limit 1 $$;
