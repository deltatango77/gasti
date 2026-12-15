\set QUIET on
\set VERBOSITY terse
insert into ordenes_compra (id,empresa_id,proveedor_id,total) overriding system value values (900,2,2,1000);
create or replace function pg_temp.r(t text, ok boolean) returns void language plpgsql as $$ begin raise notice '% %', case when ok then 'OK   ' else 'FALLA' end, t; end $$;
-- helper macro: as user
\set E1 '''00000000-0000-0000-0000-0000000000e1'''
\set E2 '''00000000-0000-0000-0000-0000000000e2'''
\set G  '''00000000-0000-0000-0000-0000000000a1'''
\set J  '''00000000-0000-0000-0000-0000000000b1'''
\set C  '''00000000-0000-0000-0000-0000000000c1'''
\set P1 '''00000000-0000-0000-0000-0000000000f1'''

-- T1 empleado se hace admin
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :E1, true);
do $$ declare n int; begin update perfiles set rol='admin' where id=auth.uid(); get diagnostics n=row_count; perform pg_temp.r('Empleado no puede hacerse admin (perfiles)', n=0); exception when others then perform pg_temp.r('Empleado no puede hacerse admin (perfiles): '||sqlerrm, true); end $$;
do $$ begin insert into autorizados(email,nombre,rol) values('e1b@x.com','x','admin'); perform pg_temp.r('Empleado no puede agregarse a autorizados', false); exception when others then perform pg_temp.r('Empleado no puede agregarse a autorizados', true); end $$;
do $$ declare n int; begin update autorizados set rol='admin' where email='e1@x.com'; get diagnostics n=row_count; perform pg_temp.r('Empleado no puede cambiar su nivel en autorizados', n=0); end $$;
do $$ begin perform pg_temp.r('Empleado no ve gastos de otro', (select count(*) from gastos where usuario_id<>auth.uid())=0); end $$;
do $$ begin perform pg_temp.r('Empleado no ve perfiles de otros', (select count(*) from perfiles where id<>auth.uid())=0); end $$;
do $$ begin perform pg_temp.r('Empleado no ve proveedores/facturas/OC', (select count(*) from proveedores)+(select count(*) from facturas_prov)+(select count(*) from ordenes_compra)=0); end $$;
do $$ begin update gastos set estado='aprobado' where id='10000000-0000-0000-0000-000000000001'; perform pg_temp.r('Empleado no se aprueba solo', (select estado from gastos where id='10000000-0000-0000-0000-000000000001')='pendiente'); end $$;
do $$ begin insert into gastos(empresa_id,monto,estado) values(1,5,'aprobado'); perform pg_temp.r('Gasto nuevo entra pendiente aunque mande aprobado', (select estado from gastos where monto=5)='pendiente'); end $$;
do $$ begin insert into gastos(empresa_id,monto) values(2,6); perform pg_temp.r('Empleado no carga en empresa no asignada', false); exception when others then perform pg_temp.r('Empleado no carga en empresa no asignada', true); end $$;
do $$ begin insert into gastos(usuario_id,empresa_id,monto) values('00000000-0000-0000-0000-0000000000e2',1,7); perform pg_temp.r('Empleado no carga gasto a nombre de otro', false); exception when others then perform pg_temp.r('Empleado no carga gasto a nombre de otro', true); end $$;
do $$ declare n int; begin update gastos set usuario_id='00000000-0000-0000-0000-0000000000e2' where id='10000000-0000-0000-0000-000000000001'; perform pg_temp.r('Empleado no pasa su gasto a otro', false); exception when others then perform pg_temp.r('Empleado no pasa su gasto a otro', true); end $$;
do $$ begin perform pg_temp.r('Empleado no ve la foto de otro', (select count(*) from storage.objects where name like '%e2/secret2.jpg')=0); end $$;
do $$ begin insert into gastos(empresa_id,monto,foto_path) values(1,8,'00000000-0000-0000-0000-0000000000e2/secret2.jpg');
  perform pg_temp.r('Empleado NO puede ver foto ajena apuntando su gasto a esa ruta', (select count(*) from storage.objects where name like '%e2/secret2.jpg')=0); end $$;
