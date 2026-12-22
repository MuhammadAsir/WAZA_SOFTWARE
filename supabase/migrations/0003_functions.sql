-- ===== Internal helpers (not granted to clients) =====
create function public._me(p_level text default 'cashier') returns public.profiles language plpgsql stable security definer set search_path=public as $$
declare me public.profiles;
begin
  select * into me from public.profiles where id=auth.uid() and active;
  if me.id is null or me.store_id is null then raise exception 'NOT_AUTHORIZED' using errcode='42501'; end if;
  if p_level='owner' and me.role<>'owner' then raise exception 'NOT_AUTHORIZED: owner only' using errcode='42501'; end if;
  if p_level='manager' and me.role not in ('owner','manager') then raise exception 'NOT_AUTHORIZED: manager or owner only' using errcode='42501'; end if;
  return me;
end $$;

create function public._audit(p_store uuid, p_user uuid, p_action text, p_entity text, p_id uuid, p_details jsonb) returns void language sql security definer set search_path=public as
$$ insert into public.audit_log(store_id,user_id,action,entity,entity_id,details) values (p_store,p_user,p_action,p_entity,p_id,p_details) $$;

create function public._next_counter(p_store uuid, p_name text) returns bigint language plpgsql security definer set search_path=public as $$
declare v bigint;
begin
  insert into public.counters(store_id,name,last_value) values (p_store,p_name,0) on conflict do nothing;
  update public.counters set last_value=last_value+1 where store_id=p_store and name=p_name returning last_value into v;
  return v;
end $$;

create function public._open_shift(p_store uuid) returns uuid language sql stable security definer set search_path=public as
$$ select id from public.shifts where store_id=p_store and status='open' $$;

create function public._rate(p_user uuid, p_kind text, p_limit int) returns void language plpgsql security definer set search_path=public as $$
declare c int;
begin
  select count(*) into c from public.ai_requests where user_id=p_user and kind=p_kind and created_at>now()-interval '1 minute';
  if c>=p_limit then raise exception 'RATE_LIMITED: too many % requests', p_kind; end if;
  insert into public.ai_requests(user_id,kind) values (p_user,p_kind);
end $$;

-- Owner approval PIN: lets a cashier/manager complete an over-limit or below-cost sale when the owner types the PIN at the till.
create function public._override_ok(me public.profiles, p jsonb) returns boolean language plpgsql security definer set search_path=public, extensions as $$
declare h text;
begin
  if me.role='owner' then return true; end if;
  if nullif(p->>'approval_pin','') is null then return false; end if;
  select pin_hash into h from public.approval_pins where store_id=me.store_id;
  if h is null or crypt(p->>'approval_pin', h) <> h then return false; end if;
  perform public._audit(me.store_id,me.id,'sale.owner_override','sale',null,jsonb_build_object('by','owner_pin'));
  return true;
end $$;

-- Locks the variant row, applies delta (never below zero) and records the movement.
create function public._move_stock(p_store uuid, p_variant uuid, p_delta int, p_type text, p_reason text, p_ref_type text, p_ref uuid, p_user uuid)
returns void language plpgsql security definer set search_path=public as $$
declare q int; c numeric;
begin
  select quantity into q from public.product_variants where id=p_variant and store_id=p_store for update;
  if not found then raise exception 'VARIANT_NOT_FOUND'; end if;
  if q+p_delta<0 then raise exception 'INSUFFICIENT_STOCK: variant %', p_variant using errcode='23514'; end if;
  update public.product_variants set quantity=q+p_delta where id=p_variant;
  select avg_cost into c from public.variant_costs where variant_id=p_variant;
  insert into public.stock_movements(store_id,variant_id,qty_before,qty_change,qty_after,unit_cost,reason_type,reason,ref_type,ref_id,user_id)
  values (p_store,p_variant,q,p_delta,q+p_delta,c,p_type,p_reason,p_ref_type,p_ref,p_user);
end $$;

-- Perpetual weighted average: (q*avg + n*cost)/(q+n), rounded to 4 dp. Must be called BEFORE the quantity is increased.
create function public._apply_avg(p_store uuid, p_variant uuid, p_qty int, p_cost numeric, p_source text, p_ref uuid) returns void language plpgsql security definer set search_path=public as $$
declare q int; a numeric; n numeric;
begin
  select quantity into q from public.product_variants where id=p_variant for update;
  select avg_cost into a from public.variant_costs where variant_id=p_variant for update;
  n := round((q*coalesce(a,0) + p_qty*p_cost)/(q+p_qty), 4);
  update public.variant_costs set avg_cost=n where variant_id=p_variant;
  insert into public.cost_history(store_id,variant_id,avg_cost,source,ref_id) values (p_store,p_variant,n,p_source,p_ref);
end $$;

