-- Gasti · Ventas: clientes, facturas de venta y cobranzas (por empresa)
-- Ven: admin, gerentes (sus empresas) y contadora (solo lectura). Cargan: admin y gerente de esa empresa.
-- El CAE de ARCA solo lo escribe el sistema (función arca), nunca un usuario.
-- Se puede correr más de una vez.

-- Clientes (compartidos por el grupo, como los proveedores)
create table if not exists public.clientes (
  id bigint generated always as identity primary key,
  nombre text not null,
  cuit text unique,
  condicion_iva text default 'Responsable Inscripto',
  domicilio text,
  email text,
  telefono text,
  contacto text,
  nota text,
  activo boolean not null default true,
  creado timestamptz not null default now(),
  creado_por uuid default auth.uid()
);
alter table public.clientes enable row level security;
drop policy if exists clientes_leer on public.clientes;
create policy clientes_leer on public.clientes for select to authenticated
  using (coalesce((public.mi_perfil()).rol, '') in ('admin','gerente','contadora'));
drop policy if exists clientes_alta on public.clientes;
create policy clientes_alta on public.clientes for insert to authenticated
  with check (coalesce((public.mi_perfil()).rol, '') in ('admin','gerente'));
drop policy if exists clientes_editar on public.clientes;
create policy clientes_editar on public.clientes for update to authenticated
  using (coalesce((public.mi_perfil()).rol, '') in ('admin','gerente'))
  with check (coalesce((public.mi_perfil()).rol, '') in ('admin','gerente'));
drop policy if exists clientes_borrar on public.clientes;
create policy clientes_borrar on public.clientes for delete to authenticated using (public.es_admin());
grant select, insert, update, delete on public.clientes to authenticated;
grant all on public.clientes to service_role;

-- Facturas de venta (y notas de crédito/débito)
create table if not exists public.facturas_venta (
  id uuid primary key default gen_random_uuid(),
  empresa_id int not null references public.empresas,
  cliente_id bigint not null references public.clientes,
  tipo text not null default 'Factura A' check (tipo in ('Factura A','Factura B','Factura C','Factura E','Nota de crédito A','Nota de crédito B','Nota de crédito C','Nota de débito A','Nota de débito B','Nota de débito C')),
  punto_venta int,
  numero bigint,
  fecha date not null default current_date,
  vencimiento date,
  moneda text not null default 'ARS',
  cotizacion numeric(14,4),
  neto numeric(14,2) not null default 0,
  iva numeric(14,2) not null default 0,
  otros numeric(14,2) not null default 0,          -- percepciones, impuestos internos, no gravado
  total numeric(14,2) not null check (total > 0),
  concepto text,
  items jsonb not null default '[]',
  estado text not null default 'emitida' check (estado in ('borrador','emitida','anulada')),
  origen text not null default 'manual' check (origen in ('manual','arca')),
  cae text, cae_vto date,
  cobrado numeric(14,2) not null default 0,
  pdf_path text,
  creado_por uuid default auth.uid(),
  creado timestamptz not null default now(),
  check (abs(neto + iva + otros - total) < 1)
);
create unique index if not exists facturas_venta_numero on public.facturas_venta (empresa_id, tipo, punto_venta, numero) where numero is not null and estado <> 'anulada';
create index if not exists facturas_venta_emp_fecha on public.facturas_venta (empresa_id, fecha);
alter table public.facturas_venta enable row level security;
drop policy if exists fventa_leer on public.facturas_venta;
create policy fventa_leer on public.facturas_venta for select to authenticated using (public.puede_ver_empresa(empresa_id));
drop policy if exists fventa_editar on public.facturas_venta;
create policy fventa_editar on public.facturas_venta for all to authenticated
  using (public.puede_pagar(empresa_id)) with check (public.puede_pagar(empresa_id));
grant select, insert, update, delete on public.facturas_venta to authenticated;
grant all on public.facturas_venta to service_role;

