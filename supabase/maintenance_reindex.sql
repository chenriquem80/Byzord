-- Manutenção → Indexar banco de dados
-- Reconstrói os índices (REINDEX) e atualiza as estatísticas (ANALYZE) das tabelas principais.
-- Só administradores podem executar. Rodar uma vez no SQL Editor do Supabase.

create or replace function public.maintenance_reindex()
returns table (tabela text, linhas bigint)
language plpgsql
security definer
set search_path = public
as $$
declare
  t text;
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role = 'ADMIN') then
    raise exception 'Somente administradores podem indexar o banco de dados';
  end if;

  foreach t in array array[
    'products', 'product_manufacturers', 'product_store_inventory',
    'product_vehicle_compatibility', 'vehicles', 'stock_movements',
    'agenda', 'profiles', 'stores', 'suppliers'
  ] loop
    if to_regclass('public.' || t) is not null then
      execute format('reindex table public.%I', t);
      execute format('analyze public.%I', t);
      tabela := t;
      execute format('select count(*) from public.%I', t) into linhas;
      return next;
    end if;
  end loop;
end;
$$;

revoke all on function public.maintenance_reindex() from public, anon;
grant execute on function public.maintenance_reindex() to authenticated;