-- ===== Catalogue =====
create function public.upsert_category(p_id uuid, p_name text, p_parent uuid) returns uuid language plpgsql security definer set search_path=public as $$
declare me public.profiles; r uuid;
begin me:=_me('manager');
  if p_id is null then insert into public.categories(store_id,name,parent_id) values (me.store_id,trim(p_name),p_parent) returning id into r;
  else update public.categories set name=trim(p_name), parent_id=p_parent where id=p_id and store_id=me.store_id returning id into r; end if;
  if r is null then raise exception 'NOT_FOUND'; end if; return r;
end $$;

create function public.upsert_supplier(p jsonb) returns uuid language plpgsql security definer set search_path=public as $$
declare me public.profiles; r uuid;
begin me:=_me('manager');
  if nullif(trim(p->>'name'),'') is null then raise exception 'VALIDATION: supplier name required'; end if;
  if p->>'id' is null then
    insert into public.suppliers(store_id,name,phone,email,address,notes) values (me.store_id,trim(p->>'name'),p->>'phone',p->>'email',p->>'address',p->>'notes') returning id into r;
  else
    update public.suppliers set name=trim(p->>'name'),phone=p->>'phone',email=p->>'email',address=p->>'address',notes=p->>'notes',active=coalesce((p->>'active')::boolean,active)
    where id=(p->>'id')::uuid and store_id=me.store_id returning id into r;
    if r is null then raise exception 'NOT_FOUND'; end if;
  end if;
  perform _audit(me.store_id,me.id,'supplier.save','supplier',r,null); return r;
end $$;

create function public._variant_barcode(p_code text, p_size text, p_colour text) returns text language sql immutable as $$
  select p_code || coalesce('-' || nullif(regexp_replace(upper(coalesce(p_size,'')),'[^A-Z0-9]','','g'),''),'')
                || coalesce('-' || nullif(regexp_replace(upper(coalesce(p_colour,'')),'[^A-Z0-9]','','g'),''),'') $$;

create function public.create_product(p jsonb) returns jsonb language plpgsql security definer set search_path=public as $$
declare me public.profiles; code text; pre text; n int; pid uuid; v jsonb; vid uuid; bc text; cnt int:=0; price numeric;
begin
  me:=_me('manager');
  if nullif(trim(p->>'name'),'') is null then raise exception 'VALIDATION: name required'; end if;
  price := (p->>'selling_price')::numeric;
  if price is null or price<0 then raise exception 'VALIDATION: selling_price invalid'; end if;
  code := upper(nullif(trim(p->>'product_code'),''));
  if code is null then
    pre := upper(trim(coalesce(p->>'prefix','')));
    if pre !~ '^[A-Z]{1,6}$' then raise exception 'VALIDATION: prefix must be 1-6 letters'; end if;
    insert into public.code_sequences(store_id,prefix,last_number) values (me.store_id,pre,0) on conflict do nothing;
    loop
      update public.code_sequences set last_number=last_number+1 where store_id=me.store_id and prefix=pre returning last_number into n;
      if n>999999 then raise exception 'VALIDATION: prefix exhausted'; end if;
      code := pre||'-'||lpad(n::text,4,'0');
      exit when not exists (select 1 from public.code_registry where store_id=me.store_id and product_code=code);
    end loop;
  else
    if code !~ '^[A-Z]{1,6}-[0-9]{1,6}$' then raise exception 'VALIDATION: code must look like RN-0923'; end if;
    if exists (select 1 from public.code_registry where store_id=me.store_id and product_code=code) then raise exception 'CODE_EXISTS: % was already used', code using errcode='23505'; end if;
    pre := split_part(code,'-',1); n := split_part(code,'-',2)::int;
    insert into public.code_sequences(store_id,prefix,last_number) values (me.store_id,pre,n) on conflict (store_id,prefix) do update set last_number=greatest(public.code_sequences.last_number,n);
  end if;
  insert into public.code_registry(store_id,product_code) values (me.store_id,code);
  insert into public.products(store_id,product_code,name,name_bn,category_id,description,colour,supplier_id,supplier_product_code,selling_price,low_stock_threshold,photo_path,created_by)
  values (me.store_id,code,trim(p->>'name'),p->>'name_bn',nullif(p->>'category_id','')::uuid,p->>'description',p->>'colour',nullif(p->>'supplier_id','')::uuid,p->>'supplier_product_code',price,coalesce((p->>'low_stock_threshold')::int,3),p->>'photo_path',me.id)
  returning id into pid;
  insert into public.price_history(store_id,product_id,old_price,new_price,changed_by) values (me.store_id,pid,null,price,me.id);
  for v in select * from jsonb_array_elements(case when jsonb_array_length(coalesce(p->'variants','[]'))=0 then '[{}]'::jsonb else p->'variants' end) loop
    bc := upper(nullif(trim(v->>'barcode'),''));
    if bc is null then bc := _variant_barcode(code, v->>'size', v->>'colour'); end if;
    insert into public.product_variants(store_id,product_id,size,colour,sku,barcode,price_override)
    values (me.store_id,pid,nullif(trim(v->>'size'),''),nullif(trim(v->>'colour'),''),v->>'sku',bc,nullif(v->>'price_override','')::numeric) returning id into vid;
    insert into public.variant_costs(variant_id,store_id,avg_cost) values (vid,me.store_id,0);
    cnt:=cnt+1;
  end loop;
  perform _audit(me.store_id,me.id,'product.create','product',pid,jsonb_build_object('code',code,'variants',cnt));
  return jsonb_build_object('product_id',pid,'product_code',code);
