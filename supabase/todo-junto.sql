-- ====== GASTI: TODO LO PENDIENTE JUNTO (mejoras 2 + proveedores + accesos). Se puede correr aunque ya hayas corrido alguna parte. ======
-- ====== GASTI: MEJORAS 2 (pegar entero en Supabase > SQL Editor > Run) ======
-- Cotización, medio de pago, viajes, anticipos, tarjeta corporativa y auditoría.

-- 1) Cotización y medio de pago en cada gasto
alter table public.gastos add column if not exists cotizacion numeric(14,4);
alter table public.gastos add column if not exists medio_pago text not null default 'propio';
alter table public.gastos drop constraint if exists gastos_medio_pago_check;
alter table public.gastos add constraint gastos_medio_pago_check check (medio_pago in ('propio','anticipo','tarjeta'));
alter table public.gastos drop column if exists monto_ars;
alter table public.gastos add column monto_ars numeric(16,2)
  generated always as (case when moneda = 'ARS' then monto else round(monto * cotizacion, 2) end) stored;
insert into public.ajustes (clave, valor) values ('tipo_dolar', '"oficial"') on conflict do nothing;

-- 2) Viajes: agrupan gastos de un mismo viaje
create table if not exists public.viajes (
  id bigint generated always as identity primary key,
  usuario_id uuid not null default auth.uid() references public.perfiles on delete cascade,
  nombre text not null,
  desde date, hasta date,
  creado timestamptz not null default now()
);
alter table public.viajes enable row level security;
drop policy if exists viajes_leer on public.viajes;
create policy viajes_leer on public.viajes for select to authenticated
  using (usuario_id = auth.uid() or coalesce((public.mi_perfil()).rol, 'empleado') <> 'empleado');
drop policy if exists viajes_mios on public.viajes;
create policy viajes_mios on public.viajes for all to authenticated
  using (usuario_id = auth.uid() or public.es_admin()) with check (usuario_id = auth.uid() or public.es_admin());
grant select, insert, update, delete on public.viajes to authenticated;
alter table public.gastos add column if not exists viaje_id bigint references public.viajes on delete set null;

-- 3) Anticipos, reintegros y devoluciones (cuenta corriente de cada empleado)
create table if not exists public.movimientos (
  id bigint generated always as identity primary key,
  usuario_id uuid not null references public.perfiles on delete cascade,
  empresa_id int references public.empresas,
  tipo text not null check (tipo in ('anticipo','reintegro','devolucion')),
  fecha date not null default current_date,
  monto numeric(14,2) not null check (monto > 0),
  motivo text,
  creado_por uuid default auth.uid(),
  creado timestamptz not null default now()
);
alter table public.movimientos enable row level security;
drop policy if exists movimientos_leer on public.movimientos;
create policy movimientos_leer on public.movimientos for select to authenticated
  using (usuario_id = auth.uid() or public.puede_ver(empresa_id, usuario_id));
drop policy if exists movimientos_cargar on public.movimientos;
create policy movimientos_cargar on public.movimientos for all to authenticated
  using (public.puede_aprobar(empresa_id, usuario_id)) with check (public.puede_aprobar(empresa_id, usuario_id));
grant select, insert, update, delete on public.movimientos to authenticated;

-- 4) Tarjeta corporativa: consumos del resumen
create table if not exists public.tarjeta (
  id bigint generated always as identity primary key,
  periodo text not null,          -- 'AAAA-MM' del resumen
  fecha date, comercio text, monto numeric(14,2), moneda text default 'ARS',
  titular text, usuario_id uuid references public.perfiles on delete set null,
  empresa_id int references public.empresas,
  creado timestamptz not null default now()
);
alter table public.tarjeta enable row level security;
drop policy if exists tarjeta_leer on public.tarjeta;
create policy tarjeta_leer on public.tarjeta for select to authenticated
  using (usuario_id = auth.uid() or coalesce((public.mi_perfil()).rol, 'empleado') in ('admin','gerente','contadora'));
