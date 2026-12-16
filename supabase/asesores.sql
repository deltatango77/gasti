-- Asesores privados: solo el dueño (el mail que figure en asesores_acceso) puede usarlos.
-- Historial en la nube, agentes propios y adjuntos en una carpeta privada.
-- Se puede correr más de una vez.

create table if not exists public.asesores_acceso (email text primary key);
alter table public.asesores_acceso enable row level security;

-- La primera vez queda habilitado el primer usuario que entró a Gasti (el que creó la app).
insert into public.asesores_acceso (email)
select lower(email) from auth.users order by created_at limit 1
on conflict do nothing;

create or replace function public.es_dueno() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.asesores_acceso a where a.email = lower(coalesce(auth.jwt() ->> 'email', '')));
$$;
revoke all on function public.es_dueno() from public, anon;
grant execute on function public.es_dueno() to authenticated;

create table if not exists public.asesores_mensajes (
  id bigserial primary key,
  usuario uuid not null default auth.uid() references auth.users(id) on delete cascade,
  agente text not null,
  rol text not null check (rol in ('user', 'assistant')),
  contenido text not null default '',
  adjuntos jsonb not null default '[]',
  archivos jsonb not null default '[]',
  fuentes jsonb not null default '[]',
  creado timestamptz not null default now()
);
create index if not exists asesores_mensajes_idx on public.asesores_mensajes (usuario, agente, id);
alter table public.asesores_mensajes enable row level security;
drop policy if exists asesores_mensajes_dueno on public.asesores_mensajes;
create policy asesores_mensajes_dueno on public.asesores_mensajes for all to authenticated
  using (usuario = auth.uid() and public.es_dueno()) with check (usuario = auth.uid() and public.es_dueno());

create table if not exists public.asesores_propios (
  id text primary key,
  usuario uuid not null default auth.uid() references auth.users(id) on delete cascade,
  nombre text not null,
  descripcion text not null default '',
  instrucciones text not null default '',
  emoji text not null default '🐶',
  color text not null default '#1f5fd6',
  creado timestamptz not null default now()
);
alter table public.asesores_propios enable row level security;
drop policy if exists asesores_propios_dueno on public.asesores_propios;
create policy asesores_propios_dueno on public.asesores_propios for all to authenticated
  using (usuario = auth.uid() and public.es_dueno()) with check (usuario = auth.uid() and public.es_dueno());

grant select, insert, update, delete on public.asesores_mensajes, public.asesores_propios to authenticated;
grant usage, select on sequence public.asesores_mensajes_id_seq to authenticated;

-- Carpeta privada para fotos y archivos de los asesores
insert into storage.buckets (id, name, public) values ('asesores', 'asesores', false) on conflict (id) do nothing;
drop policy if exists asesores_archivos on storage.objects;
create policy asesores_archivos on storage.objects for all to authenticated
  using (bucket_id = 'asesores' and (storage.foldername(name))[1] = auth.uid()::text and public.es_dueno())
  with check (bucket_id = 'asesores' and (storage.foldername(name))[1] = auth.uid()::text and public.es_dueno());

-- Muestra quién tiene acceso: tiene que aparecer tu mail
select email as "Acceso a los asesores" from public.asesores_acceso;
