-- ====== GASTI: CONEXIÓN CON ARCA (pegar entero en Supabase > SQL Editor > Run) ======
-- Constancia de inscripción de proveedores (padrón ws_sr_constancia_inscripcion).
-- La clave privada y el certificado quedan en una tabla que SOLO lee la función "arca" (service role).
-- Se puede correr más de una vez.

-- 1) Configuración privada (sin políticas: ningún usuario la puede leer ni escribir desde la app)
create table if not exists public.arca_config (
  id int primary key default 1 check (id = 1),
  cuit text,                 -- CUIT que firma las consultas (dueña del certificado)
  alias text,
  clave_privada text,        -- PEM, la genera la función, nunca sale de Supabase
  csr text,                  -- pedido de certificado para subir a ARCA
  certificado text,          -- PEM que devuelve ARCA
  cert_vence timestamptz,
  entorno text not null default 'produccion' check (entorno in ('produccion','homologacion')),
  actualizado timestamptz not null default now()
);
create table if not exists public.arca_tickets (       -- tickets de acceso WSAA (duran 12 h)
  servicio text not null,
  entorno text not null,
  token text not null,
  sign text not null,
  vence timestamptz not null,
  primary key (servicio, entorno)
);
alter table public.arca_config enable row level security;
alter table public.arca_tickets enable row level security;
revoke all on public.arca_config, public.arca_tickets from anon, authenticated;
grant all on public.arca_config, public.arca_tickets to service_role;

-- 2) Datos de ARCA en cada proveedor
alter table public.proveedores add column if not exists arca_estado text check (arca_estado in ('ok','problema'));
alter table public.proveedores add column if not exists arca_motivo text;
alter table public.proveedores add column if not exists arca_fecha timestamptz;
alter table public.proveedores add column if not exists arca_datos jsonb;
alter table public.proveedores add column if not exists constancia_path text;
alter table public.proveedores add column if not exists domicilio text;
alter table public.proveedores add column if not exists arca_forzado_motivo text;
alter table public.proveedores add column if not exists arca_forzado_por uuid;
alter table public.proveedores add column if not exists arca_forzado_fecha timestamptz;

-- Historial de constancias y excepciones (auditoría)
create table if not exists public.arca_consultas (
  id bigint generated always as identity primary key,
  proveedor_id bigint references public.proveedores on delete cascade,
  cuit text not null,
  resultado text not null,       -- ok | problema | excepcion
  motivo text,
  constancia_path text,
  usuario_id uuid default auth.uid(),
  creado timestamptz not null default now()
);
alter table public.arca_consultas enable row level security;
drop policy if exists arca_consultas_leer on public.arca_consultas;
create policy arca_consultas_leer on public.arca_consultas for select to authenticated
  using (coalesce((public.mi_perfil()).rol, 'empleado') in ('admin','gerente','contadora'));
grant select on public.arca_consultas to authenticated;

-- 3) Nadie puede tocar a mano el resultado de ARCA. Solo el admin puede autorizar una excepción, con motivo.
create or replace function public.proteger_arca() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;          -- la función "arca" (service role) escribe libre
  if tg_op = 'INSERT' then
    new.arca_estado := null; new.arca_motivo := null; new.arca_fecha := null; new.arca_datos := null; new.constancia_path := null;
    new.arca_forzado_motivo := null; new.arca_forzado_por := null; new.arca_forzado_fecha := null;
    return new;
  end if;
  new.arca_estado := old.arca_estado; new.arca_motivo := old.arca_motivo; new.arca_fecha := old.arca_fecha;
  new.arca_datos := old.arca_datos; new.constancia_path := old.constancia_path;
  if new.arca_forzado_motivo is distinct from old.arca_forzado_motivo then
    if not public.es_admin() then raise exception 'Solo el administrador puede autorizar un proveedor con problemas en ARCA'; end if;
    if new.arca_forzado_motivo is not null and length(trim(new.arca_forzado_motivo)) < 5 then raise exception 'Escribí el motivo de la excepción'; end if;
    new.arca_forzado_por := case when new.arca_forzado_motivo is null then null else auth.uid() end;
    new.arca_forzado_fecha := case when new.arca_forzado_motivo is null then null else now() end;
    insert into public.arca_consultas (proveedor_id, cuit, resultado, motivo)
    values (new.id, coalesce(new.cuit, ''), 'excepcion', coalesce('Autorizado por el admin: ' || new.arca_forzado_motivo, 'Se quitó la excepción'));
  else
    new.arca_forzado_por := old.arca_forzado_por; new.arca_forzado_fecha := old.arca_forzado_fecha;
  end if;
  return new;
end $$;
drop trigger if exists proteger_arca on public.proveedores;
create trigger proteger_arca before insert or update on public.proveedores for each row execute function public.proteger_arca();

-- 4) Con problemas en ARCA no se emiten órdenes de compra ni órdenes de pago (salvo excepción del admin)
create or replace function public.bloqueo_arca() returns trigger
language plpgsql security definer set search_path = public as $$
declare p public.proveedores;
begin
  if tg_op = 'UPDATE' and not (new.op_fecha is not null and old.op_numero is null) then return new; end if;
  select * into p from public.proveedores where id = new.proveedor_id;
  if p.arca_estado = 'problema' and p.arca_forzado_motivo is null then
    raise exception 'El proveedor % tiene problemas en ARCA: %. Hay que resolverlo (o que el admin autorice una excepción).', p.nombre, coalesce(p.arca_motivo, 'sin detalle');
  end if;
  return new;
end $$;
drop trigger if exists bloqueo_arca on public.ordenes_compra;
create trigger bloqueo_arca before insert or update on public.ordenes_compra for each row execute function public.bloqueo_arca();

-- 5) Aviso al admin cuando ARCA marca un problema
create or replace function public.aviso_arca() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.arca_estado = 'problema' and (old.arca_estado is distinct from 'problema' or old.arca_motivo is distinct from new.arca_motivo) then
    insert into public.avisos (usuario_id, texto)
    select id, '⚠️ Proveedor ' || new.nombre || coalesce(' (CUIT ' || new.cuit || ')', '') || ' con problemas en ARCA: ' || coalesce(new.arca_motivo, 'sin detalle') || '. No se le pueden emitir órdenes de compra ni de pago.'
    from public.perfiles where activo and rol = 'admin';
  end if;
  return new;
end $$;
drop trigger if exists aviso_arca on public.proveedores;
create trigger aviso_arca after update on public.proveedores for each row execute function public.aviso_arca();

-- 6) Las constancias (PDF) las ve quien ve proveedores
create or replace function public.puede_ver_foto(ruta text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.gastos g where g.foto_path = ruta and public.puede_ver(g.empresa_id, g.usuario_id))
      or exists (select 1 from public.facturas_prov f where f.foto_path = ruta and (public.puede_ver_empresa(f.empresa_id) or f.proveedor_id = public.mi_proveedor()))
      or exists (select 1 from public.ordenes_compra o where o.remito_path = ruta and (public.puede_ver_empresa(o.empresa_id) or o.proveedor_id = public.mi_proveedor()))
      or (ruta like 'constancias/%' and coalesce((public.mi_perfil()).rol, 'empleado') in ('admin','gerente','contadora'))
$$;

notify pgrst, 'reload schema';
select 'Listo: ARCA instalado' as resultado;