drop policy if exists tarjeta_admin on public.tarjeta;
create policy tarjeta_admin on public.tarjeta for all to authenticated using (public.es_admin()) with check (public.es_admin());
grant select, insert, update, delete on public.tarjeta to authenticated;

-- 5) Registro de cambios: quién creó, aprobó, rechazó o modificó cada gasto
create table if not exists public.historial (
  id bigint generated always as identity primary key,
  gasto_id uuid,
  dueno_id uuid, empresa_id int,
  actor_id uuid, actor text,
  accion text not null,
  cambios jsonb,
  creado timestamptz not null default now()
);
alter table public.historial enable row level security;
drop policy if exists historial_leer on public.historial;
create policy historial_leer on public.historial for select to authenticated
  using (dueno_id = auth.uid() or public.puede_ver(empresa_id, dueno_id));
grant select on public.historial to authenticated;

create or replace function public.registrar_cambio() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  quien text := coalesce((select nombre from public.perfiles where id = auth.uid()), 'Sistema');
  acc text; dif jsonb := '{}'; k text;
  campos text[] := array['fecha','comercio','monto','moneda','categoria','empresa_id','cuit','tipo_comprobante','nro_comprobante','iva','nota','foto_path','km','cotizacion','medio_pago','viaje_id','motivo'];
begin
  if tg_op = 'INSERT' then
    insert into public.historial (gasto_id, dueno_id, empresa_id, actor_id, actor, accion)
    values (new.id, new.usuario_id, new.empresa_id, auth.uid(), quien, 'Cargó el gasto');
    return new;
  elsif tg_op = 'DELETE' then
    insert into public.historial (gasto_id, dueno_id, empresa_id, actor_id, actor, accion, cambios)
    values (old.id, old.usuario_id, old.empresa_id, auth.uid(), quien, 'Borró el gasto', jsonb_build_object('comercio', old.comercio, 'monto', old.monto));
    return old;
  end if;
  foreach k in array campos loop
    if (to_jsonb(new) -> k) is distinct from (to_jsonb(old) -> k) then
      dif := dif || jsonb_build_object(k, jsonb_build_array(to_jsonb(old) -> k, to_jsonb(new) -> k));
    end if;
  end loop;
  acc := case
    when new.estado is distinct from old.estado then
      case new.estado when 'aprobado' then 'Aprobó' when 'rechazado' then 'Rechazó' when 'observado' then 'Pidió corrección'
        else case when old.estado in ('observado','rechazado') and auth.uid() = new.usuario_id then 'Corrigió y reenvió' else 'Volvió a pendiente' end end
    when dif <> '{}' then 'Modificó'
    else null end;
  if acc is not null then
    insert into public.historial (gasto_id, dueno_id, empresa_id, actor_id, actor, accion, cambios)
    values (new.id, new.usuario_id, new.empresa_id, auth.uid(), quien, acc, nullif(dif, '{}'));
  end if;
  return new;
end $$;
drop trigger if exists registrar_cambio on public.gastos;
create trigger registrar_cambio after insert or update or delete on public.gastos
  for each row execute function public.registrar_cambio();

-- El cierre de mes ahora suma todo en pesos
create or replace function public.cerrar_mes() returns void
language plpgsql security definer set search_path = public as $$
declare
  ini date := date_trunc('month', (now() at time zone 'America/Argentina/Buenos_Aires') - interval '1 month')::date;
  fin date := (ini + interval '1 month')::date;
  m text := to_char(ini, 'YYYY-MM');
  n int; t numeric; p int;
