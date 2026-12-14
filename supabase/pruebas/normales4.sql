-- Lo que sí tiene que funcionar en Stock (14/12)
\set VERBOSITY terse
create or replace function pg_temp.r(t text, ok boolean) returns void language plpgsql as $$ begin raise notice '% %', case when ok then 'OK   ' else 'FALLA' end, t; end $$;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a1',true);
do $$ declare p bigint; m bigint; begin
  insert into productos(empresa_id,codigo,nombre,unidad,stock_min) values(1,'AZ1','Azúcar','kg',5) returning id into p;
  insert into mov_stock(producto_id,empresa_id,tipo,cantidad,costo_unit) values(p,1,'entrada',20,350);
  perform pg_temp.r('Entrada suma stock y guarda el costo', (select cantidad from stock_actual where producto_id=p)=20 and (select costo from productos where id=p)=350);
  insert into mov_stock(producto_id,empresa_id,tipo,cantidad,factura_venta_id) values(p,1,'salida',8,'60000000-0000-0000-0000-000000000006') returning id into m;
  perform pg_temp.r('Salida con factura de venta resta stock', (select cantidad from stock_actual where producto_id=p)=12);
  insert into mov_stock(producto_id,empresa_id,tipo,cantidad,nota) values(p,1,'ajuste',-2,'Conteo');
  perform pg_temp.r('Ajuste por conteo', (select cantidad from stock_actual where producto_id=p)=10);
  delete from mov_stock where id=m;
  perform pg_temp.r('Borrar una salida devuelve el stock', (select cantidad from stock_actual where producto_id=p)=18);
end $$;
rollback;
