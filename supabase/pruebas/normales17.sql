-- Uso normal de compras-sin-stock.sql: la factura de compra no mueve el stock; el remito sí.
\set VERBOSITY terse
create or replace function pg_temp.r(t text, ok boolean) returns void language plpgsql as $$ begin raise notice '% %', case when ok then 'OK   ' else 'FALLA' end, t; end $$;
-- Caso 1: llega primero la factura (con detalle), después el remito
insert into facturas_prov (id,proveedor_id,empresa_id,monto,iva,numero,moneda,fecha) values ('77000000-0000-0000-0000-000000000001',1,3,12100,2100,'A-1701','ARS',current_date);
insert into factura_items (factura_prov_id,descripcion,cantidad,precio_unit,nuevo) values ('77000000-0000-0000-0000-000000000001','Aceite 1701 x 1L',30,10,true);
do $$ begin perform pg_temp.r('La factura de compra no mueve el stock', not exists (select 1 from mov_stock m join productos p on p.id=m.producto_id where p.nombre='Aceite 1701 x 1L')); end $$;
do $$ begin perform pg_temp.r('La factura igual quedó en Compras con su OC', (select oc_id is not null from facturas_prov where numero='A-1701')); end $$;
update ordenes_compra set remito_path='x/r1701.jpg', remito_nro='0001-1701' where id=(select oc_id from facturas_prov where numero='A-1701');
do $$ begin perform pg_temp.r('Con el remito entran las 30 unidades (una sola vez)', (select sum(cantidad) from mov_stock m join productos p on p.id=m.producto_id where p.nombre='Aceite 1701 x 1L' and m.tipo='entrada')=30
  and (select count(*) from mov_stock m join productos p on p.id=m.producto_id where p.nombre='Aceite 1701 x 1L')=1); end $$;
do $$ begin perform pg_temp.r('El movimiento dice que vino del remito', (select nota from mov_stock m join productos p on p.id=m.producto_id where p.nombre='Aceite 1701 x 1L') like 'Remito%'); end $$;
-- Caso 2: llega primero el remito, después la factura
insert into ordenes_compra (id,empresa_id,proveedor_id,total,items,condiciones) overriding system value values (1702,3,1,0,'[{"d":"Azúcar 1702","c":12,"p":0}]','Creada sola desde el remito');
update ordenes_compra set remito_path='x/r1702.jpg', remito_nro='0001-1702' where id=1702;
insert into facturas_prov (id,proveedor_id,empresa_id,monto,iva,numero,moneda,fecha) values ('77000000-0000-0000-0000-000000000002',1,3,1210,210,'A-1702','ARS',current_date);
insert into factura_items (factura_prov_id,descripcion,cantidad,precio_unit,nuevo) values ('77000000-0000-0000-0000-000000000002','Azúcar 1702',12,100,true);
do $$ begin perform pg_temp.r('Remito primero: 12 entran una vez, la factura no suma de nuevo', (select sum(cantidad) from mov_stock m join productos p on p.id=m.producto_id where p.nombre='Azúcar 1702')=12); end $$;
-- Caso 3: la venta sigue moviendo stock como antes
do $$ begin perform pg_temp.r('Las facturas de venta siguen igual (no se tocaron)', exists (select 1 from pg_proc where proname='fitem_mover' and prosrc like '%facturas_venta%')); end $$;
