-- Gasti · Control de IVA mes a mes (por empresa)
-- El crédito fiscal (IVA de compras) sale solo de las facturas de proveedores y de los gastos.
-- El débito fiscal (IVA de ventas) y las retenciones/percepciones se cargan a mano cada mes.
-- Se puede correr más de una vez.

create table if not exists public.iva_mensual (
  empresa_id int not null references public.empresas,
  mes text not null check (mes ~ '^\d{4}-\d{2}$'),
  debito numeric(14,2) not null default 0,        -- IVA de las ventas del mes (débito fiscal)
  retenciones numeric(14,2) not null default 0,   -- retenciones y percepciones de IVA sufridas
  nota text,
  actualizado timestamptz not null default now(),
  actualizado_por uuid default auth.uid(),
  primary key (empresa_id, mes)
);
alter table public.iva_mensual enable row level security;
drop policy if exists iva_leer on public.iva_mensual;
create policy iva_leer on public.iva_mensual for select to authenticated using (public.puede_ver_empresa(empresa_id));
drop policy if exists iva_cargar on public.iva_mensual;
create policy iva_cargar on public.iva_mensual for all to authenticated
  using (public.puede_pagar(empresa_id)) with check (public.puede_pagar(empresa_id));
grant select, insert, update, delete on public.iva_mensual to authenticated;
grant all on public.iva_mensual to service_role;

create or replace function public.iva_sello() returns trigger language plpgsql as $$
begin new.actualizado := now(); new.actualizado_por := auth.uid(); return new; end $$;
drop trigger if exists iva_sello on public.iva_mensual;
create trigger iva_sello before insert or update on public.iva_mensual for each row execute function public.iva_sello();

select 'Listo: control de IVA instalado' as resultado;
