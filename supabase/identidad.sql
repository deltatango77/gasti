-- =====================================================================
-- Verificación de identidad: solo pueden entrar los mails que el
-- administrador cargó en la lista de autorizados. Nombre, cargo y
-- empresa los fija el administrador; el empleado no puede cambiarlos.
-- =====================================================================

create table if not exists public.autorizados (
  email text primary key check (email = lower(email)),
  nombre text not null,
  cargo text,
  empresa_id int references public.empresas,
  rol text not null default 'empleado' check (rol in ('empleado','admin')),
  creado timestamptz not null default now()
);
alter table public.autorizados enable row level security;
drop policy if exists autorizados_admin on public.autorizados;
create policy autorizados_admin on public.autorizados for all to authenticated
  using (public.es_admin()) with check (public.es_admin());
grant select, insert, update, delete on public.autorizados to authenticated;

-- Los que ya están registrados quedan autorizados
insert into public.autorizados (email, nombre, cargo, empresa_id, rol)
select lower(email), coalesce(nombre, email), cargo, empresa_id, rol from public.perfiles where email is not null
on conflict (email) do nothing;

-- 1) Bloqueo real: si el mail no está autorizado, no se puede crear el usuario
create or replace function public.solo_autorizados() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.autorizados where email = lower(new.email)) then
    raise exception 'Mail no autorizado';
  end if;
  return new;
end $$;
drop trigger if exists solo_autorizados on auth.users;
create trigger solo_autorizados before insert on auth.users
  for each row execute function public.solo_autorizados();

-- 2) Al crearse el usuario, su perfil se arma solo con los datos del administrador
create or replace function public.crear_perfil() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.perfiles (id, email, nombre, cargo, empresa_id, rol)
  select new.id, a.email, a.nombre, a.cargo, a.empresa_id, a.rol from public.autorizados a where a.email = lower(new.email)
  on conflict (id) do update set email = excluded.email, nombre = excluded.nombre, cargo = excluded.cargo, empresa_id = excluded.empresa_id, rol = excluded.rol;
  return new;
end $$;
drop trigger if exists crear_perfil on auth.users;
create trigger crear_perfil after insert on auth.users
  for each row execute function public.crear_perfil();

-- 3) Si el administrador cambia los datos de un autorizado, se actualiza su perfil
create or replace function public.sync_autorizado() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    update public.perfiles set activo = false where lower(email) = old.email;
    return old;
  end if;
  update public.perfiles set nombre = new.nombre, cargo = new.cargo, empresa_id = new.empresa_id, rol = new.rol, activo = true
  where lower(email) = new.email;
  return new;
end $$;
drop trigger if exists sync_autorizado on public.autorizados;
create trigger sync_autorizado after insert or update or delete on public.autorizados
  for each row execute function public.sync_autorizado();

-- 4) El empleado ya no puede crear ni editar su perfil (solo el administrador)
drop policy if exists perfiles_crear on public.perfiles;
drop policy if exists perfiles_editar on public.perfiles;
create policy perfiles_editar on public.perfiles for update to authenticated
  using (public.es_admin()) with check (public.es_admin());

-- 5) Un gasto siempre queda a nombre de la empresa del empleado
create or replace function public.empresa_del_gasto() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.es_admin() then
    select empresa_id into new.empresa_id from public.perfiles where id = new.usuario_id;
  end if;
  return new;
end $$;
drop trigger if exists empresa_del_gasto on public.gastos;
create trigger empresa_del_gasto before insert or update on public.gastos
  for each row execute function public.empresa_del_gasto();

-- 6) Un empleado desactivado no puede cargar gastos
drop policy if exists gastos_crear on public.gastos;
create policy gastos_crear on public.gastos for insert to authenticated
  with check (usuario_id = auth.uid() and exists (select 1 from public.perfiles where id = auth.uid() and activo));

notify pgrst, 'reload schema';
select email, nombre, rol from public.autorizados;
