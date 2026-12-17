-- Gasti · seguridad-4.sql (revisión del 16/12). Requiere conexiones.sql y dos-caminos.sql. Se puede correr más de una vez.
-- 1) Constancia del proveedor: la sube el proveedor, queda pendiente y recién cuando la empresa (admin, gerente o compras) la aprueba
--    y fija el vencimiento, el proveedor puede subir facturas. No puede fabricarse una "Constancia de inscripción ARCA" (la de la empresa).
-- 2) Mitad del IVA: la misma factura no se cobra dos veces (ni el mismo empleado ni otro); hacen falta CUIT y número.
-- 3) Contabilidad: los asientos de anulación (y los originales ya anulados) no se borran a mano.
-- 4) Tope de uso de la IA (leer-ticket) por persona; quien está dado de baja no la usa más.

-- 1) CONSTANCIA
create or replace function public.constancia_reglas() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if public.mi_proveedor() is not null and lower(coalesce(new.nombre, '')) like '%constancia%arca%' then
    raise exception 'La constancia de ARCA la carga la empresa. Subí la tuya como "Constancia de inscripción del proveedor".';
  end if;
  if new.nombre is distinct from 'Constancia de inscripción del proveedor' then return new; end if;
  if tg_op = 'UPDATE' then
    -- quien la revisa fija el vencimiento (como mucho un año); el proveedor no lo toca
    if public.mi_proveedor() is not null then new.vence := old.vence; return new; end if;
    if new.estado = 'aprobado' then
      new.vence := coalesce(new.vence, old.vence, current_date + 30);
      if new.vence < current_date then raise exception 'Esa constancia ya está vencida: pedile una nueva al proveedor.'; end if;
      if new.vence > current_date + 365 then new.vence := current_date + 365; end if;
    end if;
    return new;
  end if;
  if new.vence is not null and new.vence < current_date then raise exception 'Esa constancia ya está vencida. Descargá una nueva de ARCA.'; end if;
  new.vence := least(coalesce(new.vence, current_date + 30), current_date + 90);
  return new;
end $$;
revoke execute on function public.constancia_reglas() from public, anon, authenticated;

-- Vale la del proveedor solo si la empresa la aprobó (la que baja la empresa vale si no está rechazada)
create or replace function public.constancia_vigente(p bigint) returns date
language sql stable security definer set search_path = public as $$
  select max(coalesce(vence, creado::date + 30)) from public.docs_proveedor
  where proveedor_id = p and coalesce(vence, creado::date + 30) >= current_date
    and ((nombre = 'Constancia de inscripción del proveedor' and estado = 'aprobado')
      or (nombre = 'Constancia de inscripción ARCA' and estado <> 'rechazado'))
    and (p = public.mi_proveedor() or public.es_revisor() or public.tiene_rol(array['compras']))
$$;
revoke execute on function public.constancia_vigente(bigint) from public, anon;
grant execute on function public.constancia_vigente(bigint) to authenticated;

-- Gerente y compras también revisan (aprueban o rechazan) la constancia del proveedor
drop policy if exists docs_prov_revisar_constancia on public.docs_proveedor;
create policy docs_prov_revisar_constancia on public.docs_proveedor for update to authenticated
  using (nombre = 'Constancia de inscripción del proveedor' and public.tiene_rol(array['admin','gerente','compras']))
  with check (nombre = 'Constancia de inscripción del proveedor' and public.tiene_rol(array['admin','gerente','compras']));

-- Aviso a gerentes y compras cuando un proveedor sube su constancia (al admin ya le llega)
create or replace function public.constancia_aviso() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.nombre = 'Constancia de inscripción del proveedor' and new.estado = 'pendiente' then
    insert into public.avisos (usuario_id, texto)
    select id, '📄 ' || coalesce((select nombre from public.proveedores where id = new.proveedor_id), 'Un proveedor') ||
      ' subió su constancia de ARCA. Revisala y aprobala en Proveedores para que pueda facturar.'
    from public.perfiles where activo and rol in ('gerente','compras');
  end if;
  return null;
end $$;
revoke execute on function public.constancia_aviso() from public, anon, authenticated;
drop trigger if exists constancia_aviso on public.docs_proveedor;
create trigger constancia_aviso after insert on public.docs_proveedor for each row execute function public.constancia_aviso();

-- 2) MITAD DEL IVA: una vez por factura
create or replace function public.nro_factura_clave(nro text) returns text
language sql immutable set search_path = public as $$
  with p as (select array(select x from regexp_split_to_table(coalesce(nro, ''), '[^0-9]+') x where x <> '') a)
  select case
    when cardinality(a) = 0 then null
    when cardinality(a) = 1 and length(a[1]) > 8 then coalesce(nullif(ltrim(left(a[1], length(a[1]) - 8), '0'), ''), '0') || '-' || coalesce(nullif(ltrim(right(a[1], 8), '0'), ''), '0')
    when cardinality(a) = 1 then '0-' || coalesce(nullif(ltrim(a[1], '0'), ''), '0')
    else coalesce(nullif(ltrim(a[cardinality(a) - 1], '0'), ''), '0') || '-' || coalesce(nullif(ltrim(a[cardinality(a)], '0'), ''), '0') end
  from p
$$;

