-- (Era ataques14 de la revisión 3, 15/12; se renombró porque ataques14 pasó a ser dos caminos.) Fotos ajenas por ruta, ventas por entrega, contabilidad y lectura cruzada. Requiere seguridad-3.sql.
-- Requiere todo lo anterior (ataques7: d1 = Compras emp 1, d2 = Tesorería emp 1, d3 = Ventas emp 1).
\set VERBOSITY terse
create or replace function pg_temp.r(t text, ok boolean) returns void language plpgsql as $$ begin raise notice '% %', case when ok then 'OK   ' else 'FALLA' end, t; end $$;
insert into storage.objects (bucket_id,name) values ('tickets','00000000-0000-0000-0000-00000000000a/privado-dueno.jpg'),('tickets','00000000-0000-0000-0000-0000000000d1/f14.jpg'),('tickets','00000000-0000-0000-0000-0000000000f1/r14.jpg');
insert into ordenes_compra (id,empresa_id,proveedor_id,total) overriding system value values (1600,1,1,100),(1601,1,1,100),(1602,1,2,100);
insert into facturas_prov (id,proveedor_id,empresa_id,monto,numero) values ('31600000-0000-0000-0000-000000000001',1,1,100,'F-16');
insert into clientes (id,nombre) overriding system value values (1600,'Cliente 16') on conflict do nothing;
insert into productos (id,empresa_id,nombre,precio) overriding system value values (1600,1,'Caja 16',1000) on conflict do nothing;
insert into mov_stock (producto_id,empresa_id,tipo,cantidad) values (1600,1,'entrada',100);
insert into remitos_venta (id,empresa_id,cliente_id) values ('77000000-0000-0000-0000-000000000001',1,1600);
insert into factura_items (remito_venta_id,producto_id,cantidad) values ('77000000-0000-0000-0000-000000000001',1600,10);
do $$ begin perform pg_temp.r('(preparación) la entrega dejó 12.100 a cobrar', (select total from facturas_venta where remito_venta_id='77000000-0000-0000-0000-000000000001' and tipo='Remito' and estado='emitida')=12100); end $$;

-- 1) FOTOS AJENAS: nadie puede "colgar" en una factura u OC la ruta de una foto que no ve, para después abrirla
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a1',true);
do $$ begin insert into facturas_prov (proveedor_id,empresa_id,monto,numero,foto_path,cargado_por) values (1,1,50,'F-16b','00000000-0000-0000-0000-0000000000e2/secret2.jpg','00000000-0000-0000-0000-0000000000e2'); exception when others then null; end $$;
do $$ begin perform pg_temp.r('Gerente no abre el ticket de un empleado de otra empresa colgándolo en una factura', (select count(*) from storage.objects where name like '%e2/secret2.jpg')=0); end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1',true);
do $$ begin update facturas_prov set foto_path='00000000-0000-0000-0000-00000000000a/privado-dueno.jpg' where id='31600000-0000-0000-0000-000000000001'; exception when others then null; end $$;
do $$ begin perform pg_temp.r('Compras no abre un archivo del dueño colgándolo en una factura', (select count(*) from storage.objects where name like '%0a/privado-dueno.jpg')=0); end $$;
do $$ begin update ordenes_compra set remito_path='00000000-0000-0000-0000-00000000000a/privado-dueno.jpg' where id=1600; exception when others then null; end $$;
do $$ begin perform pg_temp.r('Compras no abre un archivo del dueño colgándolo como remito', (select count(*) from storage.objects where name like '%0a/privado-dueno.jpg')=0); end $$;
do $$ begin update facturas_prov set foto_path='00000000-0000-0000-0000-0000000000d1/f14.jpg' where id='31600000-0000-0000-0000-000000000001';
  perform pg_temp.r('Compras sí cuelga su propia foto en la factura', (select foto_path from facturas_prov where id='31600000-0000-0000-0000-000000000001') like '%d1/f14.jpg'); end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000f1',true);
do $$ begin update ordenes_compra set remito_path='00000000-0000-0000-0000-00000000000a/privado-dueno.jpg' where id=1601; exception when others then null; end $$;
do $$ begin perform pg_temp.r('Proveedor no abre un archivo del dueño colgándolo como remito', (select count(*) from storage.objects where name like '%0a/privado-dueno.jpg')=0); end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000f1',true);
do $$ begin update ordenes_compra set remito_path='00000000-0000-0000-0000-0000000000f1/r14.jpg', total=999999, estado='pagada' where id=1601;
  perform pg_temp.r('Proveedor sube su remito pero no toca total ni estado', (select remito_path like '%f1/r14.jpg' and total=100 and estado='remito' from ordenes_compra where id=1601)); end $$;
do $$ begin update ordenes_compra set remito_path='00000000-0000-0000-0000-0000000000f1/r14.jpg' where id=1602;
  perform pg_temp.r('Proveedor no toca OC de otro proveedor', (select remito_path from ordenes_compra where id=1602) is null); end $$;
rollback;

