-- Gasti · Ventas: la ENTREGA (remito de salida) deja la venta a cobrar con el precio de lista (15/12).
-- Cuando llega la factura, la reemplaza: pasan los cobros, el remito queda vinculado y Gasti controla que coincidan.
-- Requiere stock-auto.sql, roles.sql y comprobantes.sql. Se puede correr más de una vez.

alter table public.facturas_venta drop constraint if exists facturas_venta_tipo_check;
alter table public.facturas_venta add constraint facturas_venta_tipo_check check (tipo in ('Factura A','Factura B','Factura C','Factura E',
  'Nota de crédito A','Nota de crédito B','Nota de crédito C','Nota de débito A','Nota de débito B','Nota de débito C','Remito'));
alter table public.facturas_venta add column if not exists remito_venta_id uuid references public.remitos_venta on delete set null;
alter table public.facturas_venta add column if not exists control text;
create unique index if not exists facturas_venta_un_remito on public.facturas_venta (remito_venta_id) where tipo = 'Remito' and estado <> 'anulada';

-- Precio de lista: el de la línea del remito si lo tiene; si no, el precio de venta del producto. Se suma 21 % de IVA.
create or replace function public.remito_a_cobrar(p_rem uuid) returns void
language plpgsql security definer set search_path = public as $$
declare rv public.remitos_venta; neto numeric; tot numeric; f public.facturas_venta;
begin
  select * into rv from public.remitos_venta where id = p_rem;
  if rv.id is null or rv.estado <> 'emitido' or rv.factura_id is not null then return; end if;
  select coalesce(sum(i.cantidad * coalesce(nullif(i.precio_unit, 0), p.precio, 0)), 0) into neto
    from public.factura_items i left join public.productos p on p.id = i.producto_id where i.remito_venta_id = rv.id;
  tot := round(neto * 1.21, 2);
  select * into f from public.facturas_venta where remito_venta_id = rv.id and tipo = 'Remito' and estado <> 'anulada';
  if tot <= 0 then return; end if;
  if f.id is null then
    insert into public.facturas_venta (empresa_id, cliente_id, tipo, punto_venta, numero, fecha, moneda, neto, iva, otros, total, concepto, remito_venta_id)
    values (rv.empresa_id, rv.cliente_id, 'Remito', null, rv.numero, rv.fecha, 'ARS', tot, 0, 0, tot,
            'Entrega R-' || lpad(rv.numero::text, 8, '0') || ' a precio de lista + IVA (a cobrar; falta la factura)', rv.id);
  elsif f.cobrado <= tot then
    update public.facturas_venta set neto = tot, total = tot where id = f.id;
  end if;
end $$;
revoke execute on function public.remito_a_cobrar(uuid) from public, anon, authenticated;

-- Cada línea que se carga en un remito recalcula lo que queda a cobrar
create or replace function public.fitem_remito_cobrar() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.remito_venta_id is not null then perform public.remito_a_cobrar(new.remito_venta_id); end if;
  return null;
end $$;
drop trigger if exists fitem_remito_cobrar on public.factura_items;
create trigger fitem_remito_cobrar after insert on public.factura_items for each row execute function public.fitem_remito_cobrar();

-- Remito anulado → se anula lo que quedaba a cobrar (si ya tenía cobros, primero hay que borrarlos)
create or replace function public.rventa_cobrar() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.estado = 'anulado' and old.estado <> 'anulado' then
    update public.facturas_venta set estado = 'anulada' where remito_venta_id = new.id and tipo = 'Remito' and estado <> 'anulada';
  end if;
  return null;
end $$;
drop trigger if exists rventa_cobrar on public.remitos_venta;
create trigger rventa_cobrar after update of estado on public.remitos_venta for each row execute function public.rventa_cobrar();