end $$;

create function public.update_product(p_id uuid, p jsonb) returns void language plpgsql security definer set search_path=public as $$
declare me public.profiles; old numeric; np numeric;
begin
  me:=_me('manager');
  select selling_price into old from public.products where id=p_id and store_id=me.store_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  np := coalesce((p->>'selling_price')::numeric, old);
  if np<0 then raise exception 'VALIDATION: price invalid'; end if;
  update public.products set name=coalesce(nullif(trim(p->>'name'),''),name), name_bn=coalesce(p->>'name_bn',name_bn),
    category_id=case when p ? 'category_id' then nullif(p->>'category_id','')::uuid else category_id end,
    description=coalesce(p->>'description',description), colour=coalesce(p->>'colour',colour),
    supplier_id=case when p ? 'supplier_id' then nullif(p->>'supplier_id','')::uuid else supplier_id end,
    supplier_product_code=coalesce(p->>'supplier_product_code',supplier_product_code),
    selling_price=np, low_stock_threshold=coalesce((p->>'low_stock_threshold')::int,low_stock_threshold), photo_path=coalesce(p->>'photo_path',photo_path)
  where id=p_id;
  if np<>old then
    insert into public.price_history(store_id,product_id,old_price,new_price,changed_by) values (me.store_id,p_id,old,np,me.id);
    perform _audit(me.store_id,me.id,'product.price_change','product',p_id,jsonb_build_object('old',old,'new',np));
  else perform _audit(me.store_id,me.id,'product.edit','product',p_id,null); end if;
end $$;

create function public.add_variant(p_product uuid, p jsonb) returns uuid language plpgsql security definer set search_path=public as $$
declare me public.profiles; code text; vid uuid; bc text;
begin
  me:=_me('manager');
  select product_code into code from public.products where id=p_product and store_id=me.store_id;
  if code is null then raise exception 'NOT_FOUND'; end if;
  bc := upper(nullif(trim(p->>'barcode'),'')); if bc is null then bc:=_variant_barcode(code,p->>'size',p->>'colour'); end if;
  insert into public.product_variants(store_id,product_id,size,colour,sku,barcode,price_override)
  values (me.store_id,p_product,nullif(trim(p->>'size'),''),nullif(trim(p->>'colour'),''),p->>'sku',bc,nullif(p->>'price_override','')::numeric) returning id into vid;
  insert into public.variant_costs(variant_id,store_id,avg_cost) values (vid,me.store_id,0);
  perform _audit(me.store_id,me.id,'variant.create','variant',vid,jsonb_build_object('barcode',bc)); return vid;
end $$;

create function public.update_variant(p_id uuid, p jsonb) returns void language plpgsql security definer set search_path=public as $$
declare me public.profiles;
begin me:=_me('manager');
  update public.product_variants set colour=case when p ? 'colour' then nullif(trim(p->>'colour'),'') else colour end,
    sku=case when p ? 'sku' then nullif(trim(p->>'sku'),'') else sku end,
    price_override=case when p ? 'price_override' then nullif(p->>'price_override','')::numeric else price_override end,
    active=coalesce((p->>'active')::boolean,active)
  where id=p_id and store_id=me.store_id;
  if not found then raise exception 'NOT_FOUND'; end if;
  perform _audit(me.store_id,me.id,'variant.edit','variant',p_id,p);
end $$;

create function public.set_product_status(p_id uuid, p_status text) returns void language plpgsql security definer set search_path=public as $$
declare me public.profiles;
begin me:=_me('manager');
  if p_status not in ('active','archived') then raise exception 'VALIDATION'; end if;
  update public.products set status=p_status where id=p_id and store_id=me.store_id;
  if not found then raise exception 'NOT_FOUND'; end if;
  perform _audit(me.store_id,me.id,'product.'||p_status,'product',p_id,null);
end $$;

create function public.upsert_customer(p jsonb) returns uuid language plpgsql security definer set search_path=public as $$
declare me public.profiles; r uuid; ph text;
begin me:=_me('cashier');
  if nullif(trim(p->>'name'),'') is null then raise exception 'VALIDATION: name required'; end if;
  ph := nullif(regexp_replace(coalesce(p->>'phone',''),'[^0-9+]','','g'),'');
  if p->>'id' is null then insert into public.customers(store_id,name,phone,notes) values (me.store_id,trim(p->>'name'),ph,p->>'notes') returning id into r;
  else update public.customers set name=trim(p->>'name'),phone=ph,notes=p->>'notes' where id=(p->>'id')::uuid and store_id=me.store_id returning id into r; end if;
  if r is null then raise exception 'NOT_FOUND'; end if; return r;
end $$;

