-- Revisión 4 (16/12): dos caminos (mitad del IVA y constancia del proveedor), contabilidad conectada, asesores privados y tope de IA.
-- Requiere todo lo anterior + conexiones.sql, dos-caminos.sql, asesores.sql (y seguridad-4.sql para que pase).
\set VERBOSITY terse
create or replace function pg_temp.r(t text, ok boolean) returns void language plpgsql as $$ begin raise notice '% %', case when ok then 'OK   ' else 'FALLA' end, t; end $$;
update proveedores set arca_estado='ok' where id in (1,2);
delete from docs_proveedor where proveedor_id in (1,2) and nombre like 'Constancia%';
insert into storage.objects (bucket_id,name) values ('tickets','00000000-0000-0000-0000-0000000000f1/c1.pdf'),('tickets','00000000-0000-0000-0000-0000000000f2/c2.pdf');

-- 1) PROVEEDOR: la constancia que habilita a subir facturas
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000f1',true);
do $$ begin insert into facturas_prov(proveedor_id,empresa_id,monto,numero) values(1,1,10,'P15-0'); perform pg_temp.r('Proveedor sin constancia no sube facturas', false); exception when others then perform pg_temp.r('Proveedor sin constancia no sube facturas', true); end $$;
do $$ begin insert into docs_proveedor(proveedor_id,doc_id,nombre,path,vence) values(1,1,'Constancia de inscripción ARCA','00000000-0000-0000-0000-0000000000f1/c1.pdf','2099-01-01'); exception when others then null; end $$;
do $$ begin perform pg_temp.r('Proveedor no se fabrica una "constancia de ARCA" que vence en 2099', constancia_vigente(1) is null or constancia_vigente(1) <= current_date + 90); end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000f1',true);
do $$ begin insert into docs_proveedor(id,proveedor_id,nombre,path,vence,estado) overriding system value values(1500,1,'Constancia de inscripción del proveedor','00000000-0000-0000-0000-0000000000f1/c1.pdf','2099-01-01','aprobado');
  perform pg_temp.r('La constancia que sube el proveedor queda pendiente (no se autoaprueba)', (select estado from docs_proveedor where id=1500)='pendiente' and constancia_vigente(1) is null); end $$;
do $$ begin insert into facturas_prov(proveedor_id,empresa_id,monto,numero) values(1,1,10,'P15-1'); perform pg_temp.r('Con la constancia pendiente todavía no sube facturas', false); exception when others then perform pg_temp.r('Con la constancia pendiente todavía no sube facturas', true); end $$;
do $$ declare n int; begin update docs_proveedor set estado='aprobado', vence='2099-01-01' where id=1500; get diagnostics n=row_count; perform pg_temp.r('Proveedor no aprueba su propia constancia', n=0); end $$;
do $$ begin perform pg_temp.r('Proveedor no consulta la constancia de otro proveedor', constancia_vigente(2) is null); end $$;
commit;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1',true);
do $$ declare n int; begin update docs_proveedor set estado='aprobado' where id=1500; get diagnostics n=row_count; perform pg_temp.r('Un empleado no aprueba constancias', n=0); end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000c1',true);
do $$ declare n int; begin update docs_proveedor set estado='aprobado' where id=1500; get diagnostics n=row_count; perform pg_temp.r('La contadora no aprueba constancias', n=0); end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1',true);
do $$ declare n int; begin update docs_proveedor set path='00000000-0000-0000-0000-0000000000e2/secret2.jpg', proveedor_id=2 where id=1500; perform pg_temp.r('Compras no cambia el archivo ni el proveedor de la constancia', (select proveedor_id=1 and path like '%f1/c1.pdf' from docs_proveedor where id=1500)); end $$;
do $$ begin update docs_proveedor set estado='aprobado', vence=current_date+5000 where id=1500;
  perform pg_temp.r('Compras aprueba y fija el vencimiento (como mucho un año)', (select estado='aprobado' and vence=current_date+365 and revisado_por='00000000-0000-0000-0000-0000000000d1' from docs_proveedor where id=1500)); end $$;
do $$ declare n int; begin update docs_proveedor set estado='aprobado' where proveedor_id=1 and nombre<>'Constancia de inscripción del proveedor'; get diagnostics n=row_count; perform pg_temp.r('Compras no aprueba otros documentos (eso sigue siendo del admin)', n=0); end $$;
commit;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000f1',true);
do $$ begin insert into facturas_prov(proveedor_id,empresa_id,monto,numero) values(1,1,10,'P15-1'); perform pg_temp.r('Con la constancia aprobada sí sube la factura', true); exception when others then perform pg_temp.r('Con la constancia aprobada sí sube la factura: '||sqlerrm, false); end $$;
do $$ declare n int; begin update docs_proveedor set vence='2099-01-01' where proveedor_id=1; get diagnostics n=row_count; perform pg_temp.r('Proveedor no estira el vencimiento', n=0); end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1',true);
do $$ begin update docs_proveedor set estado='rechazado', motivo='no se lee' where id=1500; end $$;
commit;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000f1',true);
do $$ begin perform pg_temp.r('Constancia rechazada: deja de valer', constancia_vigente(1) is null); end $$;
rollback;

