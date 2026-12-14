-- Lo que sí tiene que funcionar en Ventas (14/12)
\set VERBOSITY terse
create or replace function pg_temp.r(t text, ok boolean) returns void language plpgsql as $$ begin raise notice '% %', case when ok then 'OK   ' else 'FALLA' end, t; end $$;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a1',true);
do $$ declare c bigint; f uuid; begin
  insert into clientes(nombre,cuit) values('Nuevo Cliente','30-66666666-6') returning id into c;
  perform pg_temp.r('Gerente da de alta un cliente', c is not null);
  insert into facturas_venta(empresa_id,cliente_id,tipo,punto_venta,numero,neto,iva,total) values(1,c,'Factura A',5,1,10000,2100,12100) returning id into f;
  perform pg_temp.r('Gerente carga una factura de venta', f is not null);
  insert into cobranzas(factura_id,empresa_id,monto,medio) values(f,1,5000,'Transferencia');
  perform pg_temp.r('Cobranza parcial actualiza lo cobrado', (select cobrado from facturas_venta where id=f)=5000);
  insert into cobranzas(factura_id,empresa_id,monto) values(f,1,7100);
  perform pg_temp.r('Cobranza total la deja cobrada', (select cobrado=total from facturas_venta where id=f));
  delete from cobranzas where factura_id=f and monto=7100;
  perform pg_temp.r('Borrar una cobranza recalcula', (select cobrado from facturas_venta where id=f)=5000);
  update facturas_venta set concepto='Servicio' where id=f;
  perform pg_temp.r('Gerente edita una factura sin CAE', (select concepto from facturas_venta where id=f)='Servicio');
  delete from cobranzas where factura_id=f; update facturas_venta set estado='anulada' where id=f;
  perform pg_temp.r('Anula una factura sin cobranzas', (select estado from facturas_venta where id=f)='anulada');
  insert into facturas_venta(empresa_id,cliente_id,tipo,punto_venta,numero,neto,iva,total) values(1,c,'Factura A',5,1,10,2.1,12.1);
  perform pg_temp.r('El número de una anulada se puede volver a usar', true);
  insert into facturas_venta(empresa_id,cliente_id,tipo,neto,iva,total) values(1,c,'Nota de crédito A',100,21,121);
  perform pg_temp.r('Carga nota de crédito', true);
end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',true);
do $$ begin update empresas set cuit='30-70000000-1', punto_venta=5 where id=1; perform pg_temp.r('Admin carga CUIT y punto de venta de la empresa', (select punto_venta from empresas where id=1)=5); end $$;
rollback;
