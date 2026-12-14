-- Lo que sí tiene que funcionar en Contabilidad (14/12)
\set VERBOSITY terse
create or replace function pg_temp.r(t text, ok boolean) returns void language plpgsql as $$ begin raise notice '% %', case when ok then 'OK   ' else 'FALLA' end, t; end $$;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a1',true);
do $$ declare a bigint; r jsonb; n int; begin
  insert into asientos(empresa_id,descripcion) values(1,'Aporte de capital') returning id into a;
  insert into asiento_lineas(asiento_id,cuenta_id,debe,haber) values(a,(select id from plan_cuentas where codigo='1.1.01'),1000,0),(a,(select id from plan_cuentas where codigo='3.1.01'),0,1000);
  set constraints all immediate; set constraints all deferred;
  perform pg_temp.r('Gerente carga un asiento manual que balancea', (select numero from asientos where id=a)>=1);
  r := generar_asientos(1, '2000-01-01', '2100-01-01');
  perform pg_temp.r('Genera asientos automáticos de su empresa ('||r::text||')', (r->>'creados')::int > 0);
  set constraints all immediate; set constraints all deferred;
  perform pg_temp.r('Todos los asientos balancean', not exists (select 1 from asientos x where x.empresa_id=1 and (select abs(sum(debe)-sum(haber)) from asiento_lineas where asiento_id=x.id) > 0.009));
  select count(*) into n from asientos where empresa_id=1;
  r := generar_asientos(1, '2000-01-01', '2100-01-01');
  perform pg_temp.r('Generar dos veces no duplica', (select count(*) from asientos where empresa_id=1)=n and (r->>'creados')::int=0);
  perform pg_temp.r('La venta va a Deudores, Ventas e IVA débito', exists (select 1 from asientos x join asiento_lineas l on l.asiento_id=x.id join plan_cuentas p on p.id=l.cuenta_id where x.origen='venta' and p.codigo='2.1.02' and l.haber>0));
  update asientos set descripcion='Aporte inicial' where id=a;
  perform pg_temp.r('Edita la descripción de un asiento manual', (select descripcion from asientos where id=a)='Aporte inicial');
end $$;
rollback;
