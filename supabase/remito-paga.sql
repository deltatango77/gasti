-- Gasti · La factura crea la orden de compra; la ENTREGA (remito de entrada) dispara la orden de pago (15/12).
-- Requiere oc-automatica.sql, roles.sql, stock-auto.sql y comprobantes.sql. Se puede correr más de una vez.

-- Resultado del control factura / OC / remito (lo escribe Gasti al leer los papeles)
alter table public.ordenes_compra add column if not exists control text;

-- 1) La factura engancha su OC: una abierta parecida (±5 %) o la que se creó sola con el remito (todavía sin precio ni factura).
--    Así la mercadería que ya entró con el remito no se duplica y la orden de pago sale sola.
create or replace function public.oc_desde_factura() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_oc bigint; v_total numeric; p public.proveedores;
begin
  if new.oc_id is not null or new.estado = 'rechazada' then return new; end if;
  select o.id, o.total into v_oc, v_total from public.ordenes_compra o
   where o.proveedor_id = new.proveedor_id and o.empresa_id = new.empresa_id and o.moneda = new.moneda
     and o.factura_id is null and o.estado in ('emitida','remito')
     and (abs(o.total - new.monto) <= greatest(1, o.total * 0.05) or (o.remito_path is not null and coalesce(o.total, 0) = 0))
   order by (o.remito_path is not null) desc, abs(o.total - new.monto), o.id limit 1;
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
  elsif coalesce(v_total, 0) = 0 then
    -- La OC salió del remito sin precios: toma el total de la factura
    perform set_config('gasti.sistema', '1', true);
    update public.ordenes_compra set total = new.monto where id = v_oc;
    perform set_config('gasti.sistema', '', true);
  end if;
  update public.facturas_prov set oc_id = v_oc where id = new.id;   -- dispara factura_a_oc: OC facturada y, si ya hay remito, orden de pago
  return new;
end $$;
drop trigger if exists oc_desde_factura on public.facturas_prov;
create trigger oc_desde_factura after insert on public.facturas_prov for each row execute function public.oc_desde_factura();

-- 2) El pago lo habilita la ENTREGA: una factura de mercadería (con detalle de productos) no se paga hasta que llega el remito
--    (que genera la orden de pago). Si hay que pagar antes, quien aprueba hace la orden de pago a mano.
create or replace function public.pago_requiere_op() returns trigger
language plpgsql security definer set search_path = public as $$
declare o public.ordenes_compra;
begin
  select * into o from public.ordenes_compra where factura_id = new.factura_id order by id limit 1;
  if o.id is null then return new; end if;
  if o.op_numero is not null and not o.op_aprobada then
    raise exception 'La orden de pago % está pendiente de aprobación. Aprobala antes de registrar el pago.', o.op_numero;
  end if;
  if o.op_numero is null and o.remito_path is null and exists (select 1 from public.factura_items i where i.factura_prov_id = new.factura_id) then
    raise exception 'Todavía no llegó la mercadería de esa factura (falta el remito de entrega en %). El pago se habilita cuando llega el remito; si hay que pagar antes, hacé la orden de pago a mano.', o.numero;
  end if;
  return new;
end $$;
drop trigger if exists pago_requiere_op on public.pagos_prov;
create trigger pago_requiere_op before insert or update of factura_id on public.pagos_prov
  for each row execute function public.pago_requiere_op();

-- 3) Lo ya cargado: OC creadas solas por un remito + OC creada por la factura del mismo proveedor → se juntan en una
--    (el remito pasa a la OC de la factura, la mercadería no queda duplicada y sale la orden de pago).
do $$
declare a public.ordenes_compra; b public.ordenes_compra; con_factura boolean;
begin
  perform set_config('gasti.sistema', '1', true);
  for a in select * from public.ordenes_compra where factura_id is null and remito_path is not null and op_numero is null
             and estado = 'remito' and coalesce(condiciones, '') like 'Creada sola desde el remito%' loop
    select * into b from public.ordenes_compra o where o.proveedor_id = a.proveedor_id and o.empresa_id = a.empresa_id
       and o.factura_id is not null and o.remito_path is null and o.op_numero is null and o.estado = 'facturada'
       and o.fecha between coalesce(a.remito_fecha, a.fecha) - 45 and coalesce(a.remito_fecha, a.fecha) + 45
       and exists (select 1 from jsonb_array_elements(coalesce(a.items, '[]'::jsonb)) ai, regexp_split_to_table(lower(ai->>'d'), '[^a-záéíóúñ0-9]+') w
                   where length(w) > 3 and (lower(o.items::text) like '%' || w || '%'
                     or exists (select 1 from public.factura_items fi where fi.factura_prov_id = o.factura_id and lower(fi.descripcion) like '%' || w || '%')
                     or exists (select 1 from public.facturas_prov fp where fp.id = o.factura_id and lower(coalesce(fp.concepto, '')) like '%' || w || '%')))
     order by abs(o.fecha - coalesce(a.remito_fecha, a.fecha)), o.id limit 1;
    if b.id is null then continue; end if;
    begin
      con_factura := exists (select 1 from public.mov_stock m where m.factura_prov_id = b.factura_id);
      if con_factura then delete from public.mov_stock where oc_id = a.id;            -- ya entró con el detalle de la factura
      else update public.mov_stock set oc_id = b.id where oc_id = a.id; end if;          -- queda la entrada del remito
      update public.ordenes_compra set remito_path = null, remito_nro = null, remito_fecha = null, estado = 'anulada',
        condiciones = coalesce(condiciones, '') || ' · Unida a ' || b.numero || ' (misma compra)' where id = a.id;
      update public.ordenes_compra set remito_path = a.remito_path, remito_nro = a.remito_nro, remito_fecha = a.remito_fecha where id = b.id;
    exception when others then raise notice 'No se pudo unir % con %: %', a.numero, b.numero, sqlerrm;
    end;
  end loop;
  perform set_config('gasti.sistema', '', true);
end $$;

select 'Listo: la entrega dispara la orden de pago' as resultado;