begin
  if auth.uid() is not null and not public.es_admin() then raise exception 'Solo el administrador'; end if;
  select count(*), coalesce(sum(coalesce(monto_ars, monto)), 0), count(*) filter (where estado in ('pendiente','observado'))
    into n, t, p from public.gastos where fecha >= ini and fecha < fin and estado <> 'rechazado';
  insert into public.cierres (mes, cantidad, total, pendientes) values (m, n, t, p)
    on conflict (mes) do update set cerrado_en = now(), cantidad = excluded.cantidad, total = excluded.total, pendientes = excluded.pendientes;
  insert into public.avisos (usuario_id, texto)
    select id, 'Cierre de ' || m || ': ' || n || ' gastos por $ ' || translate(to_char(t, 'FM999G999G990'), ',', '.') ||
      case when p > 0 then '. Quedan ' || p || ' sin aprobar.' else '. Todo aprobado.' end || ' El Excel para la contadora está listo en la Central.'
    from public.perfiles where activo and rol in ('admin','gerente','contadora');
  insert into public.avisos (usuario_id, texto)
    select distinct g.usuario_id, 'Cerró ' || m || '. Tenés gastos de ese mes para corregir: hacelo cuanto antes.'
    from public.gastos g where g.fecha >= ini and g.fecha < fin and g.estado = 'observado';
end $$;


-- ====== GASTI: PROVEEDORES (pegar entero en Supabase > SQL Editor > Run) ======
-- Cuentas a pagar: proveedores, facturas, pagos, vencimientos.
-- Ven: admin, gerentes (sus empresas) y contadora (solo lectura). Aprueban y pagan: admin y gerentes.

create or replace function public.puede_ver_empresa(emp int) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare yo public.perfiles;
begin
  select * into yo from public.perfiles where id = auth.uid() and activo;
  if yo.id is null then return false; end if;
  if yo.rol = 'admin' then return true; end if;
  if yo.rol = 'gerente' then return emp = any(yo.empresas_ver); end if;
  if yo.rol = 'contadora' then return cardinality(yo.empresas_ver) = 0 or emp = any(yo.empresas_ver); end if;
  return false;
end $$;
create or replace function public.puede_pagar(emp int) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare yo public.perfiles;
begin
  select * into yo from public.perfiles where id = auth.uid() and activo;
  if yo.id is null then return false; end if;
  return yo.rol = 'admin' or (yo.rol = 'gerente' and emp = any(yo.empresas_ver));
end $$;
grant execute on function public.puede_ver_empresa(int), public.puede_pagar(int) to authenticated;

-- Proveedores
create table if not exists public.proveedores (
  id bigint generated always as identity primary key,
  nombre text not null,
  cuit text,
  condicion_iva text,
  cbu text, alias text,
  contacto text, email text, telefono text,
  nota text,
  activo boolean not null default true,
  creado timestamptz not null default now()
);
create unique index if not exists proveedores_cuit_uq on public.proveedores (cuit) where cuit is not null and cuit <> '';
alter table public.proveedores enable row level security;
drop policy if exists proveedores_leer on public.proveedores;
create policy proveedores_leer on public.proveedores for select to authenticated
  using (coalesce((public.mi_perfil()).rol, 'empleado') in ('admin','gerente','contadora'));
drop policy if exists proveedores_editar on public.proveedores;
create policy proveedores_editar on public.proveedores for all to authenticated
  using (coalesce((public.mi_perfil()).rol, 'empleado') in ('admin','gerente'))
  with check (coalesce((public.mi_perfil()).rol, 'empleado') in ('admin','gerente'));
grant select, insert, update, delete on public.proveedores to authenticated;

-- Facturas de proveedores
create table if not exists public.facturas_prov (
  id uuid primary key default gen_random_uuid(),
  proveedor_id bigint not null references public.proveedores,
  empresa_id int not null references public.empresas,
  tipo text, numero text,
  fecha date not null default current_date,
  vencimiento date,
  moneda text not null default 'ARS',
  monto numeric(14,2) not null check (monto > 0),
  iva numeric(14,2),
  concepto text,
  foto_path text,
  estado text not null default 'pendiente' check (estado in ('pendiente','aprobada','rechazada','pagada')),
  motivo text,
  pagado numeric(14,2) not null default 0,
  cargado_por uuid default auth.uid(),
  aprobado_por uuid,
  creado timestamptz not null default now()
);
alter table public.facturas_prov enable row level security;
drop policy if exists facturas_prov_leer on public.facturas_prov;
create policy facturas_prov_leer on public.facturas_prov for select to authenticated using (public.puede_ver_empresa(empresa_id));
drop policy if exists facturas_prov_editar on public.facturas_prov;
create policy facturas_prov_editar on public.facturas_prov for all to authenticated
  using (public.puede_pagar(empresa_id)) with check (public.puede_pagar(empresa_id));
