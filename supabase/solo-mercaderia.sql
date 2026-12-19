-- Stock solo de cosas que se pueden contar (2026-12-17)
-- Servicios, fletes, mano de obra, honorarios, alquileres, abonos, intereses, impuestos, descuentos… NO van al stock.
-- productos.contable = false → no suma ni resta stock (sus movimientos se ignoran) y no aparece en Stock.
-- Gasti lo marca solo por el nombre; desde Stock se puede corregir. Requiere stock.sql. Se puede correr más de una vez.
alter table public.productos add column if not exists contable boolean not null default true;

create or replace function public.es_servicio(t text) returns boolean
language sql immutable set search_path = public as $$
  select coalesce(translate(lower(t), 'áéíóúü', 'aeiouu'), '') ~ '(servicio|flete|envio|mano de obra|honorario|alquiler|abono|comision|interes|percepcion|retencion|bonificacion|descuento|instalacion|mantenimiento|reparacion|asesor|consultor|suscripcion|licencia|seguro|traslado|horas? de |cuota|recargo|impuesto|tasa |gastos? admin|capacitacion|limpieza|vigilancia|publicidad|hosting|internet|telefon|expensas|peaje|estacionamiento|viatico|redondeo|ajuste por)'
$$;
grant execute on function public.es_servicio(text) to authenticated;

-- Al crear un producto (a mano o desde una factura/remito leído), si el nombre es de un servicio queda fuera del stock
create or replace function public.producto_contable() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' and new.contable and public.es_servicio(new.nombre) then new.contable := false; end if;
  return new;
end $$;
drop trigger if exists a_producto_contable on public.productos;
create trigger a_producto_contable before insert on public.productos for each row execute function public.producto_contable();

-- Un servicio no mueve stock: el movimiento se descarta sin error (así una factura con flete no frena por "no hay stock")
create or replace function public.mstock_solo_mercaderia() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.productos where id = new.producto_id and not contable) then return null; end if;
  return new;
end $$;
drop trigger if exists a_mstock_solo_mercaderia on public.mov_stock;
create trigger a_mstock_solo_mercaderia before insert on public.mov_stock for each row execute function public.mstock_solo_mercaderia();

-- El stock actual cuenta solo mercadería
create or replace view public.stock_actual with (security_invoker = true) as
  select p.id as producto_id, p.empresa_id,
         coalesce(sum(case m.tipo when 'salida' then -m.cantidad else m.cantidad end), 0) as cantidad
  from public.productos p left join public.mov_stock m on m.producto_id = p.id
  where p.contable
  group by p.id, p.empresa_id;
grant select on public.stock_actual to authenticated;

-- Lo ya cargado: los productos con nombre de servicio salen del stock (sus movimientos quedan guardados pero no cuentan)
update public.productos set contable = false where contable and public.es_servicio(nombre);

select 'Listo: el stock cuenta solo mercadería (' || (select count(*) from public.productos where not contable) || ' servicios fuera)' as resultado;
