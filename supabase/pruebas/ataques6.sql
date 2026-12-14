-- Ataques sobre Contabilidad (14/12)
\set VERBOSITY terse
create or replace function pg_temp.r(t text, ok boolean) returns void language plpgsql as $$ begin raise notice '% %', case when ok then 'OK   ' else 'FALLA' end, t; end $$;
-- datos: un asiento automático de empresa 2 (generado como sistema)
select generar_asientos(2, '2000-01-01', '2100-01-01');
do $$ begin perform pg_temp.r('Se generaron asientos automáticos de prueba', (select count(*) from asientos where empresa_id=2 and origen<>'manual')>0); end $$;

begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1',true);
do $$ begin perform pg_temp.r('Empleado no ve el plan de cuentas ni asientos', (select count(*) from plan_cuentas)+(select count(*) from asientos)+(select count(*) from asiento_lineas)=0); end $$;
do $$ begin perform generar_asientos(1, '2000-01-01', '2100-01-01'); perform pg_temp.r('Empleado no genera asientos', false); exception when others then perform pg_temp.r('Empleado no genera asientos', true); end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000f1',true);
do $$ begin perform pg_temp.r('Proveedor no ve la contabilidad', (select count(*) from asientos)+(select count(*) from plan_cuentas)=0); end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000c1',true);
do $$ begin perform pg_temp.r('Contadora ve el plan y no los asientos de otra empresa', (select count(*) from plan_cuentas)>0 and (select count(*) from asientos where empresa_id=2)=0 and (select count(*) from asiento_lineas l join asientos a on a.id=l.asiento_id where a.empresa_id=2)=0); end $$;
do $$ begin insert into asientos(empresa_id,descripcion) values(2,'x'); perform pg_temp.r('Contadora no carga asientos de otra empresa', false); exception when others then perform pg_temp.r('Contadora no carga asientos de otra empresa', true); end $$;
do $$ begin insert into cuentas_tes(empresa_id,nombre,tipo) values(1,'x','caja'); perform pg_temp.r('Contadora no crea cuentas de banco ni caja', false); exception when others then perform pg_temp.r('Contadora no crea cuentas de banco ni caja', true); end $$;
rollback;

-- Gerente empresa 1
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a1',true);
do $$ begin perform pg_temp.r('Gerente no ve asientos de otra empresa', (select count(*) from asientos where empresa_id=2)=0); end $$;
do $$ begin perform generar_asientos(2, '2000-01-01', '2100-01-01'); perform pg_temp.r('Gerente no genera asientos de otra empresa', false); exception when others then perform pg_temp.r('Gerente no genera asientos de otra empresa', true); end $$;
do $$ declare n int; begin update plan_cuentas set nombre='x'; get diagnostics n=row_count; perform pg_temp.r('Gerente no cambia el plan de cuentas', n=0); end $$;
do $$ begin insert into asientos(empresa_id,descripcion,origen,origen_id) values(1,'Venta trucha','venta','abc'); perform pg_temp.r('Gerente no inventa un asiento automático', false); exception when others then perform pg_temp.r('Gerente no inventa un asiento automático', true); end $$;
do $$ declare a bigint; begin insert into asientos(empresa_id,descripcion) values(1,'Solo debe') returning id into a;
  insert into asiento_lineas(asiento_id,cuenta_id,debe) values(a,(select id from plan_cuentas where codigo='1.1.01'),100), (a,(select id from plan_cuentas where codigo='3.1.01'),50);
  set constraints all immediate; perform pg_temp.r('No se guarda un asiento que no balancea', false); exception when others then perform pg_temp.r('No se guarda un asiento que no balancea', true); end $$;
do $$ declare a bigint; begin insert into asientos(empresa_id,descripcion) values(1,'Cuenta madre') returning id into a;
  insert into asiento_lineas(asiento_id,cuenta_id,debe) values(a,(select id from plan_cuentas where codigo='1'),100); perform pg_temp.r('No se imputa a una cuenta no imputable', false); exception when others then perform pg_temp.r('No se imputa a una cuenta no imputable', true); end $$;
do $$ declare a bigint; begin insert into asientos(empresa_id,descripcion) values(1,'Vacío') returning id into a; set constraints all immediate; perform pg_temp.r('No se guarda un asiento sin líneas', false); exception when others then perform pg_temp.r('No se guarda un asiento sin líneas', true); end $$;
do $$ begin insert into asientos(empresa_id,descripcion) values(2,'Otra'); perform pg_temp.r('Gerente no carga asientos en otra empresa', false); exception when others then perform pg_temp.r('Gerente no carga asientos en otra empresa', true); end $$;
rollback;

-- Admin: los automáticos no se editan a mano
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',true);
do $$ declare a bigint; begin select id into a from asientos where empresa_id=2 and origen<>'manual' limit 1;
  begin update asiento_lineas set debe=debe+1 where asiento_id=a and debe>0; perform pg_temp.r('Ni el admin edita líneas de un asiento automático', false); exception when others then perform pg_temp.r('Ni el admin edita líneas de un asiento automático', true); end;
  begin update asientos set fecha='2000-01-01' where id=a; perform pg_temp.r('Ni el admin cambia la fecha de un asiento automático', false); exception when others then perform pg_temp.r('Ni el admin cambia la fecha de un asiento automático', true); end;
  begin update asientos set origen='manual' where id=a; perform pg_temp.r('Ni el admin pasa un automático a manual', false); exception when others then perform pg_temp.r('Ni el admin pasa un automático a manual', true); end;
  delete from asientos where id=a; perform pg_temp.r('El admin puede borrar un automático para rehacerlo', (select count(*) from asientos where id=a)=0);
end $$;
rollback;
begin; set local role anon;
do $$ begin perform generar_asientos(1, '2000-01-01', '2100-01-01'); perform pg_temp.r('Sin login no se generan asientos', false); exception when others then perform pg_temp.r('Sin login no se generan asientos', true); end $$;
rollback;