grant select, insert, update, delete on public.facturas_prov to authenticated;

-- Pagos
create table if not exists public.pagos_prov (
  id bigint generated always as identity primary key,
  factura_id uuid not null references public.facturas_prov on delete cascade,
  empresa_id int not null,
  fecha date not null default current_date,
  monto numeric(14,2) not null check (monto > 0),
  medio text,
  referencia text,
  creado_por uuid default auth.uid(),
  creado timestamptz not null default now()
);
alter table public.pagos_prov enable row level security;
drop policy if exists pagos_prov_leer on public.pagos_prov;
create policy pagos_prov_leer on public.pagos_prov for select to authenticated using (public.puede_ver_empresa(empresa_id));
drop policy if exists pagos_prov_editar on public.pagos_prov;
create policy pagos_prov_editar on public.pagos_prov for all to authenticated
  using (public.puede_pagar(empresa_id)) with check (public.puede_pagar(empresa_id));
grant select, insert, update, delete on public.pagos_prov to authenticated;

-- Al registrar o borrar un pago se actualiza lo pagado y el estado de la factura
create or replace function public.recalcular_factura() returns trigger
language plpgsql security definer set search_path = public as $$
declare f uuid := coalesce(new.factura_id, old.factura_id); tot numeric;
begin
  select coalesce(sum(monto), 0) into tot from public.pagos_prov where factura_id = f;
  update public.facturas_prov set pagado = tot,
    estado = case when tot >= monto then 'pagada' when estado = 'pagada' then 'aprobada' else estado end
  where id = f;
  return null;
end $$;
drop trigger if exists recalcular_factura on public.pagos_prov;
create trigger recalcular_factura after insert or update or delete on public.pagos_prov
  for each row execute function public.recalcular_factura();

-- Fotos de facturas: las ve quien puede ver la factura
create or replace function public.puede_ver_foto(ruta text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.gastos g where g.foto_path = ruta and public.puede_ver(g.empresa_id, g.usuario_id))
      or exists (select 1 from public.facturas_prov f where f.foto_path = ruta and public.puede_ver_empresa(f.empresa_id))
$$;

-- Aviso diario de vencimientos (9:00 Argentina)
create or replace function public.avisar_vencimientos() returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.es_admin() then raise exception 'Solo el administrador'; end if;
  insert into public.avisos (usuario_id, texto)
  select p.id, 'Proveedores: ' || count(*) || case when count(*) = 1 then ' factura vence' else ' facturas vencen' end ||
    ' en los próximos 3 días o ya vencieron. Total $ ' || translate(to_char(sum(f.monto - f.pagado), 'FM999G999G990'), ',', '.') || '.'
  from public.perfiles p
  join public.facturas_prov f on f.estado in ('pendiente','aprobada') and f.vencimiento <= current_date + 3 and f.moneda = 'ARS'
    and (p.rol = 'admin' or (p.rol = 'gerente' and f.empresa_id = any(p.empresas_ver)))
  where p.activo and p.rol in ('admin','gerente')
  group by p.id;
end $$;
revoke execute on function public.avisar_vencimientos() from public, anon;
grant execute on function public.avisar_vencimientos() to authenticated;
select cron.unschedule(jobname) from cron.job where jobname = 'gasti-vencimientos';
select cron.schedule('gasti-vencimientos', '0 12 * * 1-5', 'select public.avisar_vencimientos()');


