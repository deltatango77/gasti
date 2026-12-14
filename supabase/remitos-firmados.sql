-- Gasti · Remitos de entrega con la copia firmada por el cliente (14/12). Requiere stock-auto.sql y cobros.sql.
alter table public.remitos_venta add column if not exists firmado_path text;
alter table public.remitos_venta add column if not exists firmado_por uuid;
alter table public.remitos_venta add column if not exists nro_papel text;   -- número impreso en el talonario, si se hizo en papel

-- La copia firmada la sube quien tiene Ventas en esa empresa; queda registrado quién (no se puede falsear) y la foto tiene que ser suya
create or replace function public.rventa_firmado() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or pg_trigger_depth() > 1 then return new; end if;
  if new.firmado_path is distinct from (case when tg_op = 'UPDATE' then old.firmado_path end) then
    if new.firmado_path is not null and public.dueno_ruta(new.firmado_path) is distinct from auth.uid() then
      raise exception 'La copia firmada tiene que ser una foto que subiste vos.';
    end if;
    new.firmado_por := case when new.firmado_path is null then null else auth.uid() end;
  elsif tg_op = 'UPDATE' then new.firmado_por := old.firmado_por;
  else new.firmado_por := null;
  end if;
  return new;
end $$;
drop trigger if exists rventa_firmado on public.remitos_venta;
create trigger rventa_firmado before insert or update on public.remitos_venta for each row execute function public.rventa_firmado();

-- Fotos y PDFs: lo mismo que cobros.sql, sumando las copias firmadas de remitos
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
    -- Fotos de comprobantes de cobro: las ve quien ve esa empresa, y solo si la subió quien cargó la cobranza
    or exists (select 1 from public.cobranzas c, d where c.foto_path = ruta and d.u = c.creado_por
              and public.puede_ver_empresa(c.empresa_id))
    -- Copias firmadas de remitos de entrega: las ve quien ve esa empresa, y solo si la subió quien figura como firmado_por
    or exists (select 1 from public.remitos_venta r, d where r.firmado_path = ruta and d.u = r.firmado_por
              and public.puede_ver_empresa(r.empresa_id))
$$;

select 'Listo: remitos con copia firmada instalados';
