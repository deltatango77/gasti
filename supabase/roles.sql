-- Gasti · Roles por tarea: Compras, Tesorería y Ventas (además de empleado, jefe, gerente, contadora, admin y proveedor)
-- Compras:   proveedores, órdenes de compra, facturas y remitos de proveedores, stock. No paga ni aprueba órdenes de pago.
-- Tesorería: pagos (de órdenes ya aprobadas), cobranzas, bancos, caja y conciliación. No aprueba ni cambia CBU.
-- Ventas:    clientes y facturas de venta. No toca bancos ni pagos.
-- Contadora: ve todo (sus empresas, o todas si no tiene marcadas) y además carga asientos, IVA del mes y plan de cuentas.
-- Gerente:   todo lo anterior en sus empresas + aprueba facturas y órdenes de pago. Admin: todo.
-- Compras, Tesorería y Ventas trabajan en su empresa + las marcadas en "Empresas que ve".
-- Requiere ventas.sql, tesoreria.sql, stock.sql y contabilidad.sql. Se puede correr más de una vez.

-- 1) Los niveles nuevos
alter table public.perfiles drop constraint if exists perfiles_rol_check;
alter table public.perfiles add constraint perfiles_rol_check check (rol in ('empleado','jefe','gerente','contadora','admin','proveedor','compras','tesoreria','ventas'));
alter table public.autorizados drop constraint if exists autorizados_rol_check;
alter table public.autorizados add constraint autorizados_rol_check check (rol in ('empleado','jefe','gerente','contadora','admin','proveedor','compras','tesoreria','ventas'));

