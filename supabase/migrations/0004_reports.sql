-- Reporting. Internal views are NOT granted to clients; they are read only inside manager-checked SECURITY DEFINER functions.
-- Revenue = net of discounts and excluding tax. Returns reduce revenue; COGS is reduced only for resellable returned units.
create view public._fin_lines as
  select s.store_id, s.created_at as ts, 'sale'::text as kind, s.id as sale_id, si.product_id, si.variant_id, si.size, pr.category_id,
         si.quantity as qty, si.line_gross as gross, si.line_net as revenue, sic.cost_total as cogs
  from public.sale_items si join public.sales s on s.id=si.sale_id join public.sale_item_costs sic on sic.sale_item_id=si.id join public.products pr on pr.id=si.product_id
  union all
  select r.store_id, r.created_at, 'return', r.sale_id, si.product_id, si.variant_id, si.size, pr.category_id,
         -ri.quantity, 0, -ri.refund_net, -ri.cost_restored
  from public.return_items ri join public.returns r on r.id=ri.return_id join public.sale_items si on si.id=ri.sale_item_id join public.products pr on pr.id=si.product_id;

create function public._d(ts timestamptz) returns date language sql immutable as $$ select (ts at time zone 'Asia/Dhaka')::date $$;

create function public.report_summary(p_from date, p_to date) returns jsonb language plpgsql security definer set search_path=public as $$
declare me public.profiles; r jsonb; g numeric; rev numeric; cg numeric; ex numeric; refunds numeric; disc numeric; tx numeric;
begin
  me:=_me('manager');
  select coalesce(sum(gross),0), coalesce(sum(revenue) filter (where kind='sale'),0), coalesce(-sum(revenue) filter (where kind='return'),0), coalesce(sum(cogs),0)
    into g, rev, refunds, cg from public._fin_lines where store_id=me.store_id and public._d(ts) between p_from and p_to;
  disc := g-rev;
  select coalesce(sum(amount),0) into ex from public.expenses where store_id=me.store_id and expense_date between p_from and p_to;
  select coalesce(sum(tax_amount),0) - coalesce((select sum(refund_tax) from public.returns where store_id=me.store_id and public._d(created_at) between p_from and p_to),0)
    into tx from public.sales where store_id=me.store_id and public._d(created_at) between p_from and p_to;
  r := jsonb_build_object(
    'gross_sales',g,'discounts',disc,'refunds',refunds,'net_revenue',rev-refunds,'cogs',cg,'gross_profit',rev-refunds-cg,
    'operating_expenses',ex,'operating_profit',rev-refunds-cg-ex,'tax_collected_net',tx,
    'sales_count',(select count(*) from public.sales where store_id=me.store_id and public._d(created_at) between p_from and p_to),
    'items_sold',(select coalesce(sum(qty),0) from public._fin_lines where store_id=me.store_id and public._d(ts) between p_from and p_to),
    'stock_write_offs',(select coalesce(sum(-qty_change*coalesce(unit_cost,0)),0) from public.stock_movements where store_id=me.store_id and reason_type in ('damaged','missing') and public._d(created_at) between p_from and p_to),
    'cash_discrepancy',(select coalesce(sum(difference),0) from public.shifts where store_id=me.store_id and status='closed' and public._d(closed_at) between p_from and p_to),
    'inventory_valuation',(select coalesce(sum(pv.quantity*vc.avg_cost),0) from public.product_variants pv join public.variant_costs vc on vc.variant_id=pv.id where pv.store_id=me.store_id),
    'out_of_stock_variants',(select count(*) from public.product_variants pv join public.products p on p.id=pv.product_id where pv.store_id=me.store_id and pv.active and p.status='active' and pv.quantity=0),
    'low_stock_variants',(select count(*) from public.product_variants pv join public.products p on p.id=pv.product_id where pv.store_id=me.store_id and pv.active and p.status='active' and pv.quantity>0 and pv.quantity<=p.low_stock_threshold),
    'supplier_dues',(select coalesce(sum(total-paid_amount),0) from public.purchases where store_id=me.store_id)
      - (select coalesce(sum(credit_amount),0) from public.purchase_returns where store_id=me.store_id),
    'note','Operating profit = net revenue - COGS - recorded expenses. It excludes stock write-offs (shown separately), unrecorded costs, and tax.');
  perform _audit(me.store_id,me.id,'report.view','summary',null,jsonb_build_object('from',p_from,'to',p_to));
  return r;
