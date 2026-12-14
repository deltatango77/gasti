-- Cobranzas con comprobante: uso normal (efectivo y un cheque que paga dos facturas). Requiere ataques10.
\set VERBOSITY terse
create or replace function pg_temp.r(t text, ok boolean) returns void language plpgsql as $$ begin raise notice '% %', case when ok then 'OK   ' else 'FALLA' end, t; end $$;
insert into facturas_venta (id,empresa_id,cliente_id,tipo,punto_venta,numero,neto,iva,total,estado) values
('71000000-0000-0000-0000-000000000011',1,700,'Factura B',7,11,500,0,500,'emitida'),('71000000-0000-0000-0000-000000000012',1,700,'Factura B',7,12,400,0,400,'emitida') on conflict do nothing;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d2',true);
do $$ declare l uuid := gen_random_uuid(); begin
  insert into cobranzas(factura_id,empresa_id,monto,medio,pago_lote,pago_numero,cuenta_id) values('71000000-0000-0000-0000-000000000011',1,500,'Cheque',l,'777',700),('71000000-0000-0000-0000-000000000012',1,400,'Cheque',l,'777',700);
  perform pg_temp.r('Un cheque paga dos facturas (mismo lote)', (select count(*) from cobranzas where pago_lote=l)=2);
  perform pg_temp.r('Las dos facturas quedan cobradas', (select sum(cobrado) from facturas_venta where id in ('71000000-0000-0000-0000-000000000011','71000000-0000-0000-0000-000000000012'))=900);
  perform pg_temp.r('Entra a Tesorería solo', (select count(*) from mov_tes where cobranza_id in (select id from cobranzas where pago_lote=l))=2);
end $$;
do $$ begin insert into cobranzas(factura_id,empresa_id,monto,medio) values('71000000-0000-0000-0000-000000000010',1,100,'Efectivo');
  perform pg_temp.r('Cobranza en efectivo sin foto', (select cobrado from facturas_venta where id='71000000-0000-0000-0000-000000000010')>=100); end $$;
rollback;
