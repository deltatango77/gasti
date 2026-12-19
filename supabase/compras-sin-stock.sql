-- Gasti: las FACTURAS no mueven el stock. La de compra mueve Compras, la cuenta del proveedor y el IVA compras;
-- la de venta mueve Ventas, lo que nos deben y el IVA ventas. La mercadería se mueve SOLO con los remitos:
-- remito de entrada (del proveedor) suma, remito de entrega (nuestro) resta.
-- Requiere: stock-facturas.sql, stock-auto.sql, remito-paga.sql. Se puede correr más de una vez.
-- Lo ya cargado se acomoda a la regla nueva (paso 3).

-- 1) Las líneas de facturas (compra, venta y notas de crédito) ya no mueven stock; las de remitos de entrega sí
create or replace function public.fitem_mover(it public.factura_items) returns void
language plpgsql security definer set search_path = public as $$
declare rv public.remitos_venta; m bigint; tp text; nota text;
begin
  if it.producto_id is null or it.mov_id is not null then return; end if;
  if it.factura_prov_id is not null then
    return;   -- compra: la factura mueve Compras e IVA; la mercadería entra con el remito
  elsif it.factura_venta_id is not null then
    return;   -- venta: la factura mueve Ventas e IVA; la mercadería sale con el remito de entrega
  else
    select * into rv from public.remitos_venta where id = it.remito_venta_id;
    if rv.estado <> 'emitido' then return; end if;
    -- si la factura de esta venta ya había restado, manda el remito: se devuelve lo de la factura
    if rv.factura_id is not null then
      declare fi public.factura_items; begin
        for fi in select f.* from public.factura_items f join public.mov_stock ms on ms.id = f.mov_id where f.factura_venta_id = rv.factura_id and ms.tipo = 'salida' loop
          update public.factura_items set mov_id = null where id = fi.id;
          delete from public.mov_stock where id = fi.mov_id;
        end loop;
      end;
    end if;
    insert into public.mov_stock (producto_id, empresa_id, fecha, tipo, cantidad, remito_venta_id, factura_venta_id, nota)
      values (it.producto_id, it.empresa_id, rv.fecha, 'salida', it.cantidad, rv.id, rv.factura_id, 'Remito R-' || lpad(rv.numero::text, 8, '0'))
      returning id into m;
  end if;
  update public.factura_items set mov_id = m where id = it.id;
end $$;
revoke execute on function public.fitem_mover(public.factura_items) from public, anon, authenticated;

-- 2) El remito de entrada mete la mercadería, también en las órdenes que nacieron de una factura
--    (usa los productos del detalle de la factura si los hay; si no, los ítems de la orden)
create or replace function public.oc_remito_entrar(o public.ordenes_compra) returns int
language plpgsql security definer set search_path = public as $$
declare i jsonb; c numeric; pid bigint; it record; n int := 0;
begin
  if o.remito_path is null or o.estado = 'anulada' then return 0; end if;
  if exists (select 1 from public.mov_stock where oc_id = o.id)
     or exists (select 1 from public.mov_stock m join public.facturas_prov f on f.id = m.factura_prov_id where f.oc_id = o.id) then return 0; end if;
  if coalesce(o.origen, '') = 'factura' then
    for it in select fi.producto_id, fi.cantidad, fi.precio_unit from public.factura_items fi join public.facturas_prov f on f.id = fi.factura_prov_id
              where f.oc_id = o.id and f.estado <> 'rechazada' and fi.producto_id is not null and fi.cantidad > 0 loop
      insert into public.mov_stock (producto_id, empresa_id, fecha, tipo, cantidad, costo_unit, oc_id, nota)
        values (it.producto_id, o.empresa_id, coalesce(o.remito_fecha, current_date), 'entrada', it.cantidad, nullif(it.precio_unit, 0), o.id, 'Remito ' || o.numero);
      n := n + 1;
    end loop;
    if n > 0 then return n; end if;
  end if;
  for i in select * from jsonb_array_elements(coalesce(o.items, '[]'::jsonb)) loop
    c := coalesce(nullif(i->>'c', '')::numeric, 0);
    if c <= 0 or coalesce(trim(i->>'d'), '') = '' then continue; end if;
    pid := public.producto_para(o.empresa_id, i->>'d', i->>'codigo', i->>'u', coalesce(nullif(i->>'p', '')::numeric, 0));
    if pid is null then continue; end if;
    insert into public.mov_stock (producto_id, empresa_id, fecha, tipo, cantidad, costo_unit, oc_id, nota)
      values (pid, o.empresa_id, coalesce(o.remito_fecha, current_date), 'entrada', c, nullif(coalesce(nullif(i->>'p', '')::numeric, 0), 0), o.id, 'Remito ' || o.numero);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function public.oc_remito_entrar(public.ordenes_compra) from public, anon, authenticated;

