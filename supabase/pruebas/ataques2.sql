-- Ataques sobre lo agregado el 13/12: documentos de proveedores, OC/OP automáticas, IVA, invitaciones
\set VERBOSITY terse
create or replace function pg_temp.r(t text, ok boolean) returns void language plpgsql as $$ begin raise notice '% %', case when ok then 'OK   ' else 'FALLA' end, t; end $$;
-- datos: documento de prov2, archivo de prov2, IVA de empresa 2
insert into storage.objects (bucket_id,name) values ('tickets','00000000-0000-0000-0000-0000000000f2/doc-cbu.pdf'),('tickets','00000000-0000-0000-0000-0000000000f1/mio.jpg'),('tickets','00000000-0000-0000-0000-0000000000f1/remito-x.jpg');
insert into docs_proveedor (proveedor_id,nombre,path,archivo) values (2,'CBU','00000000-0000-0000-0000-0000000000f2/doc-cbu.pdf','cbu.pdf');
insert into iva_mensual (empresa_id,mes,debito) values (2,'2026-11',123456) on conflict do nothing;

-- Proveedor 1
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000f1',true);
do $$ begin perform pg_temp.r('Proveedor no ve documentos de otro proveedor', (select count(*) from docs_proveedor where proveedor_id=2)=0); end $$;
do $$ begin perform pg_temp.r('Proveedor no ve el archivo del documento de otro', (select count(*) from storage.objects where name like '%f2/doc-cbu.pdf')=0); end $$;
do $$ begin insert into docs_proveedor(proveedor_id,nombre,path) values(2,'falso','00000000-0000-0000-0000-0000000000f1/mio.jpg'); perform pg_temp.r('Proveedor no sube documentos a nombre de otro', false); exception when others then perform pg_temp.r('Proveedor no sube documentos a nombre de otro', true); end $$;
do $$ begin insert into docs_proveedor(proveedor_id,nombre,path) values(1,'robo','00000000-0000-0000-0000-0000000000f2/doc-cbu.pdf'); perform pg_temp.r('Proveedor no engancha un archivo ajeno como documento suyo', false); exception when others then perform pg_temp.r('Proveedor no engancha un archivo ajeno como documento suyo', true); end $$;
do $$ begin insert into docs_proveedor(proveedor_id,nombre,path,estado) values(1,'ok','00000000-0000-0000-0000-0000000000f1/mio.jpg','aprobado'); perform pg_temp.r('Documento del proveedor entra pendiente', (select estado from docs_proveedor where proveedor_id=1 and nombre='ok')='pendiente'); end $$;
do $$ declare n int; begin update docs_proveedor set estado='aprobado' where proveedor_id=1; get diagnostics n=row_count; perform pg_temp.r('Proveedor no se aprueba sus documentos', n=0); end $$;
do $$ declare n int; begin delete from docs_proveedor where proveedor_id=2; get diagnostics n=row_count; perform pg_temp.r('Proveedor no borra documentos de otro', n=0); end $$;
do $$ begin perform pg_temp.r('Proveedor no ve IVA de las empresas', (select count(*) from iva_mensual)=0); end $$;
-- carga una factura: se crea la OC sola; sube remito: OP automática pendiente
insert into facturas_prov(proveedor_id,empresa_id,monto,numero) values(1,1,1000,'A-1');
do $$ begin perform pg_temp.r('Factura del proveedor genera OC sola', (select oc_id is not null from facturas_prov where numero='A-1')); end $$;
update ordenes_compra set remito_path='00000000-0000-0000-0000-0000000000f1/remito-x.jpg', remito_nro='R1' where id=(select oc_id from facturas_prov where numero='A-1');
do $$ begin perform pg_temp.r('Con el remito se genera OP pendiente de aprobación', (select op_numero is not null and not op_aprobada from ordenes_compra where id=(select oc_id from facturas_prov where numero='A-1'))); end $$;
do $$ begin update ordenes_compra set op_aprobada=true where id=(select oc_id from facturas_prov where numero='A-1'); exception when others then null; end $$;
do $$ begin perform pg_temp.r('Proveedor no se aprueba la OP', (select not op_aprobada from ordenes_compra where id=(select oc_id from facturas_prov where numero='A-1'))); end $$;
do $$ begin update ordenes_compra set total=999999, op_monto=999999 where id=(select oc_id from facturas_prov where numero='A-1'); exception when others then null; end $$;
do $$ begin perform pg_temp.r('Proveedor no cambia montos de la OC/OP', (select total=1000 and op_monto=1000 from ordenes_compra where id=(select oc_id from facturas_prov where numero='A-1'))); end $$;
do $$ begin insert into pagos_prov(factura_id,empresa_id,monto) select id,1,1000 from facturas_prov where numero='A-1'; perform pg_temp.r('Proveedor no registra pagos', false); exception when others then perform pg_temp.r('Proveedor no registra pagos', true); end $$;
do $$ begin perform pg_temp.r('Proveedor solo ve sus OC', (select count(*) from ordenes_compra where proveedor_id<>1)=0); end $$;
rollback;

