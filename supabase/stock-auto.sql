-- Gasti · Stock automático al comprar
-- 1) Cuando llega el remito de una orden de compra, sus ítems entran solos al stock (crea el producto si no existe).
-- 2) En la factura de proveedor, una línea marcada como "producto nuevo" crea el producto sola y suma stock.
-- Nunca cuenta dos veces: si la compra ya entró por remito no suma la factura, y si ya entró por factura no suma el remito.
-- Requiere stock-facturas.sql. Se puede correr más de una vez.

alter table public.factura_items add column if not exists codigo text;
alter table public.factura_items add column if not exists unidad text;
alter table public.factura_items add column if not exists nuevo boolean not null default false;

-- Busca el producto de esa empresa por código o por nombre; si no existe, lo crea
create or replace function public.producto_para(emp int, nom text, cod text, uni text, costo numeric) returns bigint
language plpgsql security definer set search_path = public as $$
declare pid bigint; n text := left(trim(coalesce(nom, '')), 120); c text := nullif(left(trim(coalesce(cod, '')), 40), '');
begin
  if n = '' and c is null then return null; end if;
  if c is not null then select id into pid from public.productos where empresa_id = emp and lower(codigo) = lower(c) order by activo desc, id limit 1; end if;
  if pid is null and n <> '' then select id into pid from public.productos where empresa_id = emp and lower(nombre) = lower(n) order by activo desc, id limit 1; end if;
  if pid is null then
    insert into public.productos (empresa_id, nombre, codigo, unidad, costo)
      values (emp, coalesce(nullif(n, ''), c), c, coalesce(nullif(trim(uni), ''), 'unidad'), greatest(coalesce(costo, 0), 0))
      returning id into pid;
  end if;
  return pid;
end $$;
revoke execute on function public.producto_para(int, text, text, text, numeric) from public, anon, authenticated;

-- Línea "producto nuevo" en facturas de proveedores: crea (o encuentra) el producto
create or replace function public.fitem_nuevo() returns trigger
language plpgsql security definer set search_path = public as $$
declare emp int;
begin
  if tg_op <> 'INSERT' or not new.nuevo or new.producto_id is not null or new.factura_prov_id is null then return new; end if;
  select empresa_id into emp from public.facturas_prov where id = new.factura_prov_id;
  if emp is null then return new; end if;
  if auth.uid() is not null and not public.puede_area(emp, 'compras') then raise exception 'No podés crear productos en esa empresa.'; end if;
  new.producto_id := public.producto_para(emp, new.descripcion, new.codigo, new.unidad, new.precio_unit);
  return new;
end $$;
drop trigger if exists a_fitem_nuevo on public.factura_items;
create trigger a_fitem_nuevo before insert on public.factura_items for each row execute function public.fitem_nuevo();   -- corre antes que fitem_reglas (orden alfabético)

-- La factura no suma si la compra ya entró por el remito (o por otra factura de la misma OC)
create or replace function public.fitem_mover(it public.factura_items) returns void
language plpgsql security definer set search_path = public as $$
declare fp public.facturas_prov; fv public.facturas_venta; m bigint; tp text; nota text;
begin
  if it.producto_id is null or it.mov_id is not null then return; end if;
  if it.factura_prov_id is not null then
    select * into fp from public.facturas_prov where id = it.factura_prov_id;
    if fp.estado = 'rechazada' then return; end if;
    if fp.oc_id is not null and exists (select 1 from public.mov_stock where oc_id = fp.oc_id and factura_prov_id is distinct from fp.id) then return; end if;
    insert into public.mov_stock (producto_id, empresa_id, fecha, tipo, cantidad, costo_unit, factura_prov_id, oc_id, nota)
      values (it.producto_id, it.empresa_id, coalesce(fp.fecha, current_date), 'entrada', it.cantidad, nullif(it.precio_unit, 0), fp.id, fp.oc_id,
              'Factura ' || trim(coalesce(fp.tipo, '') || ' ' || coalesce(fp.numero, '')))
      returning id into m;
  else
    select * into fv from public.facturas_venta where id = it.factura_venta_id;
    if fv.estado <> 'emitida' then return; end if;
    tp := case when fv.tipo like 'Nota de crédito%' then 'entrada' else 'salida' end;
    nota := fv.tipo || ' ' || lpad(coalesce(fv.punto_venta, 0)::text, 5, '0') || '-' || lpad(coalesce(fv.numero, 0)::text, 8, '0');
    insert into public.mov_stock (producto_id, empresa_id, fecha, tipo, cantidad, factura_venta_id, nota)
      values (it.producto_id, it.empresa_id, coalesce(fv.fecha, current_date), tp, it.cantidad, fv.id, nota)
      returning id into m;
  end if;
  update public.factura_items set mov_id = m where id = it.id;
end $$;
revoke execute on function public.fitem_mover(public.factura_items) from public, anon, authenticated;

-- Remito de una OC → entrada automática de sus ítems
create or replace function public.oc_remito_stock() returns trigger
language plpgsql security definer set search_path = public as $$
declare i jsonb; c numeric; pid bigint;
begin
  if new.remito_path is null or old.remito_path is not null or new.estado = 'anulada' or coalesce(new.origen, '') = 'factura' then return null; end if;
  if exists (select 1 from public.mov_stock where oc_id = new.id)
     or exists (select 1 from public.mov_stock m join public.facturas_prov f on f.id = m.factura_prov_id where f.oc_id = new.id) then return null; end if;
  for i in select * from jsonb_array_elements(coalesce(new.items, '[]'::jsonb)) loop
    c := coalesce(nullif(i->>'c', '')::numeric, 0);
    if c <= 0 or coalesce(trim(i->>'d'), '') = '' then continue; end if;
    pid := public.producto_para(new.empresa_id, i->>'d', i->>'codigo', i->>'u', coalesce(nullif(i->>'p', '')::numeric, 0));
    insert into public.mov_stock (producto_id, empresa_id, fecha, tipo, cantidad, costo_unit, oc_id, nota)
      values (pid, new.empresa_id, coalesce(new.remito_fecha, current_date), 'entrada', c, nullif(coalesce(nullif(i->>'p', '')::numeric, 0), 0), new.id, 'Remito ' || new.numero);
  end loop;
  return null;
exception when others then
  -- si algo del detalle no se puede ingresar, el remito igual queda subido; se ingresa a mano en Stock > Ingresar remitos
  return null;
end $$;
drop trigger if exists oc_remito_stock on public.ordenes_compra;
create trigger oc_remito_stock after update of remito_path on public.ordenes_compra for each row execute function public.oc_remito_stock();

select 'Listo: stock automático al comprar instalado (remitos y facturas)' as resultado;
