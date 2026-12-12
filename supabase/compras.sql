-- ====== GASTI: CIRCUITO DE COMPRAS (pegar entero en Supabase > SQL Editor > Run) ======
-- Orden de compra (número de file OC-AAAA-0001) → remito del proveedor → factura → orden de pago (OP-AAAA-0001) → pago.

create table if not exists public.ordenes_compra (
  id bigint generated always as identity primary key,
  numero text unique,
  empresa_id int not null references public.empresas,
  proveedor_id bigint not null references public.proveedores,
  fecha date not null default current_date,
  entrega date,
  condiciones text,
  items jsonb not null default '[]',
  moneda text not null default 'ARS',
  total numeric(14,2) not null default 0,
  estado text not null default 'emitida' check (estado in ('emitida','remito','facturada','op','pagada','anulada')),
  remito_path text, remito_nro text, remito_fecha date,
  factura_id uuid references public.facturas_prov on delete set null,
  op_numero text unique, op_fecha date, op_medio text, op_monto numeric(14,2), op_nota text,
  creado_por uuid default auth.uid(),
  creado timestamptz not null default now()
);
alter table public.facturas_prov add column if not exists oc_id bigint references public.ordenes_compra on delete set null;

alter table public.ordenes_compra enable row level security;
drop policy if exists oc_leer on public.ordenes_compra;
create policy oc_leer on public.ordenes_compra for select to authenticated
  using (public.puede_ver_empresa(empresa_id) or proveedor_id = public.mi_proveedor());
drop policy if exists oc_editar on public.ordenes_compra;
create policy oc_editar on public.ordenes_compra for all to authenticated
  using (public.puede_pagar(empresa_id)) with check (public.puede_pagar(empresa_id));
drop policy if exists oc_proveedor on public.ordenes_compra;
create policy oc_proveedor on public.ordenes_compra for update to authenticated
  using (proveedor_id = public.mi_proveedor()) with check (proveedor_id = public.mi_proveedor());
grant select, insert, update, delete on public.ordenes_compra to authenticated;

-- Números correlativos por año y reglas del circuito
create or replace function public.oc_reglas() returns trigger
language plpgsql security definer set search_path = public as $$
declare r public.ordenes_compra; y text := to_char(now() at time zone 'America/Argentina/Buenos_Aires', 'YYYY');
begin
  if tg_op = 'INSERT' then
    new.numero := 'OC-' || y || '-' || lpad((coalesce((select max(substr(numero, 9)::int) from public.ordenes_compra where numero like 'OC-' || y || '-%'), 0) + 1)::text, 4, '0');
    new.estado := 'emitida'; new.op_numero := null;
    return new;
  end if;
  -- El proveedor solo puede subir el remito
  if auth.uid() is not null and coalesce(current_setting('gasti.sistema', true), '') <> '1'
     and not public.puede_pagar(old.empresa_id) then
    if old.estado not in ('emitida','remito') then raise exception 'Esta orden ya no admite cambios'; end if;
    r := old;
    r.remito_path := new.remito_path; r.remito_nro := new.remito_nro; r.remito_fecha := coalesce(new.remito_fecha, current_date);
    if r.remito_path is not null then r.estado := 'remito'; end if;
    return r;
  end if;
  -- Orden de pago: se numera sola al emitirla
  if new.op_fecha is not null and old.op_numero is null then
    new.op_numero := 'OP-' || y || '-' || lpad((coalesce((select max(substr(op_numero, 9)::int) from public.ordenes_compra where op_numero like 'OP-' || y || '-%'), 0) + 1)::text, 4, '0');
    if new.estado <> 'pagada' then new.estado := 'op'; end if;
  end if;
  if new.remito_path is not null and old.remito_path is null and new.estado = 'emitida' then new.estado := 'remito'; end if;
  return new;
end $$;
drop trigger if exists oc_reglas on public.ordenes_compra;
create trigger oc_reglas before insert or update on public.ordenes_compra for each row execute function public.oc_reglas();

-- Avisos del circuito
create or replace function public.oc_avisos() returns trigger
language plpgsql security definer set search_path = public as $$
declare emp text := (select nombre from public.empresas where id = new.empresa_id);
begin
  if tg_op = 'INSERT' then
    insert into public.avisos (usuario_id, texto)
    select id, 'Nueva orden de compra ' || new.numero || ' de ' || emp || '. Mirala en el Área Proveedores y subí el remito cuando entregues.'
    from public.perfiles where activo and rol = 'proveedor' and proveedor_id = new.proveedor_id;
  elsif new.estado is distinct from old.estado then
    if new.estado in ('remito','facturada') then
      insert into public.avisos (usuario_id, texto)
      select p.id, new.numero || ': el proveedor ' || case new.estado when 'remito' then 'subió el remito.' else 'subió la factura. Ya podés generar la orden de pago.' end
      from public.perfiles p where p.activo and (p.rol = 'admin' or (p.rol = 'gerente' and new.empresa_id = any(p.empresas_ver)));
    elsif new.estado in ('op','pagada') then
      insert into public.avisos (usuario_id, texto)
      select id, new.numero || ': ' || case new.estado when 'op' then 'se emitió la orden de pago ' || new.op_numero || '.' else 'pagada.' end
      from public.perfiles where activo and rol = 'proveedor' and proveedor_id = new.proveedor_id;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists oc_avisos on public.ordenes_compra;
create trigger oc_avisos after insert or update on public.ordenes_compra for each row execute function public.oc_avisos();

-- Cuando se carga una factura de una OC, queda vinculada al file
create or replace function public.factura_a_oc() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('gasti.sistema', '1', true);
  if new.oc_id is not null and (tg_op = 'INSERT' or new.oc_id is distinct from old.oc_id) then
    update public.ordenes_compra set factura_id = new.id,
      estado = case when estado in ('emitida','remito') then 'facturada' else estado end
    where id = new.oc_id and proveedor_id = new.proveedor_id;
  end if;
  if tg_op = 'UPDATE' and new.estado = 'pagada' and old.estado <> 'pagada' then
    update public.ordenes_compra set estado = 'pagada' where factura_id = new.id;
  end if;
  perform set_config('gasti.sistema', '', true);
  return new;
end $$;
drop trigger if exists factura_a_oc on public.facturas_prov;
create trigger factura_a_oc after insert or update on public.facturas_prov for each row execute function public.factura_a_oc();

-- Remitos: los ve quien ve la OC
create or replace function public.puede_ver_foto(ruta text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.gastos g where g.foto_path = ruta and public.puede_ver(g.empresa_id, g.usuario_id))
      or exists (select 1 from public.facturas_prov f where f.foto_path = ruta and (public.puede_ver_empresa(f.empresa_id) or f.proveedor_id = public.mi_proveedor()))
      or exists (select 1 from public.ordenes_compra o where o.remito_path = ruta and (public.puede_ver_empresa(o.empresa_id) or o.proveedor_id = public.mi_proveedor()))
$$;

notify pgrst, 'reload schema';
select 'Listo: compras instalado' as resultado;