-- ===== Purchasing =====
create function public.receive_purchase(p jsonb) returns jsonb language plpgsql security definer set search_path=public as $$
declare me public.profiles; pid uuid; it record; tot numeric:=0; paid numeric; key text; ex uuid; lt numeric; method text;
begin
  me:=_me('manager');
  key := nullif(p->>'idempotency_key','');
  if key is null then raise exception 'VALIDATION: idempotency_key required'; end if;
  select id into ex from public.purchases where store_id=me.store_id and idempotency_key=key;
  if ex is not null then return jsonb_build_object('purchase_id',ex,'duplicate',true); end if;
  if not exists (select 1 from public.suppliers where id=(p->>'supplier_id')::uuid and store_id=me.store_id) then raise exception 'VALIDATION: supplier not found'; end if;
  if jsonb_array_length(coalesce(p->'items','[]'))=0 then raise exception 'VALIDATION: no items'; end if;
  paid := coalesce((p->>'paid_amount')::numeric,0); method := coalesce(p->>'payment_method','cash');
  insert into public.purchases(store_id,supplier_id,reference,purchase_date,total,paid_amount,notes,received_by,idempotency_key)
  values (me.store_id,(p->>'supplier_id')::uuid,p->>'reference',coalesce((p->>'purchase_date')::date,current_date),0,0,p->>'notes',me.id,key) returning id into pid;
  for it in select (x->>'variant_id')::uuid vid, (x->>'quantity')::int qty, (x->>'unit_cost')::numeric cost from jsonb_array_elements(p->'items') x order by 1 loop
    if it.qty is null or it.qty<=0 or it.cost is null or it.cost<0 then raise exception 'VALIDATION: bad item'; end if;
    if not exists (select 1 from public.product_variants where id=it.vid and store_id=me.store_id) then raise exception 'VALIDATION: variant not found'; end if;
    lt := round(it.qty*it.cost,2); tot := tot+lt;
    perform _apply_avg(me.store_id,it.vid,it.qty,it.cost,'purchase',pid);
    perform _move_stock(me.store_id,it.vid,it.qty,'purchase','Stock received','purchase',pid,me.id);
    insert into public.purchase_items(purchase_id,store_id,variant_id,quantity,unit_cost,line_total) values (pid,me.store_id,it.vid,it.qty,it.cost,lt);
  end loop;
  if paid<0 or paid>tot then raise exception 'VALIDATION: paid amount must be between 0 and total'; end if;
  update public.purchases set total=tot, paid_amount=paid where id=pid;
  if paid>0 then insert into public.supplier_payments(store_id,supplier_id,purchase_id,amount,method,reference,paid_by,idempotency_key)
    values (me.store_id,(p->>'supplier_id')::uuid,pid,paid,method,p->>'payment_reference',me.id,key||':initial'); end if;
  perform _audit(me.store_id,me.id,'purchase.receive','purchase',pid,jsonb_build_object('total',tot,'paid',paid));
  return jsonb_build_object('purchase_id',pid,'total',tot,'paid',paid,'duplicate',false);
end $$;

create function public.pay_supplier(p jsonb) returns jsonb language plpgsql security definer set search_path=public as $$
declare me public.profiles; pu public.purchases; key text; amt numeric; ex uuid;
begin
  me:=_me('manager'); key:=nullif(p->>'idempotency_key',''); perform _rate(me.id,'payment',30);
  if key is null then raise exception 'VALIDATION: idempotency_key required'; end if;
  select id into ex from public.supplier_payments where store_id=me.store_id and idempotency_key=key;
  if ex is not null then return jsonb_build_object('payment_id',ex,'duplicate',true); end if;
  amt := (p->>'amount')::numeric; if amt is null or amt<=0 then raise exception 'VALIDATION: amount must be positive'; end if;
  select * into pu from public.purchases where id=(p->>'purchase_id')::uuid and store_id=me.store_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if amt>pu.total-pu.paid_amount then raise exception 'OVERPAYMENT: outstanding is %', pu.total-pu.paid_amount; end if;
  update public.purchases set paid_amount=paid_amount+amt where id=pu.id;
  insert into public.supplier_payments(store_id,supplier_id,purchase_id,amount,method,reference,paid_by,idempotency_key)
  values (me.store_id,pu.supplier_id,pu.id,amt,coalesce(p->>'method','cash'),p->>'reference',me.id,key) returning id into ex;
  perform _audit(me.store_id,me.id,'supplier.payment','purchase',pu.id,jsonb_build_object('amount',amt));
  return jsonb_build_object('payment_id',ex,'outstanding',pu.total-pu.paid_amount-amt,'duplicate',false);
exception when unique_violation then
  select id into ex from public.supplier_payments where store_id=me.store_id and idempotency_key=key;
  return jsonb_build_object('payment_id',ex,'duplicate',true);
end $$;

