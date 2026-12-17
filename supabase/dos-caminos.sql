-- Dos caminos para subir facturas (2026-12-16)
-- 1) EMPLEADO: factura A de supermercado o combustible a nombre de una empresa del grupo, pagada con su plata
--    = compra personal. No se le reintegra la compra: se le devuelve la MITAD DEL IVA, que suma en su cuenta
--    y se le paga a fin de mes como reintegro.
-- 2) PROVEEDOR: para subir una factura tiene que tener la constancia de inscripción de ARCA vigente.
--    Mientras no venza no la vuelve a subir. La que sube él se llama 'Constancia de inscripción del proveedor'
--    (la 'Constancia de inscripción ARCA' sigue siendo solo la que baja la empresa) y dura como mucho 90 días.
-- Requiere: contabilidad.sql, seguridad-3.sql, documentos.sql. Se puede correr más de una vez.

-- ===== 1) Mitad del IVA para el empleado =====
alter table public.gastos drop constraint if exists gastos_medio_pago_check;
alter table public.gastos add constraint gastos_medio_pago_check check (medio_pago in ('propio','anticipo','tarjeta','beneficio_iva'));
alter table public.gastos add column if not exists beneficio numeric(14,2);

create or replace function public.gasto_beneficio() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.medio_pago = 'beneficio_iva' then
    if coalesce(new.categoria, '') not in ('Combustible', 'Supermercado') then raise exception 'La mitad del IVA se devuelve solo en supermercado y combustible'; end if;
    if coalesce(new.tipo_comprobante, '') !~* 'factura a$' then raise exception 'Para devolver la mitad del IVA tiene que ser factura A a nombre de la empresa'; end if;
    if new.empresa_id is null then raise exception 'Elegí la empresa a la que está hecha la factura'; end if;
    if coalesce(new.iva, 0) <= 0 then raise exception 'Falta el IVA de la factura'; end if;
    if new.iva > round(new.monto * 27 / 127, 2) + 1 then raise exception 'El IVA no puede ser mayor al 27%% del total'; end if;
    if new.moneda <> 'ARS' and new.cotizacion is null then raise exception 'Falta la cotización'; end if;
    new.beneficio := round(new.iva * case when new.moneda = 'ARS' then 1 else new.cotizacion end / 2, 2);
  else
    new.beneficio := null;
  end if;
  return new;
end $$;
drop trigger if exists gasto_beneficio on public.gastos;
create trigger gasto_beneficio before insert or update on public.gastos for each row execute function public.gasto_beneficio();

