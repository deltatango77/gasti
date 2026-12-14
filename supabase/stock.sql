-- Gasti · Stock: productos y movimientos de mercadería (entradas, salidas, ajustes) por empresa
-- Las entradas pueden venir del remito de una orden de compra; las salidas, de una factura de venta.
-- Ven: admin, gerentes (sus empresas) y contadora. Cargan: admin y gerente de esa empresa.
-- Requiere compras.sql y ventas.sql. Se puede correr más de una vez.

create table if not exists public.productos (
  id bigint generated always as identity primary key,
  empresa_id int not null references public.empresas,
  codigo text,
  nombre text not null,
  unidad text not null default 'unidad',
  costo numeric(14,2) not null default 0,             -- último costo de compra
  precio numeric(14,2),                               -- precio de venta de referencia
  moneda text not null default 'ARS',
  stock_min numeric(14,3) not null default 0,
  activo boolean not null default true,
  creado timestamptz not null default now()
);
create unique index if not exists productos_codigo on public.productos (empresa_id, codigo) where codigo is not null;
alter table public.productos enable row level security;
drop policy if exists prod_leer on public.productos;
create policy prod_leer on public.productos for select to authenticated using (public.puede_ver_empresa(empresa_id));
drop policy if exists prod_editar on public.productos;
create policy prod_editar on public.productos for all to authenticated using (public.puede_pagar(empresa_id)) with check (public.puede_pagar(empresa_id));
grant select, insert, update, delete on public.productos to authenticated;
grant all on public.productos to service_role;

create table if not exists public.mov_stock (
  id bigint generated always as identity primary key,
  producto_id bigint not null references public.productos on delete restrict,
  empresa_id int not null,
  fecha date not null default current_date,
  tipo text not null check (tipo in ('entrada','salida','ajuste')),
  cantidad numeric(14,3) not null check (cantidad <> 0),  -- entrada y salida positivas; ajuste con signo
  costo_unit numeric(14,2),
  oc_id bigint references public.ordenes_compra on delete set null,
  factura_venta_id uuid references public.facturas_venta on delete set null,
  nota text,
  creado_por uuid default auth.uid(),
  creado timestamptz not null default now(),
  check (tipo = 'ajuste' or cantidad > 0)
);
create index if not exists mov_stock_prod on public.mov_stock (producto_id, fecha);
alter table public.mov_stock enable row level security;
drop policy if exists mstock_leer on public.mov_stock;
create policy mstock_leer on public.mov_stock for select to authenticated using (public.puede_ver_empresa(empresa_id));
drop policy if exists mstock_editar on public.mov_stock;
create policy mstock_editar on public.mov_stock for all to authenticated using (public.puede_pagar(empresa_id)) with check (public.puede_pagar(empresa_id));
grant select, insert, update, delete on public.mov_stock to authenticated;
grant all on public.mov_stock to service_role;

-- Un producto con movimientos no cambia de empresa
create or replace function public.prod_reglas() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.empresa_id <> old.empresa_id and exists (select 1 from public.mov_stock where producto_id = old.id) then
    raise exception 'El producto ya tiene movimientos: no se puede pasar a otra empresa.';
  end if;
  return new;
end $$;
drop trigger if exists prod_reglas on public.productos;
create trigger prod_reglas before update on public.productos for each row execute function public.prod_reglas();

-- El movimiento toma la empresa del producto; la OC y la factura tienen que ser de la misma empresa; no queda stock negativo
create or replace function public.mstock_reglas() returns trigger
language plpgsql security definer set search_path = public as $$
declare p public.productos; hay numeric; nuevo numeric;
begin
  if tg_op = 'DELETE' then
    select coalesce(sum(case tipo when 'salida' then -cantidad else cantidad end), 0) into hay from public.mov_stock where producto_id = old.producto_id;
    if hay - (case old.tipo when 'salida' then -old.cantidad else old.cantidad end) < 0 then raise exception 'Si borrás esa entrada el stock queda negativo.'; end if;
    return old;
  end if;
  select * into p from public.productos where id = new.producto_id for update;
  if p.id is null then raise exception 'No existe el producto.'; end if;
  new.empresa_id := p.empresa_id;
  if new.oc_id is not null and not exists (select 1 from public.ordenes_compra where id = new.oc_id and empresa_id = p.empresa_id) then raise exception 'Esa orden de compra es de otra empresa.'; end if;
  if new.factura_venta_id is not null and not exists (select 1 from public.facturas_venta where id = new.factura_venta_id and empresa_id = p.empresa_id) then raise exception 'Esa factura es de otra empresa.'; end if;
  select coalesce(sum(case tipo when 'salida' then -cantidad else cantidad end), 0) into hay from public.mov_stock where producto_id = new.producto_id and id is distinct from new.id;
  nuevo := hay + (case new.tipo when 'salida' then -new.cantidad else new.cantidad end);
  if nuevo < 0 then raise exception 'No hay stock suficiente de % (quedan %).', p.nombre, trim(to_char(hay, 'FM999999990.###')); end if;
  if tg_op = 'UPDATE' and new.producto_id <> old.producto_id then
    select coalesce(sum(case tipo when 'salida' then -cantidad else cantidad end), 0) into hay from public.mov_stock where producto_id = old.producto_id and id <> old.id;
    if hay < 0 then raise exception 'Si movés eso, el stock del otro producto queda negativo.'; end if;
  end if;
  if tg_op = 'INSERT' then new.creado_por := auth.uid(); end if;
  return new;
end $$;
drop trigger if exists mstock_reglas on public.mov_stock;
create trigger mstock_reglas before insert or update or delete on public.mov_stock for each row execute function public.mstock_reglas();

-- Una entrada con costo actualiza el último costo del producto
create or replace function public.mstock_costo() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.tipo = 'entrada' and coalesce(new.costo_unit, 0) > 0 then update public.productos set costo = new.costo_unit where id = new.producto_id; end if;
  return null;
end $$;
drop trigger if exists mstock_costo on public.mov_stock;
create trigger mstock_costo after insert on public.mov_stock for each row execute function public.mstock_costo();
revoke execute on function public.mstock_costo() from public, anon, authenticated;

-- Stock actual por producto (respeta los permisos de quien consulta)
create or replace view public.stock_actual with (security_invoker = true) as
  select p.id as producto_id, p.empresa_id,
         coalesce(sum(case m.tipo when 'salida' then -m.cantidad else m.cantidad end), 0) as cantidad
  from public.productos p left join public.mov_stock m on m.producto_id = p.id
  group by p.id, p.empresa_id;
grant select on public.stock_actual to authenticated;

select 'Listo: stock instalado (productos y movimientos)' as resultado;