-- ===== Stock operations =====
create function public.adjust_stock(p jsonb) returns void language plpgsql security definer set search_path=public as $$
declare me public.profiles; d int; t text; rid uuid;
begin
  me:=_me('manager'); d:=(p->>'delta')::int; t:=p->>'reason_type';
  if d is null or d=0 then raise exception 'VALIDATION: delta required'; end if;
  if t not in ('damaged','missing','promo','correction','found','supplier_return') then raise exception 'VALIDATION: reason_type'; end if;
  if nullif(trim(p->>'reason'),'') is null then raise exception 'VALIDATION: reason is mandatory'; end if;
  if t in ('damaged','missing','promo','supplier_return') and d>0 then raise exception 'VALIDATION: this reason must reduce stock'; end if;
  perform _move_stock(me.store_id,(p->>'variant_id')::uuid,d,t,trim(p->>'reason'),'adjustment',null,me.id);
  if t='supplier_return' then
    insert into public.purchase_returns(store_id,supplier_id,variant_id,quantity,credit_amount,reason,created_by)
    values (me.store_id,(p->>'supplier_id')::uuid,(p->>'variant_id')::uuid,-d,coalesce((p->>'credit_amount')::numeric,0),p->>'reason',me.id);
  end if;
  perform _audit(me.store_id,me.id,'stock.adjust','variant',(p->>'variant_id')::uuid,p);
end $$;

create function public.create_stock_count(p jsonb) returns uuid language plpgsql security definer set search_path=public as $$
declare me public.profiles; cid uuid; x jsonb; q int;
begin
  me:=_me('manager');
  insert into public.stock_counts(store_id,note,created_by) values (me.store_id,p->>'note',me.id) returning id into cid;
  for x in select * from jsonb_array_elements(p->'items') loop
    select quantity into q from public.product_variants where id=(x->>'variant_id')::uuid and store_id=me.store_id;
    if q is null then raise exception 'VALIDATION: variant not found'; end if;
    insert into public.stock_count_items(count_id,store_id,variant_id,system_qty,counted_qty) values (cid,me.store_id,(x->>'variant_id')::uuid,q,(x->>'counted')::int);
  end loop;
  perform _audit(me.store_id,me.id,'stockcount.create','stock_count',cid,null); return cid;  -- creates a discrepancy report only; stock is untouched
end $$;

create function public.apply_stock_count(p_id uuid) returns int language plpgsql security definer set search_path=public as $$
declare me public.profiles; i record; n int:=0;
begin
  me:=_me('manager');
  perform 1 from public.stock_counts where id=p_id and store_id=me.store_id and status='pending' for update;
  if not found then raise exception 'NOT_FOUND_OR_ALREADY_PROCESSED'; end if;
  for i in select * from public.stock_count_items where count_id=p_id and counted_qty<>system_qty order by variant_id loop
    perform _move_stock(me.store_id,i.variant_id,i.counted_qty-i.system_qty,'count','Physical stock count','stock_count',p_id,me.id); n:=n+1;
  end loop;
  update public.stock_counts set status='applied', applied_by=me.id, applied_at=now() where id=p_id;
  perform _audit(me.store_id,me.id,'stockcount.apply','stock_count',p_id,jsonb_build_object('adjusted',n)); return n;
end $$;

-- ===== Sales =====
create function public._create_sale(me public.profiles, p jsonb, p_credit numeric, p_return uuid) returns uuid language plpgsql security definer set search_path=public as $$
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
    if v.quantity<it.qty then raise exception 'INSUFFICIENT_STOCK: % size % has % left', v.product_code, coalesce(v.size,'-'), v.quantity using errcode='23514'; end if;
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

create function public.complete_sale(p jsonb) returns jsonb language plpgsql security definer set search_path=public as $$
declare me public.profiles; key text; sid uuid; r public.sales;
begin
  me:=_me('cashier'); key:=p->>'idempotency_key'; perform _rate(me.id,'sale',120);
  if key is null or length(key)<8 then raise exception 'VALIDATION: idempotency_key required'; end if;
  select * into r from public.sales where store_id=me.store_id and idempotency_key=key;
  if found then return jsonb_build_object('sale_id',r.id,'invoice_no',r.invoice_no,'total',r.total,'change',r.change_given,'duplicate',true); end if;
  if nullif(p->>'approval_pin','') is not null and (select count(*) from public.ai_requests where user_id=me.id and kind='pinfail' and created_at>now()-interval '10 minutes')>=5 then
    raise exception 'RATE_LIMITED: too many wrong approval PINs, wait 10 minutes';
  end if;
  begin
    sid := _create_sale(me,p,0,null);
  exception
    when unique_violation then
      select * into r from public.sales where store_id=me.store_id and idempotency_key=key;
      if not found then raise; end if;
      return jsonb_build_object('sale_id',r.id,'invoice_no',r.invoice_no,'total',r.total,'change',r.change_given,'duplicate',true);
    when others then
      -- A wrong PIN must be counted even though the sale rolls back, so report it as a normal result instead of an error.
      if sqlerrm like 'OWNER_APPROVAL_REQUIRED%' and nullif(p->>'approval_pin','') is not null then
        insert into public.ai_requests(user_id,kind) values (me.id,'pinfail');
        return jsonb_build_object('error','OWNER_APPROVAL_REQUIRED','message',sqlerrm);
      end if;
      raise;
  end;
  select * into r from public.sales where id=sid;
  return jsonb_build_object('sale_id',r.id,'invoice_no',r.invoice_no,'total',r.total,'change',r.change_given,'duplicate',false);
