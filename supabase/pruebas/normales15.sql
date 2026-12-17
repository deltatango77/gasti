-- Uso normal de dos-caminos.sql: mitad del IVA en la contabilidad.
\set VERBOSITY terse
create or replace function pg_temp.r(t text, ok boolean) returns void language plpgsql as $$ begin raise notice '% %', case when ok then 'OK   ' else 'FALLA' end, t; end $$;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1',true);
insert into gastos (id,empresa_id,fecha,comercio,categoria,tipo_comprobante,monto,iva,medio_pago,cuit,nro_comprobante) values ('15000000-0000-0000-0000-000000000001',1,'2026-11-10','Coto','Supermercado','Factura A',24200,4200,'beneficio_iva','30-54808315-6','0009-00000005');
commit;
update gastos set estado='aprobado' where id='15000000-0000-0000-0000-000000000001';
do $$ begin perform pg_temp.r('Supermercado factura A: mitad del IVA = 2100', (select beneficio from gastos where id='15000000-0000-0000-0000-000000000001') = 2100); end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',false);
select generar_asientos(1,'2026-11-10','2026-11-10');
do $$ declare a bigint := (select id from asientos where origen='gasto' and origen_id='15000000-0000-0000-0000-000000000001');
begin
  perform pg_temp.r('Asiento: IVA crédito fiscal 4200', (select sum(debe) from asiento_lineas l join plan_cuentas c on c.id=l.cuenta_id where l.asiento_id=a and c.codigo like '1.%') = 4200);
  perform pg_temp.r('Asiento: al empleado 2100', (select sum(haber) from asiento_lineas l join plan_cuentas c on c.id=l.cuenta_id where l.asiento_id=a and c.codigo='2.1.03') = 2100);
  perform pg_temp.r('Asiento: la compra va como gasto para Ganancias (20000 neto)', (select sum(debe) from asiento_lineas l join plan_cuentas c on c.id=l.cuenta_id where l.asiento_id=a and c.codigo like '5.%') = 20000);
  perform pg_temp.r('Asiento balanceado', (select sum(debe)-sum(haber) from asiento_lineas where asiento_id=a) = 0);
end $$;
