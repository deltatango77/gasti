-- ====== GASTI: TODAS LAS MEJORAS (pegar entero en Supabase > SQL Editor > Run) ======
drop trigger if exists empresa_del_gasto on public.gastos;
-- Aprobaciones online: nuevo estado "observado" (falta ticket / a corregir).
-- Si el empleado corrige un gasto observado o rechazado, vuelve solo a "pendiente".
alter table public.gastos drop constraint if exists gastos_estado_check;
alter table public.gastos add constraint gastos_estado_check check (estado in ('pendiente','aprobado','rechazado','observado'));

create or replace function public.proteger_estado() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.es_admin() then
    if tg_op = 'INSERT' then
      new.estado := 'pendiente'; new.motivo := null; new.revisado_por := null; new.revisado_en := null;
    else
      if old.estado = 'aprobado' then raise exception 'Un gasto aprobado no se puede modificar'; end if;
      new.estado := 'pendiente';
      new.motivo := case when old.estado in ('observado','rechazado') then null else old.motivo end;
      new.revisado_por := null; new.revisado_en := null;
    end if;
  end if;
  return new;
end $$;

-- =====================================================================
-- Niveles de autorización para ver y aprobar gastos
--   empleado  : ve solo sus gastos
--   jefe      : ve y aprueba los gastos de su equipo (empleados que lo tienen como jefe)
--   gerente   : ve y aprueba todos los gastos de sus empresas
--   contadora : solo ve (y baja el Excel) de sus empresas; si no se eligen, todas
--   admin     : todo, y administra empleados
-- Nadie (salvo el admin) puede aprobar sus propios gastos.
-- =====================================================================

alter table public.perfiles drop constraint if exists perfiles_rol_check;
alter table public.perfiles add constraint perfiles_rol_check check (rol in ('empleado','jefe','gerente','contadora','admin'));
alter table public.autorizados drop constraint if exists autorizados_rol_check;
alter table public.autorizados add constraint autorizados_rol_check check (rol in ('empleado','jefe','gerente','contadora','admin'));

alter table public.perfiles add column if not exists jefe_email text;
alter table public.perfiles add column if not exists empresas_ver int[] not null default '{}';
alter table public.autorizados add column if not exists jefe_email text;
alter table public.autorizados add column if not exists empresas_ver int[] not null default '{}';

-- Datos de quien está usando la app
create or replace function public.mi_perfil() returns public.perfiles
language sql stable security definer set search_path = public as $$
  select * from public.perfiles where id = auth.uid() and activo
$$;

