-- Gasti · Cobranzas con comprobante: cheque, e-cheq, transferencia o efectivo (14/12). Requiere ventas.sql, tesoreria.sql y roles.sql.
-- Guarda en cada cobranza los datos del cheque, e-cheq o transferencia y su foto. Un comprobante que paga varias facturas comparte el mismo "lote".
alter table public.cobranzas add column if not exists foto_path text;
alter table public.cobranzas add column if not exists pago_banco text;
alter table public.cobranzas add column if not exists pago_numero text;
alter table public.cobranzas add column if not exists pago_fecha_cobro date;
alter table public.cobranzas add column if not exists pago_emisor text;
alter table public.cobranzas add column if not exists pago_cuit text;
alter table public.cobranzas add column if not exists pago_lote uuid;
create index if not exists cobranzas_pago_lote on public.cobranzas (pago_lote);

-- Quien carga es siempre el usuario de la sesión, y la foto tiene que ser suya (no se puede "colgar" la foto de otro)
create or replace function public.cobranza_comprobante_reglas() returns trigger
language plpgsql security definer set search_path = public as $$
declare sistema boolean := auth.uid() is null or pg_trigger_depth() > 1;
begin
  if sistema then return new; end if;
  if tg_op = 'INSERT' then new.creado_por := auth.uid();
  else new.creado_por := old.creado_por; end if;
  if new.foto_path is not null and new.foto_path is distinct from (case when tg_op = 'UPDATE' then old.foto_path end)
     and public.dueno_ruta(new.foto_path) is distinct from auth.uid() then
    raise exception 'La foto del comprobante tiene que ser una que subiste vos.';
  end if;
  if tg_op = 'UPDATE' and new.foto_path is not null and new.foto_path is distinct from old.foto_path and old.foto_path is not null then
    raise exception 'La foto del comprobante no se cambia: borrá la cobranza y cargala de nuevo.';
  end if;
  return new;
end $$;
drop trigger if exists cobranza_comprobante_reglas on public.cobranzas;
create trigger cobranza_comprobante_reglas before insert or update on public.cobranzas for each row execute function public.cobranza_comprobante_reglas();

-- Fotos y PDFs: lo mismo que roles.sql, sumando los comprobantes de cobro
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
$$;

select 'Listo: cobranzas con comprobante instaladas';
