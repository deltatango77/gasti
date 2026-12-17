-- Stock automático al comprar (14/12). Requiere stock-auto.sql.
\set VERBOSITY terse
create or replace function pg_temp.r(t text, ok boolean) returns void language plpgsql as $$ begin raise notice '% %', case when ok then 'OK   ' else 'FALLA' end, t; end $$;
create or replace function pg_temp.st(n text) returns numeric language sql as $$ select coalesce(sum(s.cantidad),0) from stock_actual s join productos p on p.id=s.producto_id where p.empresa_id=1 and lower(p.nombre)=lower(n) $$;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a1',true);
do $$ declare o bigint; o2 bigint; f uuid; begin
  -- 1) remito primero, después la factura
  insert into ordenes_compra(empresa_id,proveedor_id,total,items) values(1,1,50,'[{"c":5,"d":"Tornillo 8mm","p":10}]') returning id into o;
  update ordenes_compra set remito_path='00000000-0000-0000-0000-0000000000a1/rem-auto.jpg', remito_nro='R-1' where id=o;
  perform pg_temp.r('El remito crea el producto y suma 5', pg_temp.st('Tornillo 8mm')=5);
  insert into facturas_prov(proveedor_id,empresa_id,monto,numero,oc_id) values(1,1,60.5,'AU-1',o) returning id into f;
  insert into factura_items(factura_prov_id,descripcion,cantidad,precio_unit,nuevo) values(f,'Tornillo 8mm',5,10,true);
  perform pg_temp.r('La factura de esa OC no duplica', pg_temp.st('Tornillo 8mm')=5);
  perform pg_temp.r('Reusa el producto (no lo crea dos veces)', (select count(*) from productos where empresa_id=1 and lower(nombre)='tornillo 8mm')=1);
  -- 2) factura sin OC con dos productos nuevos
  insert into facturas_prov(proveedor_id,empresa_id,monto,numero) values(1,1,1000,'AU-2') returning id into f;
  insert into factura_items(factura_prov_id,descripcion,codigo,unidad,cantidad,precio_unit,nuevo) values(f,'Arandela','AR-1','unidad',100,1,true),(f,'Cable','CB-2','m',30,5,true);
  perform pg_temp.r('Factura escaneada crea los dos productos, sin stock todavía', (select count(*) from productos where empresa_id=1 and nombre in ('Arandela','Cable'))=2 and pg_temp.st('Arandela')=0 and pg_temp.st('Cable')=0);
  perform pg_temp.r('Guarda código y unidad del producto nuevo', (select codigo='CB-2' and unidad='m' and costo=5 from productos where empresa_id=1 and nombre='Cable'));
  update ordenes_compra set remito_path='00000000-0000-0000-0000-0000000000a1/rem-auto2.jpg' where id=(select oc_id from facturas_prov where id=f);
  perform pg_temp.r('El remito de esa compra mete la mercadería', pg_temp.st('Arandela')=100 and pg_temp.st('Cable')=30);
  -- 3) factura primero, después el remito
  insert into ordenes_compra(empresa_id,proveedor_id,total,items) values(1,1,30,'[{"c":3,"d":"Clavos","p":10}]') returning id into o2;
  insert into facturas_prov(proveedor_id,empresa_id,monto,numero,oc_id) values(1,1,36.3,'AU-3',o2) returning id into f;
  insert into factura_items(factura_prov_id,descripcion,cantidad,precio_unit,nuevo) values(f,'Clavos',3,10,true);
  update ordenes_compra set remito_path='00000000-0000-0000-0000-0000000000a1/rem-auto3.jpg' where id=o2;
  perform pg_temp.r('Factura primero: entra con el remito, una vez', pg_temp.st('Clavos')=3);
exception when others then perform pg_temp.r('Stock automático: '||sqlerrm, false);
end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1',true);
do $$ begin perform producto_para(1,'x',null,null,0); perform pg_temp.r('Empleado no crea productos por la función', false); exception when others then perform pg_temp.r('Empleado no crea productos por la función', true); end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d3',true);
do $$ declare f uuid; begin
  insert into factura_items(factura_venta_id,descripcion,cantidad,nuevo) values('71000000-0000-0000-0000-000000000001','Producto inventado',1,true);
  perform pg_temp.r('Ventas no crea productos desde una factura de venta', (select count(*) from productos where nombre='Producto inventado')=0);
exception when others then perform pg_temp.r('Ventas no crea productos desde una factura de venta', true); end $$;
rollback;
