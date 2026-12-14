-- Gasti · Contabilidad: plan de cuentas, asientos (manuales y automáticos) y balance
-- Los asientos automáticos salen de ventas, cobranzas, facturas de proveedores, pagos, gastos aprobados y movimientos de tesorería.
-- Ven: admin, gerentes (sus empresas) y contadora. Cargan: admin y gerente. El plan de cuentas lo cambia solo el admin.
-- Requiere ventas.sql y tesoreria.sql. Se puede correr más de una vez.

create table if not exists public.plan_cuentas (
  id bigint generated always as identity primary key,
  codigo text not null unique,
  nombre text not null,
  tipo text not null check (tipo in ('activo','pasivo','patrimonio','ingreso','egreso')),
  imputable boolean not null default true,
  activa boolean not null default true
);
alter table public.plan_cuentas enable row level security;
drop policy if exists plan_leer on public.plan_cuentas;
create policy plan_leer on public.plan_cuentas for select to authenticated using (coalesce((public.mi_perfil()).rol, '') in ('admin','gerente','contadora'));
drop policy if exists plan_admin on public.plan_cuentas;
create policy plan_admin on public.plan_cuentas for all to authenticated using (public.es_admin()) with check (public.es_admin());
grant select, insert, update, delete on public.plan_cuentas to authenticated;
grant all on public.plan_cuentas to service_role;

insert into public.plan_cuentas (codigo, nombre, tipo, imputable) values
 ('1','ACTIVO','activo',false),
 ('1.1.01','Caja y bancos','activo',true),
 ('1.1.02','Deudores por ventas','activo',true),
 ('1.1.03','IVA crédito fiscal','activo',true),
 ('1.1.04','Anticipos a empleados','activo',true),
 ('1.1.05','Mercaderías','activo',true),
 ('1.1.06','Otros créditos','activo',true),
 ('2','PASIVO','pasivo',false),
 ('2.1.01','Proveedores','pasivo',true),
 ('2.1.02','IVA débito fiscal','pasivo',true),
 ('2.1.03','Gastos de empleados a reintegrar','pasivo',true),
 ('2.1.04','Otras deudas','pasivo',true),
 ('3','PATRIMONIO NETO','patrimonio',false),
 ('3.1.01','Capital','patrimonio',true),
 ('3.1.02','Resultados acumulados','patrimonio',true),
 ('4','INGRESOS','ingreso',false),
 ('4.1.01','Ventas','ingreso',true),
 ('4.2.01','Otros ingresos','ingreso',true),
 ('5','EGRESOS','egreso',false),
 ('5.1.01','Compras y gastos de proveedores','egreso',true),
 ('5.1.02','Gastos de empleados (viáticos y rendiciones)','egreso',true),
 ('5.1.03','Comisiones e impuestos bancarios','egreso',true),
 ('5.1.04','Otros gastos','egreso',true)
on conflict (codigo) do nothing;

create table if not exists public.asientos (
  id bigint generated always as identity primary key,
  empresa_id int not null references public.empresas,
  numero int,
  fecha date not null default current_date,
  descripcion text not null,
  origen text not null default 'manual' check (origen in ('manual','venta','cobranza','compra','pago','gasto','tesoreria')),
  origen_id text,
  creado_por uuid default auth.uid(),
  creado timestamptz not null default now(),
  unique (origen, origen_id)
);
create index if not exists asientos_emp_fecha on public.asientos (empresa_id, fecha);
create table if not exists public.asiento_lineas (
  id bigint generated always as identity primary key,
  asiento_id bigint not null references public.asientos on delete cascade,
  cuenta_id bigint not null references public.plan_cuentas,
  debe numeric(16,2) not null default 0 check (debe >= 0),
  haber numeric(16,2) not null default 0 check (haber >= 0),
  detalle text,
  check ((debe > 0) <> (haber > 0))
);
create index if not exists asiento_lineas_asiento on public.asiento_lineas (asiento_id);
alter table public.asientos enable row level security;
alter table public.asiento_lineas enable row level security;
drop policy if exists asientos_leer on public.asientos;
create policy asientos_leer on public.asientos for select to authenticated using (public.puede_ver_empresa(empresa_id));
drop policy if exists asientos_editar on public.asientos;
create policy asientos_editar on public.asientos for all to authenticated using (public.puede_pagar(empresa_id)) with check (public.puede_pagar(empresa_id));
drop policy if exists alineas_leer on public.asiento_lineas;
create policy alineas_leer on public.asiento_lineas for select to authenticated using (exists (select 1 from public.asientos a where a.id = asiento_id and public.puede_ver_empresa(a.empresa_id)));
drop policy if exists alineas_editar on public.asiento_lineas;
create policy alineas_editar on public.asiento_lineas for all to authenticated
  using (exists (select 1 from public.asientos a where a.id = asiento_id and public.puede_pagar(a.empresa_id)))
  with check (exists (select 1 from public.asientos a where a.id = asiento_id and public.puede_pagar(a.empresa_id)));
