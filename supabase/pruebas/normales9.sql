-- Remitos de entrega (ventas) que bajan el stock (14/12). Requiere stock-auto.sql y los usuarios de ataques7.sql.
\set VERBOSITY terse
create or replace function pg_temp.r(t text, ok boolean) returns void language plpgsql as $$ begin raise notice '% %', case when ok then 'OK   ' else 'FALLA' end, t; end $$;
create temp table n9 (k text primary key, v text); grant all on n9 to authenticated;
insert into productos (id,empresa_id,nombre) overriding system value values (900,1,'Gaseosa') on conflict do nothing;
insert into mov_stock (producto_id,empresa_id,tipo,cantidad) values (900,1,'entrada',20);
create or replace function pg_temp.st() returns numeric language sql as $$ select cantidad from stock_actual where producto_id=900 $$;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d3',true);
do $$ declare r1 uuid; r2 uuid; r3 uuid; f uuid; f2 uuid; base int := (select coalesce(max(numero),0) from remitos_venta where empresa_id=1); begin
  insert into remitos_venta(empresa_id,cliente_id,numero) values(1,700,999) returning id into r1;
  perform pg_temp.r('Ventas emite un remito numerado (el siguiente, no el que manda)', (select numero from remitos_venta where id=r1)=base+1);
  insert into factura_items(remito_venta_id,producto_id,cantidad) values(r1,900,5);
  perform pg_temp.r('El remito baja 5 del stock', pg_temp.st()=15);
  insert into facturas_venta(empresa_id,cliente_id,tipo,punto_venta,numero,neto,iva,total) values(1,700,'Factura B',12,1,100,0,100) returning id into f;
  update remitos_venta set factura_id=f where id=r1;
  insert into factura_items(factura_venta_id,producto_id,cantidad,precio_unit) values(f,900,5,20);
  perform pg_temp.r('La factura de ese remito no vuelve a restar', pg_temp.st()=15);
  -- factura primero, remito después
  insert into facturas_venta(empresa_id,cliente_id,tipo,punto_venta,numero,neto,iva,total) values(1,700,'Factura B',12,2,60,0,60) returning id into f2;
  insert into factura_items(factura_venta_id,producto_id,cantidad,precio_unit) values(f2,900,3,20);
  perform pg_temp.r('Factura sin remito resta 3', pg_temp.st()=12);
  insert into remitos_venta(empresa_id,cliente_id,factura_id) values(1,700,f2) returning id into r2;
  insert into factura_items(remito_venta_id,producto_id,cantidad) values(r2,900,3);
  perform pg_temp.r('El remito de esa factura no duplica', pg_temp.st()=12);
  perform pg_temp.r('El siguiente remito sigue la numeración', (select numero from remitos_venta where id=r2)=base+2);
  update remitos_venta set estado='anulado' where id=r2;
  perform pg_temp.r('Anular el remito: la factura vuelve a restar (no se pierde la venta)', pg_temp.st()=12);
  update remitos_venta set estado='anulado' where id=r1;
  perform pg_temp.r('Anular el primer remito: resta la factura', pg_temp.st()=12);
  insert into remitos_venta(empresa_id,cliente_id) values(1,700) returning id into r3;
  insert into factura_items(remito_venta_id,producto_id,cantidad) values(r3,900,2);
  update remitos_venta set estado='anulado' where id=r3;
  perform pg_temp.r('Anular un remito sin factura devuelve el stock', pg_temp.st()=12);
exception when others then perform pg_temp.r('Remitos de entrega: '||sqlerrm, false);
end $$;
rollback;