end $$;

create function public.sale_receipt(p_sale uuid) returns jsonb language plpgsql security definer set search_path=public as $$
declare me public.profiles; r jsonb;
begin
  me:=_me('cashier');
  select jsonb_build_object(
    'sale', (select to_jsonb(s) - 'idempotency_key' from public.sales s where s.id=p_sale and s.store_id=me.store_id),
    'items', coalesce((select jsonb_agg(jsonb_build_object('product_code',product_code,'name',product_name,'size',size,'colour',colour,'quantity',quantity,'unit_price',unit_price,'line_gross',line_gross,'discount',line_discount+order_discount_alloc+loyalty_alloc,'line_net',line_net,'line_tax',line_tax,'line_paid',line_paid) order by product_code) from public.sale_items where sale_id=p_sale),'[]'),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('method',method,'amount',amount,'reference',reference)) from public.sale_payments where sale_id=p_sale),'[]'),
    'customer', (select jsonb_build_object('name',c.name) from public.sales s join public.customers c on c.id=s.customer_id where s.id=p_sale),
    'store', (select to_jsonb(ss) - 'store_id' from public.store_settings ss where ss.store_id=me.store_id),
    'cashier', (select full_name from public.profiles where id=(select cashier_id from public.sales where id=p_sale))
  ) into r;
  if r->'sale' is null or r->>'sale'='null' then raise exception 'NOT_FOUND'; end if;
  return r;
end $$;

create function public.mark_printed(p_sale uuid) returns int language plpgsql security definer set search_path=public as $$
declare me public.profiles; c int;
begin me:=_me('cashier');
  update public.sales set print_count=print_count+1 where id=p_sale and store_id=me.store_id returning print_count into c;
  return c;
end $$;

-- ===== Returns & exchanges (owner/manager) =====
create function public.process_return(p jsonb) returns jsonb language plpgsql security definer set search_path=public as $$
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
  if rmethod not in ('cash','card','bkash','nagad') then raise exception 'VALIDATION: refund rmethod'; end if;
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

-- ===== Shifts, cash and expenses =====
create function public.open_shift(p_opening numeric) returns uuid language plpgsql security definer set search_path=public as $$
declare me public.profiles; r uuid;
begin me:=_me('cashier');
  if p_opening is null or p_opening<0 then raise exception 'VALIDATION: opening cash'; end if;
  insert into public.shifts(store_id,opened_by,opening_cash) values (me.store_id,me.id,p_opening) returning id into r;
  perform _audit(me.store_id,me.id,'shift.open','shift',r,jsonb_build_object('opening',p_opening)); return r;
exception when unique_violation then raise exception 'SHIFT_ALREADY_OPEN';
end $$;

create function public._shift_totals(p_shift uuid) returns jsonb language sql stable security definer set search_path=public as $$
  select jsonb_build_object(
   'cash', coalesce((select sum(sp.amount) from public.sale_payments sp join public.sales s on s.id=sp.sale_id where s.shift_id=p_shift and sp.method='cash'),0)
         - coalesce((select sum(cash_refund) from public.returns where shift_id=p_shift and refund_method='cash'),0)
         - coalesce((select sum(amount) from public.expenses where shift_id=p_shift and method='cash'),0)
         - coalesce((select sum(amount) from public.shift_cash_events where shift_id=p_shift and kind='withdrawal'),0)
         + coalesce((select sum(amount) from public.shift_cash_events where shift_id=p_shift and kind='deposit'),0),
   'card',  coalesce((select sum(sp.amount) from public.sale_payments sp join public.sales s on s.id=sp.sale_id where s.shift_id=p_shift and sp.method='card'),0)  - coalesce((select sum(cash_refund) from public.returns where shift_id=p_shift and refund_method='card'),0),
   'bkash', coalesce((select sum(sp.amount) from public.sale_payments sp join public.sales s on s.id=sp.sale_id where s.shift_id=p_shift and sp.method='bkash'),0) - coalesce((select sum(cash_refund) from public.returns where shift_id=p_shift and refund_method='bkash'),0),
   'nagad', coalesce((select sum(sp.amount) from public.sale_payments sp join public.sales s on s.id=sp.sale_id where s.shift_id=p_shift and sp.method='nagad'),0) - coalesce((select sum(cash_refund) from public.returns where shift_id=p_shift and refund_method='nagad'),0)) $$;

