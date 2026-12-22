-- Product photo bucket (public read, manager/owner write). Skipped automatically where the storage schema is absent.
do $$ begin
  if exists (select 1 from pg_namespace where nspname='storage') then
    insert into storage.buckets(id,name,public) values ('product-photos','product-photos',true) on conflict (id) do nothing;
    execute $p$create policy "photos_manager_write" on storage.objects for insert to authenticated with check (bucket_id='product-photos' and public.is_manager())$p$;
    execute $p$create policy "photos_manager_update" on storage.objects for update to authenticated using (bucket_id='product-photos' and public.is_manager())$p$;
    execute $p$create policy "photos_manager_delete" on storage.objects for delete to authenticated using (bucket_id='product-photos' and public.is_manager())$p$;
    insert into storage.buckets(id,name,public) values ('expense-attachments','expense-attachments',false) on conflict (id) do nothing;
    execute $p$create policy "expense_att_manager_all" on storage.objects for all to authenticated using (bucket_id='expense-attachments' and public.is_manager()) with check (bucket_id='expense-attachments' and public.is_manager())$p$;
  end if;
end $$;
