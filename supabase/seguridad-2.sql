-- ====== GASTI: ARREGLOS DE SEGURIDAD 2 (revisión del 14/12/2026) ======
-- Pegar ENTERO en Supabase > SQL Editor > New query > Run. Se puede correr más de una vez. No cambia datos.
--
-- 1) Un proveedor no puede subir él mismo la "Constancia de inscripción ARCA" (se mostraría en la Central como la oficial).
-- 2) Un pago no se puede pasar después a una factura con orden de pago sin aprobar.
-- 3) La función interna oc_op_auto no se puede llamar desde afuera.

-- 1) Documentos: el que sube no se aprueba solo, el archivo tiene que ser suyo, y la constancia de ARCA solo la sube la empresa
create or replace function public.docs_reglas() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'INSERT' then
    if public.dueno_ruta(new.path) is distinct from auth.uid() then raise exception 'El archivo tiene que ser tuyo'; end if;
    if new.doc_id is null and lower(coalesce(new.nombre, '')) like '%constancia%arca%'
       and coalesce((public.mi_perfil()).rol, '') not in ('admin','gerente') then
      raise exception 'La constancia de ARCA la carga la empresa, no el proveedor';
    end if;
    new.subido_por := auth.uid(); new.revisado_por := null; new.revisado := null; new.motivo := null;
    new.estado := case when public.es_admin() then new.estado else 'pendiente' end;
    if new.estado <> 'pendiente' then new.revisado_por := auth.uid(); new.revisado := now(); end if;
  else
    new.path := old.path; new.proveedor_id := old.proveedor_id; new.subido_por := old.subido_por;
    new.nombre := old.nombre; new.doc_id := old.doc_id;
    if new.estado is distinct from old.estado then new.revisado_por := auth.uid(); new.revisado := now(); end if;
  end if;
  return new;
end $$;

-- 2) Pagos: la regla "OP aprobada" vale también al modificar un pago
drop trigger if exists pago_requiere_op on public.pagos_prov;
create trigger pago_requiere_op before insert or update of factura_id on public.pagos_prov
  for each row execute function public.pago_requiere_op();

-- 3) Funciones internas
revoke execute on function public.oc_op_auto(public.ordenes_compra) from public, anon, authenticated;

notify pgrst, 'reload schema';
select 'Listo: arreglos de seguridad 2 instalados' as resultado;
