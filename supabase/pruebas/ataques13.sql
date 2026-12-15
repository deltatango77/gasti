-- Ataques sobre remito-cobra.sql (ventas a cobrar por entrega). Requiere normales13 y ataques7 (d3 = Ventas empresa 1, d1 = Compras empresa 1).
\set VERBOSITY terse
create or replace function pg_temp.r(t text, ok boolean) returns void language plpgsql as $$ begin raise notice '% %', case when ok then 'OK   ' else 'FALLA' end, t; end $$;
insert into productos (id,empresa_id,nombre,precio) overriding system value values (1310,2,'Caja E2 13',500) on conflict do nothing;
insert into mov_stock (producto_id,empresa_id,tipo,cantidad) values (1310,2,'entrada',20);
insert into clientes (id,nombre) overriding system value values (1399,'Cliente sin entregas') on conflict do nothing;
insert into remitos_venta (id,empresa_id,cliente_id) values ('75000000-0000-0000-0000-000000000002',2,1300),('75000000-0000-0000-0000-000000000001',1,1300);
insert into factura_items (remito_venta_id,producto_id,cantidad) values ('75000000-0000-0000-0000-000000000001',1300,1);
insert into factura_items (remito_venta_id,producto_id,cantidad) values ('75000000-0000-0000-0000-000000000002',1310,4);
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d3',true);
do $$ begin insert into facturas_venta (empresa_id,cliente_id,tipo,numero,neto,iva,total) values (1,1300,'Remito',999,100,0,100);
  perform pg_temp.r('Ventas no inventa una venta "por entrega"', false); exception when others then perform pg_temp.r('Ventas no inventa una venta "por entrega"', true); end $$;
do $$ declare n int; begin update facturas_venta set total=1, neto=1 where remito_venta_id='75000000-0000-0000-0000-000000000001' and tipo='Remito'; get diagnostics n=row_count;
  perform pg_temp.r('No se edita el importe a cobrar de una entrega', false); exception when others then perform pg_temp.r('No se edita el importe a cobrar de una entrega', true); end $$;
do $$ declare i uuid; begin insert into facturas_venta (empresa_id,cliente_id,tipo,punto_venta,numero,neto,iva,total,control,remito_venta_id) values (1,1399,'Factura B',77,1,100,0,100,'Coincide con todo','75000000-0000-0000-0000-000000000002') returning id into i;
  perform pg_temp.r('No se falsea el control ni el vínculo a un remito', (select control is null and remito_venta_id is null from facturas_venta where id=i)); end $$;
do $$ begin perform remito_a_cobrar('75000000-0000-0000-0000-000000000002'); perform pg_temp.r('Nadie llama a remito_a_cobrar desde afuera', false); exception when others then perform pg_temp.r('Nadie llama a remito_a_cobrar desde afuera', true); end $$;
do $$ declare n int; begin update facturas_venta set estado='anulada' where remito_venta_id='75000000-0000-0000-0000-000000000002'; get diagnostics n=row_count;
  perform pg_temp.r('Ventas de la empresa 1 no anula lo a cobrar de la empresa 2', n=0); end $$;
do $$ begin insert into facturas_venta (empresa_id,cliente_id,tipo,punto_venta,numero,neto,iva,total) values (2,1300,'Factura A',77,2,2420,0,2420);
  perform pg_temp.r('Ventas no carga facturas en otra empresa', false); exception when others then perform pg_temp.r('Ventas no carga facturas en otra empresa', true); end $$;
commit;
do $$ begin perform pg_temp.r('La entrega de la empresa 2 sigue a cobrar', (select estado from facturas_venta where remito_venta_id='75000000-0000-0000-0000-000000000002' and tipo='Remito')='emitida'); end $$;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1',true);
do $$ begin perform pg_temp.r('Un empleado no ve lo a cobrar por entregas', (select count(*) from facturas_venta where tipo='Remito')=0); end $$;
rollback;
