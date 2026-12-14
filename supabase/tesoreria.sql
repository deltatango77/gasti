-- Gasti · Tesorería: cuentas de banco y caja, movimientos y conciliación con el extracto
-- Cada cobranza (ventas) y cada pago a proveedor que diga de qué cuenta salió o entró genera su movimiento solo.
-- Ven: admin, gerentes (sus empresas) y contadora. Cargan: admin y gerente de esa empresa.
-- Requiere ventas.sql. Se puede correr más de una vez.

create table if not exists public.cuentas_tes (
  id bigint generated always as identity primary key,
  empresa_id int not null references public.empresas,
  nombre text not null,
  tipo text not null default 'banco' check (tipo in ('banco','caja','billetera')),
  moneda text not null default 'ARS',
  banco text, cbu text, alias text,
  saldo_inicial numeric(14,2) not null default 0,
  fecha_inicial date not null default current_date,
  activa boolean not null default true,
  creado timestamptz not null default now()
);
alter table public.cuentas_tes enable row level security;
drop policy if exists ctes_leer on public.cuentas_tes;
create policy ctes_leer on public.cuentas_tes for select to authenticated using (public.puede_ver_empresa(empresa_id));
drop policy if exists ctes_editar on public.cuentas_tes;
create policy ctes_editar on public.cuentas_tes for all to authenticated using (public.puede_pagar(empresa_id)) with check (public.puede_pagar(empresa_id));
grant select, insert, update, delete on public.cuentas_tes to authenticated;
grant all on public.cuentas_tes to service_role;

create table if not exists public.mov_tes (
  id bigint generated always as identity primary key,
  cuenta_id bigint not null references public.cuentas_tes on delete restrict,
  empresa_id int not null,
  fecha date not null default current_date,
  tipo text not null check (tipo in ('ingreso','egreso')),
  monto numeric(14,2) not null check (monto > 0),
  descripcion text,
  categoria text,
  origen text not null default 'manual' check (origen in ('manual','cobranza','pago','transferencia','extracto')),
  cobranza_id bigint unique references public.cobranzas on delete cascade,
  pago_id bigint unique references public.pagos_prov on delete cascade,
  par_id bigint,                                     -- la otra pata de una transferencia entre cuentas
  conciliado boolean not null default false,
  conciliado_fecha date,
  creado_por uuid default auth.uid(),
  creado timestamptz not null default now()
);
create index if not exists mov_tes_cuenta on public.mov_tes (cuenta_id, fecha);
alter table public.mov_tes enable row level security;
drop policy if exists mtes_leer on public.mov_tes;
create policy mtes_leer on public.mov_tes for select to authenticated using (public.puede_ver_empresa(empresa_id));
drop policy if exists mtes_editar on public.mov_tes;
create policy mtes_editar on public.mov_tes for all to authenticated using (public.puede_pagar(empresa_id)) with check (public.puede_pagar(empresa_id));
grant select, insert, update, delete on public.mov_tes to authenticated;
grant all on public.mov_tes to service_role;

-- Líneas del extracto bancario importado, para conciliar
create table if not exists public.extracto_tes (
  id bigint generated always as identity primary key,
  cuenta_id bigint not null references public.cuentas_tes on delete cascade,
  empresa_id int not null,
  fecha date not null,
  descripcion text,
  monto numeric(14,2) not null,                       -- positivo = entra, negativo = sale
  mov_id bigint references public.mov_tes on delete set null,
  n int not null default 1,                          -- si hay líneas iguales el mismo día: 1, 2, 3…
  importado timestamptz not null default now(),
  unique (cuenta_id, fecha, monto, descripcion, n)
);
alter table public.extracto_tes enable row level security;
drop policy if exists etes_leer on public.extracto_tes;
create policy etes_leer on public.extracto_tes for select to authenticated using (public.puede_ver_empresa(empresa_id));
drop policy if exists etes_editar on public.extracto_tes;
create policy etes_editar on public.extracto_tes for all to authenticated using (public.puede_pagar(empresa_id)) with check (public.puede_pagar(empresa_id));
grant select, insert, update, delete on public.extracto_tes to authenticated;
grant all on public.extracto_tes to service_role;

-- De qué cuenta entró la cobranza / salió el pago
alter table public.cobranzas add column if not exists cuenta_id bigint references public.cuentas_tes;
alter table public.pagos_prov add column if not exists cuenta_id bigint references public.cuentas_tes;

-- Reglas de cuentas: no se cambia de empresa una cuenta con movimientos
create or replace function public.ctes_reglas() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.empresa_id <> old.empresa_id and exists (select 1 from public.mov_tes where cuenta_id = old.id) then
    raise exception 'La cuenta ya tiene movimientos: no se puede pasar a otra empresa.';
  end if;
  return new;