-- 2) EMPLEADO: mitad del IVA
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1',true);
do $$ begin insert into gastos (empresa_id,comercio,cuit,categoria,tipo_comprobante,nro_comprobante,monto,iva,medio_pago,beneficio) values (1,'Coto','30-54808315-6','Supermercado','Factura A','0001-00001234',12100,2100,'beneficio_iva',999999);
  perform pg_temp.r('El empleado no elige cuánto le devuelven (beneficio = mitad del IVA)', (select beneficio from gastos where nro_comprobante='0001-00001234')=1050); end $$;
do $$ begin insert into gastos (empresa_id,comercio,cuit,categoria,tipo_comprobante,nro_comprobante,monto,iva,medio_pago) values (1,'Coto','30548083156','Supermercado','Factura A','1-1234',12100,2100,'beneficio_iva');
  perform pg_temp.r('La misma factura no se cobra dos veces', false); exception when others then perform pg_temp.r('La misma factura no se cobra dos veces', true); end $$;
do $$ begin insert into gastos (empresa_id,comercio,categoria,tipo_comprobante,monto,iva,medio_pago) values (1,'YPF','Combustible','Factura A',12100,2100,'beneficio_iva');
  perform pg_temp.r('Sin número de factura no hay devolución de IVA', false); exception when others then perform pg_temp.r('Sin número de factura no hay devolución de IVA', true); end $$;
do $$ begin insert into gastos (empresa_id,comercio,categoria,tipo_comprobante,nro_comprobante,monto,iva,medio_pago) values (1,'Joyería','Otros','Factura A','9-9',12100,2100,'beneficio_iva');
  perform pg_temp.r('Solo super y combustible', false); exception when others then perform pg_temp.r('Solo super y combustible', true); end $$;
do $$ begin insert into gastos (empresa_id,comercio,categoria,tipo_comprobante,nro_comprobante,monto,iva,medio_pago) values (2,'Coto','Supermercado','Factura A','9-10',12100,2100,'beneficio_iva');
  perform pg_temp.r('No se carga en una empresa ajena', false); exception when others then perform pg_temp.r('No se carga en una empresa ajena', true); end $$;
commit;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e2',true);
do $$ begin insert into gastos (empresa_id,comercio,cuit,categoria,tipo_comprobante,nro_comprobante,monto,iva,medio_pago) values (2,'Coto','30-54808315-6','Supermercado','Factura A','0001-00001234',12100,2100,'beneficio_iva');
  perform pg_temp.r('Otro empleado tampoco cobra la misma factura', false); exception when others then perform pg_temp.r('Otro empleado tampoco cobra la misma factura', true); end $$;
rollback;

-- 3) CONTABILIDAD CONECTADA: la anulación no se borra ni se fabrica
update gastos set estado='aprobado' where nro_comprobante='0001-00001234';
select generar_asientos(1, current_date - 60, current_date + 1);
update gastos set estado='rechazado', motivo='prueba 15' where nro_comprobante='0001-00001234';
do $$ begin perform pg_temp.r('(preparación) rechazar el gasto hizo la anulación', exists (select 1 from asientos where origen='anulacion' and origen_id like 'gasto:%')); end $$;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000c1',true);
do $$ declare n int; begin delete from asientos where origen='anulacion' and empresa_id=1; get diagnostics n=row_count; perform pg_temp.r('Contadora no borra un asiento de anulación (quedaría el gasto rechazado en los libros)', n=0); exception when others then perform pg_temp.r('Contadora no borra un asiento de anulación (quedaría el gasto rechazado en los libros)', true); end $$;
do $$ declare n int; begin delete from asientos a where origen='gasto' and exists (select 1 from asientos b where b.origen='anulacion' and b.origen_id='gasto:'||a.origen_id); get diagnostics n=row_count; perform pg_temp.r('Contadora no borra el original de un asiento ya anulado', n=0); exception when others then perform pg_temp.r('Contadora no borra el original de un asiento ya anulado', true); end $$;
do $$ begin perform contra_asiento('gasto','x','y'); perform pg_temp.r('Nadie llama a mano al contra-asiento', false); exception when others then perform pg_temp.r('Nadie llama a mano al contra-asiento', true); end $$;
do $$ begin insert into asientos(empresa_id,descripcion,origen,origen_id) values(1,'trucho','anulacion','venta:x'); perform pg_temp.r('Nadie fabrica una anulación', false); exception when others then perform pg_temp.r('Nadie fabrica una anulación', true); end $$;
rollback;