create or replace function public.gasto_beneficio() returns trigger
language plpgsql security definer set search_path = public as $$
declare cu text; nk text;
begin
  if new.medio_pago = 'beneficio_iva' then
    if coalesce(new.categoria, '') not in ('Combustible', 'Supermercado') then raise exception 'La mitad del IVA se devuelve solo en supermercado y combustible'; end if;
    if coalesce(new.tipo_comprobante, '') !~* 'factura a$' then raise exception 'Para devolver la mitad del IVA tiene que ser factura A a nombre de la empresa'; end if;
    if new.empresa_id is null then raise exception 'Elegí la empresa a la que está hecha la factura'; end if;
    if coalesce(new.iva, 0) <= 0 then raise exception 'Falta el IVA de la factura'; end if;
    if new.iva > round(new.monto * 27 / 127, 2) + 1 then raise exception 'El IVA no puede ser mayor al 27%% del total'; end if;
    if new.moneda <> 'ARS' and new.cotizacion is null then raise exception 'Falta la cotización'; end if;
    cu := regexp_replace(coalesce(new.cuit, ''), '[^0-9]', '', 'g'); nk := public.nro_factura_clave(new.nro_comprobante);
    -- (lo ya cargado antes de esta regla se puede aprobar o editar sin tocar CUIT ni número)
    if tg_op = 'UPDATE' and (new.cuit, new.nro_comprobante, new.medio_pago) is not distinct from (old.cuit, old.nro_comprobante, old.medio_pago)
       and not (old.estado = 'rechazado' and new.estado <> 'rechazado') then
      new.beneficio := round(new.iva * case when new.moneda = 'ARS' then 1 else new.cotizacion end / 2, 2);
      return new;
    end if;
    if length(cu) <> 11 or nk is null then raise exception 'Para devolver la mitad del IVA hacen falta el CUIT del comercio y el número de la factura'; end if;
    perform pg_advisory_xact_lock(hashtext('beneficio:' || cu || ':' || nk));
    if new.estado <> 'rechazado' and exists (select 1 from public.gastos g
        where g.medio_pago = 'beneficio_iva' and g.estado <> 'rechazado' and g.id is distinct from new.id
          and regexp_replace(coalesce(g.cuit, ''), '[^0-9]', '', 'g') = cu and public.nro_factura_clave(g.nro_comprobante) = nk) then
      raise exception 'Esa factura (% de %) ya se cargó para devolver la mitad del IVA.', new.nro_comprobante, new.cuit;
    end if;
    new.beneficio := round(new.iva * case when new.moneda = 'ARS' then 1 else new.cotizacion end / 2, 2);
  else
    new.beneficio := null;
  end if;
  return new;
end $$;
revoke execute on function public.gasto_beneficio() from public, anon, authenticated;

-- 3) ANULACIONES EN LA CONTABILIDAD
create or replace function public.asiento_no_borrar_anulacion() returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  if current_user not in ('authenticated', 'anon') then return old; end if;
  if old.origen = 'anulacion' then raise exception 'Un asiento de anulación no se borra: reabrí el comprobante.'; end if;
  if old.origen <> 'manual' and exists (select 1 from public.asientos where origen = 'anulacion' and origen_id = old.origen || ':' || old.origen_id) then
    raise exception 'Ese asiento ya tiene su anulación: no se borra.';
  end if;
  return old;
end $$;
drop trigger if exists asiento_no_borrar_anulacion on public.asientos;
create trigger asiento_no_borrar_anulacion before delete on public.asientos for each row execute function public.asiento_no_borrar_anulacion();

-- 4) TOPE DE IA
create table if not exists public.uso_ia (id bigint generated always as identity primary key, usuario uuid not null, modo text, creado timestamptz not null default now());
create index if not exists uso_ia_usuario on public.uso_ia (usuario, creado desc);
alter table public.uso_ia enable row level security;
revoke all on public.uso_ia from anon, authenticated;
create or replace function public.usar_ia(p_modo text) returns void
language plpgsql security definer set search_path = public as $$
declare yo public.perfiles; h int; d int; mh int; md int;
begin
  select * into yo from public.perfiles where id = auth.uid() and activo;
  if yo.id is null then raise exception 'Tope de uso: tu usuario no está activo en Gasti.'; end if;
  if yo.rol = 'admin' then mh := 1500; md := 6000;
  elsif yo.rol = 'proveedor' then mh := 30; md := 100;
  else mh := 150; md := 600; end if;
  perform pg_advisory_xact_lock(hashtext('uso_ia:' || yo.id::text));
  select count(*) filter (where creado > now() - interval '1 hour'), count(*) into h, d
    from public.uso_ia where usuario = yo.id and creado > now() - interval '1 day';
  if h >= mh or d >= md then
    raise exception 'Llegaste al tope de lecturas con IA (% por hora y % por día). Probá más tarde.', mh, md;
  end if;
  insert into public.uso_ia (usuario, modo) values (yo.id, left(coalesce(p_modo, 'ticket'), 20));
  delete from public.uso_ia where usuario = yo.id and creado < now() - interval '40 days';
end $$;
revoke execute on function public.usar_ia(text) from public, anon;
grant execute on function public.usar_ia(text) to authenticated;

select 'Listo: seguridad 4 instalada' as resultado;
