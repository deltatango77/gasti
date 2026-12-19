-- Lo que sí tiene que funcionar con el detalle de productos en facturas (14/12). Requiere stock-facturas.sql.
\set VERBOSITY terse
create or replace function pg_temp.r(t text, ok boolean) returns void language plpgsql as $$ begin raise notice '% %', case when ok then 'OK   ' else 'FALLA' end, t; end $$;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a1',true);
do $$ declare p bigint; fc uuid; v uuid; nc uuid; st numeric; i bigint;
begin
  insert into productos(empresa_id,nombre) values(1,'Botellas') returning id into p;
  insert into facturas_prov(proveedor_id,empresa_id,monto,numero) values(1,1,1000,'S-1') returning id into fc;
  insert into factura_items(factura_prov_id,producto_id,cantidad,precio_unit) values(fc,p,5,200);
  select cantidad into st from stock_actual where producto_id=p; perform pg_temp.r('Factura de compra NO mueve el stock (entra con el remito)', coalesce(st,0)=0);
  insert into mov_stock(producto_id,empresa_id,tipo,cantidad,costo_unit) values(p,1,'entrada',5,200);   -- llega el remito
  insert into facturas_venta(empresa_id,cliente_id,tipo,punto_venta,numero,neto,iva,total) values(1,700,'Factura B',9,50,100,0,100) returning id into v;
  insert into factura_items(factura_venta_id,producto_id,cantidad,precio_unit) values(v,p,2,50);
  select cantidad into st from stock_actual where producto_id=p; perform pg_temp.r('Factura de venta NO baja el stock (sale con el remito)', st=5);
  insert into facturas_venta(empresa_id,cliente_id,tipo,punto_venta,numero,neto,iva,total) values(1,700,'Nota de crédito B',9,51,50,0,50) returning id into nc;
  insert into factura_items(factura_venta_id,producto_id,cantidad) values(nc,p,1);
  select cantidad into st from stock_actual where producto_id=p; perform pg_temp.r('Nota de crédito tampoco', st=5);
  update facturas_venta set estado='anulada' where id=v;
  select cantidad into st from stock_actual where producto_id=p; perform pg_temp.r('Anular la venta no toca el stock', st=5);
  update facturas_prov set estado='rechazada' where id=fc;
  update facturas_prov set estado='pendiente' where id=fc;
  select cantidad into st from stock_actual where producto_id=p; perform pg_temp.r('Rechazar y reabrir la compra no toca el stock', st=5);
  select id into i from factura_items where factura_prov_id=fc order by id limit 1;
  delete from factura_items where id=i;
  select cantidad into st from stock_actual where producto_id=p; perform pg_temp.r('Borrar una línea de la factura de compra no toca el stock', st=5);
exception when others then perform pg_temp.r('Detalle de facturas: '||sqlerrm, false);
end $$;
rollback;