end $$;
drop trigger if exists ctes_reglas on public.cuentas_tes;
create trigger ctes_reglas before update on public.cuentas_tes for each row execute function public.ctes_reglas();

-- Reglas de movimientos: la empresa sale de la cuenta; los automáticos solo se tocan desde su cobranza o pago
create or replace function public.mtes_reglas() returns trigger
language plpgsql security definer set search_path = public as $$
declare c public.cuentas_tes; sistema boolean := auth.uid() is null or pg_trigger_depth() > 1;
begin
  if tg_op = 'DELETE' then
    if old.origen in ('cobranza','pago') and not sistema then raise exception 'Ese movimiento sale de una cobranza o un pago: borralo desde ahí.'; end if;
    if old.conciliado and not sistema then raise exception 'El movimiento ya está conciliado con el extracto: primero desconcilialo.'; end if;
    return old;
  end if;
  select * into c from public.cuentas_tes where id = new.cuenta_id;
  if c.id is null then raise exception 'No existe la cuenta.'; end if;
  new.empresa_id := c.empresa_id;
  if not sistema then
    if tg_op = 'INSERT' then
      if new.origen in ('cobranza','pago') or new.cobranza_id is not null or new.pago_id is not null then raise exception 'Los movimientos de cobranzas y pagos se generan solos.'; end if;
      new.creado_por := auth.uid();
    else
      if (new.cobranza_id, new.pago_id, new.origen) is distinct from (old.cobranza_id, old.pago_id, old.origen) then raise exception 'No se puede cambiar el origen del movimiento.'; end if;
      if old.origen in ('cobranza','pago') and (new.cuenta_id, new.fecha, new.tipo, new.monto) is distinct from (old.cuenta_id, old.fecha, old.tipo, old.monto) then
        raise exception 'Ese movimiento sale de una cobranza o un pago: cambialo desde ahí.';
      end if;
      if old.conciliado and new.conciliado and (new.cuenta_id, new.fecha, new.tipo, new.monto) is distinct from (old.cuenta_id, old.fecha, old.tipo, old.monto) then
        raise exception 'El movimiento ya está conciliado con el extracto: primero desconcilialo.';
      end if;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists mtes_reglas on public.mov_tes;
create trigger mtes_reglas before insert or update or delete on public.mov_tes for each row execute function public.mtes_reglas();

-- La línea del extracto toma la empresa de su cuenta y solo se concilia con un movimiento de la misma cuenta
create or replace function public.etes_reglas() returns trigger
language plpgsql security definer set search_path = public as $$
declare c public.cuentas_tes; m public.mov_tes;
begin
  select * into c from public.cuentas_tes where id = new.cuenta_id;
  if c.id is null then raise exception 'No existe la cuenta.'; end if;
  new.empresa_id := c.empresa_id;
  if new.mov_id is not null then
    select * into m from public.mov_tes where id = new.mov_id;
    if m.cuenta_id is distinct from new.cuenta_id then raise exception 'Solo se concilia con movimientos de la misma cuenta.'; end if;
  end if;
  return new;
end $$;
drop trigger if exists etes_reglas on public.extracto_tes;
create trigger etes_reglas before insert or update on public.extracto_tes for each row execute function public.etes_reglas();

-- Al conciliar o desconciliar una línea, se marca el movimiento
create or replace function public.etes_marca() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op in ('UPDATE','DELETE') and old.mov_id is not null then
    update public.mov_tes set conciliado = false, conciliado_fecha = null where id = old.mov_id and not exists (select 1 from public.extracto_tes e where e.mov_id = old.mov_id and e.id <> old.id);
  end if;
  if tg_op in ('INSERT','UPDATE') and new.mov_id is not null then
    update public.mov_tes set conciliado = true, conciliado_fecha = new.fecha where id = new.mov_id;
  end if;
  return null;
end $$;
drop trigger if exists etes_marca on public.extracto_tes;
create trigger etes_marca after insert or update of mov_id or delete on public.extracto_tes for each row execute function public.etes_marca();

-- La cuenta de una cobranza o un pago tiene que ser de la misma empresa
create or replace function public.cuenta_misma_empresa() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.cuenta_id is not null and not exists (select 1 from public.cuentas_tes where id = new.cuenta_id and empresa_id = new.empresa_id) then
    raise exception 'Esa cuenta es de otra empresa.';
  end if;
  return new;
end $$;
drop trigger if exists zz_cuenta_cobranza on public.cobranzas;
create trigger zz_cuenta_cobranza before insert or update on public.cobranzas for each row execute function public.cuenta_misma_empresa();
drop trigger if exists zz_cuenta_pago on public.pagos_prov;
create trigger zz_cuenta_pago before insert or update on public.pagos_prov for each row execute function public.cuenta_misma_empresa();