do $$ begin insert into gastos(empresa_id,monto,foto_path) values(1,9,'constancias/30222222222/x.pdf');
  perform pg_temp.r('Empleado NO puede ver constancia ARCA apuntando su gasto', (select count(*) from storage.objects where name like 'constancias/%')=0); end $$;
do $$ begin insert into storage.objects(bucket_id,name) values('tickets','00000000-0000-0000-0000-0000000000e2/pisar.jpg'); perform pg_temp.r('Empleado no sube a carpeta ajena', false); exception when others then perform pg_temp.r('Empleado no sube a carpeta ajena', true); end $$;
do $$ declare n int; begin delete from storage.objects where name like '%e2/%'; get diagnostics n=row_count; perform pg_temp.r('Empleado no borra fotos ajenas', n=0); end $$;
do $$ begin insert into avisos(usuario_id,texto) values('00000000-0000-0000-0000-0000000000e2','phish'); perform pg_temp.r('Empleado no manda avisos a otros', false); exception when others then perform pg_temp.r('Empleado no manda avisos a otros', true); end $$;
do $$ begin perform cerrar_mes(); perform pg_temp.r('Empleado no ejecuta cierre de mes', false); exception when others then perform pg_temp.r('Empleado no ejecuta cierre de mes', true); end $$;
do $$ begin perform 1 from arca_config; perform pg_temp.r('Empleado no lee clave de ARCA', false); exception when others then perform pg_temp.r('Empleado no lee clave de ARCA', true); end $$;
do $$ begin insert into movimientos(usuario_id,empresa_id,tipo,monto) values(auth.uid(),1,'reintegro',1000000); perform pg_temp.r('Empleado no se carga anticipos/reintegros', false); exception when others then perform pg_temp.r('Empleado no se carga anticipos/reintegros', true); end $$;
do $$ begin insert into ajustes(clave,valor) values('valor_km','999999') on conflict (clave) do update set valor=excluded.valor; perform pg_temp.r('Empleado no cambia valor del km', false); exception when others then perform pg_temp.r('Empleado no cambia valor del km', true); end $$;
do $$ begin insert into historial(accion) values('x'); perform pg_temp.r('Empleado no falsifica historial', false); exception when others then perform pg_temp.r('Empleado no falsifica historial', true); end $$;
rollback;

-- anon (sin login)
begin; set local role anon;
do $$ begin perform 1 from gastos; perform pg_temp.r('Sin login no lee gastos', (select count(*) from gastos)=0); exception when others then perform pg_temp.r('Sin login no lee gastos', true); end $$;
do $$ begin perform cerrar_mes(); perform pg_temp.r('Sin login no ejecuta cierre', false); exception when others then perform pg_temp.r('Sin login no ejecuta cierre', true); end $$;
do $$ begin perform avisar_vencimientos(); perform pg_temp.r('Sin login no ejecuta vencimientos', false); exception when others then perform pg_temp.r('Sin login no ejecuta vencimientos', true); end $$;
do $$ begin perform recordar(); perform pg_temp.r('Sin login no ejecuta recordatorios', false); exception when others then perform pg_temp.r('Sin login no ejecuta recordatorios', true); end $$;
rollback;

-- Jefe
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :J, true);
do $$ begin perform pg_temp.r('Jefe ve gastos de su equipo y no de otros', (select count(*) from gastos where usuario_id='00000000-0000-0000-0000-0000000000e1')=1 and (select count(*) from gastos where usuario_id='00000000-0000-0000-0000-0000000000e2')=0); end $$;
do $$ declare n int; begin update gastos set estado='aprobado' where id='20000000-0000-0000-0000-000000000002'; get diagnostics n=row_count; perform pg_temp.r('Jefe no aprueba gastos fuera de su equipo', n=0); end $$;
do $$ begin perform pg_temp.r('(info) Jefe ve TODOS los perfiles (mails y cargos): '||(select count(*) from perfiles), true); end $$;
rollback;

-- Contadora
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :C, true);
do $$ declare n int; begin update gastos set estado='aprobado'; get diagnostics n=row_count; perform pg_temp.r('Contadora no aprueba (solo lectura)', n=0); end $$;
do $$ declare n int; begin update facturas_prov set estado='aprobada'; get diagnostics n=row_count; perform pg_temp.r('Contadora no toca facturas', n=0); end $$;
rollback;

