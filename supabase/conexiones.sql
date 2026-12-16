-- Gasti · Conexiones (16/12): cuando se elimina o anula un comprobante que ya estaba en la contabilidad,
-- Gasti hace solo el asiento de anulación (contra-asiento). Si se reabre, el contra-asiento se borra.
-- Requiere contabilidad.sql y seguridad-3.sql. Se puede correr más de una vez.

alter table public.asientos drop constraint if exists asientos_origen_check;
alter table public.asientos add constraint asientos_origen_check check (origen in ('manual','venta','cobranza','compra','pago','gasto','tesoreria','anulacion'));

-- Copia el asiento de ese origen con debe y haber invertidos (una sola vez)
create or replace function public.contra_asiento(p_origen text, p_id text, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
declare a public.asientos; aid bigint;
begin
  select * into a from public.asientos where origen = p_origen and origen_id = p_id;
  if a.id is null then return; end if;
  if exists (select 1 from public.asientos where origen = 'anulacion' and origen_id = p_origen || ':' || p_id) then return; end if;
  insert into public.asientos (empresa_id, fecha, descripcion, origen, origen_id)
  values (a.empresa_id, current_date, 'Anulación: ' || a.descripcion || coalesce(' (' || nullif(p_motivo, '') || ')', ''), 'anulacion', p_origen || ':' || p_id)
  returning id into aid;
  insert into public.asiento_lineas (asiento_id, cuenta_id, debe, haber)
  select aid, cuenta_id, haber, debe from public.asiento_lineas where asiento_id = a.id;
end $$;
create or replace function public.quitar_contra_asiento(p_origen text, p_id text) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from public.asientos where origen = 'anulacion' and origen_id = p_origen || ':' || p_id;
end $$;
revoke execute on function public.contra_asiento(text, text, text) from public, anon, authenticated;
revoke execute on function public.quitar_contra_asiento(text, text) from public, anon, authenticated;

create or replace function public.anular_en_contabilidad() returns trigger
language plpgsql security definer set search_path = public as $$
declare o text; muerto_ant boolean; muerto boolean;
begin
  if tg_table_name = 'facturas_venta' then o := 'venta'; muerto_ant := (old.estado = 'anulada'); muerto := (new.estado = 'anulada');
  elsif tg_table_name = 'facturas_prov' then o := 'compra'; muerto_ant := (old.estado = 'rechazada'); muerto := (new.estado = 'rechazada');
  elsif tg_table_name = 'gastos' then o := 'gasto'; muerto_ant := (old.estado <> 'aprobado'); muerto := (new.estado <> 'aprobado');
  else return null; end if;
  if muerto and not muerto_ant then perform public.contra_asiento(o, new.id::text, coalesce(to_jsonb(new)->>'motivo', case when tg_table_name = 'facturas_venta' then 'anulada' when tg_table_name = 'facturas_prov' then 'rechazada' else 'ya no está aprobado' end));
  elsif muerto_ant and not muerto then perform public.quitar_contra_asiento(o, new.id::text);
  end if;
  return null;
end $$;
drop trigger if exists zz_anular_contab on public.facturas_venta;
create trigger zz_anular_contab after update of estado on public.facturas_venta for each row execute function public.anular_en_contabilidad();
drop trigger if exists zz_anular_contab on public.facturas_prov;
create trigger zz_anular_contab after update of estado on public.facturas_prov for each row execute function public.anular_en_contabilidad();
drop trigger if exists zz_anular_contab on public.gastos;
create trigger zz_anular_contab after update of estado on public.gastos for each row execute function public.anular_en_contabilidad();

-- Cobranza o pago borrado: se anula su asiento
create or replace function public.borrar_en_contabilidad() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.contra_asiento(case when tg_table_name = 'cobranzas' then 'cobranza' else 'pago' end, old.id::text, 'eliminado');
  return null;
end $$;
drop trigger if exists zz_borrar_contab on public.cobranzas;
create trigger zz_borrar_contab after delete on public.cobranzas for each row execute function public.borrar_en_contabilidad();
drop trigger if exists zz_borrar_contab on public.pagos_prov;
create trigger zz_borrar_contab after delete on public.pagos_prov for each row execute function public.borrar_en_contabilidad();

-- Lo ya cargado: comprobantes anulados o rechazados que quedaron con asiento
do $$
declare r record;
begin
  for r in select a.origen, a.origen_id from public.asientos a
           where (a.origen = 'venta' and exists (select 1 from public.facturas_venta f where f.id::text = a.origen_id and f.estado = 'anulada'))
              or (a.origen = 'compra' and exists (select 1 from public.facturas_prov f where f.id::text = a.origen_id and f.estado = 'rechazada'))
              or (a.origen = 'gasto' and exists (select 1 from public.gastos g where g.id::text = a.origen_id and g.estado <> 'aprobado'))
              or (a.origen = 'cobranza' and not exists (select 1 from public.cobranzas c where c.id::text = a.origen_id))
              or (a.origen = 'pago' and not exists (select 1 from public.pagos_prov p where p.id::text = a.origen_id)) loop
    perform public.contra_asiento(r.origen, r.origen_id, 'estaba anulado');
  end loop;
end $$;

select 'Listo: todo conectado con la contabilidad' as resultado;