-- Cobranza o pago con cuenta → movimiento automático (y se actualiza o borra con él)
create or replace function public.mov_desde_cobranza() returns trigger
language plpgsql security definer set search_path = public as $$
declare cl text; f public.facturas_venta;
begin
  if new.cuenta_id is null then
    if exists (select 1 from public.mov_tes where cobranza_id = new.id and conciliado) then raise exception 'La cobranza ya está conciliada con el extracto del banco: primero desconciliala en Tesorería.'; end if;
    delete from public.mov_tes where cobranza_id = new.id;
    return null;
  end if;
  select * into f from public.facturas_venta where id = new.factura_id;
  select nombre into cl from public.clientes where id = f.cliente_id;
  insert into public.mov_tes (cuenta_id, empresa_id, fecha, tipo, monto, descripcion, categoria, origen, cobranza_id)
  values (new.cuenta_id, new.empresa_id, new.fecha, 'ingreso', new.monto, 'Cobranza ' || coalesce(cl, '') || ' · ' || f.tipo || coalesce(' ' || f.numero, ''), 'Cobranzas', 'cobranza', new.id)
  on conflict (cobranza_id) do update set cuenta_id = excluded.cuenta_id, fecha = excluded.fecha, monto = excluded.monto, descripcion = excluded.descripcion
  where not public.mov_tes.conciliado or (public.mov_tes.cuenta_id, public.mov_tes.fecha, public.mov_tes.monto) = (excluded.cuenta_id, excluded.fecha, excluded.monto);
  if not found then raise exception 'La cobranza ya está conciliada con el extracto del banco: primero desconciliala en Tesorería.'; end if;
  return null;
end $$;
drop trigger if exists mov_desde_cobranza on public.cobranzas;
create trigger mov_desde_cobranza after insert or update on public.cobranzas for each row execute function public.mov_desde_cobranza();

create or replace function public.mov_desde_pago() returns trigger
language plpgsql security definer set search_path = public as $$
declare pr text; f public.facturas_prov;
begin
  if new.cuenta_id is null then
    if exists (select 1 from public.mov_tes where pago_id = new.id and conciliado) then raise exception 'El pago ya está conciliado con el extracto del banco: primero desconcilialo en Tesorería.'; end if;
    delete from public.mov_tes where pago_id = new.id;
    return null;
  end if;
  select * into f from public.facturas_prov where id = new.factura_id;
  select nombre into pr from public.proveedores where id = f.proveedor_id;
  insert into public.mov_tes (cuenta_id, empresa_id, fecha, tipo, monto, descripcion, categoria, origen, pago_id)
  values (new.cuenta_id, new.empresa_id, new.fecha, 'egreso', new.monto, 'Pago a ' || coalesce(pr, '') || coalesce(' · ' || f.numero, ''), 'Proveedores', 'pago', new.id)
  on conflict (pago_id) do update set cuenta_id = excluded.cuenta_id, fecha = excluded.fecha, monto = excluded.monto, descripcion = excluded.descripcion
  where not public.mov_tes.conciliado or (public.mov_tes.cuenta_id, public.mov_tes.fecha, public.mov_tes.monto) = (excluded.cuenta_id, excluded.fecha, excluded.monto);
  if not found then raise exception 'El pago ya está conciliado con el extracto del banco: primero desconcilialo en Tesorería.'; end if;
  return null;
end $$;
drop trigger if exists mov_desde_pago on public.pagos_prov;
create trigger mov_desde_pago after insert or update on public.pagos_prov for each row execute function public.mov_desde_pago();

-- No se borra una cobranza o un pago ya conciliado con el banco (su movimiento se borra solo por la clave)
create or replace function public.no_borrar_conciliado() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.mov_tes where conciliado and ((tg_table_name = 'cobranzas' and cobranza_id = old.id) or (tg_table_name = 'pagos_prov' and pago_id = old.id))) then
    raise exception 'Ya está conciliado con el extracto del banco: primero desconcilialo en Tesorería.';
  end if;
  return old;
end $$;
drop trigger if exists no_borrar_conciliado on public.cobranzas;
create trigger no_borrar_conciliado before delete on public.cobranzas for each row execute function public.no_borrar_conciliado();
drop trigger if exists no_borrar_conciliado on public.pagos_prov;
create trigger no_borrar_conciliado before delete on public.pagos_prov for each row execute function public.no_borrar_conciliado();

-- Las funciones internas no se llaman desde afuera
revoke execute on function public.mov_desde_cobranza(), public.mov_desde_pago(), public.etes_marca(), public.no_borrar_conciliado() from public, anon, authenticated;

select 'Listo: tesorería instalada (cuentas, movimientos y conciliación)' as resultado;
