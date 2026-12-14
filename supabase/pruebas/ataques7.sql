-- Ataques sobre los roles por tarea: compras, tesorería, ventas (14/12). Requiere roles.sql.
\set VERBOSITY terse
create or replace function pg_temp.r(t text, ok boolean) returns void language plpgsql as $$ begin raise notice '% %', case when ok then 'OK   ' else 'FALLA' end, t; end $$;
-- usuarios de prueba (empresa 1)
insert into autorizados (email,nombre,empresa_id,rol,empresas_ver) values
('co@x.com','Compras',1,'compras','{}'),('te@x.com','Tesoreria',1,'tesoreria','{}'),('ve@x.com','Ventas',1,'ventas','{}') on conflict do nothing;
insert into auth.users (id,email) values ('00000000-0000-0000-0000-0000000000d1','co@x.com'),('00000000-0000-0000-0000-0000000000d2','te@x.com'),('00000000-0000-0000-0000-0000000000d3','ve@x.com') on conflict do nothing;
-- datos: factura de proveedor con OP SIN aprobar en empresa 1, factura de venta emitida en empresa 1 y 2
insert into facturas_prov (id,proveedor_id,empresa_id,monto,numero) values ('70000000-0000-0000-0000-000000000007',1,1,700,'R-7');
update ordenes_compra set op_fecha=current_date where id=(select oc_id from facturas_prov where numero='R-7');
select set_config('gasti.sistema','1',false);
update ordenes_compra set op_aprobada=false, op_aprobada_por=null where id=(select oc_id from facturas_prov where numero='R-7');
update facturas_prov set estado='pendiente' where numero='R-7';
select set_config('gasti.sistema','',false);
insert into clientes (id,nombre) overriding system value values (700,'Cliente R') on conflict do nothing;
insert into facturas_venta (id,empresa_id,cliente_id,tipo,punto_venta,numero,neto,iva,total,estado) values
('71000000-0000-0000-0000-000000000001',1,700,'Factura B',7,1,1000,0,1000,'emitida'),('71000000-0000-0000-0000-000000000002',2,700,'Factura B',7,1,1000,0,1000,'emitida');
insert into cuentas_tes (id,empresa_id,nombre) overriding system value values (700,1,'Banco R'),(701,2,'Banco R2') on conflict do nothing;
do $$ begin perform pg_temp.r('Datos de prueba: OP sin aprobar', (select op_numero is not null and not op_aprobada from ordenes_compra where id=(select oc_id from facturas_prov where numero='R-7'))); end $$;

-- COMPRAS
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1',true);
do $$ begin insert into pagos_prov(factura_id,empresa_id,monto) values('70000000-0000-0000-0000-000000000007',1,700); perform pg_temp.r('Compras no paga', false); exception when others then perform pg_temp.r('Compras no paga', true); end $$;
do $$ begin update ordenes_compra set op_aprobada=true where id=(select oc_id from facturas_prov where numero='R-7'); perform pg_temp.r('Compras no aprueba órdenes de pago', false); exception when others then perform pg_temp.r('Compras no aprueba órdenes de pago', true); end $$;
do $$ begin update facturas_prov set estado='aprobada', pagado=700 where numero='R-7'; perform pg_temp.r('Compras no aprueba ni marca pagada una factura', (select estado='pendiente' and pagado=0 from facturas_prov where numero='R-7')); end $$;
do $$ begin insert into facturas_prov(proveedor_id,empresa_id,monto,numero,estado) values(1,1,50,'R-50','aprobada'); perform pg_temp.r('Factura que carga compras queda pendiente', (select estado from facturas_prov where numero='R-50')='pendiente'); end $$;
do $$ begin insert into facturas_prov(proveedor_id,empresa_id,monto) values(2,2,50); perform pg_temp.r('Compras no carga en otra empresa', false); exception when others then perform pg_temp.r('Compras no carga en otra empresa', true); end $$;
do $$ begin perform pg_temp.r('Compras no ve facturas de otra empresa', (select count(*) from facturas_prov where empresa_id=2)=0); end $$;
do $$ begin update proveedores set cbu='CBU-TRUCHO' where id=1; perform pg_temp.r('Compras no cambia el CBU', (select cbu from proveedores where id=1)='CBU-UNO'); exception when others then perform pg_temp.r('Compras no cambia el CBU', true); end $$;
do $$ begin insert into cuentas_tes(empresa_id,nombre) values(1,'x'); perform pg_temp.r('Compras no crea cuentas de banco', false); exception when others then perform pg_temp.r('Compras no crea cuentas de banco', true); end $$;
do $$ begin insert into facturas_venta(empresa_id,cliente_id,tipo,punto_venta,numero,neto,iva,total) values(1,700,'Factura B',7,2,1,0,1); perform pg_temp.r('Compras no factura ventas', false); exception when others then perform pg_temp.r('Compras no factura ventas', true); end $$;
do $$ begin insert into asientos(empresa_id,descripcion) values(1,'x'); perform pg_temp.r('Compras no carga asientos', false); exception when others then perform pg_temp.r('Compras no carga asientos', true); end $$;
do $$ begin perform pg_temp.r('Compras no ve gastos de otros ni perfiles ajenos', (select count(*) from gastos)=0 and (select count(*) from perfiles)=1); end $$;
rollback;

