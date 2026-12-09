-- Permisos para que la app pueda leer y escribir las tablas (proyectos nuevos de Supabase no los dan solos)
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.empresas, public.perfiles, public.gastos to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on function public.es_admin() to authenticated;
notify pgrst, 'reload schema';
