-- Cancelamento de transferência entre lojas: devolve a peça do destino para a origem.
-- Tudo em uma única transação; o id único do cancelamento impede cancelar duas vezes.

-- Novas transferências guardam o fabricante exato (registros antigos ficam sem)
alter table stock_movements add column if not exists manufacturer_id uuid;

create or replace function public.cancel_transfer(p_movement uuid, p_manufacturer uuid default null)
returns jsonb
language plpgsql
set search_path to 'public'
as $$
declare
  mv stock_movements%rowtype;
  v_role text; v_user text; v_user_store text;
  v_from_name text; v_to_name text; v_from text; v_to text;
  v_lado text; v_cond text; v_cancel_id uuid;
  v_ids uuid[]; v_mf uuid; v_options jsonb;
  v_dest record; v_orig uuid; v_available int;
begin
  select role, name, store_id into v_role, v_user, v_user_store from profiles where id = auth.uid();
  if v_role is null then raise exception 'Usuário não identificado'; end if;

  select * into mv from stock_movements where id = p_movement and type = 'Transferência';
  if mv.id is null then raise exception 'Transferência não encontrada'; end if;

  v_from_name := trim(split_part(mv.store_name, '→', 1));
  v_to_name := trim(split_part(mv.store_name, '→', 2));
  select id into v_from from stores where name = v_from_name;
  select id into v_to from stores where name = v_to_name;
  if v_from is null or v_to is null then raise exception 'Loja da transferência não encontrada'; end if;

  -- Mesma regra de quem pode transferir: a própria loja de origem, ou administrador
  if v_role <> 'ADMIN' and v_user_store is distinct from v_from then
    raise exception 'Só a loja de origem (%) ou o administrador pode cancelar esta transferência', v_from_name;
  end if;

  -- Mesmo cálculo do cancelIdOf (src/lib/stock-cancel.ts)
  v_cancel_id := (translate(left(mv.id::text, 1), '0123456789abcdef', '89abcdef01234567') || substr(mv.id::text, 2))::uuid;
  if exists (select 1 from stock_movements where id = v_cancel_id) then
    raise exception 'Esta transferência já foi cancelada';
  end if;

  v_lado := nullif(trim(substring(mv.note from '\| Lado: ([^|]+)')), '');
  v_cond := nullif(trim(substring(mv.note from '\| Condição: ([^|]+)')), '');

  -- Fabricante gravado na transferência; nos registros antigos, procura pelo nome
  select array_agg(pm.id) into v_ids from product_manufacturers pm where pm.id = mv.manufacturer_id;
  if v_ids is null then
    select array_agg(distinct pm.id) into v_ids
      from product_manufacturers pm
      join products p on p.id = pm.product_id
      join product_store_inventory i on i.manufacturer_id = pm.id and i.store_id = v_to
       and nullif(i.lado, '') is not distinct from v_lado
       and nullif(i.special_condition, '') is not distinct from v_cond
      where upper(trim(p.name)) = upper(trim(mv.product_name))
        and upper(trim(pm.manufacturer)) = upper(trim(mv.manufacturer));
  end if;
  if v_ids is null then
    raise exception 'Item não encontrado no estoque de % (o cadastro pode ter sido alterado). Faça uma transferência de volta', v_to_name;
  end if;

  if p_manufacturer is not null then
    if not p_manufacturer = any(v_ids) then raise exception 'Item escolhido não corresponde a esta transferência'; end if;
    v_mf := p_manufacturer;
  elsif array_length(v_ids, 1) = 1 then
    v_mf := v_ids[1];
  else
    -- Mais de um cadastro com o mesmo nome e fabricante: a pessoa escolhe
    select jsonb_agg(jsonb_build_object(
        'id', pm.id,
        'label', concat_ws(' • ', nullif(p.glass_type, ''), nullif(p.feature, ''), nullif(p.brand, '')),
        'stock', (select coalesce(sum(i.stock), 0) from product_store_inventory i
                   where i.manufacturer_id = pm.id and i.store_id = v_to
                     and nullif(i.lado, '') is not distinct from v_lado
                     and nullif(i.special_condition, '') is not distinct from v_cond)
      ) order by p.glass_type, p.feature) into v_options
      from product_manufacturers pm join products p on p.id = pm.product_id where pm.id = any(v_ids);
    return jsonb_build_object('status', 'choose', 'options', v_options);
  end if;

  -- Retira do destino
  select id, stock into v_dest from product_store_inventory
    where manufacturer_id = v_mf and store_id = v_to
      and nullif(lado, '') is not distinct from v_lado
      and nullif(special_condition, '') is not distinct from v_cond
    order by stock desc nulls last limit 1 for update;
  v_available := coalesce(v_dest.stock, 0);
  if v_available < mv.quantity then
    raise exception 'Não dá para cancelar: % tem % un. deste item e a transferência foi de % un.', v_to_name, v_available, mv.quantity;
  end if;
  update product_store_inventory set stock = stock - mv.quantity where id = v_dest.id;

  -- Devolve para a origem
  select id into v_orig from product_store_inventory
    where manufacturer_id = v_mf and store_id = v_from
      and nullif(lado, '') is not distinct from v_lado
      and nullif(special_condition, '') is not distinct from v_cond
    order by stock desc nulls last limit 1 for update;
  if v_orig is null then
    insert into product_store_inventory (manufacturer_id, store_id, stock, min_quantity, lado, special_condition)
      values (v_mf, v_from, mv.quantity, 0, v_lado, v_cond);
  else
    update product_store_inventory set stock = coalesce(stock, 0) + mv.quantity where id = v_orig;
  end if;

  insert into stock_movements (id, type, product_name, store_name, manufacturer, user_name, quantity, note, glass_type, feature, manufacturer_id)
    values (v_cancel_id, 'Cancelamento', mv.product_name, mv.store_name, mv.manufacturer, coalesce(v_user, ''), mv.quantity,
      format('Transferência de %s cancelada%s', to_char(mv.created_at at time zone 'America/Sao_Paulo', 'DD/MM HH24:MI'),
        case when coalesce(mv.user_name, '') <> '' then format(' (feita por %s)', mv.user_name) else '' end)
        || coalesce(' | Lado: ' || v_lado, '') || coalesce(' | Condição: ' || v_cond, ''),
      mv.glass_type, mv.feature, v_mf);

  return jsonb_build_object('status', 'ok');
exception when unique_violation then
  raise exception 'Esta transferência já foi cancelada';
end; $$;

revoke all on function public.cancel_transfer(uuid, uuid) from public, anon;
grant execute on function public.cancel_transfer(uuid, uuid) to authenticated;
