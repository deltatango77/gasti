-- ====== GASTI: ORDEN DE COMPRA Y ORDEN DE PAGO AUTOMÁTICAS (pegar entero en Supabase > SQL Editor > Run) ======
-- Cada factura de proveedor que entra (escaneada en la Central, subida por el proveedor o compartida)
-- se engancha sola a una orden de compra:
--   * si hay una OC abierta del mismo proveedor, empresa y moneda, por un total parecido (±5 %), la vincula;
--   * si no, crea la OC sola (marcada "generada desde factura") y la vincula.
-- La aprobación sigue igual: la factura queda pendiente hasta que el admin o el gerente generen la orden de pago.
-- Si el proveedor tiene problemas en ARCA (sin excepción del admin), NO se crea la OC: la factura se guarda igual y se avisa.
-- Requiere compras.sql, arca.sql y seguridad.sql. Se puede correr más de una vez.

alter table public.ordenes_compra add column if not exists origen text not null default 'manual' check (origen in ('manual','factura'));

create or replace function public.oc_desde_factura() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_oc bigint; p public.proveedores;
begin
  if new.oc_id is not null or new.estado = 'rechazada' then return new; end if;
  select o.id into v_oc from public.ordenes_compra o
   where o.proveedor_id = new.proveedor_id and o.empresa_id = new.empresa_id and o.moneda = new.moneda
     and o.factura_id is null and o.estado in ('emitida','remito')
     and abs(o.total - new.monto) <= greatest(1, o.total * 0.05)
   order by abs(o.total - new.monto), o.id limit 1;
  if v_oc is null then
    select * into p from public.proveedores where id = new.proveedor_id;
    if p.arca_estado = 'problema' and p.arca_forzado_motivo is null then
      insert into public.avisos (usuario_id, texto)
      select id, '⛔ Entró la factura ' || coalesce(new.numero, '') || ' de ' || p.nombre || ', pero no se generó la orden de compra porque el proveedor tiene problemas en ARCA.'
      from public.perfiles where activo and (rol = 'admin' or (rol = 'gerente' and new.empresa_id = any(empresas_ver)));
      return new;
    end if;
    insert into public.ordenes_compra (empresa_id, proveedor_id, fecha, moneda, total, items, condiciones, origen, creado_por)
    values (new.empresa_id, new.proveedor_id, coalesce(new.fecha, current_date), new.moneda, new.monto,
            jsonb_build_array(jsonb_build_object('d', coalesce(nullif(new.concepto, ''), 'Según factura ' || coalesce(new.numero, '')), 'c', 1, 'p', new.monto)),
            'Generada automáticamente desde la factura ' || coalesce(new.tipo || ' ', '') || coalesce(new.numero, ''), 'factura', new.cargado_por)
    returning id into v_oc;
  end if;
  update public.facturas_prov set oc_id = v_oc where id = new.id;   -- dispara factura_a_oc, que deja la OC en "facturada"
  return new;
end $$;
drop trigger if exists oc_desde_factura on public.facturas_prov;
create trigger oc_desde_factura after insert on public.facturas_prov for each row execute function public.oc_desde_factura();


-- ====== Y LA ORDEN DE PAGO SALE SOLA CON EL REMITO FIRMADO ======
-- Cuando la OC tiene factura y remito firmado (en cualquier orden), Gasti genera la orden de pago por el saldo
-- de la factura, PENDIENTE DE APROBACIÓN: no se puede registrar el pago hasta que el admin o el gerente la aprueben.
-- No se genera (y se avisa) si el total de la factura no cierra con la OC (±5 %) o si el proveedor tiene problemas en ARCA.
alter table public.ordenes_compra add column if not exists op_aprobada boolean not null default false;
alter table public.ordenes_compra add column if not exists op_aprobada_por uuid;
alter table public.ordenes_compra add column if not exists op_auto boolean not null default false;
update public.ordenes_compra set op_aprobada = true where op_numero is not null and op_aprobada_por is null and not op_auto and op_aprobada = false;