-- 4) ASESORES PRIVADOS: solo el dueño (mail en asesores_acceso)
delete from asesores_acceso; insert into asesores_acceso values ('admin@x.com');
insert into storage.objects (bucket_id,name) values ('asesores','00000000-0000-0000-0000-00000000000a/charla.pdf');
insert into asesores_mensajes (usuario,agente,rol,contenido) values ('00000000-0000-0000-0000-00000000000a','chief','user','plan secreto');
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a1',true); select set_config('request.jwt.claims','{"email":"ger@x.com"}',true);
do $$ begin perform pg_temp.r('Gerente no ve charlas, asesores propios ni archivos del dueño', (select count(*) from asesores_mensajes)+(select count(*) from asesores_propios)+(select count(*) from storage.objects where bucket_id='asesores')=0 and not es_dueno()); end $$;
do $$ begin insert into asesores_mensajes (usuario,agente,rol,contenido) values (auth.uid(),'chief','user','hola'); perform pg_temp.r('Gerente no usa los asesores', false); exception when others then perform pg_temp.r('Gerente no usa los asesores', true); end $$;
do $$ begin insert into asesores_acceso values ('ger@x.com'); perform pg_temp.r('Gerente no se agrega como dueño', false); exception when others then perform pg_temp.r('Gerente no se agrega como dueño', true); end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a1',true); select set_config('request.jwt.claims','{"email":"ADMIN@x.com"}',true);
do $$ begin perform pg_temp.r('Con el mail del dueño pero otro usuario: no ve las charlas del dueño', (select count(*) from asesores_mensajes)=0 and (select count(*) from storage.objects where bucket_id='asesores')=0); end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',true); select set_config('request.jwt.claims','{"email":"admin@x.com"}',true);
do $$ begin perform pg_temp.r('El dueño ve su charla y su archivo', (select count(*) from asesores_mensajes)=1 and (select count(*) from storage.objects where bucket_id='asesores')=1); end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1',true);
do $$ begin perform pg_temp.r('Los archivos de asesores no se abren por la carpeta de tickets', (select count(*) from storage.objects where name like '%charla.pdf')=0); end $$;
rollback;

-- 5) TOPE DE IA (leer-ticket): usuario dado de baja no lee más; nadie se pasa del tope
update perfiles set activo=false where id='00000000-0000-0000-0000-0000000000e2';
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e2',true);
do $$ begin perform usar_ia('ticket'); perform pg_temp.r('Usuario dado de baja no usa la IA', false); exception when others then perform pg_temp.r('Usuario dado de baja no usa la IA', true); end $$;
rollback;
update perfiles set activo=true where id='00000000-0000-0000-0000-0000000000e2';
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000f1',true);
do $$ declare i int := 0; begin loop perform usar_ia('factura'); i := i + 1; exit when i > 500; end loop; perform pg_temp.r('Proveedor no lee facturas sin límite', false);
  exception when others then perform pg_temp.r('Proveedor no lee facturas sin límite (frenó en '||i||')', i between 1 and 100); end $$;
do $$ begin perform pg_temp.r('Nadie ve ni borra el registro de uso', (select count(*) from uso_ia)=0); exception when others then perform pg_temp.r('Nadie ve ni borra el registro de uso', true); end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1',true);
do $$ begin perform usar_ia('ticket'); perform pg_temp.r('Empleado activo sí usa la IA', true); exception when others then perform pg_temp.r('Empleado activo sí usa la IA: '||sqlerrm, false); end $$;
rollback;

-- 6) Lo cargado antes de la regla (sin CUIT ni número) se sigue pudiendo aprobar
alter table gastos disable trigger gasto_beneficio;
insert into gastos (id,usuario_id,empresa_id,comercio,categoria,tipo_comprobante,monto,iva,medio_pago,beneficio) values ('15500000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000000e1',1,'Shell viejo','Combustible','Factura A',1210,210,'beneficio_iva',105);
alter table gastos enable trigger gasto_beneficio;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',true);
do $$ begin update gastos set estado='aprobado' where id='15500000-0000-0000-0000-000000000001';
  perform pg_temp.r('Un gasto viejo de mitad del IVA se aprueba igual', (select estado from gastos where id='15500000-0000-0000-0000-000000000001')='aprobado'); exception when others then perform pg_temp.r('Un gasto viejo de mitad del IVA se aprueba igual: '||sqlerrm, false); end $$;
rollback;
