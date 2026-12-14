-- Facturas viejas (ya pagadas) que se pasan al stock (14/12). Requiere stock-auto.sql.
\set VERBOSITY terse
create or replace function pg_temp.r(t text, ok boolean) returns void language plpgsql as $$ begin raise notice '% %', case when ok then 'OK   ' else 'FALLA' end, t; end $$;
create or replace function pg_temp.st(n text) returns numeric language sql as $$ select coalesce(sum(s.cantidad),0) from stock_actual s join productos p on p.id=s.producto_id where p.empresa_id=1 and lower(p.nombre)=lower(n) $$;
insert into facturas_prov (id,proveedor_id,empresa_id,monto,numero,fecha) values ('8a000000-0000-0000-0000-000000000001',1,1,100,'VIEJA-1','2026-10-01');
select set_config('gasti.sistema','1',false);
update facturas_prov set estado='pagada' where id='8a000000-0000-0000-0000-000000000001';
select set_config('gasti.sistema','',false);
-- 1) se le carga el detalle una vez (como hace el botón de Stock): entra al stock con la fecha de la factura
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a1',true);
do $$ begin
  insert into factura_items(factura_prov_id,descripcion,codigo,cantidad,precio_unit,nuevo) values('8a000000-0000-0000-0000-000000000001','Cable viejo','CV1',4,10,true),('8a000000-0000-0000-0000-000000000001','Enchufe viejo',null,2,5,true);
  perform pg_temp.r('Factura pagada vieja: el detalle entra al stock (2 líneas)', pg_temp.st('Cable viejo')=4 and pg_temp.st('Enchufe viejo')=2);
  perform pg_temp.r('Entra con la fecha de la factura', exists(select 1 from mov_stock where factura_prov_id='8a000000-0000-0000-0000-000000000001' and fecha='2026-10-01'));
exception when others then perform pg_temp.r('Factura pagada vieja: el detalle entra al stock ('||sqlerrm||')', false); end $$;
commit;
-- 2) después ya no se cambia
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a1',true);
do $$ begin insert into factura_items(factura_prov_id,descripcion,cantidad,nuevo) values('8a000000-0000-0000-0000-000000000001','Cable viejo',100,true); perform pg_temp.r('Pagada con detalle: no se agregan líneas', false); exception when others then perform pg_temp.r('Pagada con detalle: no se agregan líneas', true); end $$;
do $$ declare n int; begin delete from factura_items where factura_prov_id='8a000000-0000-0000-0000-000000000001'; get diagnostics n=row_count; perform pg_temp.r('Pagada con detalle: no se borran líneas', n=0); exception when others then perform pg_temp.r('Pagada con detalle: no se borran líneas', true); end $$;
do $$ begin insert into factura_items(factura_prov_id,descripcion,cantidad,nuevo,creado) values('8a000000-0000-0000-0000-000000000001','Cable viejo',1,true,'2099-01-01'); perform pg_temp.r('No se esquiva con una fecha falsa', false); exception when others then perform pg_temp.r('No se esquiva con una fecha falsa', true); end $$;
rollback;
do $$ begin perform pg_temp.r('El stock quedó igual', pg_temp.st('Cable viejo')=4); end $$;