create or replace function public.oc_op_auto(r public.ordenes_compra) returns public.ordenes_compra
language plpgsql security definer set search_path = public as $$
declare f public.facturas_prov; p public.proveedores; y text := to_char(now() at time zone 'America/Argentina/Buenos_Aires', 'YYYY'); motivo text;
begin
  if r.op_numero is not null or r.factura_id is null or r.remito_path is null or r.estado not in ('remito','facturada') then return r; end if;
  select * into f from public.facturas_prov where id = r.factura_id;
  select * into p from public.proveedores where id = r.proveedor_id;
  if p.arca_estado = 'problema' and p.arca_forzado_motivo is null then motivo := 'el proveedor tiene problemas en ARCA';
  elsif f.estado = 'rechazada' then motivo := 'la factura está rechazada';
  elsif f.moneda <> r.moneda or abs(f.monto - r.total) > greatest(1, r.total * 0.05) then motivo := 'el total de la factura (' || f.moneda || ' ' || f.monto || ') no cierra con la orden (' || r.moneda || ' ' || r.total || ')';
  end if;
  if motivo is not null then
    insert into public.avisos (usuario_id, texto)
    select id, '⚠️ ' || r.numero || ': llegó el remito firmado pero no se generó la orden de pago porque ' || motivo || '. Revisalo.'
    from public.perfiles where activo and (rol = 'admin' or (rol = 'gerente' and r.empresa_id = any(empresas_ver)));
    return r;
  end if;
  r.op_numero := 'OP-' || y || '-' || lpad((coalesce((select max(substr(op_numero, 9)::int) from public.ordenes_compra where op_numero like 'OP-' || y || '-%'), 0) + 1)::text, 4, '0');
  r.op_fecha := current_date; r.op_monto := greatest(0, f.monto - coalesce(f.pagado, 0)); r.op_medio := 'Transferencia';
  r.op_nota := 'Generada automáticamente con el remito firmado. Pendiente de aprobación.';
  r.op_auto := true; r.op_aprobada := false; r.op_aprobada_por := null; r.estado := 'op';
  return r;
end $$;

-- Reglas de la OC (reemplaza la de compras.sql): numeración, el proveedor solo sube el remito, OP automática y aprobación
create or replace function public.oc_reglas() returns trigger
language plpgsql security definer set search_path = public as $$
declare r public.ordenes_compra; y text := to_char(now() at time zone 'America/Argentina/Buenos_Aires', 'YYYY');
        sistema boolean := coalesce(current_setting('gasti.sistema', true), '') = '1';
begin
  if tg_op = 'INSERT' then
    new.numero := 'OC-' || y || '-' || lpad((coalesce((select max(substr(numero, 9)::int) from public.ordenes_compra where numero like 'OC-' || y || '-%'), 0) + 1)::text, 4, '0');
    new.estado := 'emitida'; new.op_numero := null; new.op_aprobada := false; new.op_aprobada_por := null; new.op_auto := false;
    return new;
  end if;
  -- El proveedor solo puede subir el remito
  if auth.uid() is not null and not sistema and not public.puede_pagar(old.empresa_id) then
    if old.estado not in ('emitida','remito','facturada') or old.op_numero is not null then raise exception 'Esta orden ya no admite cambios'; end if;
    r := old;
    r.remito_path := new.remito_path; r.remito_nro := new.remito_nro; r.remito_fecha := coalesce(new.remito_fecha, current_date);
    if r.remito_path is not null and r.estado = 'emitida' then r.estado := 'remito'; end if;
    return public.oc_op_auto(r);
  end if;
  -- Orden de pago hecha a mano por quien paga: queda aprobada
  if new.op_fecha is not null and old.op_numero is null then
    new.op_numero := 'OP-' || y || '-' || lpad((coalesce((select max(substr(op_numero, 9)::int) from public.ordenes_compra where op_numero like 'OP-' || y || '-%'), 0) + 1)::text, 4, '0');
    if new.estado <> 'pagada' then new.estado := 'op'; end if;
    new.op_aprobada := true; new.op_aprobada_por := auth.uid(); new.op_auto := false;
    return new;
  end if;
  if new.remito_path is not null and old.remito_path is null and new.estado = 'emitida' then new.estado := 'remito'; end if;
  -- Aprobar una OP automática (solo quien paga; el proveedor no llega hasta acá)
  if new.op_aprobada and not old.op_aprobada then
    if auth.uid() is not null and not public.puede_pagar(new.empresa_id) then raise exception 'No podés aprobar órdenes de pago de esta empresa'; end if;
    new.op_aprobada_por := auth.uid();
  elsif not new.op_aprobada and old.op_aprobada and not sistema then
    new.op_aprobada := true; new.op_aprobada_por := old.op_aprobada_por;   -- una OP aprobada no se desaprueba
  end if;
  if new.op_numero is distinct from old.op_numero and not sistema then new.op_numero := old.op_numero; end if;
  return public.oc_op_auto(new);
