-- Gasti · Detalle de productos y unidades en facturas de compra (proveedores) y de venta
-- Cada línea: producto (o una descripción libre, para servicios), cantidad y precio unitario.
-- Stock automático: factura de compra → entrada; factura de venta → salida; nota de crédito de venta → entrada (devolución).
--   Si la orden de compra de esa factura ya ingresó mercadería por remito, la factura NO vuelve a sumar (no duplica).
--   Factura de venta anulada o de compra rechazada → se deshace el movimiento; si se reabre, vuelve.
-- Cargan: compras (facturas de proveedores) y ventas (facturas de venta), además de gerente y admin. Ven: los que ven esa empresa.
-- Requiere stock.sql y roles.sql. Se puede correr más de una vez.

alter table public.mov_stock add column if not exists factura_prov_id uuid references public.facturas_prov on delete set null;

create table if not exists public.factura_items (
  id bigint generated always as identity primary key,
  empresa_id int not null,
  factura_prov_id uuid references public.facturas_prov on delete cascade,
  factura_venta_id uuid references public.facturas_venta on delete cascade,
  producto_id bigint references public.productos on delete restrict,
  descripcion text,
  cantidad numeric(14,3) not null check (cantidad > 0),
  precio_unit numeric(14,2) not null default 0 check (precio_unit >= 0),
  mov_id bigint references public.mov_stock on delete set null,
  creado timestamptz not null default now(),
  check ((factura_prov_id is null) <> (factura_venta_id is null)),
  check (producto_id is not null or coalesce(trim(descripcion), '') <> '')
);
create index if not exists factura_items_prov on public.factura_items (factura_prov_id);
create index if not exists factura_items_venta on public.factura_items (factura_venta_id);
alter table public.factura_items enable row level security;
drop policy if exists fitems_leer on public.factura_items;
create policy fitems_leer on public.factura_items for select to authenticated using (public.puede_ver_empresa(empresa_id));
drop policy if exists fitems_editar on public.factura_items;
create policy fitems_editar on public.factura_items for all to authenticated
  using (public.puede_area(empresa_id, case when factura_prov_id is not null then 'compras' else 'ventas' end))
  with check (public.puede_area(empresa_id, case when factura_prov_id is not null then 'compras' else 'ventas' end));
grant select, insert, update, delete on public.factura_items to authenticated;
grant all on public.factura_items to service_role;

-- Reglas de cada línea
create or replace function public.fitem_reglas() returns trigger
language plpgsql security definer set search_path = public as $$
declare emp int; est text; vcae text; pe int;
begin
  if tg_op = 'UPDATE' then
    if pg_trigger_depth() > 1 or auth.uid() is null then return new; end if;   -- el sistema anota el movimiento
    raise exception 'Para cambiar una línea, borrala y cargala de nuevo.';
  end if;
  if tg_op = 'DELETE' then
    if old.factura_venta_id is not null and auth.uid() is not null and pg_trigger_depth() = 1
       and exists (select 1 from public.facturas_venta where id = old.factura_venta_id and cae is not null) then
      raise exception 'La factura ya tiene CAE: no se puede cambiar su detalle.';
    end if;
    return old;
  end if;
  if new.factura_prov_id is not null then
    select empresa_id, estado into emp, est from public.facturas_prov where id = new.factura_prov_id;
    if emp is null then raise exception 'No existe la factura.'; end if;
    if est = 'pagada' and auth.uid() is not null then raise exception 'La factura ya está pagada: no se puede cambiar su detalle.'; end if;
  else
    select empresa_id, estado, f.cae into emp, est, vcae from public.facturas_venta f where id = new.factura_venta_id;
    if emp is null then raise exception 'No existe la factura.'; end if;
    if (vcae is not null or est = 'anulada') and auth.uid() is not null then raise exception 'Esa factura ya no admite cambios en el detalle.'; end if;
  end if;
  new.empresa_id := emp;
  if new.producto_id is not null then
    select empresa_id into pe from public.productos where id = new.producto_id;
    if pe is distinct from emp then raise exception 'Ese producto es de otra empresa.'; end if;
  end if;
  new.mov_id := null;
  return new;
end $$;
drop trigger if exists fitem_reglas on public.factura_items;
create trigger fitem_reglas before insert or update or delete on public.factura_items for each row execute function public.fitem_reglas();

-- Mueve el stock de una línea (si corresponde). La usan los triggers.
create or replace function public.fitem_mover(it public.factura_items) returns void
language plpgsql security definer set search_path = public as $$
declare fp public.facturas_prov; fv public.facturas_venta; m bigint; tp text; nota text;
begin
  if it.producto_id is null or it.mov_id is not null then return; end if;
  if it.factura_prov_id is not null then
    select * into fp from public.facturas_prov where id = it.factura_prov_id;
    if fp.estado = 'rechazada' then return; end if;
    if fp.oc_id is not null and exists (select 1 from public.mov_stock where oc_id = fp.oc_id) then return; end if;   -- ya entró por remito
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

create or replace function public.fitem_stock() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform public.fitem_mover(new);
  elsif tg_op = 'DELETE' and old.mov_id is not null then
    delete from public.mov_stock where id = old.mov_id;
  end if;
  return null;
end $$;
drop trigger if exists fitem_stock on public.factura_items;
create trigger fitem_stock after insert or delete on public.factura_items for each row execute function public.fitem_stock();

-- Anular / rechazar deshace el stock; reabrir lo vuelve a mover
create or replace function public.factura_estado_stock() returns trigger
language plpgsql security definer set search_path = public as $$
declare it public.factura_items; baja boolean; alta boolean;
begin
  if new.estado is not distinct from old.estado then return null; end if;
  if tg_table_name = 'facturas_venta' then
    baja := new.estado = 'anulada'; alta := old.estado <> 'emitida' and new.estado = 'emitida';
  else
    baja := new.estado = 'rechazada'; alta := old.estado = 'rechazada';
  end if;
  for it in select * from public.factura_items
            where (tg_table_name = 'facturas_venta' and factura_venta_id = new.id) or (tg_table_name = 'facturas_prov' and factura_prov_id = new.id) loop
    if baja and it.mov_id is not null then
      update public.factura_items set mov_id = null where id = it.id;
      delete from public.mov_stock where id = it.mov_id;
    elsif alta then
      perform public.fitem_mover(it);
    end if;
  end loop;
  return null;
end $$;
drop trigger if exists factura_estado_stock on public.facturas_venta;
create trigger factura_estado_stock after update of estado on public.facturas_venta for each row execute function public.factura_estado_stock();
drop trigger if exists factura_estado_stock on public.facturas_prov;
create trigger factura_estado_stock after update of estado on public.facturas_prov for each row execute function public.factura_estado_stock();

-- Un movimiento que sale de una factura se cambia desde la factura, no a mano
create or replace function public.mstock_de_factura() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and pg_trigger_depth() = 1 and exists (select 1 from public.factura_items where mov_id = old.id) then
    raise exception 'Ese movimiento sale del detalle de una factura: cambialo desde la factura.';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists mstock_de_factura on public.mov_stock;
create trigger mstock_de_factura before update or delete on public.mov_stock for each row execute function public.mstock_de_factura();

select 'Listo: detalle de productos en facturas instalado (el stock se mueve solo)' as resultado;