-- ====== GASTI: ACCESO POR EMPRESA Y PORTAL DE PROVEEDORES ======
-- (pegar entero en Supabase > SQL Editor > Run; va después de mejoras-2.sql y proveedores.sql)
-- 1) Cada empleado carga gastos solo en las empresas que le asigna el admin
--    (si no se marca ninguna, solo en su empresa).
-- 2) Nuevo nivel "proveedor": entra con su usuario, carga facturas solo para
--    las empresas a las que provee y ve el estado y los pagos de SUS facturas.

alter table public.perfiles drop constraint if exists perfiles_rol_check;
alter table public.perfiles add constraint perfiles_rol_check check (rol in ('empleado','jefe','gerente','contadora','admin','proveedor'));
alter table public.autorizados drop constraint if exists autorizados_rol_check;
alter table public.autorizados add constraint autorizados_rol_check check (rol in ('empleado','jefe','gerente','contadora','admin','proveedor'));
alter table public.perfiles add column if not exists proveedor_id bigint references public.proveedores on delete set null;
alter table public.autorizados add column if not exists proveedor_id bigint references public.proveedores on delete set null;

-- ¿Revisa gastos de otros? (los que no son empleados ni proveedores)
create or replace function public.es_revisor() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.perfiles where id = auth.uid() and activo and rol in ('jefe','gerente','contadora','admin'))
$$;
-- ¿Puedo cargar un gasto en esta empresa?
create or replace function public.puede_cargar_en(emp int) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.perfiles p where p.id = auth.uid() and p.activo and p.rol <> 'proveedor'
    and (p.rol = 'admin' or emp = p.empresa_id or emp = any(p.empresas_ver)))
$$;
-- Mi proveedor (si soy proveedor)
create or replace function public.mi_proveedor() returns bigint
language sql stable security definer set search_path = public as $$
  select proveedor_id from public.perfiles where id = auth.uid() and activo and rol = 'proveedor'
$$;
grant execute on function public.es_revisor(), public.puede_cargar_en(int), public.mi_proveedor() to authenticated;

-- Gastos: solo en empresas permitidas
drop policy if exists gastos_crear on public.gastos;
create policy gastos_crear on public.gastos for insert to authenticated
  with check (usuario_id = auth.uid() and public.puede_cargar_en(empresa_id));
drop policy if exists gastos_editar on public.gastos;
create policy gastos_editar on public.gastos for update to authenticated
  using ((usuario_id = auth.uid() and estado <> 'aprobado') or public.puede_aprobar(empresa_id, usuario_id))
  with check ((usuario_id = auth.uid() and public.puede_cargar_en(empresa_id)) or public.puede_aprobar(empresa_id, usuario_id));

-- Los proveedores no ven datos internos
drop policy if exists perfiles_leer on public.perfiles;
create policy perfiles_leer on public.perfiles for select to authenticated using (id = auth.uid() or public.es_revisor());
drop policy if exists viajes_leer on public.viajes;
create policy viajes_leer on public.viajes for select to authenticated using (usuario_id = auth.uid() or public.es_revisor());
drop policy if exists topes_leer on public.topes;
create policy topes_leer on public.topes for select to authenticated
  using (((usuario_id is null or usuario_id = auth.uid()) and coalesce((public.mi_perfil()).rol, '') <> 'proveedor') or public.es_revisor());
drop policy if exists cierres_leer on public.cierres;
create policy cierres_leer on public.cierres for select to authenticated using (public.es_revisor());

-- Portal de proveedores: ven su ficha, sus facturas y sus pagos
drop policy if exists proveedores_leer on public.proveedores;
create policy proveedores_leer on public.proveedores for select to authenticated
  using (coalesce((public.mi_perfil()).rol, 'empleado') in ('admin','gerente','contadora') or id = public.mi_proveedor());
drop policy if exists facturas_prov_leer on public.facturas_prov;
create policy facturas_prov_leer on public.facturas_prov for select to authenticated
  using (public.puede_ver_empresa(empresa_id) or proveedor_id = public.mi_proveedor());