-- TESORERÍA
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d2',true);
do $$ begin update ordenes_compra set op_aprobada=true where id=(select oc_id from facturas_prov where numero='R-7'); perform pg_temp.r('Tesorería no aprueba órdenes de pago', (select not op_aprobada from ordenes_compra where id=(select oc_id from facturas_prov where numero='R-7'))); exception when others then perform pg_temp.r('Tesorería no aprueba órdenes de pago', true); end $$;
do $$ begin insert into pagos_prov(factura_id,empresa_id,monto) values('70000000-0000-0000-0000-000000000007',1,700); perform pg_temp.r('Tesorería no paga una OP sin aprobar', false); exception when others then perform pg_temp.r('Tesorería no paga una OP sin aprobar', true); end $$;
do $$ begin insert into facturas_prov(proveedor_id,empresa_id,monto) values(1,1,50); perform pg_temp.r('Tesorería no carga facturas de proveedores', false); exception when others then perform pg_temp.r('Tesorería no carga facturas de proveedores', true); end $$;
do $$ declare n int; begin update proveedores set cbu='CBU-TRUCHO' where id=1; get diagnostics n=row_count; perform pg_temp.r('Tesorería no cambia el CBU', n=0); exception when others then perform pg_temp.r('Tesorería no cambia el CBU', true); end $$;
do $$ begin insert into facturas_venta(empresa_id,cliente_id,tipo,punto_venta,numero,neto,iva,total) values(1,700,'Factura B',7,3,1,0,1); perform pg_temp.r('Tesorería no factura ventas', false); exception when others then perform pg_temp.r('Tesorería no factura ventas', true); end $$;
do $$ begin insert into cobranzas(factura_id,empresa_id,monto) values('71000000-0000-0000-0000-000000000002',2,10); perform pg_temp.r('Tesorería no cobra en otra empresa', false); exception when others then perform pg_temp.r('Tesorería no cobra en otra empresa', true); end $$;
do $$ begin insert into mov_tes(cuenta_id,empresa_id,tipo,monto,descripcion) values(701,2,'egreso',1,'x'); perform pg_temp.r('Tesorería no mueve cuentas de otra empresa', false); exception when others then perform pg_temp.r('Tesorería no mueve cuentas de otra empresa', true); end $$;
do $$ begin perform pg_temp.r('Tesorería solo ve su empresa (facturas, ventas, cuentas, movimientos)', (select count(*) from facturas_prov where empresa_id<>1)=0 and (select count(*) from facturas_venta where empresa_id<>1)=0 and (select count(*) from cuentas_tes where empresa_id<>1)=0 and (select count(*) from mov_tes where empresa_id<>1)=0 and (select count(*) from facturas_venta where empresa_id=1)>0); end $$;
do $$ begin perform pg_temp.r('Tesorería no ve gastos ajenos, stock ni asientos de otra empresa', (select count(*) from gastos)=0 and (select count(*) from productos where empresa_id<>1)=0 and (select count(*) from asientos where empresa_id<>1)=0); end $$;
do $$ declare n int; begin update proveedores set nombre='X' where id=1; get diagnostics n=row_count; perform pg_temp.r('Tesorería no modifica proveedores', n=0); exception when others then perform pg_temp.r('Tesorería no modifica proveedores', true); end $$;
do $$ declare n int; begin update facturas_prov set monto=1 where numero='R-7'; get diagnostics n=row_count; perform pg_temp.r('Tesorería no modifica facturas de proveedores', n=0); exception when others then perform pg_temp.r('Tesorería no modifica facturas de proveedores', true); end $$;
do $$ begin perform pg_temp.r('Tesorería ve proveedores (solo lectura)', (select count(*) from proveedores)>0); end $$;
do $$ begin insert into productos(empresa_id,nombre) values(1,'x'); perform pg_temp.r('Tesorería no carga stock', false); exception when others then perform pg_temp.r('Tesorería no carga stock', true); end $$;
rollback;

