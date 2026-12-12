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

notify pgrst, 'reload schema';
select 'Listo: proveedores instalado' as resultado;