end $$;

create function public.report_series(p_from date, p_to date) returns jsonb language plpgsql security definer set search_path=public as $$
declare me public.profiles;
begin me:=_me('manager');
  return coalesce((select jsonb_agg(jsonb_build_object('day',d,'revenue',rev,'gross_profit',rev-cg,'sales',n) order by d) from (
    select public._d(ts) d, sum(revenue) rev, sum(cogs) cg, count(distinct sale_id) filter (where kind='sale') n
    from public._fin_lines where store_id=me.store_id and public._d(ts) between p_from and p_to group by 1) t),'[]');
end $$;

create function public.report_breakdowns(p_from date, p_to date) returns jsonb language plpgsql security definer set search_path=public as $$
declare me public.profiles;
begin me:=_me('manager');
  return jsonb_build_object(
   'by_category', coalesce((select jsonb_agg(x order by (x->>'revenue')::numeric desc) from (select jsonb_build_object('name',coalesce(c.name,'Uncategorised'),'revenue',sum(l.revenue),'profit',sum(l.revenue-l.cogs),'qty',sum(l.qty)) x
      from public._fin_lines l left join public.categories c on c.id=l.category_id where l.store_id=me.store_id and public._d(l.ts) between p_from and p_to group by c.name) t),'[]'),
   'by_product', coalesce((select jsonb_agg(x order by (x->>'profit')::numeric desc) from (select jsonb_build_object('code',pr.product_code,'name',pr.name,'revenue',sum(l.revenue),'profit',sum(l.revenue-l.cogs),'qty',sum(l.qty),'margin',case when sum(l.revenue)=0 then null else round(sum(l.revenue-l.cogs)/sum(l.revenue)*100,1) end) x
      from public._fin_lines l join public.products pr on pr.id=l.product_id where l.store_id=me.store_id and public._d(l.ts) between p_from and p_to group by pr.id limit 100) t),'[]'),
   'by_size', coalesce((select jsonb_agg(jsonb_build_object('size',coalesce(size,'N/A'),'qty',q) order by q desc) from (select size, sum(qty) q from public._fin_lines where store_id=me.store_id and public._d(ts) between p_from and p_to group by size) t),'[]'),
   'payment_mix', coalesce((select jsonb_agg(jsonb_build_object('method',method,'amount',a)) from (select sp.method, sum(sp.amount) a from public.sale_payments sp join public.sales s on s.id=sp.sale_id
      where s.store_id=me.store_id and public._d(s.created_at) between p_from and p_to group by 1) t),'[]'),
   'by_weekday', coalesce((select jsonb_agg(jsonb_build_object('dow',d,'revenue',r) order by d) from (select extract(dow from ts at time zone 'Asia/Dhaka')::int d, sum(revenue) r from public._fin_lines where store_id=me.store_id and public._d(ts) between p_from and p_to group by 1) t),'[]'),
   'by_hour', coalesce((select jsonb_agg(jsonb_build_object('hour',h,'revenue',r) order by h) from (select extract(hour from ts at time zone 'Asia/Dhaka')::int h, sum(revenue) r from public._fin_lines where store_id=me.store_id and public._d(ts) between p_from and p_to group by 1) t),'[]'),
   'valuation_by_category', coalesce((select jsonb_agg(jsonb_build_object('name',n,'value',v) order by v desc) from (select coalesce(c.name,'Uncategorised') n, sum(pv.quantity*vc.avg_cost) v from public.product_variants pv join public.products p on p.id=pv.product_id join public.variant_costs vc on vc.variant_id=pv.id left join public.categories c on c.id=p.category_id where pv.store_id=me.store_id group by 1) t),'[]'),
   'movements_by_day', coalesce((select jsonb_agg(jsonb_build_object('day',d,'in',i,'out',o) order by d) from (select public._d(created_at) d, sum(greatest(qty_change,0)) i, sum(greatest(-qty_change,0)) o from public.stock_movements where store_id=me.store_id and public._d(created_at) between p_from and p_to group by 1) t),'[]'),
   'returns', (select jsonb_build_object('count',count(*),'amount',coalesce(sum(refund_amount),0),'exchanges',count(exchange_sale_id)) from public.returns where store_id=me.store_id and public._d(created_at) between p_from and p_to));