-- Contabilidad: el gasto con beneficio va como gasto (Ganancias) + 100% IVA; al empleado, la mitad del IVA
create or replace function public.generar_asientos(emp int, desde date, hasta date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  c_caja bigint := (select id from public.plan_cuentas where codigo = '1.1.01');
  c_deud bigint := (select id from public.plan_cuentas where codigo = '1.1.02');
  c_ivacf bigint := (select id from public.plan_cuentas where codigo = '1.1.03');
  c_prov bigint := (select id from public.plan_cuentas where codigo = '2.1.01');
  c_ivadf bigint := (select id from public.plan_cuentas where codigo = '2.1.02');
  c_emp bigint := (select id from public.plan_cuentas where codigo = '2.1.03');
  c_vtas bigint := (select id from public.plan_cuentas where codigo = '4.1.01');
  c_oing bigint := (select id from public.plan_cuentas where codigo = '4.2.01');
  c_comp bigint := (select id from public.plan_cuentas where codigo = '5.1.01');
  c_gemp bigint := (select id from public.plan_cuentas where codigo = '5.1.02');
  c_banc bigint := (select id from public.plan_cuentas where codigo = '5.1.03');
  c_ogas bigint := (select id from public.plan_cuentas where codigo = '5.1.04');
  r record; aid bigint; k numeric; n int := 0; sin_cot int := 0; sg int;
begin
  if auth.uid() is not null and not public.puede_area(emp, 'contable') then raise exception 'No podés generar asientos de esa empresa.'; end if;
  -- Ventas (las notas de crédito al revés)
  for r in select f.*, cl.nombre as cli from public.facturas_venta f join public.clientes cl on cl.id = f.cliente_id
           where f.empresa_id = emp and f.estado = 'emitida' and f.tipo <> 'Remito' and f.fecha between desde and hasta
             and not exists (select 1 from public.asientos a where a.origen = 'venta' and a.origen_id = f.id::text) loop
    k := case when r.moneda = 'ARS' then 1 else r.cotizacion end;
    if k is null then sin_cot := sin_cot + 1; continue; end if;
    sg := case when r.tipo like 'Nota de crédito%' then -1 else 1 end;
    insert into public.asientos (empresa_id, fecha, descripcion, origen, origen_id) values (emp, r.fecha, r.tipo || coalesce(' ' || r.numero, '') || ' · ' || r.cli, 'venta', r.id::text) returning id into aid;
    insert into public.asiento_lineas (asiento_id, cuenta_id, debe, haber) values
      (aid, c_deud, greatest(sg, 0) * round(r.total * k, 2), greatest(-sg, 0) * round(r.total * k, 2)),
      (aid, c_vtas, greatest(-sg, 0) * round((r.total - r.iva) * k, 2), greatest(sg, 0) * round((r.total - r.iva) * k, 2));
    if r.iva > 0 then insert into public.asiento_lineas (asiento_id, cuenta_id, debe, haber) values (aid, c_ivadf, greatest(-sg, 0) * (round(r.total * k, 2) - round((r.total - r.iva) * k, 2)), greatest(sg, 0) * (round(r.total * k, 2) - round((r.total - r.iva) * k, 2))); end if;
    n := n + 1;
  end loop;
  -- Cobranzas
  for r in select c.*, f.moneda, f.cotizacion, f.tipo, f.numero as nro from public.cobranzas c join public.facturas_venta f on f.id = c.factura_id
           where c.empresa_id = emp and c.fecha between desde and hasta and not exists (select 1 from public.asientos a where a.origen = 'cobranza' and a.origen_id = c.id::text) loop
    k := case when r.moneda = 'ARS' then 1 else r.cotizacion end;
    if k is null then sin_cot := sin_cot + 1; continue; end if;
    insert into public.asientos (empresa_id, fecha, descripcion, origen, origen_id) values (emp, r.fecha, 'Cobranza ' || r.tipo || coalesce(' ' || r.nro, ''), 'cobranza', r.id::text) returning id into aid;
    insert into public.asiento_lineas (asiento_id, cuenta_id, debe, haber) values (aid, c_caja, round(r.monto * k, 2), 0), (aid, c_deud, 0, round(r.monto * k, 2));
    n := n + 1;
  end loop;
  -- Facturas de proveedores (no rechazadas)
  for r in select f.*, p.nombre as prov from public.facturas_prov f join public.proveedores p on p.id = f.proveedor_id
           where f.empresa_id = emp and f.estado <> 'rechazada' and f.fecha between desde and hasta and not exists (select 1 from public.asientos a where a.origen = 'compra' and a.origen_id = f.id::text) loop
    k := case when r.moneda = 'ARS' then 1 else r.cotizacion end;
    if k is null then sin_cot := sin_cot + 1; continue; end if;
    insert into public.asientos (empresa_id, fecha, descripcion, origen, origen_id) values (emp, r.fecha, coalesce(r.tipo || ' ', 'Factura ') || coalesce(r.numero, '') || ' · ' || r.prov, 'compra', r.id::text) returning id into aid;
    insert into public.asiento_lineas (asiento_id, cuenta_id, debe, haber) values (aid, c_comp, round(r.monto * k, 2) - round(coalesce(r.iva, 0) * k, 2), 0), (aid, c_prov, 0, round(r.monto * k, 2));
    if coalesce(r.iva, 0) > 0 then insert into public.asiento_lineas (asiento_id, cuenta_id, debe, haber) values (aid, c_ivacf, round(r.iva * k, 2), 0); end if;
    n := n + 1;
  end loop;
  -- Pagos a proveedores
  for r in select pg.*, f.moneda, f.cotizacion, f.numero as nro, p.nombre as prov from public.pagos_prov pg join public.facturas_prov f on f.id = pg.factura_id join public.proveedores p on p.id = f.proveedor_id
           where pg.empresa_id = emp and pg.fecha between desde and hasta and not exists (select 1 from public.asientos a where a.origen = 'pago' and a.origen_id = pg.id::text) loop
    k := case when r.moneda = 'ARS' then 1 else r.cotizacion end;
    if k is null then sin_cot := sin_cot + 1; continue; end if;
    insert into public.asientos (empresa_id, fecha, descripcion, origen, origen_id) values (emp, r.fecha, 'Pago a ' || r.prov || coalesce(' · ' || r.nro, ''), 'pago', r.id::text) returning id into aid;
    insert into public.asiento_lineas (asiento_id, cuenta_id, debe, haber) values (aid, c_prov, round(r.monto * k, 2), 0), (aid, c_caja, 0, round(r.monto * k, 2));
    n := n + 1;
  end loop;
  -- Gastos de empleados aprobados
  for r in select g.*, pf.nombre as emple from public.gastos g left join public.perfiles pf on pf.id = g.usuario_id
           where g.empresa_id = emp and g.estado = 'aprobado' and g.fecha between desde and hasta and not exists (select 1 from public.asientos a where a.origen = 'gasto' and a.origen_id = g.id::text) loop
    if r.monto_ars is null then sin_cot := sin_cot + 1; continue; end if;
    k := case when r.moneda = 'ARS' then 1 else r.cotizacion end;
    insert into public.asientos (empresa_id, fecha, descripcion, origen, origen_id) values (emp, r.fecha, 'Gasto ' || coalesce(r.categoria, '') || ' · ' || coalesce(r.emple, '') || coalesce(' · ' || r.comercio, ''), 'gasto', r.id::text) returning id into aid;
    if r.medio_pago = 'beneficio_iva' then
      -- Compra personal del empleado a nombre de la empresa (criterio de la contadora): la empresa toma el gasto para Ganancias
      -- y el 100% del IVA; al empleado se le debe solo la mitad del IVA; el resto lo puso el empleado (otros ingresos)
      insert into public.asiento_lineas (asiento_id, cuenta_id, debe, haber) values (aid, c_gemp, r.monto_ars - round(r.iva * k, 2), 0), (aid, c_ivacf, round(r.iva * k, 2), 0), (aid, c_emp, 0, coalesce(r.beneficio, 0)), (aid, c_oing, 0, r.monto_ars - coalesce(r.beneficio, 0));
    else
    insert into public.asiento_lineas (asiento_id, cuenta_id, debe, haber) values (aid, c_gemp, r.monto_ars - round(coalesce(r.iva, 0) * k, 2), 0), (aid, c_emp, 0, r.monto_ars);
    if coalesce(r.iva, 0) > 0 then insert into public.asiento_lineas (asiento_id, cuenta_id, debe, haber) values (aid, c_ivacf, round(r.iva * k, 2), 0); end if;
    end if;
    n := n + 1;
  end loop;
  -- Movimientos manuales de tesorería en pesos (comisiones, intereses, etc.; las transferencias entre cuentas no cambian nada)
  for r in select m.* from public.mov_tes m join public.cuentas_tes c on c.id = m.cuenta_id
           where m.empresa_id = emp and c.moneda = 'ARS' and m.origen in ('manual','extracto') and m.fecha between desde and hasta and not exists (select 1 from public.asientos a where a.origen = 'tesoreria' and a.origen_id = m.id::text) loop
    insert into public.asientos (empresa_id, fecha, descripcion, origen, origen_id) values (emp, r.fecha, coalesce(r.descripcion, initcap(r.tipo)), 'tesoreria', r.id::text) returning id into aid;
    if r.tipo = 'ingreso' then
      insert into public.asiento_lineas (asiento_id, cuenta_id, debe, haber) values (aid, c_caja, r.monto, 0), (aid, c_oing, 0, r.monto);
    else
      insert into public.asiento_lineas (asiento_id, cuenta_id, debe, haber) values (aid, case when coalesce(r.categoria, '') ~* 'comis|impuesto|banc' then c_banc else c_ogas end, r.monto, 0), (aid, c_caja, 0, r.monto);
    end if;
    n := n + 1;
  end loop;
  return jsonb_build_object('creados', n, 'sin_cotizacion', sin_cot);
end $$;
revoke execute on function public.generar_asientos(int, date, date) from public, anon;
grant execute on function public.generar_asientos(int, date, date) to authenticated;

-- ===== 2) Constancia de ARCA vigente para que el proveedor suba facturas =====
alter table public.docs_proveedor add column if not exists datos jsonb;
create or replace function public.constancia_reglas() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.nombre is distinct from 'Constancia de inscripción del proveedor' or auth.uid() is null or public.es_admin() then return new; end if;
  if tg_op = 'UPDATE' then new.vence := old.vence; return new; end if;
  if new.vence is not null and new.vence < current_date then raise exception 'Esa constancia ya está vencida. Descargá una nueva de ARCA.'; end if;
  new.vence := least(coalesce(new.vence, current_date + 30), current_date + 90);
  return new;