-- 2) ¿Puedo trabajar en esta área de esta empresa?  área: compras | tesoreria | ventas | contable | aprobar
create or replace function public.puede_area(emp int, area text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare yo public.perfiles;
begin
  select * into yo from public.perfiles where id = auth.uid() and activo;
  if yo.id is null or emp is null then return false; end if;
  if yo.rol = 'admin' then return true; end if;
  if yo.rol = 'gerente' then return area in ('compras','tesoreria','ventas','contable','aprobar') and emp = any(yo.empresas_ver); end if;
  if yo.rol = 'contadora' then return area = 'contable' and (cardinality(yo.empresas_ver) = 0 or emp = any(yo.empresas_ver)); end if;
  if yo.rol in ('compras','tesoreria','ventas') then return area = yo.rol and (emp = yo.empresa_id or emp = any(yo.empresas_ver)); end if;
  return false;
end $$;
grant execute on function public.puede_area(int, text) to authenticated;

create or replace function public.tiene_rol(roles text[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.perfiles where id = auth.uid() and activo and rol = any(roles))
$$;
grant execute on function public.tiene_rol(text[]) to authenticated;

-- Ver: los roles nuevos ven los módulos de sus empresas (solo lectura fuera de su área)
create or replace function public.puede_ver_empresa(emp int) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare yo public.perfiles;
begin
  select * into yo from public.perfiles where id = auth.uid() and activo;
  if yo.id is null then return false; end if;
  if yo.rol = 'admin' then return true; end if;
  if yo.rol = 'gerente' then return emp = any(yo.empresas_ver); end if;
  if yo.rol = 'contadora' then return cardinality(yo.empresas_ver) = 0 or emp = any(yo.empresas_ver); end if;
  if yo.rol in ('compras','tesoreria','ventas') then return emp = yo.empresa_id or emp = any(yo.empresas_ver); end if;
  return false;
end $$;

-- 3) Permisos por tabla
-- Compras
drop policy if exists proveedores_leer on public.proveedores;
create policy proveedores_leer on public.proveedores for select to authenticated using (public.tiene_rol(array['admin','gerente','contadora','compras','tesoreria']) or id = public.mi_proveedor());
drop policy if exists proveedores_editar on public.proveedores;
create policy proveedores_editar on public.proveedores for all to authenticated using (public.tiene_rol(array['admin','gerente','compras'])) with check (public.tiene_rol(array['admin','gerente','compras']));
drop policy if exists facturas_prov_editar on public.facturas_prov;
create policy facturas_prov_editar on public.facturas_prov for all to authenticated using (public.puede_area(empresa_id, 'compras')) with check (public.puede_area(empresa_id, 'compras'));
drop policy if exists oc_editar on public.ordenes_compra;
create policy oc_editar on public.ordenes_compra for all to authenticated using (public.puede_area(empresa_id, 'compras')) with check (public.puede_area(empresa_id, 'compras'));
drop policy if exists prod_editar on public.productos;
create policy prod_editar on public.productos for all to authenticated using (public.puede_area(empresa_id, 'compras')) with check (public.puede_area(empresa_id, 'compras'));
drop policy if exists mstock_editar on public.mov_stock;
create policy mstock_editar on public.mov_stock for all to authenticated using (public.puede_area(empresa_id, 'compras')) with check (public.puede_area(empresa_id, 'compras'));
drop policy if exists arca_consultas_leer on public.arca_consultas;
create policy arca_consultas_leer on public.arca_consultas for select to authenticated using (public.tiene_rol(array['admin','gerente','contadora','compras']));
drop policy if exists docs_req_leer on public.docs_requeridos;
create policy docs_req_leer on public.docs_requeridos for select to authenticated using (public.tiene_rol(array['admin','gerente','contadora','proveedor','compras']));
drop policy if exists docs_prov_leer on public.docs_proveedor;
create policy docs_prov_leer on public.docs_proveedor for select to authenticated using (public.tiene_rol(array['admin','gerente','contadora','compras']) or proveedor_id = public.mi_proveedor());
drop policy if exists docs_prov_subir on public.docs_proveedor;
create policy docs_prov_subir on public.docs_proveedor for insert to authenticated with check (public.tiene_rol(array['admin','gerente','compras']) or proveedor_id = public.mi_proveedor());

-- Tesorería
drop policy if exists pagos_prov_editar on public.pagos_prov;
create policy pagos_prov_editar on public.pagos_prov for all to authenticated using (public.puede_area(empresa_id, 'tesoreria')) with check (public.puede_area(empresa_id, 'tesoreria'));
drop policy if exists cobranzas_editar on public.cobranzas;
create policy cobranzas_editar on public.cobranzas for all to authenticated using (public.puede_area(empresa_id, 'tesoreria')) with check (public.puede_area(empresa_id, 'tesoreria'));
drop policy if exists ctes_editar on public.cuentas_tes;
create policy ctes_editar on public.cuentas_tes for all to authenticated using (public.puede_area(empresa_id, 'tesoreria')) with check (public.puede_area(empresa_id, 'tesoreria'));
drop policy if exists mtes_editar on public.mov_tes;
create policy mtes_editar on public.mov_tes for all to authenticated using (public.puede_area(empresa_id, 'tesoreria')) with check (public.puede_area(empresa_id, 'tesoreria'));
drop policy if exists etes_editar on public.extracto_tes;
create policy etes_editar on public.extracto_tes for all to authenticated using (public.puede_area(empresa_id, 'tesoreria')) with check (public.puede_area(empresa_id, 'tesoreria'));

-- Ventas
drop policy if exists clientes_leer on public.clientes;
create policy clientes_leer on public.clientes for select to authenticated using (public.tiene_rol(array['admin','gerente','contadora','ventas','tesoreria']));
drop policy if exists clientes_alta on public.clientes;
create policy clientes_alta on public.clientes for insert to authenticated with check (public.tiene_rol(array['admin','gerente','ventas']));
drop policy if exists clientes_editar on public.clientes;
create policy clientes_editar on public.clientes for update to authenticated using (public.tiene_rol(array['admin','gerente','ventas'])) with check (public.tiene_rol(array['admin','gerente','ventas']));
drop policy if exists fventa_editar on public.facturas_venta;
create policy fventa_editar on public.facturas_venta for all to authenticated using (public.puede_area(empresa_id, 'ventas')) with check (public.puede_area(empresa_id, 'ventas'));

-- Contable (contadora, gerente, admin)
drop policy if exists iva_cargar on public.iva_mensual;
create policy iva_cargar on public.iva_mensual for all to authenticated using (public.puede_area(empresa_id, 'contable')) with check (public.puede_area(empresa_id, 'contable'));
drop policy if exists asientos_editar on public.asientos;
create policy asientos_editar on public.asientos for all to authenticated using (public.puede_area(empresa_id, 'contable')) with check (public.puede_area(empresa_id, 'contable'));
drop policy if exists alineas_editar on public.asiento_lineas;
create policy alineas_editar on public.asiento_lineas for all to authenticated
  using (exists (select 1 from public.asientos a where a.id = asiento_id and public.puede_area(a.empresa_id, 'contable')))
  with check (exists (select 1 from public.asientos a where a.id = asiento_id and public.puede_area(a.empresa_id, 'contable')));
drop policy if exists plan_admin on public.plan_cuentas;
create policy plan_admin on public.plan_cuentas for all to authenticated using (public.tiene_rol(array['admin','contadora'])) with check (public.tiene_rol(array['admin','contadora']));

-- 4) Reglas
-- Facturas de proveedores: las carga compras, pero aprobar / rechazar / pagado lo decide quien aprueba (gerente o admin)
create or replace function public.proteger_factura() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.puede_pagar(new.empresa_id) then
    new.estado := 'pendiente'; new.pagado := 0; new.aprobado_por := null; new.motivo := null; new.cargado_por := auth.uid();
  end if;
  return new;
