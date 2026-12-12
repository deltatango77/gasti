-- Aprobaciones online: nuevo estado "observado" (falta ticket / a corregir).
-- Si el empleado corrige un gasto observado o rechazado, vuelve solo a "pendiente".
alter table public.gastos drop constraint if exists gastos_estado_check;
alter table public.gastos add constraint gastos_estado_check check (estado in ('pendiente','aprobado','rechazado','observado'));

create or replace function public.proteger_estado() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.es_admin() then
    if tg_op = 'INSERT' then
      new.estado := 'pendiente'; new.motivo := null; new.revisado_por := null; new.revisado_en := null;
    else
      if old.estado = 'aprobado' then raise exception 'Un gasto aprobado no se puede modificar'; end if;
      new.estado := 'pendiente';
      new.motivo := case when old.estado in ('observado','rechazado') then null else old.motivo end;
      new.revisado_por := null; new.revisado_en := null;
    end if;
  end if;
  return new;
end $$;

notify pgrst, 'reload schema';
