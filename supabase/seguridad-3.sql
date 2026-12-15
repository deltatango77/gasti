-- Gasti · seguridad-3.sql (revisión del 15/12). Requiere todo lo anterior (hasta remito-cobra.sql).
-- 1) Nadie puede "colgar" en una factura de proveedor o en una orden de compra la ruta de un archivo que no puede ver
--    (antes: un gerente, compras o un proveedor que supiera la ruta de una foto ajena podía abrirla así).
-- 2) Una factura cualquiera al mismo cliente ya no borra lo que hay que cobrar por una entrega: tiene que parecerse
--    al importe (±25 %) o haberse vinculado a mano con el remito.
-- 3) Contabilidad: lo "a cobrar por entrega" (provisorio) no se asienta como venta (se duplicaba al llegar la factura).

-- 1) RUTAS DE ARCHIVOS: solo las propias o las que ya podés ver
create or replace function public.ruta_permitida() returns trigger
language plpgsql security definer set search_path = public as $$
declare nueva text; vieja text;
begin
  if auth.uid() is null or pg_trigger_depth() > 1 then return new; end if;
  if tg_table_name = 'ordenes_compra' then
    nueva := new.remito_path; if tg_op = 'UPDATE' then vieja := old.remito_path; end if;
  else
    nueva := new.foto_path; if tg_op = 'UPDATE' then vieja := old.foto_path; end if;
  end if;
  if nueva is null or nueva is not distinct from vieja then return new; end if;
  if public.dueno_ruta(nueva) = auth.uid() or public.es_admin() or public.puede_ver_foto(nueva) then return new; end if;
  raise exception 'Ese archivo no es tuyo: subilo de nuevo desde Gasti.';
end $$;
revoke execute on function public.ruta_permitida() from public, anon, authenticated;
drop trigger if exists a_ruta_permitida on public.facturas_prov;
create trigger a_ruta_permitida before insert or update of foto_path on public.facturas_prov for each row execute function public.ruta_permitida();
drop trigger if exists a_ruta_permitida on public.ordenes_compra;
create trigger a_ruta_permitida before insert or update of remito_path on public.ordenes_compra for each row execute function public.ruta_permitida();

-- 2) VENTAS POR ENTREGA: la factura reemplaza lo provisorio solo si es de esa entrega
create or replace function public.remito_reemplazar(p_prov uuid, p_fact uuid) returns text
language plpgsql security definer set search_path = public as $$
declare p public.facturas_venta; n public.facturas_venta; rv public.remitos_venta; c public.cobranzas;
begin
  select * into p from public.facturas_venta where id = p_prov and tipo = 'Remito' and estado = 'emitida';
  select * into n from public.facturas_venta where id = p_fact;
  if p.id is null or n.id is null then return null; end if;
  select * into rv from public.remitos_venta where id = p.remito_venta_id;
  for c in select * from public.cobranzas where factura_id = p.id loop
    begin update public.cobranzas set factura_id = n.id where id = c.id;
    exception when others then null; end;
  end loop;
  if exists (select 1 from public.cobranzas where factura_id = p.id) then
    return 'Remito R-' || lpad(coalesce(rv.numero, 0)::text, 8, '0') || ': tenía cobros que no entran en esta factura, quedaron en el remito';
  end if;
  update public.facturas_venta set estado = 'anulada', concepto = coalesce(concepto, '') || ' · Reemplazado por la factura' where id = p.id;
  if rv.id is not null and rv.factura_id is null then update public.remitos_venta set factura_id = n.id where id = rv.id; end if;
  return case when abs(p.total - n.total) <= greatest(1, p.total * 0.02)
              then 'Coincide con la entrega R-' || lpad(coalesce(rv.numero, 0)::text, 8, '0')
              else 'Entrega R-' || lpad(coalesce(rv.numero, 0)::text, 8, '0') || ': a precio de lista ' || p.total || ', factura ' || n.total end;
end $$;
revoke execute on function public.remito_reemplazar(uuid, uuid) from public, anon, authenticated;

create or replace function public.fventa_reemplaza_remito() returns trigger
language plpgsql security definer set search_path = public as $$
declare p public.facturas_venta; rv public.remitos_venta; ctl text;
begin
  if new.tipo not like 'Factura%' or new.estado <> 'emitida' then return null; end if;
  select f.* into p from public.facturas_venta f
   where f.tipo = 'Remito' and f.estado = 'emitida' and f.empresa_id = new.empresa_id and f.cliente_id = new.cliente_id and f.moneda = new.moneda
   order by abs(f.total - new.total), f.fecha, f.id limit 1;
  if p.id is null then return null; end if;
  if abs(p.total - new.total) <= greatest(1, p.total * 0.25) then
    ctl := public.remito_reemplazar(p.id, new.id);
  else
    select * into rv from public.remitos_venta where id = p.remito_venta_id;
    ctl := 'Ojo: este cliente tiene la entrega R-' || lpad(coalesce(rv.numero, 0)::text, 8, '0') || ' a cobrar por ' || p.total ||
           '. Si esta factura es de esa entrega, elegí el remito en la factura.';
  end if;
  update public.facturas_venta set control = ctl where id = new.id;
  return null;
end $$;

-- Vincular a mano el remito con su factura también reemplaza lo provisorio
create or replace function public.rventa_vincula() returns trigger
language plpgsql security definer set search_path = public as $$
declare p uuid; ctl text;
begin
  if new.factura_id is null or old.factura_id is not distinct from new.factura_id or new.estado <> 'emitido' then return null; end if;
  select id into p from public.facturas_venta where remito_venta_id = new.id and tipo = 'Remito' and estado = 'emitida';
  if p is null then return null; end if;
  if not exists (select 1 from public.facturas_venta where id = new.factura_id and tipo like 'Factura%' and estado = 'emitida') then return null; end if;
  ctl := public.remito_reemplazar(p, new.factura_id);
  if ctl is not null then update public.facturas_venta set control = ctl where id = new.factura_id; end if;
  return null;
end $$;
revoke execute on function public.rventa_vincula() from public, anon, authenticated;
drop trigger if exists rventa_vincula on public.remitos_venta;
create trigger rventa_vincula after update of factura_id on public.remitos_venta for each row execute function public.rventa_vincula();

-- 3) CONTABILIDAD: lo provisorio por entrega no es venta facturada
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
revoke execute on function public.generar_asientos(int, date, date) from public, anon;
grant execute on function public.generar_asientos(int, date, date) to authenticated;
delete from public.asientos a using public.facturas_venta f where a.origen = 'venta' and a.origen_id = f.id::text and f.tipo = 'Remito';

select 'Listo: seguridad 3 instalada' as resultado;
