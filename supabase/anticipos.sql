-- Gasti: ANTICIPO a proveedor. Se puede pagar una factura aunque todavía no haya llegado la mercadería (sin remito)
-- ni salido la orden de pago, marcándolo como anticipo. Lo pueden hacer quienes aprueban pagos de esa empresa
-- (admin y gerente). Requiere remito-paga.sql. Se puede correr más de una vez.
alter table public.pagos_prov add column if not exists anticipo boolean not null default false;

create or replace function public.pago_requiere_op() returns trigger
language plpgsql security definer set search_path = public as $$
declare o public.ordenes_compra;
begin
  if new.anticipo then
    if auth.uid() is not null and pg_trigger_depth() = 1 and not public.puede_area(new.empresa_id, 'aprobar') then
      raise exception 'Un anticipo (pagar antes de que llegue la mercadería) lo autoriza quien aprueba los pagos de esa empresa.';
    end if;
    return new;
  end if;
  select * into o from public.ordenes_compra where factura_id = new.factura_id order by id limit 1;
  if o.id is null then return new; end if;
  if o.op_numero is not null and not o.op_aprobada then
    raise exception 'La orden de pago % está pendiente de aprobación. Aprobala antes de registrar el pago (o marcalo como anticipo).', o.op_numero;
  end if;
  if o.op_numero is null and o.remito_path is null and exists (select 1 from public.factura_items i where i.factura_prov_id = new.factura_id) then
    raise exception 'Todavía no llegó la mercadería de esa factura (falta el remito en %). Si hay que pagar antes, marcalo como ANTICIPO.', o.numero;
  end if;
  return new;
end $$;
drop trigger if exists pago_requiere_op on public.pagos_prov;
create trigger pago_requiere_op before insert or update of factura_id, anticipo on public.pagos_prov
  for each row execute function public.pago_requiere_op();

select 'Listo: anticipos a proveedores instalados' as resultado;