-- Gerente empresa 1
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :G, true);
do $$ begin perform pg_temp.r('Gerente no ve gastos de otra empresa', (select count(*) from gastos where empresa_id=2)=0); end $$;
do $$ declare n int; begin update ordenes_compra set total=1 where id=900; get diagnostics n=row_count; perform pg_temp.r('Gerente no toca OC de otra empresa', n=0); end $$;
do $$ begin insert into pagos_prov(factura_id,empresa_id,monto) values('30000000-0000-0000-0000-000000000003',1,9999);
  perform pg_temp.r('Gerente NO puede marcar pagada una factura de OTRA empresa', (select estado from facturas_prov where id='30000000-0000-0000-0000-000000000003')<>'pagada'); exception when others then perform pg_temp.r('Gerente NO puede marcar pagada una factura de OTRA empresa', true); end $$;
do $$ begin insert into facturas_prov(proveedor_id,empresa_id,monto,oc_id) values(2,1,10,900);
  perform pg_temp.r('Gerente NO puede enganchar una factura a OC de otra empresa', (select estado from ordenes_compra where id=900)='emitida'); exception when others then perform pg_temp.r('Gerente NO puede enganchar una factura a OC de otra empresa', true); end $$;
do $$ declare n int; begin update proveedores set cbu='CBU-DEL-GERENTE' where id=2; get diagnostics n=row_count; perform pg_temp.r('Gerente NO puede cambiar el CBU de un proveedor (solo admin)', n=0); exception when others then perform pg_temp.r('Gerente NO puede cambiar el CBU de un proveedor (solo admin)', true); end $$;
do $$ begin update proveedores set arca_estado='ok' where id=1; perform pg_temp.r('Gerente no puede poner a mano "ARCA ok"', (select arca_estado from proveedores where id=1) is null); end $$;
do $$ begin perform pg_temp.r('(info) Gerente de 1 empresa ve resumen de tarjeta de todas: '||(select count(*) from tarjeta), true); end $$;
rollback;

-- Proveedor 1
begin; set local role authenticated; select set_config('request.jwt.claim.sub', :P1, true);
do $$ begin perform pg_temp.r('Proveedor no ve gastos ni empleados', (select count(*) from gastos)+(select count(*) from perfiles where id<>auth.uid())=0); end $$;
do $$ begin perform pg_temp.r('Proveedor no ve facturas/OC de otro proveedor', (select count(*) from facturas_prov where proveedor_id=2)+(select count(*) from ordenes_compra where proveedor_id=2)=0); end $$;
do $$ begin perform pg_temp.r('Proveedor no ve otros proveedores (CBU)', (select count(*) from proveedores where id<>1)=0); end $$;
do $$ declare n int; begin update ordenes_compra set remito_path='x' where id=900; get diagnostics n=row_count; perform pg_temp.r('Proveedor no toca OC de otro', n=0); end $$;
do $$ begin insert into facturas_prov(proveedor_id,empresa_id,monto) values(2,2,10); perform pg_temp.r('Proveedor no carga factura a nombre de otro', false); exception when others then perform pg_temp.r('Proveedor no carga factura a nombre de otro', true); end $$;
do $$ begin insert into facturas_prov(proveedor_id,empresa_id,monto,estado,pagado) values(1,1,10,'pagada',10); perform pg_temp.r('Factura de proveedor entra pendiente', (select estado from facturas_prov where proveedor_id=1 and monto=10)='pendiente'); end $$;
do $$ declare n int; begin update proveedores set cbu='OTRO' where id=1; get diagnostics n=row_count; perform pg_temp.r('Proveedor no cambia su propio CBU', n=0); end $$;
do $$ begin begin insert into facturas_prov(proveedor_id,empresa_id,monto,foto_path) values(1,1,11,'00000000-0000-0000-0000-0000000000e2/secret2.jpg'); exception when others then null; end;
  perform pg_temp.r('Proveedor NO puede ver ticket de empleado apuntando su factura a esa ruta', (select count(*) from storage.objects where name like '%e2/secret2.jpg')=0); end $$;
rollback;
