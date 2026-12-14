-- Gasti · Comprobantes (14/12): un solo botón para subir, listado por tipo y "Eliminar" que deshace todo.
-- Requiere remitos-firmados.sql (y todo lo anterior).

-- 1) La factura de venta guarda la foto o PDF de donde salió (la sube quien la carga)
alter table public.facturas_venta add column if not exists foto_path text;
alter table public.facturas_venta add column if not exists foto_por uuid;

create or replace function public.fventa_foto() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or pg_trigger_depth() > 1 then return new; end if;
  if tg_op = 'UPDATE' and old.foto_path is not null and new.foto_path is distinct from old.foto_path then
    new.foto_path := old.foto_path; new.foto_por := old.foto_por; return new;   -- la foto original no se cambia
  end if;
  if new.foto_path is distinct from (case when tg_op = 'UPDATE' then old.foto_path end) then
    if new.foto_path is not null and public.dueno_ruta(new.foto_path) is distinct from auth.uid() then
      raise exception 'La foto de la factura tiene que ser una que subiste vos.';
    end if;
    new.foto_por := case when new.foto_path is null then null else auth.uid() end;
  elsif tg_op = 'UPDATE' then new.foto_por := old.foto_por;
  else new.foto_por := null;
  end if;
  return new;
end $$;
drop trigger if exists fventa_foto on public.facturas_venta;
create trigger fventa_foto before insert or update on public.facturas_venta for each row execute function public.fventa_foto();

-- Fotos y PDFs: lo mismo que remitos-firmados.sql, sumando las fotos de facturas de venta
create or replace function public.puede_ver_foto(ruta text) returns boolean
language sql stable security definer set search_path = public as $$
  with d as (select public.dueno_ruta(ruta) as u)
  select
    exists (select 1 from public.gastos g, d where g.foto_path = ruta and d.u = g.usuario_id
              and public.puede_ver(g.empresa_id, g.usuario_id))
    or exists (select 1 from public.facturas_prov f, d where f.foto_path = ruta
              and (public.puede_ver_empresa(f.empresa_id) or f.proveedor_id = public.mi_proveedor())
              and (d.u = f.cargado_por or exists (select 1 from public.perfiles p where p.id = d.u and p.activo and
                    (p.rol = 'admin' or (p.rol = 'gerente' and f.empresa_id = any(p.empresas_ver))
                     or (p.rol = 'compras' and (f.empresa_id = p.empresa_id or f.empresa_id = any(p.empresas_ver)))
                     or (p.rol = 'proveedor' and p.proveedor_id = f.proveedor_id)))))
    or exists (select 1 from public.ordenes_compra o, d where o.remito_path = ruta
              and (public.puede_ver_empresa(o.empresa_id) or o.proveedor_id = public.mi_proveedor())
              and exists (select 1 from public.perfiles p where p.id = d.u and p.activo and
                    (p.rol = 'admin' or (p.rol = 'gerente' and o.empresa_id = any(p.empresas_ver))
                     or (p.rol = 'compras' and (o.empresa_id = p.empresa_id or o.empresa_id = any(p.empresas_ver)))
                     or (p.rol = 'proveedor' and p.proveedor_id = o.proveedor_id))))
    or (ruta like 'constancias/%' and coalesce((public.mi_perfil()).rol, 'empleado') in ('admin','gerente','contadora','compras'))
    or exists (select 1 from public.docs_proveedor dp, d where dp.path = ruta
              and (coalesce((public.mi_perfil()).rol, 'empleado') in ('admin','gerente','contadora','compras') or dp.proveedor_id = public.mi_proveedor())
              and exists (select 1 from public.perfiles p where p.id = d.u and p.activo and
                    (p.rol in ('admin','gerente','compras') or (p.rol = 'proveedor' and p.proveedor_id = dp.proveedor_id))))
    or exists (select 1 from public.cobranzas c, d where c.foto_path = ruta and d.u = c.creado_por
              and public.puede_ver_empresa(c.empresa_id))
    or exists (select 1 from public.remitos_venta r, d where r.firmado_path = ruta and d.u = r.firmado_por
              and public.puede_ver_empresa(r.empresa_id))
    -- Fotos de facturas de venta: las ve quien ve esa empresa, y solo si la subió quien figura como foto_por
    or exists (select 1 from public.facturas_venta v, d where v.foto_path = ruta and d.u = v.foto_por
              and public.puede_ver_empresa(v.empresa_id))
$$;

-- 2) Sacar el remito de una OC (remito de ENTRADA cargado por error): se borra la entrada de stock y la OC vuelve a "emitida".
--    Solo quien tiene Compras en esa empresa; no si la OC ya tiene orden de pago; no si el stock quedaría negativo.
create or replace function public.quitar_remito_oc(p_oc bigint) returns void
language plpgsql security definer set search_path = public as $$
declare o public.ordenes_compra;
begin
  select * into o from public.ordenes_compra where id = p_oc for update;
  if o.id is null then raise exception 'No existe esa orden de compra.'; end if;
  if not public.puede_area(o.empresa_id, 'compras') then raise exception 'No tenés Compras en esa empresa.'; end if;
  if o.remito_path is null then raise exception 'Esa orden no tiene remito.'; end if;
  if o.op_numero is not null or o.estado in ('op','pagada') then raise exception 'La orden ya tiene orden de pago: no se puede sacar el remito.'; end if;
  delete from public.mov_stock where oc_id = o.id;   -- si deja stock negativo, mstock_reglas lo frena
  update public.ordenes_compra set remito_path = null, remito_nro = null, remito_fecha = null,
    estado = case when estado = 'remito' then 'emitida' else estado end where id = o.id;
end $$;
revoke all on function public.quitar_remito_oc(bigint) from public;
grant execute on function public.quitar_remito_oc(bigint) to authenticated;

select 'Listo: comprobantes (foto de ventas y quitar remito de OC) instalados';
