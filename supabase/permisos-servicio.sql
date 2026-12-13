-- ====== GASTI: PERMISOS PARA LAS FUNCIONES DE SUPABASE (pegar entero en SQL Editor > Run) ======
-- Este proyecto no da permisos automáticos a las tablas nuevas. Las funciones (arca, leer-ticket) usan el rol
-- "service_role" para tareas del sistema (guardar la constancia, invitar proveedores, etc.), así que necesitan permiso.
-- service_role solo existe dentro de Supabase (nunca en la app), y las tablas privadas de ARCA siguen cerradas para los usuarios.
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;
alter default privileges in schema public grant execute on functions to service_role;
-- Las tablas con la clave del certificado y los accesos de ARCA: nadie más que el sistema
revoke all on public.arca_config, public.arca_tickets from anon, authenticated;
select 'Listo: permisos de las funciones instalados' as resultado;
