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
