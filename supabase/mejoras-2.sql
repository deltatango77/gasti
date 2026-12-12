-- ====== GASTI: MEJORAS 2 (pegar entero en Supabase > SQL Editor > Run) ======
-- Cotización, medio de pago, viajes, anticipos, tarjeta corporativa y auditoría.

-- 1) Cotización y medio de pago en cada gasto
alter table public.gastos add column if not exists cotizacion numeric(14,4);
alter table public.gastos add column if not exists medio_pago text not null default 'propio';
alter table public.gastos drop constraint if exists gastos_medio_pago_check;
alter table public.gastos add constraint gastos_medio_pago_check check (medio_pago in ('propio','anticipo','tarjeta'));
alter table public.gastos drop column if exists monto_ars;
alter table public.gastos add column monto_ars numeric(16,2)
  generated always as (case when moneda = 'ARS' then monto else round(monto * cotizacion, 2) end) stored;
insert into public.ajustes (clave, valor) values ('tipo_dolar', '"oficial"') on conflict do nothing;

-- 2) Viajes: agrupan gastos de un mismo viaje
create table if not exists public.viajes (
  id bigint generated always as identity primary key,
  usuario_id uuid not null default auth.uid() references public.perfiles on delete cascade,
  nombre text not null,
  desde date, hasta date,
  creado timestamptz not null default now()
);
alter table public.viajes enable row level security;
drop policy if exists viajes_leer on public.viajes;
create policy viajes_leer on public.viajes for select to authenticated
  using (usuario_id = auth.uid() or coalesce((public.mi_perfil()).rol, 'empleado') <> 'empleado');
drop policy if exists viajes_mios on public.viajes;
create policy viajes_mios on public.viajes for all to authenticated
  using (usuario_id = auth.uid() or public.es_admin()) with check (usuario_id = auth.uid() or public.es_admin());
grant select, insert, update, delete on public.viajes to authenticated;
alter table public.gastos add column if not exists viaje_id bigint references public.viajes on delete set null;

-- 3) Anticipos, reintegros y devoluciones (cuenta corriente de cada empleado)
create table if not exists public.movimientos (
  id bigint generated always as identity primary key,
  usuario_id uuid not null references public.perfiles on delete cascade,
  empresa_id int references public.empresas,
  tipo text not null check (tipo in ('anticipo','reintegro','devolucion')),
  fecha date not null default current_date,
  monto numeric(14,2) not null check (monto > 0),
  motivo text,
  creado_por uuid default auth.uid(),
  creado timestamptz not null default now()
);
alter table public.movimientos enable row level security;
drop policy if exists movimientos_leer on public.movimientos;
create policy movimientos_leer on public.movimientos for select to authenticated
  using (usuario_id = auth.uid() or public.puede_ver(empresa_id, usuario_id));
drop policy if exists movimientos_cargar on public.movimientos;
create policy movimientos_cargar on public.movimientos for all to authenticated
  using (public.puede_aprobar(empresa_id, usuario_id)) with check (public.puede_aprobar(empresa_id, usuario_id));
grant select, insert, update, delete on public.movimientos to authenticated;

-- 4) Tarjeta corporativa: consumos del resumen
create table if not exists public.tarjeta (
  id bigint generated always as identity primary key,
  periodo text not null,          -- 'AAAA-MM' del resumen
  fecha date, comercio text, monto numeric(14,2), moneda text default 'ARS',
  titular text, usuario_id uuid references public.perfiles on delete set null,
  empresa_id int references public.empresas,
  creado timestamptz not null default now()
);
alter table public.tarjeta enable row level security;
drop policy if exists tarjeta_leer on public.tarjeta;
create policy tarjeta_leer on public.tarjeta for select to authenticated
  using (usuario_id = auth.uid() or coalesce((public.mi_perfil()).rol, 'empleado') in ('admin','gerente','contadora'));
drop policy if exists tarjeta_admin on public.tarjeta;
create policy tarjeta_admin on public.tarjeta for all to authenticated using (public.es_admin()) with check (public.es_admin());
grant select, insert, update, delete on public.tarjeta to authenticated;

-- 5) Registro de cambios: quién creó, aprobó, rechazó o modificó cada gasto
create table if not exists public.historial (
  id bigint generated always as identity primary key,
  gasto_id uuid,
  dueno_id uuid, empresa_id int,
  actor_id uuid, actor text,
  accion text not null,
  cambios jsonb,
  creado timestamptz not null default now()
);
alter table public.historial enable row level security;
drop policy if exists historial_leer on public.historial;
create policy historial_leer on public.historial for select to authenticated
  using (dueno_id = auth.uid() or public.puede_ver(empresa_id, dueno_id));