grant select, insert, update, delete on public.asientos, public.asiento_lineas to authenticated;
grant all on public.asientos, public.asiento_lineas to service_role;

-- Número correlativo por empresa; los automáticos solo los crea el sistema y no se editan (se pueden borrar para rehacerlos)
-- (security invoker a propósito: "sistema" = lo corre generar_asientos, que trabaja como dueño de la base, no como usuario)
create or replace function public.asiento_reglas() returns trigger
language plpgsql security invoker set search_path = public as $$
declare sistema boolean := current_user not in ('authenticated','anon');
begin
  if tg_op = 'INSERT' then
    if new.origen <> 'manual' and not sistema then raise exception 'Los asientos automáticos los genera Gasti.'; end if;
    if not sistema then new.origen_id := null; end if;
    perform pg_advisory_xact_lock(9100, new.empresa_id);
    select coalesce(max(numero), 0) + 1 into new.numero from public.asientos where empresa_id = new.empresa_id;
    new.creado_por := auth.uid();
    return new;
  end if;
  if (new.empresa_id, new.origen, new.origen_id, new.numero) is distinct from (old.empresa_id, old.origen, old.origen_id, old.numero) then
    raise exception 'No se puede cambiar la empresa, el número ni el origen de un asiento.';
  end if;
  if old.origen <> 'manual' and not sistema then raise exception 'Un asiento automático no se edita: borralo y volvé a generarlo.'; end if;
  return new;
end $$;
drop trigger if exists asiento_reglas on public.asientos;
create trigger asiento_reglas before insert or update on public.asientos for each row execute function public.asiento_reglas();

create or replace function public.alinea_reglas() returns trigger
language plpgsql security invoker set search_path = public as $$
declare a public.asientos; sistema boolean := current_user not in ('authenticated','anon');
begin
  select * into a from public.asientos where id = coalesce(new.asiento_id, old.asiento_id);
  if a.id is null then return coalesce(new, old); end if;        -- se está borrando el asiento entero
  if a.origen <> 'manual' and not sistema then raise exception 'Un asiento automático no se edita: borralo y volvé a generarlo.'; end if;
  if tg_op = 'UPDATE' and new.asiento_id <> old.asiento_id then raise exception 'Una línea no se pasa a otro asiento.'; end if;
  if tg_op <> 'DELETE' and not exists (select 1 from public.plan_cuentas where id = new.cuenta_id and imputable and activa) then raise exception 'Usá una cuenta imputable del plan.'; end if;
  return coalesce(new, old);
end $$;
drop trigger if exists alinea_reglas on public.asiento_lineas;
create trigger alinea_reglas before insert or update or delete on public.asiento_lineas for each row execute function public.alinea_reglas();

-- Partida doble: al terminar la operación, cada asiento tiene que balancear (debe = haber) y tener al menos 2 líneas
create or replace function public.asiento_balancea() returns trigger
language plpgsql security definer set search_path = public as $$
declare aid bigint; d numeric; h numeric; n int;
begin
  if tg_table_name = 'asientos' then aid := new.id; elsif tg_op = 'DELETE' then aid := old.asiento_id; else aid := new.asiento_id; end if;
  if not exists (select 1 from public.asientos where id = aid) then return null; end if;
  select coalesce(sum(debe), 0), coalesce(sum(haber), 0), count(*) into d, h, n from public.asiento_lineas where asiento_id = aid;
  if n < 2 then raise exception 'El asiento tiene que tener al menos 2 líneas.'; end if;
  if abs(d - h) > 0.009 then raise exception 'El asiento no balancea: debe % y haber %.', d, h; end if;
  return null;
end $$;
drop trigger if exists asiento_balancea on public.asiento_lineas;
create constraint trigger asiento_balancea after insert or update or delete on public.asiento_lineas deferrable initially deferred for each row execute function public.asiento_balancea();
drop trigger if exists asiento_balancea_cab on public.asientos;
create constraint trigger asiento_balancea_cab after insert on public.asientos deferrable initially deferred for each row execute function public.asiento_balancea();

-- Generar los asientos automáticos de un período (lo que ya tiene asiento se saltea)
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
  if auth.uid() is not null and not public.puede_pagar(emp) then raise exception 'No podés generar asientos de esa empresa.'; end if;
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
revoke execute on function public.generar_asientos(int, date, date) from public, anon;
grant execute on function public.generar_asientos(int, date, date) to authenticated;
revoke execute on function public.asiento_balancea() from public, anon, authenticated;

-- Cotización en facturas de proveedores en moneda extranjera (para contabilizarlas en pesos)
alter table public.facturas_prov add column if not exists cotizacion numeric(14,4);

select 'Listo: contabilidad instalada (plan de cuentas, asientos y balance)' as resultado;