-- Llega la FACTURA de esa venta: reemplaza a la del remito (pasan los cobros, se vincula el remito, se controla el importe)
create or replace function public.fventa_reemplaza_remito() returns trigger
language plpgsql security definer set search_path = public as $$
declare p public.facturas_venta; rv public.remitos_venta; c public.cobranzas; ctl text;
begin
  if new.tipo not like 'Factura%' or new.estado <> 'emitida' then return null; end if;
  select f.* into p from public.facturas_venta f
   where f.tipo = 'Remito' and f.estado = 'emitida' and f.empresa_id = new.empresa_id and f.cliente_id = new.cliente_id and f.moneda = new.moneda
   order by abs(f.total - new.total), f.fecha, f.id limit 1;
  if p.id is null then return null; end if;
  select * into rv from public.remitos_venta where id = p.remito_venta_id;
  for c in select * from public.cobranzas where factura_id = p.id loop
    begin update public.cobranzas set factura_id = new.id where id = c.id;
    exception when others then null; end;
  end loop;
  if exists (select 1 from public.cobranzas where factura_id = p.id) then
    ctl := 'Remito R-' || lpad(coalesce(rv.numero, 0)::text, 8, '0') || ': tenía cobros que no entran en esta factura, quedaron en el remito';
  else
    update public.facturas_venta set estado = 'anulada', concepto = coalesce(concepto, '') || ' · Reemplazado por la factura' where id = p.id;
    if rv.id is not null and rv.factura_id is null then update public.remitos_venta set factura_id = new.id where id = rv.id; end if;
    ctl := case when abs(p.total - new.total) <= greatest(1, p.total * 0.02)
                then 'Coincide con la entrega R-' || lpad(coalesce(rv.numero, 0)::text, 8, '0')
                else 'Entrega R-' || lpad(coalesce(rv.numero, 0)::text, 8, '0') || ': a precio de lista ' || p.total || ', factura ' || new.total end;
  end if;
  update public.facturas_venta set control = ctl where id = new.id;
  return null;
end $$;
drop trigger if exists fventa_reemplaza_remito on public.facturas_venta;
create trigger fventa_reemplaza_remito after insert on public.facturas_venta for each row execute function public.fventa_reemplaza_remito();

-- Las cobranzas que mueve el sistema (de la venta del remito a su factura) no piden permiso de Tesorería
create or replace function public.cobranza_reglas() returns trigger
language plpgsql security definer set search_path = public as $$
declare f public.facturas_venta; ya numeric;
begin
  select * into f from public.facturas_venta where id = new.factura_id for update;
  if f.id is null then raise exception 'No existe la factura.'; end if;
  if f.estado <> 'emitida' then raise exception 'Solo se cobran facturas emitidas.'; end if;
  if f.tipo like 'Nota de crédito%' then raise exception 'Una nota de crédito no se cobra.'; end if;
  new.empresa_id := f.empresa_id;
  if not public.puede_area(f.empresa_id, 'tesoreria') and auth.uid() is not null and pg_trigger_depth() <= 1 then raise exception 'No podés registrar cobranzas de esa empresa.'; end if;
  select coalesce(sum(monto), 0) into ya from public.cobranzas where factura_id = new.factura_id and id is distinct from new.id;
  if ya + new.monto > f.total + 0.01 then raise exception 'Con esta cobranza se cobraría más que el total de la factura.'; end if;
  if tg_op = 'INSERT' then new.creado_por := auth.uid(); end if;
  return new;
end $$;

-- Blindaje: la venta "a cobrar por entrega" (tipo Remito), su vínculo y el control los pone SOLO Gasti, nunca un usuario
create or replace function public.fventa_remito_blindaje() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or pg_trigger_depth() > 1 then return new; end if;
  if tg_op = 'INSERT' then
    if new.tipo = 'Remito' then raise exception 'Lo que queda a cobrar por una entrega lo genera Gasti con el remito.'; end if;
    new.remito_venta_id := null; new.control := null;
  else
    if (old.tipo = 'Remito') <> (new.tipo = 'Remito') then raise exception 'Lo que queda a cobrar por una entrega lo genera Gasti con el remito.'; end if;
    if old.tipo = 'Remito' and (new.empresa_id, new.cliente_id, new.numero, new.fecha, new.moneda, new.neto, new.iva, new.otros, new.total)
       is distinct from (old.empresa_id, old.cliente_id, old.numero, old.fecha, old.moneda, old.neto, old.iva, old.otros, old.total) then
      raise exception 'Lo que queda a cobrar por una entrega no se edita: anulá el remito o cargá la factura.';
    end if;
    new.remito_venta_id := old.remito_venta_id; new.control := old.control;
  end if;
  return new;
end $$;
drop trigger if exists fventa_remito_blindaje on public.facturas_venta;
create trigger fventa_remito_blindaje before insert or update on public.facturas_venta for each row execute function public.fventa_remito_blindaje();

-- Lo ya cargado: remitos de entrega sin factura quedan a cobrar
do $$
declare r record;
begin
  for r in select id from public.remitos_venta where estado = 'emitido' and factura_id is null loop
    begin perform public.remito_a_cobrar(r.id); exception when others then raise notice 'Remito %: %', r.id, sqlerrm; end;
  end loop;
end $$;

select 'Listo: la entrega deja la venta a cobrar' as resultado;