create or replace function public.oc_remito_stock() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.remito_path is null or old.remito_path is not null then return null; end if;
  perform public.oc_remito_entrar(new);
  return null;
exception when others then
  return null;
end $$;
drop trigger if exists oc_remito_stock on public.ordenes_compra;
create trigger oc_remito_stock after update of remito_path on public.ordenes_compra for each row execute function public.oc_remito_stock();

-- 3) LO YA CARGADO: se acomoda a la regla nueva
create temp table if not exists _css (k text primary key, n int);
truncate _css;
-- a) compras cuya mercadería ya llegó (la OC tiene remito): lo que entró "por factura" pasa a ser del remito
with x as (
  update public.mov_stock m set factura_prov_id = null, oc_id = f.oc_id, fecha = coalesce(o.remito_fecha, m.fecha), nota = 'Remito ' || o.numero
  from public.facturas_prov f join public.ordenes_compra o on o.id = f.oc_id
  where m.factura_prov_id = f.id and o.remito_path is not null and o.estado <> 'anulada'
  returning m.id)
insert into _css select 'a', count(*) from x;
update public.factura_items fi set mov_id = null
  where fi.factura_prov_id is not null and fi.mov_id is not null and not exists (select 1 from public.mov_stock m where m.id = fi.mov_id and m.factura_prov_id is not null);
-- c) ventas: lo que bajó o volvió "por factura" o nota de crédito se deshace (manda el remito de entrega)
do $$ declare r record; ok int := 0; queda int := 0; begin
  for r in select fi.id fid, m.id mid from public.factura_items fi join public.mov_stock m on m.id = fi.mov_id where fi.factura_venta_id is not null order by (m.tipo = 'salida') desc loop
    begin
      update public.factura_items set mov_id = null where id = r.fid;
      delete from public.mov_stock where id = r.mid;
      ok := ok + 1;
    exception when others then queda := queda + 1;
    end;
  end loop;
  insert into _css values ('c', ok), ('c_queda', queda);
end $$;
-- b) compras sin remito: la factura sola no mete mercadería → se saca
--    (si sacarla deja el stock negativo, porque esa mercadería ya se entregó, queda y se cuenta)
do $$ declare r record; ok int := 0; queda int := 0; begin
  for r in select fi.id fid, m.id mid from public.factura_items fi join public.mov_stock m on m.id = fi.mov_id where fi.factura_prov_id is not null loop
    begin
      update public.factura_items set mov_id = null where id = r.fid;
      delete from public.mov_stock where id = r.mid;
      ok := ok + 1;
    exception when others then queda := queda + 1;
    end;
  end loop;
  for r in select m.id mid from public.mov_stock m where m.factura_prov_id is not null and not exists (select 1 from public.factura_items fi where fi.mov_id = m.id) loop
    begin delete from public.mov_stock where id = r.mid; ok := ok + 1; exception when others then queda := queda + 1; end;
  end loop;
  insert into _css values ('b', ok), ('b_queda', queda);
end $$;
-- d) remitos de entrada que nunca metieron su mercadería
do $$ declare o public.ordenes_compra; n int := 0; begin
  for o in select * from public.ordenes_compra where remito_path is not null and estado <> 'anulada' order by remito_fecha nulls first, id loop
    begin if public.oc_remito_entrar(o) > 0 then n := n + 1; end if; exception when others then null; end;
  end loop;
  insert into _css values ('d', n);
end $$;

select 'Listo: las facturas ya no mueven el stock; la mercadería se mueve con los remitos. Acomodado lo anterior: '
  || (select n from _css where k='a') || ' entradas pasaron al remito, '
  || (select n from _css where k='b') || ' entradas de facturas de compra sin remito sacadas, '
  || (select n from _css where k='c') || ' movimientos de facturas de venta deshechos, '
  || (select n from _css where k='d') || ' remitos de entrada cargados'
  || case when (select n from _css where k='b_queda') + (select n from _css where k='c_queda') > 0
       then ', ' || ((select n from _css where k='b_queda') + (select n from _css where k='c_queda')) || ' quedaron (sacarlos dejaba el stock negativo)' else '' end as resultado;
