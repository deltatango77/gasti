-- Uso normal de solo-mercaderia.sql: los servicios no van al stock.
\set VERBOSITY terse
create or replace function pg_temp.r(t text, ok boolean) returns void language plpgsql as $$ begin raise notice '% %', case when ok then 'OK   ' else 'FALLA' end, t; end $$;
insert into productos (id,empresa_id,nombre) overriding system value values (16900,1,'Flete a Rosario'),(16901,1,'Caja de tornillos 6mm'),(16902,1,'Mano de obra instalación') on conflict do nothing;
do $$ begin perform pg_temp.r('Flete queda fuera del stock', not (select contable from productos where id=16900)); end $$;
do $$ begin perform pg_temp.r('Mano de obra queda fuera del stock', not (select contable from productos where id=16902)); end $$;
do $$ begin perform pg_temp.r('Tornillos sí van al stock', (select contable from productos where id=16901)); end $$;
insert into mov_stock (producto_id,empresa_id,tipo,cantidad) values (16901,1,'entrada',10);
do $$ begin insert into mov_stock (producto_id,empresa_id,tipo,cantidad) values (16900,1,'salida',1);
  perform pg_temp.r('Salida de un servicio no frena por falta de stock', true); exception when others then perform pg_temp.r('Salida de un servicio no frena por falta de stock: ' || sqlerrm, false); end $$;
do $$ begin perform pg_temp.r('El servicio no tiene movimientos de stock', not exists (select 1 from mov_stock where producto_id=16900)); end $$;
do $$ begin perform pg_temp.r('Stock actual: tornillos 10, el flete no aparece', (select cantidad from stock_actual where producto_id=16901)=10 and not exists (select 1 from stock_actual where producto_id=16900)); end $$;
