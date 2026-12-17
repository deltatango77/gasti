-- Gasti: la factura de COMPRA no mueve el stock. Mueve Compras, la cuenta del proveedor y el IVA.
-- La mercadería entra al stock SOLO con el remito de entrada (la entrega).
-- Requiere: stock-facturas.sql, stock-auto.sql, remito-paga.sql. Se puede correr más de una vez.
-- Lo que ya entró por facturas viejas queda como está (no se borra ni se duplica).

-- 1) La línea de una factura de proveedor ya no genera entrada de stock (las ventas siguen igual)
create or replace function public.fitem_mover(it public.factura_items) returns void
language plpgsql security definer set search_path = public as $$
declare fv public.facturas_venta; rv public.remitos_venta; m bigint; tp text; nota text;
begin
  if it.producto_id is null or it.mov_id is not null then return; end if;
  if it.factura_prov_id is not null then
    return;   -- compra: la factura mueve Compras e IVA; la mercadería entra con el remito
  elsif it.factura_venta_id is not null then
    select * into fv from public.facturas_venta where id = it.factura_venta_id;
    if fv.estado <> 'emitida' then return; end if;
    tp := case when fv.tipo like 'Nota de crédito%' then 'entrada' else 'salida' end;
    -- la mercadería ya salió con el remito de esa venta
    if tp = 'salida' and exists (select 1 from public.remitos_venta r where r.factura_id = fv.id and r.estado = 'emitido') then return; end if;
    nota := fv.tipo || ' ' || lpad(coalesce(fv.punto_venta, 0)::text, 5, '0') || '-' || lpad(coalesce(fv.numero, 0)::text, 8, '0');
    insert into public.mov_stock (producto_id, empresa_id, fecha, tipo, cantidad, factura_venta_id, nota)
      values (it.producto_id, it.empresa_id, coalesce(fv.fecha, current_date), tp, it.cantidad, fv.id, nota)
      returning id into m;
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
create or replace function public.oc_remito_stock() returns trigger
language plpgsql security definer set search_path = public as $$
declare i jsonb; c numeric; pid bigint; it record; n int := 0;
begin
  if new.remito_path is null or old.remito_path is not null or new.estado = 'anulada' then return null; end if;
  if exists (select 1 from public.mov_stock where oc_id = new.id)
     or exists (select 1 from public.mov_stock m join public.facturas_prov f on f.id = m.factura_prov_id where f.oc_id = new.id) then return null; end if;
  if coalesce(new.origen, '') = 'factura' then
    for it in select fi.producto_id, fi.cantidad, fi.precio_unit from public.factura_items fi join public.facturas_prov f on f.id = fi.factura_prov_id
              where f.oc_id = new.id and f.estado <> 'rechazada' and fi.producto_id is not null and fi.cantidad > 0 loop
      insert into public.mov_stock (producto_id, empresa_id, fecha, tipo, cantidad, costo_unit, oc_id, nota)
        values (it.producto_id, new.empresa_id, coalesce(new.remito_fecha, current_date), 'entrada', it.cantidad, nullif(it.precio_unit, 0), new.id, 'Remito ' || new.numero);
      n := n + 1;
    end loop;
    if n > 0 then return null; end if;
  end if;
  for i in select * from jsonb_array_elements(coalesce(new.items, '[]'::jsonb)) loop
    c := coalesce(nullif(i->>'c', '')::numeric, 0);
    if c <= 0 or coalesce(trim(i->>'d'), '') = '' then continue; end if;
    pid := public.producto_para(new.empresa_id, i->>'d', i->>'codigo', i->>'u', coalesce(nullif(i->>'p', '')::numeric, 0));
    if pid is null then continue; end if;
    insert into public.mov_stock (producto_id, empresa_id, fecha, tipo, cantidad, costo_unit, oc_id, nota)
      values (pid, new.empresa_id, coalesce(new.remito_fecha, current_date), 'entrada', c, nullif(coalesce(nullif(i->>'p', '')::numeric, 0), 0), new.id, 'Remito ' || new.numero);
  end loop;
  return null;
exception when others then
  return null;
end $$;
drop trigger if exists oc_remito_stock on public.ordenes_compra;
create trigger oc_remito_stock after update of remito_path on public.ordenes_compra for each row execute function public.oc_remito_stock();

select 'Listo: la factura de compra ya no mueve el stock; la mercadería entra con el remito' as resultado;