-- VENTAS
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d3',true);
do $$ begin insert into cobranzas(factura_id,empresa_id,monto) values('71000000-0000-0000-0000-000000000001',1,10); perform pg_temp.r('Ventas no registra cobranzas', false); exception when others then perform pg_temp.r('Ventas no registra cobranzas', true); end $$;
do $$ begin insert into mov_tes(cuenta_id,empresa_id,tipo,monto,descripcion) values(700,1,'egreso',1,'x'); perform pg_temp.r('Ventas no toca bancos', false); exception when others then perform pg_temp.r('Ventas no toca bancos', true); end $$;
do $$ begin insert into pagos_prov(factura_id,empresa_id,monto) values('70000000-0000-0000-0000-000000000007',1,1); perform pg_temp.r('Ventas no paga', false); exception when others then perform pg_temp.r('Ventas no paga', true); end $$;
do $$ begin perform pg_temp.r('Ventas no ve proveedores', (select count(*) from proveedores)=0); end $$;
do $$ begin insert into facturas_venta(empresa_id,cliente_id,tipo,punto_venta,numero,neto,iva,total) values(2,700,'Factura B',7,4,1,0,1); perform pg_temp.r('Ventas no factura en otra empresa', false); exception when others then perform pg_temp.r('Ventas no factura en otra empresa', true); end $$;
do $$ begin perform pg_temp.r('Ventas no ve facturas de otra empresa', (select count(*) from facturas_venta where empresa_id=2)=0); end $$;
do $$ begin update facturas_venta set cae='123', cobrado=1000 where id='71000000-0000-0000-0000-000000000001'; perform pg_temp.r('Ventas no inventa CAE ni lo cobrado', (select cae is null and cobrado=0 from facturas_venta where id='71000000-0000-0000-0000-000000000001')); exception when others then perform pg_temp.r('Ventas no inventa CAE ni lo cobrado', true); end $$;
rollback;

-- CONTADORA y EMPLEADO
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000c1',true);
do $$ begin insert into pagos_prov(factura_id,empresa_id,monto) values('70000000-0000-0000-0000-000000000007',1,1); perform pg_temp.r('Contadora no paga', false); exception when others then perform pg_temp.r('Contadora no paga', true); end $$;
do $$ begin insert into cobranzas(factura_id,empresa_id,monto) values('71000000-0000-0000-0000-000000000001',1,10); perform pg_temp.r('Contadora no cobra', false); exception when others then perform pg_temp.r('Contadora no cobra', true); end $$;
do $$ declare n int; begin update ordenes_compra set op_aprobada=true; get diagnostics n=row_count; perform pg_temp.r('Contadora no aprueba órdenes de pago', n=0); exception when others then perform pg_temp.r('Contadora no aprueba órdenes de pago', true); end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1',true);
do $$ begin perform pg_temp.r('Empleado no tiene áreas', not public.puede_area(1,'compras') and not public.puede_area(1,'tesoreria') and not public.puede_area(1,'ventas') and not public.puede_area(1,'contable')); end $$;
do $$ declare n int; begin update perfiles set rol='admin' where id=auth.uid(); get diagnostics n=row_count; perform pg_temp.r('Empleado no se sube a compras/admin', n=0); exception when others then perform pg_temp.r('Empleado no se sube a compras/admin', true); end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1',true);
do $$ declare n int; begin update perfiles set rol='gerente', empresas_ver='{1,2}' where id=auth.uid(); get diagnostics n=row_count; perform pg_temp.r('Compras no se cambia el nivel ni las empresas', (select rol='compras' and empresas_ver='{}' from perfiles where id=auth.uid())); exception when others then perform pg_temp.r('Compras no se cambia el nivel ni las empresas', true); end $$;
rollback;