-- ¿Puedo ver los gastos de este empleado en esta empresa?
create or replace function public.puede_ver(emp int, usuario uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare yo public.perfiles;
begin
  select * into yo from public.perfiles where id = auth.uid() and activo;
  if yo.id is null then return false; end if;
  if usuario = yo.id or yo.rol = 'admin' then return true; end if;
  if yo.rol = 'gerente' then return emp = any(yo.empresas_ver); end if;
  if yo.rol = 'contadora' then return cardinality(yo.empresas_ver) = 0 or emp = any(yo.empresas_ver); end if;
  if yo.rol = 'jefe' then
    return exists (select 1 from public.perfiles p where p.id = usuario and lower(p.jefe_email) = lower(yo.email));
  end if;
  return false;
end $$;

-- ¿Puedo aprobar / rechazar este gasto?
create or replace function public.puede_aprobar(emp int, usuario uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare yo public.perfiles;
begin
  select * into yo from public.perfiles where id = auth.uid() and activo;
  if yo.id is null then return false; end if;
  if yo.rol = 'admin' then return true; end if;
  if usuario = yo.id then return false; end if;
  if yo.rol = 'gerente' then return emp = any(yo.empresas_ver); end if;
  if yo.rol = 'jefe' then
    return exists (select 1 from public.perfiles p where p.id = usuario and lower(p.jefe_email) = lower(yo.email));
  end if;
  return false;
end $$;

grant execute on function public.mi_perfil(), public.puede_ver(int, uuid), public.puede_aprobar(int, uuid) to authenticated;

-- Gastos: ver y editar según el nivel
drop policy if exists gastos_leer on public.gastos;
create policy gastos_leer on public.gastos for select to authenticated
  using (usuario_id = auth.uid() or public.puede_ver(empresa_id, usuario_id));
drop policy if exists gastos_editar on public.gastos;
create policy gastos_editar on public.gastos for update to authenticated
  using ((usuario_id = auth.uid() and estado <> 'aprobado') or public.puede_aprobar(empresa_id, usuario_id))
  with check (usuario_id = auth.uid() or public.puede_aprobar(empresa_id, usuario_id));

-- Estado del gasto: solo lo cambia quien puede aprobar
create or replace function public.proteger_estado() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'INSERT' then
    if not public.es_admin() then
      new.estado := 'pendiente'; new.motivo := null; new.revisado_por := null; new.revisado_en := null;
    end if;
    return new;
  end if;
  if public.puede_aprobar(old.empresa_id, old.usuario_id) and old.usuario_id is distinct from auth.uid() or public.es_admin() then
    -- un aprobador no puede mover el gasto a otro empleado ni a una empresa fuera de su alcance
    if not public.es_admin() and (new.usuario_id is distinct from old.usuario_id or not public.puede_aprobar(new.empresa_id, new.usuario_id)) then
      raise exception 'No podés mover este gasto';
    end if;
    return new;
  end if;
  if old.estado = 'aprobado' then raise exception 'Un gasto aprobado no se puede modificar'; end if;
  new.estado := 'pendiente';
  new.motivo := case when old.estado in ('observado','rechazado') then null else old.motivo end;
  new.revisado_por := null; new.revisado_en := null;
  return new;
end $$;

-- Perfiles: los que revisan pueden ver nombres y cargos
drop policy if exists perfiles_leer on public.perfiles;
create policy perfiles_leer on public.perfiles for select to authenticated
  using (id = auth.uid() or coalesce((public.mi_perfil()).rol, 'empleado') <> 'empleado');

-- Fotos de tickets: las ve quien puede ver el gasto
create or replace function public.puede_ver_foto(ruta text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.gastos g where g.foto_path = ruta and public.puede_ver(g.empresa_id, g.usuario_id))
$$;
grant execute on function public.puede_ver_foto(text) to authenticated;
drop policy if exists tickets_ver on storage.objects;
create policy tickets_ver on storage.objects for select to authenticated
  using (bucket_id = 'tickets' and ((storage.foldername(name))[1] = auth.uid()::text or public.es_admin() or public.puede_ver_foto(name)));

-- Copiar jefe y empresas del autorizado al perfil
create or replace function public.crear_perfil() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.perfiles (id, email, nombre, cargo, empresa_id, rol, jefe_email, empresas_ver)
  select new.id, a.email, a.nombre, a.cargo, a.empresa_id, a.rol, a.jefe_email, a.empresas_ver from public.autorizados a where a.email = lower(new.email)
  on conflict (id) do update set email = excluded.email, nombre = excluded.nombre, cargo = excluded.cargo, empresa_id = excluded.empresa_id,
    rol = excluded.rol, jefe_email = excluded.jefe_email, empresas_ver = excluded.empresas_ver;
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
    jefe_email = new.jefe_email, empresas_ver = new.empresas_ver, activo = true
  where lower(email) = new.email;
  return new;
end $$;
-- =====================================================================
-- Datos fiscales, kilometraje, topes, avisos, cierre de mes y recordatorios
-- =====================================================================

-- Datos fiscales y kilómetros en cada gasto
alter table public.gastos add column if not exists iva numeric(14,2);
alter table public.gastos add column if not exists nro_comprobante text;
alter table public.gastos add column if not exists km numeric(10,1);

-- Ajustes generales (valor por km, etc.): todos leen, solo el admin cambia
create table if not exists public.ajustes (
  clave text primary key,
  valor jsonb not null
);
alter table public.ajustes enable row level security;
drop policy if exists ajustes_leer on public.ajustes;
create policy ajustes_leer on public.ajustes for select to authenticated using (true);
drop policy if exists ajustes_admin on public.ajustes;
create policy ajustes_admin on public.ajustes for all to authenticated using (public.es_admin()) with check (public.es_admin());
grant select, insert, update, delete on public.ajustes to authenticated;
insert into public.ajustes (clave, valor) values ('valor_km', '0') on conflict do nothing;

-- Topes: por categoría (vacía = todas) y por empleado (vacío = todos), por día o por mes, en pesos
create table if not exists public.topes (
  id bigint generated always as identity primary key,
  categoria text,
  usuario_id uuid references public.perfiles on delete cascade,
  periodo text not null check (periodo in ('dia','mes')),
  monto numeric(14,2) not null check (monto > 0)
);
alter table public.topes enable row level security;
drop policy if exists topes_leer on public.topes;
create policy topes_leer on public.topes for select to authenticated
  using (usuario_id is null or usuario_id = auth.uid() or coalesce((public.mi_perfil()).rol, 'empleado') <> 'empleado');
drop policy if exists topes_admin on public.topes;
create policy topes_admin on public.topes for all to authenticated using (public.es_admin()) with check (public.es_admin());
grant select, insert, update, delete on public.topes to authenticated;

-- Avisos dentro de la app
create table if not exists public.avisos (
  id bigint generated always as identity primary key,
  usuario_id uuid not null references public.perfiles on delete cascade,
  texto text not null,
  creado timestamptz not null default now(),
  leido boolean not null default false
);
alter table public.avisos enable row level security;
drop policy if exists avisos_mios on public.avisos;
create policy avisos_mios on public.avisos for select to authenticated using (usuario_id = auth.uid());
drop policy if exists avisos_leido on public.avisos;
create policy avisos_leido on public.avisos for update to authenticated using (usuario_id = auth.uid()) with check (usuario_id = auth.uid());
drop policy if exists avisos_admin on public.avisos;
create policy avisos_admin on public.avisos for all to authenticated using (public.es_admin()) with check (public.es_admin());
grant select, insert, update, delete on public.avisos to authenticated;

-- Aviso automático al empleado cuando le piden corregir o le rechazan un gasto
create or replace function public.avisar_estado() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.estado is distinct from old.estado and new.estado in ('observado','rechazado') then
    insert into public.avisos (usuario_id, texto) values (new.usuario_id,
      case when new.estado = 'observado' then 'Te piden corregir el gasto de ' else 'Te rechazaron el gasto de ' end
      || coalesce(new.comercio, 'un comercio') || ' (' || to_char(new.fecha, 'DD/MM') || ')'
      || coalesce(': ' || nullif(new.motivo, ''), '') || '.');
  end if;
  return new;
end $$;
drop trigger if exists avisar_estado on public.gastos;
create trigger avisar_estado after update on public.gastos for each row execute function public.avisar_estado();

-- Cierres de mes
create table if not exists public.cierres (
  mes text primary key,               -- 'AAAA-MM'
  cerrado_en timestamptz not null default now(),
  cantidad int not null default 0,
  total numeric(14,2) not null default 0,
  pendientes int not null default 0,
  enviado boolean not null default false
);
alter table public.cierres enable row level security;
drop policy if exists cierres_leer on public.cierres;
create policy cierres_leer on public.cierres for select to authenticated
  using (coalesce((public.mi_perfil()).rol, 'empleado') <> 'empleado');
drop policy if exists cierres_admin on public.cierres;
create policy cierres_admin on public.cierres for all to authenticated using (public.es_admin()) with check (public.es_admin());
grant select, insert, update, delete on public.cierres to authenticated;

-- Cierre automático: el día 1 resume el mes anterior y avisa
create or replace function public.cerrar_mes() returns void
language plpgsql security definer set search_path = public as $$
declare
  ini date := date_trunc('month', (now() at time zone 'America/Argentina/Buenos_Aires') - interval '1 month')::date;
  fin date := (ini + interval '1 month')::date;
  m text := to_char(ini, 'YYYY-MM');
  n int; t numeric; p int;
begin
  if auth.uid() is not null and not public.es_admin() then raise exception 'Solo el administrador'; end if;
  select count(*), coalesce(sum(monto) filter (where moneda = 'ARS'), 0), count(*) filter (where estado in ('pendiente','observado'))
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

-- Recordatorios a empleados
create or replace function public.recordar() returns void
language plpgsql security definer set search_path = public as $$
declare dia int := extract(day from now() at time zone 'America/Argentina/Buenos_Aires');
begin
  if auth.uid() is not null and not public.es_admin() then raise exception 'Solo el administrador'; end if;
  -- gastos para corregir
  insert into public.avisos (usuario_id, texto)
    select usuario_id, 'Recordatorio: tenés ' || count(*) || case when count(*) = 1 then ' gasto' else ' gastos' end || ' para corregir.'
    from public.gastos where estado = 'observado' group by usuario_id;
  -- fin de mes: cargar los tickets que falten
  if dia >= 25 then
    insert into public.avisos (usuario_id, texto)
      select id, 'Se viene el cierre de mes: cargá en Gasti todos los tickets que te falten.'
      from public.perfiles where activo;
  end if;
end $$;

revoke execute on function public.cerrar_mes(), public.recordar() from public, anon;
grant execute on function public.cerrar_mes(), public.recordar() to authenticated;

-- Programación automática (pg_cron). Horario de Argentina = UTC-3.
create extension if not exists pg_cron;
select cron.unschedule(jobname) from cron.job where jobname in ('gasti-cierre', 'gasti-recordatorio');
select cron.schedule('gasti-cierre', '5 3 1 * *', 'select public.cerrar_mes()');        -- día 1, 00:05
select cron.schedule('gasti-recordatorio', '0 12 * * 1,4', 'select public.recordar()'); -- lunes y jueves, 9:00

-- Quinta empresa del grupo
insert into public.empresas (nombre) select 'Viatana Travel SA'
where not exists (select 1 from public.empresas where lower(nombre) = 'viatana travel sa');

notify pgrst, 'reload schema';
select 'Listo: mejoras instaladas' as resultado;
