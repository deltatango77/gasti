-- Ataques sobre Stock (14/12)
\set VERBOSITY terse
create or replace function pg_temp.r(t text, ok boolean) returns void language plpgsql as $$ begin raise notice '% %', case when ok then 'OK   ' else 'FALLA' end, t; end $$;
insert into productos (id,empresa_id,nombre,costo) overriding system value values (1,1,'Harina',100),(2,2,'Aceite',200) on conflict do nothing;
alter table productos alter column id restart with 100;
insert into mov_stock (producto_id,empresa_id,tipo,cantidad) values (1,1,'entrada',10),(2,2,'entrada',50);

begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1',true);
do $$ begin perform pg_temp.r('Empleado no ve productos ni stock', (select count(*) from productos)+(select count(*) from mov_stock)+(select count(*) from stock_actual)=0); end $$;
do $$ begin insert into mov_stock(producto_id,empresa_id,tipo,cantidad) values(1,1,'salida',1); perform pg_temp.r('Empleado no mueve stock', false); exception when others then perform pg_temp.r('Empleado no mueve stock', true); end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000f1',true);
do $$ begin perform pg_temp.r('Proveedor no ve el stock', (select count(*) from productos)+(select count(*) from stock_actual)=0); end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000c1',true);
do $$ begin perform pg_temp.r('Contadora ve el stock de su empresa y no el de otra', (select count(*) from stock_actual where empresa_id=1)=1 and (select count(*) from stock_actual where empresa_id=2)=0); end $$;
do $$ begin insert into mov_stock(producto_id,empresa_id,tipo,cantidad) values(1,1,'entrada',1); perform pg_temp.r('Contadora no mueve stock', false); exception when others then perform pg_temp.r('Contadora no mueve stock', true); end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a1',true);
do $$ begin perform pg_temp.r('Gerente no ve productos de otra empresa', (select count(*) from productos where empresa_id=2)+(select count(*) from mov_stock where empresa_id=2)=0); end $$;
do $$ begin insert into mov_stock(producto_id,empresa_id,tipo,cantidad) values(2,1,'salida',5); perform pg_temp.r('Gerente no saca stock de un producto de otra empresa (aunque diga empresa 1)', false); exception when others then perform pg_temp.r('Gerente no saca stock de un producto de otra empresa (aunque diga empresa 1)', true); end $$;
do $$ begin insert into productos(empresa_id,nombre) values(2,'Trucho'); perform pg_temp.r('Gerente no crea productos en otra empresa', false); exception when others then perform pg_temp.r('Gerente no crea productos en otra empresa', true); end $$;
do $$ begin update productos set empresa_id=2 where id=1; perform pg_temp.r('Gerente no pasa un producto con movimientos a otra empresa', false); exception when others then perform pg_temp.r('Gerente no pasa un producto con movimientos a otra empresa', true); end $$;
do $$ begin insert into mov_stock(producto_id,empresa_id,tipo,cantidad) values(1,1,'salida',11); perform pg_temp.r('No se saca más stock del que hay', false); exception when others then perform pg_temp.r('No se saca más stock del que hay', true); end $$;
do $$ begin insert into mov_stock(producto_id,empresa_id,tipo,cantidad) values(1,1,'salida',-5); perform pg_temp.r('No se cargan salidas negativas para sumar stock', false); exception when others then perform pg_temp.r('No se cargan salidas negativas para sumar stock', true); end $$;
do $$ begin insert into mov_stock(producto_id,empresa_id,tipo,cantidad,factura_venta_id) values(1,1,'salida',1,'50000000-0000-0000-0000-000000000005'); perform pg_temp.r('No se cuelga una salida de una factura de otra empresa', false); exception when others then perform pg_temp.r('No se cuelga una salida de una factura de otra empresa', true); end $$;
do $$ begin insert into mov_stock(producto_id,empresa_id,tipo,cantidad,oc_id) values(1,1,'entrada',1,900); perform pg_temp.r('No se cuelga una entrada de una OC de otra empresa', false); exception when others then perform pg_temp.r('No se cuelga una entrada de una OC de otra empresa', true); end $$;
do $$ declare m bigint; begin select id into m from mov_stock where producto_id=1 limit 1; update mov_stock set producto_id=2 where id=m; perform pg_temp.r('Gerente no pasa un movimiento a un producto de otra empresa', false); exception when others then perform pg_temp.r('Gerente no pasa un movimiento a un producto de otra empresa', true); end $$;
rollback;
begin; set local role anon;
do $$ begin perform 1 from stock_actual; perform pg_temp.r('Sin login no se ve el stock', false); exception when others then perform pg_temp.r('Sin login no se ve el stock', true); end $$;
rollback;
