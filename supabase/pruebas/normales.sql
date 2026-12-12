\set VERBOSITY terse
create or replace function pg_temp.r(t text, ok boolean) returns void language plpgsql as $$ begin raise notice '% %', case when ok then 'OK   ' else 'FALLA' end, t; end $$;
-- setup como sistema: OC de prov1 empresa1, factura de prov1 con foto subida por prov1, remito por prov1
insert into ordenes_compra (id,empresa_id,proveedor_id,total) overriding system value values (901,1,1,500);
insert into storage.objects (bucket_id,name) values ('tickets','00000000-0000-0000-0000-0000000000f1/prov-a.jpg'),('tickets','00000000-0000-0000-0000-0000000000a1/prov-b.jpg'),('tickets','00000000-0000-0000-0000-0000000000f1/remito-a.jpg');
insert into facturas_prov (id,proveedor_id,empresa_id,monto,foto_path,cargado_por) values ('40000000-0000-0000-0000-000000000004',1,1,500,'00000000-0000-0000-0000-0000000000f1/prov-a.jpg','00000000-0000-0000-0000-0000000000f1'),
 ('50000000-0000-0000-0000-000000000005',1,1,700,'00000000-0000-0000-0000-0000000000a1/prov-b.jpg','00000000-0000-0000-0000-0000000000a1');
update ordenes_compra set remito_path='00000000-0000-0000-0000-0000000000f1/remito-a.jpg' where id=901;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1',true);
do $$ begin perform pg_temp.r('Empleado ve su propia foto', (select count(*) from storage.objects where name like '%e1/secret1.jpg')=1); end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000b1',true);
do $$ begin perform pg_temp.r('Jefe ve la foto de su empleado', (select count(*) from storage.objects where name like '%e1/secret1.jpg')=1); end $$;
do $$ begin update gastos set estado='aprobado' where id='10000000-0000-0000-0000-000000000001'; perform pg_temp.r('Jefe aprueba gasto de su equipo', (select estado from gastos where id='10000000-0000-0000-0000-000000000001')='aprobado'); end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000c1',true);
do $$ begin perform pg_temp.r('Contadora ve foto de gasto de su empresa', (select count(*) from storage.objects where name like '%e1/secret1.jpg')=1); end $$;
do $$ begin perform pg_temp.r('Contadora ve constancias ARCA', (select count(*) from storage.objects where name like 'constancias/%')=1); end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a1',true);
do $$ begin perform pg_temp.r('Gerente ve foto de factura subida por proveedor', (select count(*) from storage.objects where name like '%f1/prov-a.jpg')=1); end $$;
do $$ begin perform pg_temp.r('Gerente ve remito del proveedor', (select count(*) from storage.objects where name like '%f1/remito-a.jpg')=1); end $$;
do $$ begin insert into pagos_prov(factura_id,empresa_id,monto) values('40000000-0000-0000-0000-000000000004',1,500); perform pg_temp.r('Gerente paga factura de su empresa', (select estado from facturas_prov where id='40000000-0000-0000-0000-000000000004')='pagada'); end $$;
do $$ begin update proveedores set telefono='123', nota='x' where id=1; perform pg_temp.r('Gerente edita teléfono/nota de proveedor', (select telefono from proveedores where id=1)='123'); end $$;
do $$ begin insert into proveedores(nombre,cuit,cbu) values('Nuevo','30-33333333-3','CBU3'); perform pg_temp.r('Gerente da de alta proveedor con CBU', true); exception when others then perform pg_temp.r('Gerente da de alta proveedor con CBU: '||sqlerrm, false); end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000f1',true);
do $$ begin perform pg_temp.r('Proveedor ve foto de su factura (subida por él)', (select count(*) from storage.objects where name like '%f1/prov-a.jpg')=1); end $$;
do $$ begin perform pg_temp.r('Proveedor ve foto de su factura (subida por gerente)', (select count(*) from storage.objects where name like '%a1/prov-b.jpg')=1); end $$;
do $$ begin insert into facturas_prov(proveedor_id,empresa_id,monto,oc_id) values(1,1,500,901); perform pg_temp.r('Proveedor engancha factura a su OC', (select estado from ordenes_compra where id=901)='facturada'); end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',true);
do $$ begin update proveedores set cbu='NUEVO' where id=1; perform pg_temp.r('Admin cambia CBU y se genera aviso', (select count(*) from avisos where texto like '%datos de pago%')=1); end $$;
do $$ begin perform pg_temp.r('Admin ve todo', (select count(*) from storage.objects)>=5); end $$;
rollback;