end $$;

create function public.inventory_intelligence() returns jsonb language plpgsql security definer set search_path=public as $$
declare me public.profiles; st public.store_settings;
begin me:=_me('manager');
  select * into st from public.store_settings where store_id=me.store_id;
  return coalesce((select jsonb_agg(row order by (row->>'unsold_value')::numeric desc) from (
    select jsonb_build_object('variant_id',x.id,'code',x.product_code,'name',x.name,'size',x.size,'colour',x.colour,'qty',x.quantity,'threshold',x.low_stock_threshold,
      'last_sold',x.last_sold,'sold_30',x.sold_30,'velocity_per_day',round(x.sold_30/30.0,2),'age_days',x.age_days,'unsold_value',round(x.quantity*x.avg_cost,2),
      'out_of_stock',x.quantity=0,'low_stock',x.quantity>0 and x.quantity<=x.low_stock_threshold,'new_arrival',x.age_days<st.new_arrival_days,
      'slow_moving',x.quantity>0 and x.age_days>=st.new_arrival_days and (x.last_sold is null or x.last_sold<now()-make_interval(days=>st.slow_moving_days)),
      'dead_stock_candidate',x.quantity>0 and x.age_days>=st.new_arrival_days and (x.last_sold is null or x.last_sold<now()-make_interval(days=>st.slow_moving_days*2)),
      'restock_qty',case when x.sold_30>0 and x.quantity<ceil(x.sold_30) then greatest(0,ceil(x.sold_30)-x.quantity) else 0 end,
      'restock_reason',case when x.sold_30>0 and x.quantity<ceil(x.sold_30) then format('Sold %s in the last 30 days (%s/day); %s on hand covers about %s days. Rule: keep 30 days of cover.',x.sold_30,round(x.sold_30/30.0,2),x.quantity,round(x.quantity/(x.sold_30/30.0),0)) end) as row
    from (select pv.id,pr.product_code,pr.name,pv.size,pv.colour,pv.quantity,pr.low_stock_threshold,vc.avg_cost,
            (select max(s.created_at) from public.sale_items si join public.sales s on s.id=si.sale_id where si.variant_id=pv.id) last_sold,
            coalesce((select sum(si.quantity-si.returned_qty) from public.sale_items si join public.sales s on s.id=si.sale_id where si.variant_id=pv.id and s.created_at>now()-interval '30 days'),0) sold_30,
            (current_date - least(pr.arrived_at, coalesce((select min(pu.purchase_date) from public.purchase_items pi join public.purchases pu on pu.id=pi.purchase_id where pi.variant_id=pv.id), pr.arrived_at))) age_days
          from public.product_variants pv join public.products pr on pr.id=pv.product_id join public.variant_costs vc on vc.variant_id=pv.id
          where pv.store_id=me.store_id and pv.active and pr.status='active') x) t),'[]');
end $$;

