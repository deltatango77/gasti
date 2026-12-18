-- Anticipos a proveedores (anticipos.sql): factura de mercadería sin remito se puede pagar como anticipo, solo quien aprueba.
\set VERBOSITY terse
create or replace function pg_temp.r(t text, ok boolean) returns void language plpgsql as $$ begin raise notice '% %', case when ok then 'OK   ' else 'FALLA' end, t; end $$;
insert into facturas_prov (id,proveedor_id,empresa_id,monto,numero) values ('79000000-0000-0000-0000-000000000001',1,1,1000,'ANT-1');
insert into factura_items (factura_prov_id,descripcion,cantidad,precio_unit,nuevo) values ('79000000-0000-0000-0000-000000000001','Repuesto ANT',2,500,true);
-- tesorería (sin aprobar) de empresa 2
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d2',true);
do $$ begin insert into pagos_prov(factura_id,empresa_id,monto) values('79000000-0000-0000-0000-000000000001',1,100); perform pg_temp.r('Sin remito no se paga normal', false); exception when others then perform pg_temp.r('Sin remito no se paga normal', sqlerrm like '%ANTICIPO%'); end $$;
do $$ begin insert into pagos_prov(factura_id,empresa_id,monto,anticipo) values('79000000-0000-0000-0000-000000000001',1,100,true); perform pg_temp.r('Tesorería sola no autoriza un anticipo', false); exception when others then perform pg_temp.r('Tesorería sola no autoriza un anticipo', true); end $$;
rollback;
-- admin
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a1',true);
do $$ begin insert into pagos_prov(factura_id,empresa_id,monto,anticipo,medio) values('79000000-0000-0000-0000-000000000001',1,300,true,'E-cheq');
  perform pg_temp.r('Admin paga un anticipo sin remito', (select pagado from facturas_prov where numero='ANT-1')=300);
exception when others then perform pg_temp.r('Admin paga un anticipo sin remito: '||sqlerrm, false); end $$;
do $$ begin update pagos_prov set anticipo=false where factura_id='79000000-0000-0000-0000-000000000001'; perform pg_temp.r('Un anticipo no se pasa a pago normal sin remito', false); exception when others then perform pg_temp.r('Un anticipo no se pasa a pago normal sin remito', true); end $$;
rollback;
