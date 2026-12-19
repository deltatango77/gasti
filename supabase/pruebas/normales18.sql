-- Verifica que compras-sin-stock.sql acomodó lo ya cargado (ver viejo-compras-sin-stock.sql).
\set VERBOSITY terse
create or replace function pg_temp.r(t text, ok boolean) returns void language plpgsql as $$ begin raise notice '% %', case when ok then 'OK   ' else 'FALLA' end, t; end $$;
create or replace function pg_temp.st(p bigint) returns numeric language sql as $$ select coalesce((select cantidad from stock_actual where producto_id=p),0) $$;
do $$ begin perform pg_temp.r('Con remito: las 7 quedan, ahora como entrada del remito', pg_temp.st(18001)=7 and (select nota from mov_stock where producto_id=18001) like 'Remito%' and (select factura_prov_id from mov_stock where producto_id=18001) is null); end $$;
do $$ begin perform pg_temp.r('Sin remito: la factura sola ya no suma', pg_temp.st(18002)=0); end $$;
do $$ begin perform pg_temp.r('Vendido con factura: no se sacan ni entrada ni salida de facturas', pg_temp.st(18003)=0 and not exists (select 1 from mov_stock where producto_id=18003)); end $$;
do $$ begin perform pg_temp.r('No quedan movimientos de facturas', not exists (select 1 from mov_stock m join factura_items fi on fi.mov_id=m.id where fi.factura_prov_id is not null or fi.factura_venta_id is not null)); end $$;
