-- ====== GASTI: DOCUMENTACIÓN DE PROVEEDORES (pegar entero en Supabase > SQL Editor > Run) ======
-- Lista de documentos que se le piden a cada proveedor (la edita el admin), lo que sube cada proveedor
-- y la revisión del admin. Requiere haber corrido antes compras.sql, arca.sql y seguridad.sql. Se puede correr más de una vez.

-- 1) Qué documentos se piden
create table if not exists public.docs_requeridos (
  id bigint generated always as identity primary key,
  nombre text not null,
  detalle text,
  obligatorio boolean not null default true,
  orden int not null default 0,
  activo boolean not null default true
);
alter table public.docs_requeridos enable row level security;
drop policy if exists docs_req_leer on public.docs_requeridos;
create policy docs_req_leer on public.docs_requeridos for select to authenticated
  using (coalesce((public.mi_perfil()).rol, 'empleado') in ('admin','gerente','contadora','proveedor'));
drop policy if exists docs_req_admin on public.docs_requeridos;
create policy docs_req_admin on public.docs_requeridos for all to authenticated using (public.es_admin()) with check (public.es_admin());
grant select, insert, update, delete on public.docs_requeridos to authenticated;
insert into public.docs_requeridos (nombre, detalle, obligatorio, orden)
select * from (values
  ('Constancia de Ingresos Brutos', 'Inscripción en Convenio Multilateral (CM01/CM05) o en la provincia (local).', true, 1),
  ('Certificado de CBU', 'Constancia del banco con CBU, titular y CUIT de la cuenta donde cobrás.', true, 2),
  ('Estatuto o contrato social', 'Solo sociedades. Con la última modificación inscripta.', false, 3),
  ('Poder o DNI del firmante', 'De quien firma en nombre de la empresa.', false, 4),
  ('Exclusión o exención de retenciones', 'Si tenés certificado de exclusión de IVA, Ganancias o IIBB.', false, 5)
) v(nombre, detalle, obligatorio, orden)
where not exists (select 1 from public.docs_requeridos);

-- 2) Contacto e invitación en la ficha del proveedor
alter table public.proveedores add column if not exists email text;
alter table public.proveedores add column if not exists invitado timestamptz;

-- 3) Documentos que sube cada proveedor
create table if not exists public.docs_proveedor (
  id bigint generated always as identity primary key,
  proveedor_id bigint not null references public.proveedores on delete cascade,
  doc_id bigint references public.docs_requeridos on delete set null,
  nombre text,                                  -- nombre del documento (por si es uno "Otro")
  path text not null,
  archivo text,
  estado text not null default 'pendiente' check (estado in ('pendiente','aprobado','rechazado')),
  motivo text,
  vence date,
  subido_por uuid default auth.uid(),
  creado timestamptz not null default now(),
  revisado_por uuid,
  revisado timestamptz
);
create index if not exists docs_proveedor_prov on public.docs_proveedor (proveedor_id);
alter table public.docs_proveedor enable row level security;
drop policy if exists docs_prov_leer on public.docs_proveedor;
create policy docs_prov_leer on public.docs_proveedor for select to authenticated
  using (coalesce((public.mi_perfil()).rol, 'empleado') in ('admin','gerente','contadora') or proveedor_id = public.mi_proveedor());
drop policy if exists docs_prov_subir on public.docs_proveedor;
create policy docs_prov_subir on public.docs_proveedor for insert to authenticated
  with check (coalesce((public.mi_perfil()).rol, 'empleado') in ('admin','gerente') or proveedor_id = public.mi_proveedor());
drop policy if exists docs_prov_revisar on public.docs_proveedor;
create policy docs_prov_revisar on public.docs_proveedor for update to authenticated
  using (public.es_admin()) with check (public.es_admin());
drop policy if exists docs_prov_borrar on public.docs_proveedor;
create policy docs_prov_borrar on public.docs_proveedor for delete to authenticated
  using (public.es_admin() or (proveedor_id = public.mi_proveedor() and estado <> 'aprobado'));
grant select, insert, update, delete on public.docs_proveedor to authenticated;

-- El que sube no se aprueba solo, y el archivo tiene que ser suyo
create or replace function public.docs_reglas() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'INSERT' then
    if public.dueno_ruta(new.path) is distinct from auth.uid() then raise exception 'El archivo tiene que ser tuyo'; end if;
    new.subido_por := auth.uid(); new.revisado_por := null; new.revisado := null; new.motivo := null;
    new.estado := case when public.es_admin() then new.estado else 'pendiente' end;
    if new.estado <> 'pendiente' then new.revisado_por := auth.uid(); new.revisado := now(); end if;
  else
    new.path := old.path; new.proveedor_id := old.proveedor_id; new.subido_por := old.subido_por;
    if new.estado is distinct from old.estado then new.revisado_por := auth.uid(); new.revisado := now(); end if;
  end if;
  return new;
