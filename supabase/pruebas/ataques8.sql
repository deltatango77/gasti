-- Ataques sobre el detalle de productos en facturas (14/12). Requiere stock-facturas.sql y que antes corra ataques7.sql (usuarios).
\set VERBOSITY terse
create or replace function pg_temp.r(t text, ok boolean) returns void language plpgsql as $$ begin raise notice '% %', case when ok then 'OK   ' else 'FALLA' end, t; end $$;
insert into productos (id,empresa_id,nombre) overriding system value values (800,1,'Caja E1'),(801,2,'Caja E2') on conflict do nothing;
insert into mov_stock (producto_id,empresa_id,tipo,cantidad) values (800,1,'entrada',50);
insert into facturas_prov (id,proveedor_id,empresa_id,monto,numero) values ('80000000-0000-0000-0000-000000000001',1,1,100,'S-A');
insert into facturas_venta (id,empresa_id,cliente_id,tipo,punto_venta,numero,neto,iva,total,estado) values
('81000000-0000-0000-0000-000000000001',1,700,'Factura B',8,1,100,0,100,'emitida'),('81000000-0000-0000-0000-000000000002',2,700,'Factura B',8,1,100,0,100,'emitida'),
('81000000-0000-0000-0000-000000000003',1,700,'Factura B',8,2,100,0,100,'emitida');
update facturas_venta set cae='999' where id='81000000-0000-0000-0000-000000000003';
insert into factura_items (factura_venta_id,producto_id,cantidad) values ('81000000-0000-0000-0000-000000000001',800,2);

begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d3',true);
do $$ begin insert into factura_items(factura_prov_id,producto_id,cantidad) values('80000000-0000-0000-0000-000000000001',800,1); perform pg_temp.r('Ventas no carga detalle en facturas de proveedores', false); exception when others then perform pg_temp.r('Ventas no carga detalle en facturas de proveedores', true); end $$;
do $$ begin insert into factura_items(factura_venta_id,producto_id,cantidad) values('81000000-0000-0000-0000-000000000002',801,1); perform pg_temp.r('Ventas no carga detalle en otra empresa', false); exception when others then perform pg_temp.r('Ventas no carga detalle en otra empresa', true); end $$;
do $$ begin insert into factura_items(factura_venta_id,producto_id,cantidad) values('81000000-0000-0000-0000-000000000001',801,1); perform pg_temp.r('No se usa un producto de otra empresa', false); exception when others then perform pg_temp.r('No se usa un producto de otra empresa', true); end $$;
do $$ begin insert into factura_items(factura_venta_id,producto_id,cantidad) values('81000000-0000-0000-0000-000000000003',800,1); perform pg_temp.r('Factura con CAE no cambia su detalle', false); exception when others then perform pg_temp.r('Factura con CAE no cambia su detalle', true); end $$;
do $$ begin update factura_items set cantidad=0.001 where factura_venta_id='81000000-0000-0000-0000-000000000001'; perform pg_temp.r('Una línea no se edita (se borra y se carga)', (select cantidad from factura_items where factura_venta_id='81000000-0000-0000-0000-000000000001')=2); exception when others then perform pg_temp.r('Una línea no se edita (se borra y se carga)', true); end $$;
do $$ declare a numeric := (select coalesce(sum(cantidad),0) from stock_actual where producto_id=800); begin insert into factura_items(factura_venta_id,producto_id,cantidad) values('81000000-0000-0000-0000-000000000001',800,1000); perform pg_temp.r('Una factura (aunque sea enorme) no toca el stock', (select coalesce(sum(cantidad),0) from stock_actual where producto_id=800)=a); exception when others then perform pg_temp.r('Una factura (aunque sea enorme) no toca el stock', true); end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1',true);
do $$ begin insert into factura_items(factura_venta_id,producto_id,cantidad) values('81000000-0000-0000-0000-000000000001',800,1); perform pg_temp.r('Compras no carga detalle en facturas de venta', false); exception when others then perform pg_temp.r('Compras no carga detalle en facturas de venta', true); end $$;
do $$ declare n int; begin delete from mov_stock where id=(select mov_id from factura_items where factura_venta_id='81000000-0000-0000-0000-000000000001'); get diagnostics n=row_count; perform pg_temp.r('El movimiento de una factura no se borra a mano', n=0); exception when others then perform pg_temp.r('El movimiento de una factura no se borra a mano', true); end $$;
do $$ begin insert into mov_stock(producto_id,empresa_id,tipo,cantidad,factura_prov_id) values(801,2,'entrada',1,'80000000-0000-0000-0000-000000000001'); perform pg_temp.r('Compras no mueve stock de otra empresa', false); exception when others then perform pg_temp.r('Compras no mueve stock de otra empresa', true); end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1',true);
do $$ begin perform pg_temp.r('Empleado no ve el detalle de facturas', (select count(*) from factura_items)=0); end $$;
do $$ begin insert into factura_items(factura_venta_id,producto_id,cantidad) values('81000000-0000-0000-0000-000000000001',800,1); perform pg_temp.r('Empleado no carga detalle', false); exception when others then perform pg_temp.r('Empleado no carga detalle', true); end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000f1',true);
do $$ begin perform pg_temp.r('Proveedor no ve el detalle de ventas', (select count(*) from factura_items where factura_venta_id is not null)=0); end $$;
rollback;
