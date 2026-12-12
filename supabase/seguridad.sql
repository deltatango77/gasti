-- ====== GASTI: ARREGLOS DE SEGURIDAD (revisión del 12/12/2026) ======
-- Pegar ENTERO en Supabase > SQL Editor > New query > Run. Se puede correr más de una vez.
-- No borra ni cambia datos: solo ajusta reglas de acceso.
--
-- 1) Fotos y PDF: nadie puede ver un archivo ajeno "apuntando" su gasto, factura o remito a la ruta de ese archivo.
-- 2) Pagos: un pago queda siempre en la empresa de su factura (un gerente no puede marcar pagada una factura de otra empresa).
-- 3) Órdenes de compra: una factura solo se engancha a una OC de su misma empresa y proveedor.
-- 4) CBU, alias y CUIT de un proveedor: solo los cambia el administrador, y cada cambio avisa a los administradores.

-- 1) Fotos ---------------------------------------------------------------------------
-- Dueño de un archivo = la primera carpeta de su ruta (la app siempre sube a "<id del usuario>/...").
create or replace function public.dueno_ruta(ruta text) returns uuid
language plpgsql immutable set search_path = public as $$
begin
  return split_part(ruta, '/', 1)::uuid;
exception when others then
  return null;
end $$;

-- Un archivo se puede ver por estar en un gasto/factura/remito solo si lo subió quien corresponde a ese registro.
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
$$;
revoke execute on function public.puede_ver_foto(text) from public, anon;
grant execute on function public.puede_ver_foto(text) to authenticated;

-- 2) Pagos: la empresa del pago es siempre la de su factura -------------------------------
create or replace function public.pago_empresa() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  select empresa_id into new.empresa_id from public.facturas_prov where id = new.factura_id;
  if new.empresa_id is null then raise exception 'Factura inexistente'; end if;
  return new;
end $$;
drop trigger if exists pago_empresa on public.pagos_prov;
create trigger pago_empresa before insert or update on public.pagos_prov
  for each row execute function public.pago_empresa();

-- 3) Factura → OC: misma empresa y mismo proveedor ---------------------------------------
create or replace function public.factura_a_oc() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('gasti.sistema', '1', true);
  if new.oc_id is not null and (tg_op = 'INSERT' or new.oc_id is distinct from old.oc_id) then
    if not exists (select 1 from public.ordenes_compra where id = new.oc_id and proveedor_id = new.proveedor_id and empresa_id = new.empresa_id) then
      raise exception 'Esa orden de compra no es de este proveedor y esta empresa';
    end if;
    update public.ordenes_compra set factura_id = new.id,
      estado = case when estado in ('emitida','remito') then 'facturada' else estado end
    where id = new.oc_id and proveedor_id = new.proveedor_id and empresa_id = new.empresa_id;
  end if;
  if tg_op = 'UPDATE' and new.estado = 'pagada' and old.estado <> 'pagada' then
    update public.ordenes_compra set estado = 'pagada' where factura_id = new.id;
  end if;
  perform set_config('gasti.sistema', '', true);
  return new;
end $$;

-- 4) Datos de pago del proveedor: solo el admin, con aviso -------------------------------
create or replace function public.proteger_datos_pago() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;   -- procesos del sistema
  if (new.cbu, new.alias, new.cuit) is distinct from (old.cbu, old.alias, old.cuit) then
    if not public.es_admin() then
      raise exception 'Solo el administrador puede cambiar CBU, alias o CUIT de un proveedor';
    end if;
    insert into public.avisos (usuario_id, texto)
    select p.id, '🔒 Se cambiaron los datos de pago del proveedor ' || new.nombre || ' (CBU/alias/CUIT). Lo hizo ' ||
      coalesce((select nombre from public.perfiles where id = auth.uid()), 'un administrador') || '. Si no fuiste vos, revisalo.'
    from public.perfiles p where p.activo and p.rol = 'admin';
  end if;
  return new;
end $$;
drop trigger if exists proteger_datos_pago on public.proveedores;
create trigger proteger_datos_pago before update on public.proveedores
  for each row execute function public.proteger_datos_pago();

notify pgrst, 'reload schema';
select 'Listo: arreglos de seguridad instalados' as resultado;
