-- Gasti · Stock automático al comprar
-- 1) Cuando llega el remito de una orden de compra, sus ítems entran solos al stock (crea el producto si no existe).
-- 2) En la factura de proveedor, una línea marcada como "producto nuevo" crea el producto sola y suma stock.
-- 3) Remitos de entrega de nuestras empresas (Ventas): numerados por empresa, imprimibles; al emitirlos baja el stock.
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


-- ===================== REMITOS DE ENTREGA (ventas) =====================
create table if not exists public.remitos_venta (
  id uuid primary key default gen_random_uuid(),
  empresa_id int not null references public.empresas,
  cliente_id bigint not null references public.clientes,
  numero int,
  fecha date not null default current_date,
  direccion text,
  transporte text,
  nota text,
  factura_id uuid references public.facturas_venta on delete set null,
  estado text not null default 'emitido' check (estado in ('emitido','anulado')),
  creado_por uuid default auth.uid(),
  creado timestamptz not null default now(),
  unique (empresa_id, numero)
);
alter table public.remitos_venta enable row level security;
drop policy if exists rventa_leer on public.remitos_venta;
create policy rventa_leer on public.remitos_venta for select to authenticated using (public.puede_ver_empresa(empresa_id));
drop policy if exists rventa_editar on public.remitos_venta;
create policy rventa_editar on public.remitos_venta for all to authenticated using (public.puede_area(empresa_id, 'ventas')) with check (public.puede_area(empresa_id, 'ventas'));
grant select, insert, update, delete on public.remitos_venta to authenticated;
grant all on public.remitos_venta to service_role;

alter table public.factura_items add column if not exists remito_venta_id uuid references public.remitos_venta on delete cascade;
create index if not exists factura_items_remito on public.factura_items (remito_venta_id);
alter table public.factura_items drop constraint if exists factura_items_check;
alter table public.factura_items drop constraint if exists factura_items_un_origen;
alter table public.factura_items add constraint factura_items_un_origen check (num_nonnulls(factura_prov_id, factura_venta_id, remito_venta_id) = 1);
alter table public.mov_stock add column if not exists remito_venta_id uuid references public.remitos_venta on delete set null;

create or replace function public.rventa_reglas() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from public.factura_items where remito_venta_id = old.id and mov_id is not null) and auth.uid() is not null then
      raise exception 'Un remito emitido no se borra: anulalo.';
    end if;
    return old;
  end if;
  if not exists (select 1 from public.clientes where id = new.cliente_id) then raise exception 'No existe el cliente.'; end if;
  if new.factura_id is not null and not exists (select 1 from public.facturas_venta where id = new.factura_id and empresa_id = new.empresa_id and cliente_id = new.cliente_id) then
    raise exception 'Esa factura es de otra empresa o de otro cliente.';
  end if;
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(hashtext('remito_venta'), new.empresa_id);
    new.numero := coalesce((select max(numero) from public.remitos_venta where empresa_id = new.empresa_id), 0) + 1;
    new.estado := 'emitido'; new.creado_por := auth.uid();
  else
    new.numero := old.numero; new.empresa_id := old.empresa_id; new.creado_por := old.creado_por;
    if old.estado = 'anulado' and new.estado <> 'anulado' then raise exception 'Un remito anulado no se reactiva: hacé uno nuevo.'; end if;
    if old.estado = 'anulado' then new.cliente_id := old.cliente_id; end if;
  end if;
  return new;
end $$;
drop trigger if exists rventa_reglas on public.remitos_venta;
create trigger rventa_reglas before insert or update or delete on public.remitos_venta for each row execute function public.rventa_reglas();