create function public.product_history(p_product uuid) returns jsonb language plpgsql security definer set search_path=public as $$
declare me public.profiles; r jsonb;
begin me:=_me('manager');
  if not exists (select 1 from public.products where id=p_product and store_id=me.store_id) then raise exception 'NOT_FOUND'; end if;
  select jsonb_build_object(
    'product',(select to_jsonb(p) from public.products p where id=p_product),
    'variants',(select coalesce(jsonb_agg(jsonb_build_object('id',pv.id,'size',pv.size,'colour',pv.colour,'barcode',pv.barcode,'qty',pv.quantity,'avg_cost',vc.avg_cost) order by pv.size),'[]') from public.product_variants pv join public.variant_costs vc on vc.variant_id=pv.id where pv.product_id=p_product),
    'purchases',(select coalesce(jsonb_agg(jsonb_build_object('date',pu.purchase_date,'supplier',su.name,'size',pv.size,'qty',pi.quantity,'unit_cost',pi.unit_cost) order by pu.purchase_date desc),'[]') from public.purchase_items pi join public.purchases pu on pu.id=pi.purchase_id join public.suppliers su on su.id=pu.supplier_id join public.product_variants pv on pv.id=pi.variant_id where pv.product_id=p_product),
    'sales',(select coalesce(jsonb_agg(jsonb_build_object('invoice',s.invoice_no,'date',s.created_at,'size',si.size,'qty',si.quantity,'net',si.line_net,'cost',sic.cost_total) order by s.created_at desc),'[]') from (select * from public.sale_items where product_id=p_product) si join public.sales s on s.id=si.sale_id join public.sale_item_costs sic on sic.sale_item_id=si.id),
    'returns',(select coalesce(jsonb_agg(jsonb_build_object('return_no',r2.return_no,'date',r2.created_at,'qty',ri.quantity,'refund',ri.refund_amount,'resellable',ri.resellable)),'[]') from public.return_items ri join public.returns r2 on r2.id=ri.return_id join public.sale_items si on si.id=ri.sale_item_id where si.product_id=p_product),
    'adjustments',(select coalesce(jsonb_agg(jsonb_build_object('date',m.created_at,'size',pv.size,'change',m.qty_change,'after',m.qty_after,'type',m.reason_type,'reason',m.reason) order by m.created_at desc),'[]') from public.stock_movements m join public.product_variants pv on pv.id=m.variant_id where pv.product_id=p_product),
    'price_history',(select coalesce(jsonb_agg(to_jsonb(h) - 'store_id' order by created_at desc),'[]') from public.price_history h where product_id=p_product),
    'cost_history',(select coalesce(jsonb_agg(jsonb_build_object('date',ch.created_at,'size',pv.size,'avg_cost',ch.avg_cost,'source',ch.source) order by ch.created_at desc),'[]') from public.cost_history ch join public.product_variants pv on pv.id=ch.variant_id where pv.product_id=p_product),
    'totals',(select jsonb_build_object('revenue',coalesce(sum(revenue),0),'cogs',coalesce(sum(cogs),0),'gross_profit',coalesce(sum(revenue-cogs),0),
        'margin_pct',case when sum(revenue)=0 then null else round(sum(revenue-cogs)/sum(revenue)*100,1) end,'qty',coalesce(sum(qty),0),'last_sold',max(ts) filter (where kind='sale')) from public._fin_lines where product_id=p_product)
  ) into r;
  return r;
end $$;

create function public.supplier_balances() returns jsonb language plpgsql security definer set search_path=public as $$
declare me public.profiles;
begin me:=_me('manager');
  return coalesce((select jsonb_agg(jsonb_build_object('supplier_id',s.id,'name',s.name,'phone',s.phone,
    'total_purchases',coalesce((select sum(total) from public.purchases where supplier_id=s.id),0),
    'paid',coalesce((select sum(paid_amount) from public.purchases where supplier_id=s.id),0),
    'returns_credit',coalesce((select sum(credit_amount) from public.purchase_returns where supplier_id=s.id),0),
    'outstanding',coalesce((select sum(total-paid_amount) from public.purchases where supplier_id=s.id),0)-coalesce((select sum(credit_amount) from public.purchase_returns where supplier_id=s.id),0)) order by s.name)
    from public.suppliers s where s.store_id=me.store_id),'[]');
end $$;

-- Sales export for cashiers deliberately contains NO cost/profit fields.
create function public.sales_export(p_from date, p_to date) returns jsonb language plpgsql security definer set search_path=public as $$
declare me public.profiles;
begin me:=_me('cashier');
  perform _audit(me.store_id,me.id,'export','sales',null,jsonb_build_object('from',p_from,'to',p_to));
  return coalesce((select jsonb_agg(jsonb_build_object('invoice',s.invoice_no,'date',s.created_at,'subtotal',s.subtotal,'discount',s.discount_total,'tax',s.tax_amount,'total',s.total,'order_type',s.order_type) order by s.created_at)
    from public.sales s where s.store_id=me.store_id and public._d(s.created_at) between p_from and p_to),'[]');
end $$;

grant execute on function public.report_summary(date,date), public.report_series(date,date), public.report_breakdowns(date,date), public.inventory_intelligence(),
  public.product_history(uuid), public.supplier_balances(), public.sales_export(date,date) to authenticated;