end $$;
drop trigger if exists docs_reglas on public.docs_proveedor;
create trigger docs_reglas before insert or update on public.docs_proveedor for each row execute function public.docs_reglas();

-- Avisos: al admin cuando el proveedor sube algo; al proveedor cuando se revisa
create or replace function public.docs_avisos() returns trigger
language plpgsql security definer set search_path = public as $$
declare prov text := (select nombre from public.proveedores where id = new.proveedor_id);
        doc text := coalesce(new.nombre, (select nombre from public.docs_requeridos where id = new.doc_id), 'un documento');
begin
  if tg_op = 'INSERT' and new.estado = 'pendiente' then
    insert into public.avisos (usuario_id, texto)
    select id, '📎 ' || prov || ' subió ' || doc || '. Revisalo en Proveedores.' from public.perfiles where activo and rol = 'admin';
  elsif tg_op = 'UPDATE' and new.estado is distinct from old.estado and new.estado in ('aprobado','rechazado') then
    insert into public.avisos (usuario_id, texto)
    select id, case new.estado when 'aprobado' then '✅ Aprobamos: ' || doc || '.' else '❌ No pudimos aprobar ' || doc || ': ' || coalesce(new.motivo, 'sin motivo') || '. Subilo de nuevo, por favor.' end
    from public.perfiles where activo and rol = 'proveedor' and proveedor_id = new.proveedor_id;
  end if;
  return new;
end $$;
drop trigger if exists docs_avisos on public.docs_proveedor;
create trigger docs_avisos after insert or update on public.docs_proveedor for each row execute function public.docs_avisos();

-- 4) Archivos: se suman los documentos de proveedores a las reglas de seguridad.sql
create or replace function public.puede_ver_foto(ruta text) returns boolean
language sql stable security definer set search_path = public as $$
  with d as (select public.dueno_ruta(ruta) as u)
  select
    -- ticket de un gasto: lo subió el dueño del gasto
    exists (select 1 from public.gastos g, d where g.foto_path = ruta and d.u = g.usuario_id
              and public.puede_ver(g.empresa_id, g.usuario_id))
    -- factura de proveedor: la subió quien la cargó, el proveedor de esa factura, o el admin / un gerente de esa empresa
    or exists (select 1 from public.facturas_prov f, d where f.foto_path = ruta
              and (public.puede_ver_empresa(f.empresa_id) or f.proveedor_id = public.mi_proveedor())
              and (d.u = f.cargado_por or exists (select 1 from public.perfiles p where p.id = d.u and p.activo and
                    (p.rol = 'admin' or (p.rol = 'gerente' and f.empresa_id = any(p.empresas_ver)) or (p.rol = 'proveedor' and p.proveedor_id = f.proveedor_id)))))
    -- remito de una OC: lo subió el proveedor de esa OC, o el admin / un gerente de esa empresa
    or exists (select 1 from public.ordenes_compra o, d where o.remito_path = ruta
              and (public.puede_ver_empresa(o.empresa_id) or o.proveedor_id = public.mi_proveedor())
              and exists (select 1 from public.perfiles p where p.id = d.u and p.activo and
                    (p.rol = 'admin' or (p.rol = 'gerente' and o.empresa_id = any(p.empresas_ver)) or (p.rol = 'proveedor' and p.proveedor_id = o.proveedor_id))))
    -- constancias de ARCA: las genera solo el sistema
    or (ruta like 'constancias/%' and coalesce((public.mi_perfil()).rol, 'empleado') in ('admin','gerente','contadora'))
    -- documentos de la empresa proveedora: los subió ese proveedor o un admin/gerente; los ven los revisores y el propio proveedor
    or exists (select 1 from public.docs_proveedor dp, d where dp.path = ruta
              and (coalesce((public.mi_perfil()).rol, 'empleado') in ('admin','gerente','contadora') or dp.proveedor_id = public.mi_proveedor())
              and exists (select 1 from public.perfiles p where p.id = d.u and p.activo and
                    (p.rol in ('admin','gerente') or (p.rol = 'proveedor' and p.proveedor_id = dp.proveedor_id))))
$$;
revoke execute on function public.puede_ver_foto(text) from public, anon;
grant execute on function public.puede_ver_foto(text) to authenticated;

notify pgrst, 'reload schema';
select 'Listo: documentación de proveedores instalada' as resultado;