-- Reglas de cada línea (facturas de proveedores, facturas de venta y remitos)
create or replace function public.fitem_reglas() returns trigger
language plpgsql security definer set search_path = public as $$
declare emp int; est text; vcae text; pe int;
begin
  if tg_op = 'UPDATE' then
    if pg_trigger_depth() > 1 or auth.uid() is null then return new; end if;
    raise exception 'Para cambiar una línea, borrala y cargala de nuevo.';
  end if;
  if tg_op = 'DELETE' then
    if auth.uid() is not null and pg_trigger_depth() = 1 then
      if old.factura_venta_id is not null and exists (select 1 from public.facturas_venta where id = old.factura_venta_id and cae is not null) then
        raise exception 'La factura ya tiene CAE: no se puede cambiar su detalle.';
      end if;
      if old.remito_venta_id is not null then raise exception 'El detalle de un remito emitido no se cambia: anulalo y hacé uno nuevo.'; end if;
      if old.factura_prov_id is not null and old.creado < now() and exists (select 1 from public.facturas_prov where id = old.factura_prov_id and estado = 'pagada') then
        raise exception 'La factura ya está pagada: no se puede cambiar su detalle.';
      end if;
    end if;
    return old;
  end if;
  if new.factura_prov_id is not null then
    select empresa_id, estado into emp, est from public.facturas_prov where id = new.factura_prov_id;
    if emp is null then raise exception 'No existe la factura.'; end if;
    new.creado := now();
    -- Factura ya pagada: se le puede cargar el detalle una sola vez (facturas viejas, para pasarlas al stock); después ya no se cambia
    if est = 'pagada' and auth.uid() is not null and exists (select 1 from public.factura_items x where x.factura_prov_id = new.factura_prov_id and x.creado < now()) then
      raise exception 'La factura ya está pagada: no se puede cambiar su detalle.';
    end if;
  elsif new.factura_venta_id is not null then
    select empresa_id, estado, f.cae into emp, est, vcae from public.facturas_venta f where id = new.factura_venta_id;
    if emp is null then raise exception 'No existe la factura.'; end if;
    if (vcae is not null or est = 'anulada') and auth.uid() is not null then raise exception 'Esa factura ya no admite cambios en el detalle.'; end if;
  else
    select empresa_id, estado into emp, est from public.remitos_venta where id = new.remito_venta_id;
    if emp is null then raise exception 'No existe el remito.'; end if;
    if est = 'anulado' then raise exception 'Ese remito está anulado.'; end if;
    if new.producto_id is null and auth.uid() is not null then raise exception 'En el remito cada línea tiene que ser un producto del stock.'; end if;
  end if;
  new.empresa_id := emp;
  if new.producto_id is not null then
    select empresa_id into pe from public.productos where id = new.producto_id;
    if pe is distinct from emp then raise exception 'Ese producto es de otra empresa.'; end if;
  end if;
  new.mov_id := null;
  return new;
end $$;

-- Mueve el stock de una línea. Compras: no duplica con el remito de la OC. Ventas: no duplica remito y factura de la misma venta.
create or replace function public.fitem_mover(it public.factura_items) returns void
language plpgsql security definer set search_path = public as $$
declare fp public.facturas_prov; fv public.facturas_venta; rv public.remitos_venta; m bigint; tp text; nota text;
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

-- Remito ↔ factura: si se vincula una factura que ya había restado, se devuelve lo de la factura (manda el remito).
-- Remito anulado: vuelve el stock, y si tenía factura con detalle, la factura pasa a restar.
create or replace function public.rventa_stock() returns trigger
language plpgsql security definer set search_path = public as $$
declare it public.factura_items;
begin
  if new.estado = 'anulado' and old.estado <> 'anulado' then
    for it in select * from public.factura_items where remito_venta_id = new.id and mov_id is not null loop
      update public.factura_items set mov_id = null where id = it.id;
      delete from public.mov_stock where id = it.mov_id;
    end loop;
    if new.factura_id is not null then
      for it in select * from public.factura_items where factura_venta_id = new.factura_id and mov_id is null loop perform public.fitem_mover(it); end loop;
    end if;
  elsif new.estado = 'emitido' and new.factura_id is not null and new.factura_id is distinct from old.factura_id then
    for it in select f.* from public.factura_items f join public.mov_stock m on m.id = f.mov_id
              where f.factura_venta_id = new.factura_id and m.tipo = 'salida' loop
      update public.factura_items set mov_id = null where id = it.id;
      delete from public.mov_stock where id = it.mov_id;
    end loop;
  end if;
  return null;
end $$;
drop trigger if exists rventa_stock on public.remitos_venta;
create trigger rventa_stock after update on public.remitos_venta for each row execute function public.rventa_stock();

-- ===================== LO CARGADO ANTES =====================
-- Remitos de órdenes de compra que se subieron antes del stock automático: entran ahora (una sola vez).
do $$ declare o record; i jsonb; c numeric; pid bigint; begin
  for o in select * from public.ordenes_compra oc where oc.remito_path is not null and oc.estado <> 'anulada' and coalesce(oc.origen, '') <> 'factura'
      and not exists (select 1 from public.mov_stock m where m.oc_id = oc.id)
      and not exists (select 1 from public.mov_stock m join public.facturas_prov f on f.id = m.factura_prov_id where f.oc_id = oc.id) loop
    begin
      for i in select * from jsonb_array_elements(coalesce(o.items, '[]'::jsonb)) loop
        c := coalesce(nullif(i->>'c', '')::numeric, 0);
        if c <= 0 or coalesce(trim(i->>'d'), '') = '' then continue; end if;
        pid := public.producto_para(o.empresa_id, i->>'d', i->>'codigo', i->>'u', coalesce(nullif(i->>'p', '')::numeric, 0));
        insert into public.mov_stock (producto_id, empresa_id, fecha, tipo, cantidad, costo_unit, oc_id, nota)
          values (pid, o.empresa_id, coalesce(o.remito_fecha, o.fecha, current_date), 'entrada', c, nullif(coalesce(nullif(i->>'p', '')::numeric, 0), 0), o.id, 'Remito ' || o.numero);
      end loop;
    exception when others then null; -- si una OC no se puede, sigue con las demás
    end;
  end loop;
end $$;

select 'Listo: stock automático instalado (compras, remitos de entrega y facturas)' as resultado;