end $$;
drop trigger if exists constancia_reglas on public.docs_proveedor;
create trigger constancia_reglas before insert or update on public.docs_proveedor for each row execute function public.constancia_reglas();

create or replace function public.constancia_vigente(p bigint) returns date
language sql stable security definer set search_path = public as $$
  select max(coalesce(vence, creado::date + 30)) from public.docs_proveedor
  where proveedor_id = p and estado <> 'rechazado' and coalesce(vence, creado::date + 30) >= current_date
    and nombre in ('Constancia de inscripción del proveedor', 'Constancia de inscripción ARCA')
    and (p = public.mi_proveedor() or public.es_revisor())
$$;
revoke execute on function public.constancia_vigente(bigint) from public, anon;
grant execute on function public.constancia_vigente(bigint) to authenticated;

create or replace function public.factura_pide_constancia() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.mi_proveedor() is null or public.es_admin() then return new; end if;
  if public.constancia_vigente(new.proveedor_id) is null then
    raise exception 'Antes de subir la factura, adjuntá tu constancia de inscripción de ARCA vigente.';
  end if;
  return new;
end $$;
drop trigger if exists factura_pide_constancia on public.facturas_prov;
create trigger factura_pide_constancia before insert on public.facturas_prov for each row execute function public.factura_pide_constancia();

select 'Listo: dos caminos instalados (empleado y proveedor)' as resultado;
