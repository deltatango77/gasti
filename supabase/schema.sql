-- =====================================================================
-- Gasti: base de datos central de rendición de gastos
-- Pegar TODO este archivo en Supabase > SQL Editor > New query > Run
-- =====================================================================

-- Empresas ------------------------------------------------------------
create table if not exists public.empresas (
  id serial primary key,
  nombre text not null unique
);
insert into public.empresas (nombre) values
  ('Grupo Cibus'), ('Domus Airways'), ('Distribuidora Craso'), ('Picta SA')
on conflict (nombre) do nothing;

-- Perfiles (un empleado = un usuario) -----------------------------------
create table if not exists public.perfiles (
  id uuid primary key references auth.users on delete cascade,
  email text,
  nombre text,
  empresa_id int references public.empresas,
  cargo text,
  rol text not null default 'empleado' check (rol in ('empleado','admin')),
  activo boolean not null default true,
  creado timestamptz not null default now()
);

create or replace function public.es_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.perfiles where id = auth.uid() and rol = 'admin' and activo);
$$;

-- Un empleado no puede hacerse admin a sí mismo
create or replace function public.proteger_rol() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and (new.rol is distinct from old.rol or new.activo is distinct from old.activo) and not public.es_admin() then
    raise exception 'Solo un administrador puede cambiar roles';
  end if;
  return new;
end $$;
drop trigger if exists proteger_rol on public.perfiles;
create trigger proteger_rol before update on public.perfiles
  for each row execute function public.proteger_rol();

-- Gastos ----------------------------------------------------------------
create table if not exists public.gastos (
  id uuid primary key default gen_random_uuid(),
  usuario_id uuid not null default auth.uid() references public.perfiles on delete cascade,
  empresa_id int references public.empresas,
  fecha date not null default current_date,
  comercio text,
  cuit text,
  tipo_comprobante text,
  categoria text not null default 'Otros',
  monto numeric(14,2) not null check (monto >= 0),
  moneda text not null default 'ARS',
  nota text,
  foto_path text,
  estado text not null default 'pendiente' check (estado in ('pendiente','aprobado','rechazado')),
  motivo text,
  revisado_por uuid references public.perfiles,
  revisado_en timestamptz,
  creado timestamptz not null default now()
);
create index if not exists gastos_usuario on public.gastos (usuario_id, fecha desc);
create index if not exists gastos_empresa on public.gastos (empresa_id, fecha desc);

-- Un empleado no puede aprobarse sus propios gastos
create or replace function public.proteger_estado() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.es_admin() then
    if tg_op = 'INSERT' then new.estado := 'pendiente'; new.motivo := null; new.revisado_por := null; new.revisado_en := null;
    elsif new.estado is distinct from old.estado or new.revisado_por is distinct from old.revisado_por then
      raise exception 'Solo un administrador puede aprobar o rechazar';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists proteger_estado on public.gastos;
create trigger proteger_estado before insert or update on public.gastos
  for each row execute function public.proteger_estado();

-- Seguridad por filas (cada uno ve lo suyo; el admin ve todo) -------------
alter table public.empresas enable row level security;
alter table public.perfiles enable row level security;
alter table public.gastos   enable row level security;

drop policy if exists empresas_leer on public.empresas;
create policy empresas_leer on public.empresas for select to authenticated using (true);
drop policy if exists empresas_admin on public.empresas;
create policy empresas_admin on public.empresas for all to authenticated using (public.es_admin()) with check (public.es_admin());

drop policy if exists perfiles_leer on public.perfiles;
create policy perfiles_leer on public.perfiles for select to authenticated using (id = auth.uid() or public.es_admin());
drop policy if exists perfiles_crear on public.perfiles;
create policy perfiles_crear on public.perfiles for insert to authenticated with check (id = auth.uid() and rol = 'empleado');
drop policy if exists perfiles_editar on public.perfiles;
create policy perfiles_editar on public.perfiles for update to authenticated using (id = auth.uid() or public.es_admin()) with check (id = auth.uid() or public.es_admin());

drop policy if exists gastos_leer on public.gastos;
create policy gastos_leer on public.gastos for select to authenticated using (usuario_id = auth.uid() or public.es_admin());
drop policy if exists gastos_crear on public.gastos;
create policy gastos_crear on public.gastos for insert to authenticated with check (usuario_id = auth.uid());
drop policy if exists gastos_editar on public.gastos;
create policy gastos_editar on public.gastos for update to authenticated
  using ((usuario_id = auth.uid() and estado <> 'aprobado') or public.es_admin())
  with check (usuario_id = auth.uid() or public.es_admin());
drop policy if exists gastos_borrar on public.gastos;
create policy gastos_borrar on public.gastos for delete to authenticated
  using ((usuario_id = auth.uid() and estado = 'pendiente') or public.es_admin());

-- Fotos de tickets (privadas) ----------------------------------------------
insert into storage.buckets (id, name, public) values ('tickets', 'tickets', false)
on conflict (id) do nothing;

drop policy if exists tickets_subir on storage.objects;
create policy tickets_subir on storage.objects for insert to authenticated
  with check (bucket_id = 'tickets' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists tickets_ver on storage.objects;
create policy tickets_ver on storage.objects for select to authenticated
  using (bucket_id = 'tickets' and ((storage.foldername(name))[1] = auth.uid()::text or public.es_admin()));
drop policy if exists tickets_borrar on storage.objects;
create policy tickets_borrar on storage.objects for delete to authenticated
  using (bucket_id = 'tickets' and ((storage.foldername(name))[1] = auth.uid()::text or public.es_admin()));

-- Permisos para que la app pueda leer y escribir las tablas (proyectos nuevos de Supabase no los dan solos)
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.empresas, public.perfiles, public.gastos to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on function public.es_admin() to authenticated;
notify pgrst, 'reload schema';

-- =====================================================================
-- DESPUÉS de entrar una vez a la app con tu mail, correr esto
-- (cambiando el mail) para convertirte en administrador:
--
--   update public.perfiles set rol = 'admin' where email = 'TU_MAIL_AQUI';
-- =====================================================================
