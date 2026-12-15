-- La entrega (remito de salida) deja la venta a cobrar; la factura la reemplaza. Requiere remito-cobra.sql.
\set VERBOSITY terse
create or replace function pg_temp.r(t text, ok boolean) returns void language plpgsql as $$ begin raise notice '% %', case when ok then 'OK   ' else 'FALLA' end, t; end $$;
insert into clientes (id,nombre) overriding system value values (1300,'Cliente 13') on conflict do nothing;
insert into productos (id,empresa_id,nombre,precio) overriding system value values (1300,1,'Caja 13',1000),(1301,1,'Bolsa 13',null) on conflict do nothing;
insert into mov_stock (producto_id,empresa_id,tipo,cantidad) values (1300,1,'entrada',50),(1301,1,'entrada',50);
insert into remitos_venta (id,empresa_id,cliente_id) values ('74000000-0000-0000-0000-000000000001',1,1300);
insert into factura_items (remito_venta_id,producto_id,cantidad,precio_unit) values ('74000000-0000-0000-0000-000000000001',1300,10,0),('74000000-0000-0000-0000-000000000001',1301,2,500);
do $$ begin perform pg_temp.r('El remito deja a cobrar precio de lista + IVA', (select total from facturas_venta where remito_venta_id='74000000-0000-0000-0000-000000000001' and tipo='Remito' and estado='emitida')=round((10*1000+2*500)*1.21,2)); end $$;
do $$ begin perform pg_temp.r('Y bajó el stock', (select sum(case tipo when 'salida' then -cantidad else cantidad end) from mov_stock where producto_id=1300)=40); end $$;
insert into cobranzas (factura_id,empresa_id,monto) select id,1,1000 from facturas_venta where remito_venta_id='74000000-0000-0000-0000-000000000001' and tipo='Remito';
-- llega la factura
insert into facturas_venta (id,empresa_id,cliente_id,tipo,punto_venta,numero,neto,iva,total) values ('74100000-0000-0000-0000-000000000001',1,1300,'Factura A',13,1,11000,2310,13310);
insert into factura_items (factura_venta_id,producto_id,cantidad,precio_unit) values ('74100000-0000-0000-0000-000000000001',1300,10,1000);
do $$ begin perform pg_temp.r('La venta del remito queda reemplazada (anulada)', (select estado from facturas_venta where remito_venta_id='74000000-0000-0000-0000-000000000001' and tipo='Remito')='anulada'); end $$;
do $$ begin perform pg_temp.r('El cobro pasó a la factura', (select cobrado from facturas_venta where id='74100000-0000-0000-0000-000000000001')=1000); end $$;
do $$ begin perform pg_temp.r('El remito quedó vinculado a la factura', (select factura_id from remitos_venta where id='74000000-0000-0000-0000-000000000001')='74100000-0000-0000-0000-000000000001'); end $$;
do $$ begin perform pg_temp.r('La factura no descuenta el stock otra vez', (select sum(case tipo when 'salida' then -cantidad else cantidad end) from mov_stock where producto_id=1300)=40); end $$;
do $$ begin perform pg_temp.r('Control: coincide', (select control from facturas_venta where id='74100000-0000-0000-0000-000000000001') like 'Coincide%'); end $$;
-- remito anulado sin factura → se anula lo a cobrar
insert into remitos_venta (id,empresa_id,cliente_id) values ('74000000-0000-0000-0000-000000000002',1,1300);
insert into factura_items (remito_venta_id,producto_id,cantidad) values ('74000000-0000-0000-0000-000000000002',1300,1);
update remitos_venta set estado='anulado' where id='74000000-0000-0000-0000-000000000002';
do $$ begin perform pg_temp.r('Remito anulado: no queda nada a cobrar', (select estado from facturas_venta where remito_venta_id='74000000-0000-0000-0000-000000000002')='anulada'); end $$;
-- como usuario de Ventas (d3, empresa 1)
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d3',true);
do $$ declare rid uuid; begin insert into remitos_venta (empresa_id,cliente_id) values (1,1300) returning id into rid;
  insert into factura_items (remito_venta_id,producto_id,cantidad) values (rid,1300,2);
  perform pg_temp.r('Ventas emite un remito y queda a cobrar', (select total from facturas_venta where remito_venta_id=rid and tipo='Remito')=2420); end $$;
commit;