drop policy if exists facturas_prov_proveedor on public.facturas_prov;
create policy facturas_prov_proveedor on public.facturas_prov for insert to authenticated
  with check (proveedor_id = public.mi_proveedor() and empresa_id = any((public.mi_perfil()).empresas_ver));
drop policy if exists facturas_prov_proveedor_borra on public.facturas_prov;
create policy facturas_prov_proveedor_borra on public.facturas_prov for delete to authenticated
  using (proveedor_id = public.mi_proveedor() and estado = 'pendiente' and pagado = 0);
drop policy if exists pagos_prov_leer on public.pagos_prov;
create policy pagos_prov_leer on public.pagos_prov for select to authenticated
  using (public.puede_ver_empresa(empresa_id) or exists (select 1 from public.facturas_prov f where f.id = factura_id and f.proveedor_id = public.mi_proveedor()));

-- Lo que carga un proveedor entra siempre pendiente
create or replace function public.proteger_factura() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.puede_pagar(new.empresa_id) then
    new.estado := 'pendiente'; new.pagado := 0; new.aprobado_por := null; new.motivo := null; new.cargado_por := auth.uid();
  end if;
  return new;
end $$;
drop trigger if exists proteger_factura on public.facturas_prov;
create trigger proteger_factura before insert on public.facturas_prov for each row execute function public.proteger_factura();

-- Fotos: el proveedor ve las de sus facturas
create or replace function public.puede_ver_foto(ruta text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.gastos g where g.foto_path = ruta and public.puede_ver(g.empresa_id, g.usuario_id))
      or exists (select 1 from public.facturas_prov f where f.foto_path = ruta and (public.puede_ver_empresa(f.empresa_id) or f.proveedor_id = public.mi_proveedor()))
$$;

-- El admin vincula cada usuario proveedor con su ficha de proveedor
create or replace function public.crear_perfil() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.perfiles (id, email, nombre, cargo, empresa_id, rol, jefe_email, empresas_ver, proveedor_id)
  select new.id, a.email, a.nombre, a.cargo, a.empresa_id, a.rol, a.jefe_email, a.empresas_ver, a.proveedor_id from public.autorizados a where a.email = lower(new.email)
  on conflict (id) do update set email = excluded.email, nombre = excluded.nombre, cargo = excluded.cargo, empresa_id = excluded.empresa_id,
    rol = excluded.rol, jefe_email = excluded.jefe_email, empresas_ver = excluded.empresas_ver, proveedor_id = excluded.proveedor_id;
  return new;
end $$;
create or replace function public.sync_autorizado() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    update public.perfiles set activo = false where lower(email) = old.email;
    return old;
  end if;
  update public.perfiles set nombre = new.nombre, cargo = new.cargo, empresa_id = new.empresa_id, rol = new.rol,
    jefe_email = new.jefe_email, empresas_ver = new.empresas_ver, proveedor_id = new.proveedor_id, activo = true
  where lower(email) = new.email;
  return new;
end $$;

-- Aviso al proveedor cuando le aprueban, rechazan o pagan una factura
create or replace function public.avisar_proveedor() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.estado is distinct from old.estado and new.estado in ('aprobada','rechazada','pagada') then
    insert into public.avisos (usuario_id, texto)
    select p.id, 'Tu factura ' || coalesce(new.numero || ' ', '') || 'a ' || (select nombre from public.empresas where id = new.empresa_id) || ' fue ' ||
      case new.estado when 'aprobada' then 'aprobada para pago' when 'pagada' then 'pagada' else 'rechazada' || coalesce(': ' || nullif(new.motivo, ''), '') end || '.'
    from public.perfiles p where p.activo and p.rol = 'proveedor' and p.proveedor_id = new.proveedor_id;
  end if;
  return new;
end $$;
drop trigger if exists avisar_proveedor on public.facturas_prov;
create trigger avisar_proveedor after update on public.facturas_prov for each row execute function public.avisar_proveedor();


notify pgrst, 'reload schema';
select 'Listo: todo instalado' as resultado;