-- Reglas: el CAE solo lo pone el sistema; una factura con CAE no se cambia ni se borra; cobrado lo calcula el sistema
create or replace function public.fventa_reglas() returns trigger
language plpgsql security definer set search_path = public as $$
declare sistema boolean := auth.uid() is null or pg_trigger_depth() > 1;  -- >1: lo cambia otro trigger (cobranzas), no un usuario
begin
  if tg_op = 'DELETE' then
    if old.cae is not null and not sistema then raise exception 'Una factura con CAE de ARCA no se puede borrar: hacé una nota de crédito.'; end if;
    if exists (select 1 from public.cobranzas c where c.factura_id = old.id) then raise exception 'La factura tiene cobranzas: borralas primero.'; end if;
    return old;
  end if;
  if not sistema then
    if tg_op = 'INSERT' then
      new.cae := null; new.cae_vto := null; new.origen := 'manual'; new.cobrado := 0; new.creado_por := auth.uid();
    else
      if new.cae is distinct from old.cae or new.cae_vto is distinct from old.cae_vto or new.origen is distinct from old.origen then raise exception 'El CAE lo pone solo ARCA.'; end if;
      if new.cobrado is distinct from old.cobrado then raise exception 'Lo cobrado se calcula con las cobranzas.'; end if;
      if old.cae is not null and (new.empresa_id, new.cliente_id, new.tipo, new.punto_venta, new.numero, new.fecha, new.moneda, new.neto, new.iva, new.otros, new.total, new.estado)
         is distinct from (old.empresa_id, old.cliente_id, old.tipo, old.punto_venta, old.numero, old.fecha, old.moneda, old.neto, old.iva, old.otros, old.total, old.estado) then
        raise exception 'Una factura con CAE de ARCA no se puede cambiar: hacé una nota de crédito.';
      end if;
      if new.empresa_id <> old.empresa_id and exists (select 1 from public.cobranzas c where c.factura_id = old.id) then raise exception 'La factura tiene cobranzas: no se puede pasar a otra empresa.'; end if;
      if new.estado = 'anulada' and old.cobrado > 0 then raise exception 'La factura tiene cobranzas: borralas antes de anularla.'; end if;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists fventa_reglas on public.facturas_venta;
create trigger fventa_reglas before insert or update or delete on public.facturas_venta for each row execute function public.fventa_reglas();

-- Cobranzas
create table if not exists public.cobranzas (
  id bigint generated always as identity primary key,
  factura_id uuid not null references public.facturas_venta on delete restrict,
  empresa_id int not null,
  fecha date not null default current_date,
  monto numeric(14,2) not null check (monto > 0),
  medio text,
  referencia text,
  creado_por uuid default auth.uid(),
  creado timestamptz not null default now()
);
create index if not exists cobranzas_factura on public.cobranzas (factura_id);
alter table public.cobranzas enable row level security;
drop policy if exists cobranzas_leer on public.cobranzas;
create policy cobranzas_leer on public.cobranzas for select to authenticated using (public.puede_ver_empresa(empresa_id));
drop policy if exists cobranzas_editar on public.cobranzas;
create policy cobranzas_editar on public.cobranzas for all to authenticated
  using (public.puede_pagar(empresa_id)) with check (public.puede_pagar(empresa_id));
grant select, insert, update, delete on public.cobranzas to authenticated;
grant all on public.cobranzas to service_role;

-- La cobranza toma siempre la empresa de su factura, no se cobra una factura anulada ni de más
create or replace function public.cobranza_reglas() returns trigger
language plpgsql security definer set search_path = public as $$
declare f public.facturas_venta; ya numeric;
begin
  select * into f from public.facturas_venta where id = new.factura_id for update;
  if f.id is null then raise exception 'No existe la factura.'; end if;
  if f.estado <> 'emitida' then raise exception 'Solo se cobran facturas emitidas.'; end if;
  if f.tipo like 'Nota de crédito%' then raise exception 'Una nota de crédito no se cobra.'; end if;
  new.empresa_id := f.empresa_id;
  if not public.puede_pagar(f.empresa_id) and auth.uid() is not null then raise exception 'No podés registrar cobranzas de esa empresa.'; end if;
  select coalesce(sum(monto), 0) into ya from public.cobranzas where factura_id = new.factura_id and id is distinct from new.id;
  if ya + new.monto > f.total + 0.01 then raise exception 'Con esta cobranza se cobraría más que el total de la factura.'; end if;
  if tg_op = 'INSERT' then new.creado_por := auth.uid(); end if;
  return new;
end $$;
drop trigger if exists cobranza_reglas on public.cobranzas;
create trigger cobranza_reglas before insert or update on public.cobranzas for each row execute function public.cobranza_reglas();

create or replace function public.cobranza_total() returns trigger
language plpgsql security definer set search_path = public as $$
declare fid uuid := coalesce(new.factura_id, old.factura_id);
begin
  update public.facturas_venta set cobrado = (select coalesce(sum(monto), 0) from public.cobranzas where factura_id = fid) where id = fid;
  if tg_op = 'UPDATE' and old.factura_id <> new.factura_id then
    update public.facturas_venta set cobrado = (select coalesce(sum(monto), 0) from public.cobranzas where factura_id = old.factura_id) where id = old.factura_id;
  end if;
  return null;
end $$;
drop trigger if exists cobranza_total on public.cobranzas;
create trigger cobranza_total after insert or update or delete on public.cobranzas for each row execute function public.cobranza_total();

-- Datos para conectar cada empresa con ARCA y facturar (se completan cuando esté el certificado)
alter table public.empresas add column if not exists cuit text;
alter table public.empresas add column if not exists condicion_iva text;
alter table public.empresas add column if not exists punto_venta int;

select 'Listo: ventas instaladas (clientes, facturas de venta y cobranzas)' as resultado;