end $$;
create or replace function public.factura_aprobar_reglas() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or pg_trigger_depth() > 1 or public.puede_pagar(old.empresa_id) then return new; end if;
  new.estado := old.estado; new.pagado := old.pagado; new.aprobado_por := old.aprobado_por; new.motivo := old.motivo; new.cargado_por := old.cargado_por;
  return new;
end $$;
drop trigger if exists factura_aprobar_reglas on public.facturas_prov;
create trigger factura_aprobar_reglas before update on public.facturas_prov for each row execute function public.factura_aprobar_reglas();

-- Órdenes de compra: compras las emite y edita; una OP hecha por compras queda para aprobar; aprobar = gerente o admin
create or replace function public.oc_reglas() returns trigger
language plpgsql security definer set search_path = public as $$
declare r public.ordenes_compra; y text := to_char(now() at time zone 'America/Argentina/Buenos_Aires', 'YYYY');
        sistema boolean := coalesce(current_setting('gasti.sistema', true), '') = '1';
begin
  if tg_op = 'INSERT' then
    new.numero := 'OC-' || y || '-' || lpad((coalesce((select max(substr(numero, 9)::int) from public.ordenes_compra where numero like 'OC-' || y || '-%'), 0) + 1)::text, 4, '0');
    new.estado := 'emitida'; new.op_numero := null; new.op_aprobada := false; new.op_aprobada_por := null; new.op_auto := false;
    return new;
  end if;
  -- El proveedor solo puede subir el remito
  if auth.uid() is not null and not sistema and not public.puede_area(old.empresa_id, 'compras') then
    if old.estado not in ('emitida','remito','facturada') or old.op_numero is not null then raise exception 'Esta orden ya no admite cambios'; end if;
    r := old;
    r.remito_path := new.remito_path; r.remito_nro := new.remito_nro; r.remito_fecha := coalesce(new.remito_fecha, current_date);
    if r.remito_path is not null and r.estado = 'emitida' then r.estado := 'remito'; end if;
    return public.oc_op_auto(r);
  end if;
  -- Orden de pago hecha a mano: si la hace quien aprueba queda aprobada; si la hace compras, queda para aprobar
  if new.op_fecha is not null and old.op_numero is null then
    new.op_numero := 'OP-' || y || '-' || lpad((coalesce((select max(substr(op_numero, 9)::int) from public.ordenes_compra where op_numero like 'OP-' || y || '-%'), 0) + 1)::text, 4, '0');
    if new.estado <> 'pagada' then new.estado := 'op'; end if;
    if auth.uid() is null or public.puede_pagar(new.empresa_id) then
      new.op_aprobada := true; new.op_aprobada_por := auth.uid();
    else
      new.op_aprobada := false; new.op_aprobada_por := null;
    end if;
    new.op_auto := false;
    return new;
  end if;
  if new.remito_path is not null and old.remito_path is null and new.estado = 'emitida' then new.estado := 'remito'; end if;
  -- Aprobar una OP (solo gerente o admin)
  if new.op_aprobada and not old.op_aprobada then
    if auth.uid() is not null and not public.puede_pagar(new.empresa_id) then raise exception 'No podés aprobar órdenes de pago de esta empresa'; end if;
    new.op_aprobada_por := auth.uid();
  elsif not new.op_aprobada and old.op_aprobada and not sistema then
    new.op_aprobada := true; new.op_aprobada_por := old.op_aprobada_por;   -- una OP aprobada no se desaprueba
  end if;
  if new.op_numero is distinct from old.op_numero and not sistema then new.op_numero := old.op_numero; end if;
  return public.oc_op_auto(new);
end $$;

-- Cobranzas: las registra tesorería (o gerente / admin)
create or replace function public.cobranza_reglas() returns trigger
language plpgsql security definer set search_path = public as $$
declare f public.facturas_venta; ya numeric;
begin
  select * into f from public.facturas_venta where id = new.factura_id for update;
  if f.id is null then raise exception 'No existe la factura.'; end if;
  if f.estado <> 'emitida' then raise exception 'Solo se cobran facturas emitidas.'; end if;
  if f.tipo like 'Nota de crédito%' then raise exception 'Una nota de crédito no se cobra.'; end if;
  new.empresa_id := f.empresa_id;
  if not public.puede_area(f.empresa_id, 'tesoreria') and auth.uid() is not null then raise exception 'No podés registrar cobranzas de esa empresa.'; end if;
  select coalesce(sum(monto), 0) into ya from public.cobranzas where factura_id = new.factura_id and id is distinct from new.id;
  if ya + new.monto > f.total + 0.01 then raise exception 'Con esta cobranza se cobraría más que el total de la factura.'; end if;
  if tg_op = 'INSERT' then new.creado_por := auth.uid(); end if;
  return new;