create function public.close_shift(p_shift uuid, p_counted numeric, p_note text, p_counted_other jsonb default null) returns jsonb language plpgsql security definer set search_path=public as $$
declare me public.profiles; sh public.shifts; t jsonb; exp numeric; diff numeric;
begin
  me:=_me('cashier');
  select * into sh from public.shifts where id=p_shift and store_id=me.store_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if sh.status='closed' then raise exception 'SHIFT_CLOSED'; end if;
  if me.role='cashier' and sh.opened_by<>me.id then raise exception 'NOT_AUTHORIZED: not your shift' using errcode='42501'; end if;
  if p_counted is null or p_counted<0 then raise exception 'VALIDATION: counted cash'; end if;
  t := _shift_totals(p_shift); exp := sh.opening_cash+(t->>'cash')::numeric; diff := p_counted-exp;
  update public.shifts set status='closed',closed_by=me.id,closed_at=now(),expected_cash=exp,counted_cash=p_counted,difference=diff,close_note=p_note,
    reconciliation=jsonb_build_object('expected',t,'counted_other',p_counted_other) where id=p_shift;
  perform _audit(me.store_id,me.id,'shift.close','shift',p_shift,jsonb_build_object('expected',exp,'counted',p_counted,'difference',diff));
  return jsonb_build_object('expected_cash',exp,'counted_cash',p_counted,'difference',diff,'other',t);
end $$;

create function public.shift_summary(p_shift uuid) returns jsonb language plpgsql security definer set search_path=public as $$
declare me public.profiles; sh public.shifts;
begin me:=_me('cashier');
  select * into sh from public.shifts where id=p_shift and store_id=me.store_id; if not found then raise exception 'NOT_FOUND'; end if;
  return jsonb_build_object('opening_cash',sh.opening_cash,'totals',_shift_totals(p_shift),'expected_cash',sh.opening_cash+(_shift_totals(p_shift)->>'cash')::numeric);
end $$;

create function public.record_cash_event(p_shift uuid, p_kind text, p_amount numeric, p_note text) returns void language plpgsql security definer set search_path=public as $$
declare me public.profiles;
begin me:=_me('manager');
  perform 1 from public.shifts where id=p_shift and store_id=me.store_id and status='open'; if not found then raise exception 'SHIFT_CLOSED'; end if;
  insert into public.shift_cash_events(store_id,shift_id,kind,amount,note,user_id) values (me.store_id,p_shift,p_kind,p_amount,p_note,me.id);
  perform _audit(me.store_id,me.id,'shift.cash_'||p_kind,'shift',p_shift,jsonb_build_object('amount',p_amount,'note',p_note));
end $$;

create function public.add_expense_category(p_name text) returns uuid language plpgsql security definer set search_path=public as $$
declare me public.profiles; r uuid;
begin me:=_me('manager'); insert into public.expense_categories(store_id,name) values (me.store_id,trim(p_name)) returning id into r; return r; end $$;

create function public.add_expense(p jsonb) returns uuid language plpgsql security definer set search_path=public as $$
declare me public.profiles; st public.store_settings; r uuid; amt numeric; key text; m text;
begin
  me:=_me('manager'); key:=nullif(p->>'idempotency_key','');
  if key is null then raise exception 'VALIDATION: idempotency_key required'; end if;
  select id into r from public.expenses where store_id=me.store_id and idempotency_key=key; if r is not null then return r; end if;
  select * into st from public.store_settings where store_id=me.store_id;
  amt:=(p->>'amount')::numeric; m:=coalesce(p->>'method','cash');
  if amt is null or amt<=0 then raise exception 'VALIDATION: amount'; end if;
  if nullif(trim(p->>'description'),'') is null then raise exception 'VALIDATION: description'; end if;
  if me.role='manager' and st.expense_approval_threshold is not null and amt>st.expense_approval_threshold then raise exception 'OWNER_APPROVAL_REQUIRED: expense above %', st.expense_approval_threshold; end if;
  insert into public.expenses(store_id,category_id,description,amount,expense_date,method,reference,attachment_path,shift_id,created_by,approved_by,idempotency_key)
  values (me.store_id,nullif(p->>'category_id','')::uuid,trim(p->>'description'),amt,coalesce((p->>'expense_date')::date,current_date),m,p->>'reference',p->>'attachment_path',
    case when m='cash' then _open_shift(me.store_id) end,me.id,case when me.role='owner' then me.id end,key) returning id into r;
  perform _audit(me.store_id,me.id,'expense.add','expense',r,jsonb_build_object('amount',amt)); return r;
end $$;

-- ===== Staff, settings, owner provisioning =====
create function public.set_staff(p_user uuid, p_role public.app_role, p_active boolean) returns void language plpgsql security definer set search_path=public as $$
declare me public.profiles; t public.profiles; others int;
begin
  me:=_me('owner');
  select * into t from public.profiles where id=p_user and store_id=me.store_id for update;
  if not found then
    select * into t from public.profiles where id=p_user and store_id is null; -- signed up before store existed
    if not found then raise exception 'NOT_FOUND'; end if;
  end if;
  if t.role='owner' and t.active and (p_role<>'owner' or not p_active) then
    select count(*) into others from public.profiles where store_id=me.store_id and role='owner' and active and id<>t.id;
    if others=0 then raise exception 'LAST_OWNER: at least one active owner is required'; end if;
  end if;
  update public.profiles set role=p_role, active=p_active, store_id=me.store_id where id=p_user;
  perform _audit(me.store_id,me.id,'staff.update','profile',p_user,jsonb_build_object('role',p_role,'active',p_active));