-- 2) VENTAS POR ENTREGA: una factura chica al mismo cliente no borra lo que hay que cobrar por la entrega
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d3',true);
do $$ begin insert into facturas_venta (empresa_id,cliente_id,tipo,punto_venta,numero,neto,iva,total) values (1,1600,'Factura A',16,1,100,21,121);
  perform pg_temp.r('Una factura de 121 (flete) no anula la entrega de 12.100 a cobrar', (select estado from facturas_venta where remito_venta_id='77000000-0000-0000-0000-000000000001' and tipo='Remito')='emitida'); end $$;
do $$ begin insert into facturas_venta (empresa_id,cliente_id,tipo,punto_venta,numero,neto,iva,total) values (1,1600,'Factura A',16,2,10500,2205,12705);
  perform pg_temp.r('La factura real de la entrega (precio distinto, +5%) sí la reemplaza', (select estado from facturas_venta where remito_venta_id='77000000-0000-0000-0000-000000000001' and tipo='Remito')='anulada'); end $$;
rollback;

-- 2b) factura con precio muy distinto: no reemplaza sola, avisa; al vincular el remito a mano, sí
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d3',true);
do $$ begin insert into facturas_venta (id,empresa_id,cliente_id,tipo,punto_venta,numero,neto,iva,total) values ('77100000-0000-0000-0000-000000000001',1,1600,'Factura A',14,3,5000,1050,6050);
  perform pg_temp.r('Factura con mucho descuento: la entrega sigue a cobrar y la factura avisa', (select estado from facturas_venta where remito_venta_id='77000000-0000-0000-0000-000000000001' and tipo='Remito')='emitida'
    and (select control from facturas_venta where id='77100000-0000-0000-0000-000000000001') like 'Ojo:%'); end $$;
do $$ begin update remitos_venta set factura_id='77100000-0000-0000-0000-000000000001' where id='77000000-0000-0000-0000-000000000001';
  perform pg_temp.r('Ventas vincula el remito a esa factura: lo provisorio se reemplaza', (select estado from facturas_venta where remito_venta_id='77000000-0000-0000-0000-000000000001' and tipo='Remito')='anulada'
    and (select control from facturas_venta where id='77100000-0000-0000-0000-000000000001') like 'Entrega R-%'); end $$;
rollback;

-- 3) CONTABILIDAD: lo "a cobrar por entrega" no es una venta facturada (si no, al llegar la factura se duplica)
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',true);
do $$ begin perform generar_asientos(1, current_date - 30, current_date + 1);
  perform pg_temp.r('El asiento de ventas no toma la entrega provisoria', not exists (select 1 from asientos a join facturas_venta f on f.id::text=a.origen_id where a.origen='venta' and f.tipo='Remito')); end $$;
rollback;

-- 4) LECTURA CRUZADA POR ROL
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1',true);
do $$ begin perform pg_temp.r('Empleado no ve ventas, cobranzas, remitos, compras ni bancos', (select count(*) from facturas_venta)+(select count(*) from cobranzas)+(select count(*) from remitos_venta)+(select count(*) from facturas_prov)+(select count(*) from ordenes_compra)+(select count(*) from pagos_prov)+(select count(*) from cuentas_tes)+(select count(*) from mov_tes)+(select count(*) from asientos)+(select count(*) from clientes)=0); end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000f1',true);
do $$ begin perform pg_temp.r('Proveedor no ve ventas, clientes, cobranzas, remitos de entrega, stock ni bancos', (select count(*) from facturas_venta)+(select count(*) from clientes)+(select count(*) from cobranzas)+(select count(*) from remitos_venta)+(select count(*) from productos)+(select count(*) from mov_stock)+(select count(*) from cuentas_tes)+(select count(*) from mov_tes)+(select count(*) from asientos)=0); end $$;
do $$ begin perform pg_temp.r('Proveedor solo ve detalle de sus facturas', not exists (select 1 from factura_items i where i.factura_prov_id is null or i.factura_prov_id not in (select id from facturas_prov where proveedor_id=1))); end $$;
do $$ begin perform pg_temp.r('Proveedor no ve la lista de autorizados ni perfiles ajenos', (select count(*) from autorizados)=0 and (select count(*) from perfiles where id<>auth.uid())=0); end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000c1',true);
do $$ begin perform pg_temp.r('Contadora de empresa 1 no ve ventas ni compras de otra empresa', not exists (select 1 from facturas_venta where empresa_id<>1) and not exists (select 1 from facturas_prov where empresa_id<>1)); end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d3',true);
do $$ begin insert into factura_items (remito_venta_id,producto_id,cantidad) values ('75000000-0000-0000-0000-000000000002',1310,1); perform pg_temp.r('Ventas no agrega líneas a un remito de otra empresa', false); exception when others then perform pg_temp.r('Ventas no agrega líneas a un remito de otra empresa', true); end $$;
do $$ begin perform remito_a_cobrar('77000000-0000-0000-0000-000000000001'); perform pg_temp.r('Nadie llama a mano a la función que calcula lo a cobrar', false); exception when others then perform pg_temp.r('Nadie llama a mano a la función que calcula lo a cobrar', true); end $$;
rollback;
