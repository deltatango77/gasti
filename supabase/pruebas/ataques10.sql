-- Ataques sobre cobranzas con comprobante (cheque, e-cheq, transferencia). Requiere cobros.sql y ataques7 (usuarios de prueba).
\set VERBOSITY terse
create or replace function pg_temp.r(t text, ok boolean) returns void language plpgsql as $$ begin raise notice '% %', case when ok then 'OK   ' else 'FALLA' end, t; end $$;
insert into storage.objects (bucket_id,name) values ('tickets','00000000-0000-0000-0000-0000000000d2/cheque1.jpg'),('tickets','00000000-0000-0000-0000-0000000000d2/cheque2.jpg');
insert into facturas_venta (id,empresa_id,cliente_id,tipo,punto_venta,numero,neto,iva,total,estado) values
('71000000-0000-0000-0000-000000000010',1,700,'Factura B',7,10,1000,0,1000,'emitida') on conflict do nothing;

-- TESORERÍA (empresa 1)
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d2',true);
do $$ begin insert into cobranzas(factura_id,empresa_id,monto,medio,foto_path,pago_banco,pago_numero,pago_fecha_cobro) values('71000000-0000-0000-0000-000000000010',1,300,'Cheque','00000000-0000-0000-0000-0000000000d2/cheque1.jpg','Galicia','123','2027-01-15');
  perform pg_temp.r('Tesorería carga cobranza con foto de cheque propia', (select creado_por from cobranzas where pago_numero='123')='00000000-0000-0000-0000-0000000000d2'); end $$;
do $$ begin perform pg_temp.r('Tesorería ve la foto del cheque que cargó', (select count(*) from storage.objects where name like '%d2/cheque1.jpg')=1); end $$;
do $$ begin insert into cobranzas(factura_id,empresa_id,monto,medio,foto_path) values('71000000-0000-0000-0000-000000000010',1,10,'Cheque','00000000-0000-0000-0000-0000000000e2/secret2.jpg');
  perform pg_temp.r('No se puede colgar la foto de otro en una cobranza', false); exception when others then perform pg_temp.r('No se puede colgar la foto de otro en una cobranza', true); end $$;
do $$ begin perform pg_temp.r('Foto ajena sigue invisible', (select count(*) from storage.objects where name like '%e2/secret2.jpg')=0); end $$;
do $$ begin insert into cobranzas(factura_id,empresa_id,monto,medio,creado_por,foto_path) values('71000000-0000-0000-0000-000000000010',1,20,'E-cheq','00000000-0000-0000-0000-0000000000e2','00000000-0000-0000-0000-0000000000d2/cheque2.jpg');
  perform pg_temp.r('creado_por no se puede falsear', (select creado_por from cobranzas where monto=20 and medio='E-cheq')='00000000-0000-0000-0000-0000000000d2'); exception when others then perform pg_temp.r('creado_por no se puede falsear', true); end $$;
do $$ begin update cobranzas set foto_path='00000000-0000-0000-0000-0000000000e2/secret2.jpg' where pago_numero='123';
  perform pg_temp.r('No se cambia la foto de una cobranza', false); exception when others then perform pg_temp.r('No se cambia la foto de una cobranza', true); end $$;
do $$ begin insert into cobranzas(factura_id,empresa_id,monto,medio) values('71000000-0000-0000-0000-000000000010',1,5000,'Efectivo');
  perform pg_temp.r('No se cobra más que el saldo', false); exception when others then perform pg_temp.r('No se cobra más que el saldo', true); end $$;
commit;

-- EMPLEADO: no ve cobranzas ni la foto
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1',true);
do $$ begin perform pg_temp.r('Empleado no ve cobranzas ni fotos de cheques', (select count(*) from cobranzas)=0 and (select count(*) from storage.objects where name like '%d2/cheque%')=0); end $$;
do $$ begin insert into cobranzas(factura_id,empresa_id,monto,medio) values('71000000-0000-0000-0000-000000000010',1,1,'Efectivo');
  perform pg_temp.r('Empleado no registra cobranzas', false); exception when others then perform pg_temp.r('Empleado no registra cobranzas', true); end $$;
rollback;