end $$;

-- Al aprobar la OP, la factura queda aprobada
create or replace function public.oc_aprobar_factura() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.op_aprobada and not old.op_aprobada and new.factura_id is not null then
    update public.facturas_prov set estado = 'aprobada', aprobado_por = coalesce(new.op_aprobada_por, aprobado_por) where id = new.factura_id and estado = 'pendiente';
    insert into public.avisos (usuario_id, texto)
    select id, new.numero || ': se aprobó la orden de pago ' || new.op_numero || '.' from public.perfiles where activo and rol = 'proveedor' and proveedor_id = new.proveedor_id;
  end if;
  return new;
end $$;
drop trigger if exists oc_aprobar_factura on public.ordenes_compra;
create trigger oc_aprobar_factura after update on public.ordenes_compra for each row execute function public.oc_aprobar_factura();

-- No se paga una OP que no está aprobada
create or replace function public.pago_requiere_op() returns trigger
language plpgsql security definer set search_path = public as $$
declare o public.ordenes_compra;
begin
  select * into o from public.ordenes_compra where factura_id = new.factura_id and op_numero is not null and not op_aprobada limit 1;
  if o.id is not null then raise exception 'La orden de pago % está pendiente de aprobación. Aprobala antes de registrar el pago.', o.op_numero; end if;
  return new;
end $$;
drop trigger if exists pago_requiere_op on public.pagos_prov;
create trigger pago_requiere_op before insert on public.pagos_prov for each row execute function public.pago_requiere_op();

-- Avisos: una OC generada desde factura no le pide remito al proveedor; avisa a quien aprueba
create or replace function public.oc_avisos() returns trigger
language plpgsql security definer set search_path = public as $$
declare emp text := (select nombre from public.empresas where id = new.empresa_id);
begin
  if tg_op = 'INSERT' then
    if new.origen = 'factura' then
      insert into public.avisos (usuario_id, texto)
      select id, '🧾 Se generó la orden de compra ' || new.numero || ' de ' || emp || ' desde una factura de ' || coalesce((select nombre from public.proveedores where id = new.proveedor_id), 'un proveedor') || '. Revisala y generá la orden de pago.'
      from public.perfiles where activo and (rol = 'admin' or (rol = 'gerente' and new.empresa_id = any(empresas_ver)));
    else
      insert into public.avisos (usuario_id, texto)
      select id, 'Nueva orden de compra ' || new.numero || ' de ' || emp || '. Mirala en el Área Proveedores y subí el remito cuando entregues.'
      from public.perfiles where activo and rol = 'proveedor' and proveedor_id = new.proveedor_id;
    end if;
  elsif new.estado is distinct from old.estado then
    if new.estado in ('remito','facturada') and not (new.origen = 'factura' and old.estado = 'emitida' and new.estado = 'facturada') then
      insert into public.avisos (usuario_id, texto)
      select p.id, new.numero || ': el proveedor ' || case new.estado when 'remito' then 'subió el remito.' else 'subió la factura. Ya podés generar la orden de pago.' end
      from public.perfiles p where p.activo and (p.rol = 'admin' or (p.rol = 'gerente' and new.empresa_id = any(p.empresas_ver)));
    elsif new.estado = 'op' and not new.op_aprobada then
      insert into public.avisos (usuario_id, texto)
      select id, '🧾 ' || new.numero || ': con el remito firmado se generó la orden de pago ' || new.op_numero || '. Está pendiente de tu aprobación.'
      from public.perfiles where activo and (rol = 'admin' or (rol = 'gerente' and new.empresa_id = any(empresas_ver)));
    elsif new.estado in ('op','pagada') then
      insert into public.avisos (usuario_id, texto)
      select id, new.numero || ': ' || case new.estado when 'op' then 'se emitió la orden de pago ' || new.op_numero || '.' else 'pagada.' end
      from public.perfiles where activo and rol = 'proveedor' and proveedor_id = new.proveedor_id;
    end if;
  end if;
  return new;
end $$;

notify pgrst, 'reload schema';
select 'Listo: OC y orden de pago automáticas instaladas' as resultado;