end $$;

-- Documentos: compras también da de alta proveedores y sube su constancia
create or replace function public.docs_reglas() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'INSERT' then
    if public.dueno_ruta(new.path) is distinct from auth.uid() then raise exception 'El archivo tiene que ser tuyo'; end if;
    if new.doc_id is null and lower(coalesce(new.nombre, '')) like '%constancia%arca%'
       and coalesce((public.mi_perfil()).rol, '') not in ('admin','gerente','compras') then
      raise exception 'La constancia de ARCA la carga la empresa, no el proveedor';
    end if;
    new.subido_por := auth.uid(); new.revisado_por := null; new.revisado := null; new.motivo := null;
    new.estado := case when public.es_admin() then new.estado else 'pendiente' end;
    if new.estado <> 'pendiente' then new.revisado_por := auth.uid(); new.revisado := now(); end if;
  else
    new.path := old.path; new.proveedor_id := old.proveedor_id; new.subido_por := old.subido_por;
    new.nombre := old.nombre; new.doc_id := old.doc_id;
    if new.estado is distinct from old.estado then new.revisado_por := auth.uid(); new.revisado := now(); end if;
  end if;
  return new;
end $$;

-- Fotos y PDFs: igual que antes, sumando a compras (facturas, remitos, constancias y documentos de proveedores de sus empresas)
create or replace function public.puede_ver_foto(ruta text) returns boolean
language sql stable security definer set search_path = public as $$
  with d as (select public.dueno_ruta(ruta) as u)
  select
    exists (select 1 from public.gastos g, d where g.foto_path = ruta and d.u = g.usuario_id
              and public.puede_ver(g.empresa_id, g.usuario_id))
    or exists (select 1 from public.facturas_prov f, d where f.foto_path = ruta
              and (public.puede_ver_empresa(f.empresa_id) or f.proveedor_id = public.mi_proveedor())
              and (d.u = f.cargado_por or exists (select 1 from public.perfiles p where p.id = d.u and p.activo and
                    (p.rol = 'admin' or (p.rol = 'gerente' and f.empresa_id = any(p.empresas_ver))
                     or (p.rol = 'compras' and (f.empresa_id = p.empresa_id or f.empresa_id = any(p.empresas_ver)))
                     or (p.rol = 'proveedor' and p.proveedor_id = f.proveedor_id)))))
    or exists (select 1 from public.ordenes_compra o, d where o.remito_path = ruta
              and (public.puede_ver_empresa(o.empresa_id) or o.proveedor_id = public.mi_proveedor())
              and exists (select 1 from public.perfiles p where p.id = d.u and p.activo and
                    (p.rol = 'admin' or (p.rol = 'gerente' and o.empresa_id = any(p.empresas_ver))
                     or (p.rol = 'compras' and (o.empresa_id = p.empresa_id or o.empresa_id = any(p.empresas_ver)))
                     or (p.rol = 'proveedor' and p.proveedor_id = o.proveedor_id))))
    or (ruta like 'constancias/%' and coalesce((public.mi_perfil()).rol, 'empleado') in ('admin','gerente','contadora','compras'))
    or exists (select 1 from public.docs_proveedor dp, d where dp.path = ruta
              and (coalesce((public.mi_perfil()).rol, 'empleado') in ('admin','gerente','contadora','compras') or dp.proveedor_id = public.mi_proveedor())
              and exists (select 1 from public.perfiles p where p.id = d.u and p.activo and
                    (p.rol in ('admin','gerente','compras') or (p.rol = 'proveedor' and p.proveedor_id = dp.proveedor_id))))
$$;

-- Asientos automáticos: los genera quien lleva la contabilidad (contadora, gerente o admin)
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
           where f.empresa_id = emp and f.estado = 'emitida' and f.fecha between desde and hasta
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
    insert into public.asiento_lineas (asiento_id, cuenta_id, debe, haber) values (aid, c_gemp, r.monto_ars - round(coalesce(r.iva, 0) * k, 2), 0), (aid, c_emp, 0, r.monto_ars);
    if coalesce(r.iva, 0) > 0 then insert into public.asiento_lineas (asiento_id, cuenta_id, debe, haber) values (aid, c_ivacf, round(r.iva * k, 2), 0); end if;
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

select 'Listo: roles instalados (compras, tesorería, ventas y contadora con asientos)' as resultado;
