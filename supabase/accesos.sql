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
select 'Listo: accesos instalados' as resultado;
