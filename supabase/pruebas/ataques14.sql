-- Ataques sobre dos-caminos.sql: mitad del IVA del empleado y constancia de ARCA del proveedor.
\set VERBOSITY terse
create or replace function pg_temp.r(t text, ok boolean) returns void language plpgsql as $$ begin raise notice '% %', case when ok then 'OK   ' else 'FALLA' end, t; end $$;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1',true);
do $$ begin insert into gastos (empresa_id,comercio,categoria,tipo_comprobante,monto,iva,medio_pago,cuit,nro_comprobante) values (1,'Restaurante','Comida','Factura A',1210,210,'beneficio_iva','30-54808315-6','0009-00000001');
  perform pg_temp.r('Mitad del IVA: no en comida', false); exception when others then perform pg_temp.r('Mitad del IVA: no en comida', true); end $$;
do $$ begin insert into gastos (empresa_id,comercio,categoria,tipo_comprobante,monto,iva,medio_pago,cuit,nro_comprobante) values (1,'Super','Supermercado','Factura B',1210,210,'beneficio_iva','30-54808315-6','0009-00000002');
  perform pg_temp.r('Mitad del IVA: no con factura B', false); exception when others then perform pg_temp.r('Mitad del IVA: no con factura B', true); end $$;
do $$ begin insert into gastos (empresa_id,comercio,categoria,tipo_comprobante,monto,iva,medio_pago,cuit,nro_comprobante) values (1,'Super','Supermercado','Factura A',1000,900,'beneficio_iva','30-54808315-6','0009-00000003');
  perform pg_temp.r('Mitad del IVA: no se infla el IVA', false); exception when others then perform pg_temp.r('Mitad del IVA: no se infla el IVA', true); end $$;
do $$ declare b numeric; begin insert into gastos (id,empresa_id,comercio,categoria,tipo_comprobante,monto,iva,medio_pago,beneficio,cuit,nro_comprobante) values ('14000000-0000-0000-0000-000000000001',1,'YPF','Combustible','Factura A',12100,2100,'beneficio_iva',999999,'30-54808315-6','0009-00000004');
  select beneficio into b from gastos where id='14000000-0000-0000-0000-000000000001';
  perform pg_temp.r('Mitad del IVA: el monto lo calcula el sistema (no se elige)', b = 1050); end $$;
do $$ declare b numeric; begin update gastos set beneficio = 500000 where id='14000000-0000-0000-0000-000000000001';
  select beneficio into b from gastos where id='14000000-0000-0000-0000-000000000001';
  perform pg_temp.r('Mitad del IVA: no se cambia a mano', b = 1050); end $$;
do $$ declare b numeric; begin update gastos set medio_pago='propio' where id='14000000-0000-0000-0000-000000000001';
  select beneficio into b from gastos where id='14000000-0000-0000-0000-000000000001';
  perform pg_temp.r('Si deja de ser compra personal, no queda beneficio', b is null); end $$;
commit;
-- Proveedor 2 no tiene constancia
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000f2',true);
do $$ begin insert into facturas_prov (proveedor_id,empresa_id,monto,numero) values (2,2,500,'SIN-CONST');
  perform pg_temp.r('Proveedor sin constancia no sube factura', false); exception when others then perform pg_temp.r('Proveedor sin constancia no sube factura', true); end $$;
insert into storage.objects (bucket_id,name) values ('tickets','00000000-0000-0000-0000-0000000000f2/constancia-a.jpg') on conflict do nothing;
do $$ begin insert into docs_proveedor (proveedor_id,nombre,path,vence) values (2,'Constancia de inscripción del proveedor','00000000-0000-0000-0000-0000000000f2/constancia-a.jpg', current_date - 3);
  perform pg_temp.r('No acepta una constancia vencida', false); exception when others then perform pg_temp.r('No acepta una constancia vencida', true); end $$;
do $$ declare v date; begin insert into docs_proveedor (proveedor_id,nombre,path,vence) values (2,'Constancia de inscripción del proveedor','00000000-0000-0000-0000-0000000000f2/constancia-a.jpg', current_date + 3000) returning vence into v;
  perform pg_temp.r('La vigencia no se estira más de 90 días', v <= current_date + 90); end $$;
do $$ declare v date; begin update docs_proveedor set vence = current_date + 3000 where proveedor_id = 2 and nombre = 'Constancia de inscripción del proveedor';
  select max(vence) into v from docs_proveedor where proveedor_id = 2;
  perform pg_temp.r('El proveedor no cambia la vigencia después', v <= current_date + 90); end $$;
do $$ begin insert into facturas_prov (proveedor_id,empresa_id,monto,numero) values (2,2,500,'CON-CONST');
  perform pg_temp.r('Con la constancia sin aprobar todavía no sube la factura (seguridad-4)', false); exception when others then perform pg_temp.r('Con la constancia sin aprobar todavía no sube la factura (seguridad-4)', true); end $$;
do $$ begin perform pg_temp.r('El proveedor no averigua la constancia de otro', constancia_vigente(1) is null); end $$;
do $$ begin insert into docs_proveedor (proveedor_id,nombre,path) values (2,'Constancia de inscripción ARCA','00000000-0000-0000-0000-0000000000f2/constancia-a.jpg');
  perform pg_temp.r('El proveedor no hace pasar la suya por la que baja la empresa', false); exception when others then perform pg_temp.r('El proveedor no hace pasar la suya por la que baja la empresa', true); end $$;
commit;
-- Constancia rechazada por administración = no vale
update docs_proveedor set estado = 'rechazado' where proveedor_id = 2;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000f2',true);
do $$ begin insert into facturas_prov (proveedor_id,empresa_id,monto,numero) values (2,2,500,'RECH-CONST');
  perform pg_temp.r('Constancia rechazada: no sube factura', false); exception when others then perform pg_temp.r('Constancia rechazada: no sube factura', true); end $$;
commit;
-- Empleado de Compras o admin cargan facturas sin constancia (la pide solo al proveedor)
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',true);
do $$ begin insert into facturas_prov (proveedor_id,empresa_id,monto,numero) values (2,2,700,'ADM-CARGA');
  perform pg_temp.r('Admin carga facturas de proveedor sin pedir constancia', true); exception when others then perform pg_temp.r('Admin carga facturas de proveedor sin pedir constancia: ' || sqlerrm, false); end $$;
commit;
