-- Ataques sobre la copia firmada de remitos de entrega. Requiere remitos-firmados.sql y ataques7 (usuarios de prueba: d3 = Ventas empresa 1).
\set VERBOSITY terse
create or replace function pg_temp.r(t text, ok boolean) returns void language plpgsql as $$ begin raise notice '% %', case when ok then 'OK   ' else 'FALLA' end, t; end $$;
insert into storage.objects (bucket_id,name) values ('tickets','00000000-0000-0000-0000-0000000000d3/remito-firmado.jpg');
insert into remitos_venta (id,empresa_id,cliente_id) values ('72000000-0000-0000-0000-000000000001',1,700),('72000000-0000-0000-0000-000000000002',2,700);
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d3',true);
do $$ begin update remitos_venta set firmado_path='00000000-0000-0000-0000-0000000000d3/remito-firmado.jpg', firmado_por='00000000-0000-0000-0000-0000000000e2' where id='72000000-0000-0000-0000-000000000001';
  perform pg_temp.r('Ventas adjunta la copia firmada (firmado_por = quien la sube)', (select firmado_por from remitos_venta where id='72000000-0000-0000-0000-000000000001')='00000000-0000-0000-0000-0000000000d3'); end $$;
do $$ begin perform pg_temp.r('Ventas ve la copia firmada', (select count(*) from storage.objects where name like '%d3/remito-firmado.jpg')=1); end $$;
do $$ begin update remitos_venta set firmado_path='00000000-0000-0000-0000-0000000000e2/secret2.jpg' where id='72000000-0000-0000-0000-000000000001';
  perform pg_temp.r('No se cuelga la foto de otro como copia firmada', false); exception when others then perform pg_temp.r('No se cuelga la foto de otro como copia firmada', true); end $$;
do $$ begin perform pg_temp.r('La foto ajena sigue invisible', (select count(*) from storage.objects where name like '%e2/secret2.jpg')=0); end $$;
do $$ declare n int; begin update remitos_venta set nro_papel='X' where id='72000000-0000-0000-0000-000000000002'; get diagnostics n=row_count; perform pg_temp.r('Ventas no toca remitos de otra empresa', n=0); exception when others then perform pg_temp.r('Ventas no toca remitos de otra empresa', true); end $$;
commit;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1',true);
do $$ begin perform pg_temp.r('Empleado no ve la copia firmada', (select count(*) from storage.objects where name like '%remito-firmado%')=0); end $$;
rollback;