grant select on public.historial to authenticated;

create or replace function public.registrar_cambio() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  quien text := coalesce((select nombre from public.perfiles where id = auth.uid()), 'Sistema');
  acc text; dif jsonb := '{}'; k text;
  campos text[] := array['fecha','comercio','monto','moneda','categoria','empresa_id','cuit','tipo_comprobante','nro_comprobante','iva','nota','foto_path','km','cotizacion','medio_pago','viaje_id','motivo'];
begin
  if tg_op = 'INSERT' then
    insert into public.historial (gasto_id, dueno_id, empresa_id, actor_id, actor, accion)
    values (new.id, new.usuario_id, new.empresa_id, auth.uid(), quien, 'Cargó el gasto');
    return new;
  elsif tg_op = 'DELETE' then
    insert into public.historial (gasto_id, dueno_id, empresa_id, actor_id, actor, accion, cambios)
    values (old.id, old.usuario_id, old.empresa_id, auth.uid(), quien, 'Borró el gasto', jsonb_build_object('comercio', old.comercio, 'monto', old.monto));
    return old;
  end if;
  foreach k in array campos loop
    if (to_jsonb(new) -> k) is distinct from (to_jsonb(old) -> k) then
      dif := dif || jsonb_build_object(k, jsonb_build_array(to_jsonb(old) -> k, to_jsonb(new) -> k));
    end if;
  end loop;
  acc := case
    when new.estado is distinct from old.estado then
      case new.estado when 'aprobado' then 'Aprobó' when 'rechazado' then 'Rechazó' when 'observado' then 'Pidió corrección'
        else case when old.estado in ('observado','rechazado') and auth.uid() = new.usuario_id then 'Corrigió y reenvió' else 'Volvió a pendiente' end end
    when dif <> '{}' then 'Modificó'
    else null end;
  if acc is not null then
    insert into public.historial (gasto_id, dueno_id, empresa_id, actor_id, actor, accion, cambios)
    values (new.id, new.usuario_id, new.empresa_id, auth.uid(), quien, acc, nullif(dif, '{}'));
  end if;
  return new;
end $$;
drop trigger if exists registrar_cambio on public.gastos;
create trigger registrar_cambio after insert or update or delete on public.gastos
  for each row execute function public.registrar_cambio();

-- El cierre de mes ahora suma todo en pesos
create or replace function public.cerrar_mes() returns void
language plpgsql security definer set search_path = public as $$
declare
  ini date := date_trunc('month', (now() at time zone 'America/Argentina/Buenos_Aires') - interval '1 month')::date;
  fin date := (ini + interval '1 month')::date;
  m text := to_char(ini, 'YYYY-MM');
  n int; t numeric; p int;
begin
  if auth.uid() is not null and not public.es_admin() then raise exception 'Solo el administrador'; end if;
  select count(*), coalesce(sum(coalesce(monto_ars, monto)), 0), count(*) filter (where estado in ('pendiente','observado'))
    into n, t, p from public.gastos where fecha >= ini and fecha < fin and estado <> 'rechazado';
  insert into public.cierres (mes, cantidad, total, pendientes) values (m, n, t, p)
    on conflict (mes) do update set cerrado_en = now(), cantidad = excluded.cantidad, total = excluded.total, pendientes = excluded.pendientes;
  insert into public.avisos (usuario_id, texto)
    select id, 'Cierre de ' || m || ': ' || n || ' gastos por $ ' || translate(to_char(t, 'FM999G999G990'), ',', '.') ||
      case when p > 0 then '. Quedan ' || p || ' sin aprobar.' else '. Todo aprobado.' end || ' El Excel para la contadora está listo en la Central.'
    from public.perfiles where activo and rol in ('admin','gerente','contadora');
  insert into public.avisos (usuario_id, texto)
    select distinct g.usuario_id, 'Cerró ' || m || '. Tenés gastos de ese mes para corregir: hacelo cuanto antes.'
    from public.gastos g where g.fecha >= ini and g.fecha < fin and g.estado = 'observado';
end $$;

notify pgrst, 'reload schema';
select 'Listo: mejoras 2 instaladas' as resultado;
