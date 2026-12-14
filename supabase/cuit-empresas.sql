-- Gasti · CUIT de cada empresa del grupo (para reconocer las facturas que emiten ellas: ventas)
update public.empresas set cuit = '30-71684652-7' where nombre ilike '%cibus%';
update public.empresas set cuit = '30-71843313-0' where nombre ilike '%domus%';
update public.empresas set cuit = '30-71195918-8' where nombre ilike '%craso%';
update public.empresas set cuit = '30-71855716-6' where nombre ilike '%picta%';   -- razón social: Comercializadora Hindistri SRL
update public.empresas set cuit = '30-71919986-7' where nombre ilike '%viatana%'; -- razón social: Viatana SA
select nombre, cuit from public.empresas order by id;