end $$;

create function public.update_settings(p jsonb) returns void language plpgsql security definer set search_path=public as $$
declare me public.profiles;
begin me:=_me('owner');
  update public.store_settings set
    shop_name=coalesce(p->>'shop_name',shop_name), address=coalesce(p->>'address',address), phone=coalesce(p->>'phone',phone), logo_url=coalesce(p->>'logo_url',logo_url),
    vat_registration_no=coalesce(p->>'vat_registration_no',vat_registration_no), tax_enabled=coalesce((p->>'tax_enabled')::boolean,tax_enabled),
    tax_rate=coalesce((p->>'tax_rate')::numeric,tax_rate), tax_label=coalesce(p->>'tax_label',tax_label), invoice_prefix=coalesce(p->>'invoice_prefix',invoice_prefix),
    cashier_discount_limit=coalesce((p->>'cashier_discount_limit')::numeric,cashier_discount_limit), manager_discount_limit=coalesce((p->>'manager_discount_limit')::numeric,manager_discount_limit),
    loyalty_enabled=coalesce((p->>'loyalty_enabled')::boolean,loyalty_enabled), require_open_shift=coalesce((p->>'require_open_shift')::boolean,require_open_shift),
    expense_approval_threshold=case when p ? 'expense_approval_threshold' then (p->>'expense_approval_threshold')::numeric else expense_approval_threshold end,
    receipt_footer=coalesce(p->>'receipt_footer',receipt_footer), slow_moving_days=coalesce((p->>'slow_moving_days')::int,slow_moving_days), new_arrival_days=coalesce((p->>'new_arrival_days')::int,new_arrival_days)
  where store_id=me.store_id;
  perform _audit(me.store_id,me.id,'settings.update','settings',null,p);
end $$;

-- Run from the Supabase SQL editor (service role / postgres) only. Not granted to clients.
create function public.provision_owner(p_email text) returns void language plpgsql security definer set search_path=public as $$
declare sid uuid; uid uuid;
begin
  if exists (select 1 from public.profiles where role='owner' and active) then raise exception 'An active owner already exists. Use the Staff page.'; end if;
  select id into uid from auth.users where lower(email)=lower(p_email) and email_confirmed_at is not null;
  if uid is null then raise exception 'No confirmed auth user with that email. Sign up and confirm the email first.'; end if;
  select id into sid from public.stores order by created_at limit 1;
  if sid is null then insert into public.stores(name) values ('WAZA') returning id into sid; insert into public.store_settings(store_id) values (sid); insert into public.counters(store_id,name,last_value) values (sid,'invoice',0); end if;
  update public.profiles set store_id=sid, role='owner', active=true where id=uid;
  perform _audit(sid,uid,'owner.provision','profile',uid,null);
end $$;
revoke execute on function public.provision_owner(text) from public, anon, authenticated;

create function public.set_approval_pin(p_pin text) returns void language plpgsql security definer set search_path=public, extensions as $$
declare me public.profiles;
begin me:=_me('owner');
  if p_pin !~ '^[0-9]{4,8}$' then raise exception 'VALIDATION: PIN must be 4 to 8 digits'; end if;
  insert into public.approval_pins(store_id,pin_hash) values (me.store_id, crypt(p_pin, gen_salt('bf'))) on conflict (store_id) do update set pin_hash=excluded.pin_hash, updated_at=now();
  perform _audit(me.store_id,me.id,'settings.approval_pin','settings',null,null);
end $$;

create function public.log_export(p_kind text, p_filters jsonb) returns void language plpgsql security definer set search_path=public as $$
declare me public.profiles;
begin me:=_me('cashier'); perform _audit(me.store_id,me.id,'export',p_kind,null,p_filters); end $$;

create function public.ai_rate_check(p_limit int default 10) returns void language plpgsql security definer set search_path=public as $$
declare me public.profiles; c int;
begin me:=_me('manager');
  perform _rate(me.id,'ai',p_limit);
end $$;

-- Client-callable RPCs
grant execute on function
  public.upsert_category(uuid,text,uuid), public.upsert_supplier(jsonb), public.create_product(jsonb), public.update_product(uuid,jsonb), public.add_variant(uuid,jsonb),
  public.set_product_status(uuid,text), public.upsert_customer(jsonb), public.receive_purchase(jsonb), public.pay_supplier(jsonb), public.adjust_stock(jsonb),
  public.create_stock_count(jsonb), public.apply_stock_count(uuid), public.complete_sale(jsonb), public.sale_receipt(uuid), public.mark_printed(uuid),
  public.process_return(jsonb), public.open_shift(numeric), public.close_shift(uuid,numeric,text,jsonb), public.shift_summary(uuid), public.record_cash_event(uuid,text,numeric,text),
  public.add_expense_category(text), public.add_expense(jsonb), public.set_staff(uuid,public.app_role,boolean), public.update_settings(jsonb), public.log_export(text,jsonb), public.ai_rate_check(int)
to authenticated;
