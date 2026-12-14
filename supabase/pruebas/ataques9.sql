-- Ataques sobre remitos de entrega (14/12). Requiere stock-auto.sql y los usuarios de ataques7.sql.
\set VERBOSITY terse
create or replace function pg_temp.r(t text, ok boolean) returns void language plpgsql as $$ begin raise notice '% %', case when ok then 'OK   ' else 'FALLA' end, t; end $$;
insert into productos (id,empresa_id,nombre) overriding system value values (950,1,'Agua'),(951,2,'Agua E2') on conflict do nothing;
insert into mov_stock (producto_id,empresa_id,tipo,cantidad) values (950,1,'entrada',10),(951,2,'entrada',10);
insert into remitos_venta (id,empresa_id,cliente_id) values ('95000000-0000-0000-0000-000000000001',1,700),('95000000-0000-0000-0000-000000000002',2,700);
insert into factura_items (remito_venta_id,producto_id,cantidad) values ('95000000-0000-0000-0000-000000000001',950,1);
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1',true);
do $$ begin insert into remitos_venta(empresa_id,cliente_id) values(1,700); perform pg_temp.r('Compras no emite remitos de entrega', false); exception when others then perform pg_temp.r('Compras no emite remitos de entrega', true); end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d3',true);
do $$ begin insert into remitos_venta(empresa_id,cliente_id) values(2,700); perform pg_temp.r('Ventas no emite remitos de otra empresa', false); exception when others then perform pg_temp.r('Ventas no emite remitos de otra empresa', true); end $$;
do $$ begin perform pg_temp.r('Ventas no ve remitos de otra empresa', (select count(*) from remitos_venta where empresa_id=2)=0); end $$;
do $$ begin insert into factura_items(remito_venta_id,descripcion,cantidad) values('95000000-0000-0000-0000-000000000001','Algo',1); perform pg_temp.r('Remito sin producto del stock no va', false); exception when others then perform pg_temp.r('Remito sin producto del stock no va', true); end $$;
do $$ begin insert into factura_items(remito_venta_id,producto_id,cantidad) values('95000000-0000-0000-0000-000000000001',950,500); perform pg_temp.r('Remito no entrega más de lo que hay', false); exception when others then perform pg_temp.r('Remito no entrega más de lo que hay', true); end $$;
do $$ declare n int; begin delete from factura_items where remito_venta_id='95000000-0000-0000-0000-000000000001'; get diagnostics n=row_count; perform pg_temp.r('El detalle de un remito emitido no se borra', n=0); exception when others then perform pg_temp.r('El detalle de un remito emitido no se borra', true); end $$;
do $$ declare n int; begin delete from remitos_venta where id='95000000-0000-0000-0000-000000000001'; get diagnostics n=row_count; perform pg_temp.r('Un remito emitido no se borra (se anula)', n=0); exception when others then perform pg_temp.r('Un remito emitido no se borra (se anula)', true); end $$;
do $$ begin update remitos_venta set numero=77 where id='95000000-0000-0000-0000-000000000001'; perform pg_temp.r('No se cambia el número del remito', (select numero from remitos_venta where id='95000000-0000-0000-0000-000000000001')<>77); exception when others then perform pg_temp.r('No se cambia el número del remito', true); end $$;
do $$ begin update remitos_venta set factura_id='71000000-0000-0000-0000-000000000002' where id='95000000-0000-0000-0000-000000000001'; perform pg_temp.r('No se vincula una factura de otra empresa', false); exception when others then perform pg_temp.r('No se vincula una factura de otra empresa', true); end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1',true);
do $$ begin perform pg_temp.r('Empleado no ve remitos', (select count(*) from remitos_venta)=0); end $$;
rollback;