-- Empleado
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1',true);
do $$ begin perform pg_temp.r('Empleado no ve documentos de proveedores ni IVA', (select count(*) from docs_proveedor)+(select count(*) from docs_requeridos)+(select count(*) from iva_mensual)=0); end $$;
do $$ begin insert into docs_proveedor(proveedor_id,nombre,path) values(1,'x','00000000-0000-0000-0000-0000000000e1/a.jpg'); perform pg_temp.r('Empleado no sube documentos de proveedor', false); exception when others then perform pg_temp.r('Empleado no sube documentos de proveedor', true); end $$;
do $$ begin insert into iva_mensual(empresa_id,mes,debito) values(1,'2026-10',1); perform pg_temp.r('Empleado no carga IVA', false); exception when others then perform pg_temp.r('Empleado no carga IVA', true); end $$;
rollback;

-- Contadora (empresa 1)
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000c1',true);
do $$ begin perform pg_temp.r('Contadora no ve IVA de otra empresa', (select count(*) from iva_mensual where empresa_id=2)=0); end $$;
do $$ begin insert into iva_mensual(empresa_id,mes,debito) values(2,'2026-10',1); perform pg_temp.r('Contadora no modifica IVA de otra empresa', false); exception when others then perform pg_temp.r('Contadora no modifica IVA de otra empresa', true); end $$;
do $$ declare n int; begin update docs_proveedor set estado='aprobado'; get diagnostics n=row_count; perform pg_temp.r('Contadora no aprueba documentos', n=0); end $$;
rollback;

-- Gerente (empresa 1)
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a1',true);
do $$ begin perform pg_temp.r('Gerente no ve IVA de otra empresa', (select count(*) from iva_mensual where empresa_id=2)=0); end $$;
do $$ declare n int; begin update iva_mensual set debito=0 where empresa_id=2; get diagnostics n=row_count; perform pg_temp.r('Gerente no cambia IVA de otra empresa', n=0); end $$;
do $$ declare n int; begin update ordenes_compra set op_aprobada=true where empresa_id=2; get diagnostics n=row_count; perform pg_temp.r('Gerente no aprueba OP de otra empresa', n=0); end $$;
do $$ declare n int; begin update docs_proveedor set estado='aprobado'; get diagnostics n=row_count; perform pg_temp.r('Gerente no aprueba documentos (solo admin)', n=0); end $$;
rollback;

-- Pago antes de aprobar la OP (como sistema arma el caso; el gerente intenta pagar)
begin;
insert into facturas_prov(proveedor_id,empresa_id,monto,numero) values(1,1,500,'A-2');
update ordenes_compra set remito_path='00000000-0000-0000-0000-0000000000f1/remito-x.jpg' where id=(select oc_id from facturas_prov where numero='A-2');
insert into facturas_prov(proveedor_id,empresa_id,monto,numero) values(1,1,300,'A-3');
set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a1',true);
do $$ begin insert into pagos_prov(factura_id,empresa_id,monto) select id,1,500 from facturas_prov where numero='A-2'; perform pg_temp.r('No se paga una OP sin aprobar', false); exception when others then perform pg_temp.r('No se paga una OP sin aprobar', true); end $$;
do $$ begin insert into pagos_prov(factura_id,empresa_id,monto) select id,1,1 from facturas_prov where numero='A-3';
  update pagos_prov set factura_id=(select id from facturas_prov where numero='A-2') where factura_id=(select id from facturas_prov where numero='A-3');
  perform pg_temp.r('No se puede mover un pago a una OP sin aprobar', false); exception when others then perform pg_temp.r('No se puede mover un pago a una OP sin aprobar', true); end $$;
rollback;

-- Funciones internas no expuestas a usuarios
begin; set local role anon;
rollback;
do $$ begin perform pg_temp.r('Usuarios no pueden llamar la función interna oc_op_auto', not has_function_privilege('anon','public.oc_op_auto(public.ordenes_compra)','execute') and not has_function_privilege('authenticated','public.oc_op_auto(public.ordenes_compra)','execute')); end $$;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000f1',true);
do $$ begin insert into docs_proveedor(proveedor_id,nombre,path) values(1,'Constancia de inscripción ARCA','00000000-0000-0000-0000-0000000000f1/mio.jpg'); perform pg_temp.r('Proveedor no sube una constancia de ARCA trucha', false); exception when others then perform pg_temp.r('Proveedor no sube una constancia de ARCA trucha', true); end $$;
rollback;
