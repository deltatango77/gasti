-- Ataques sobre Tesorería (14/12): cuentas, movimientos, extracto y conciliación
\set VERBOSITY terse
create or replace function pg_temp.r(t text, ok boolean) returns void language plpgsql as $$ begin raise notice '% %', case when ok then 'OK   ' else 'FALLA' end, t; end $$;
-- datos: cuenta de empresa 1 y de empresa 2, con un movimiento conciliado en la 2
insert into cuentas_tes (id,empresa_id,nombre,saldo_inicial) overriding system value values (1,1,'Banco Uno',1000),(2,2,'Banco Dos',5000) on conflict do nothing;
alter table cuentas_tes alter column id restart with 100;
insert into mov_tes (id,cuenta_id,empresa_id,tipo,monto,descripcion) overriding system value values (1,2,2,'egreso',300,'Comisión'),(2,1,1,'ingreso',50,'Depósito') on conflict do nothing;
alter table mov_tes alter column id restart with 100;
insert into extracto_tes (cuenta_id,empresa_id,fecha,descripcion,monto,mov_id) values (2,2,current_date,'COMISION',-300,1);

-- Empleado y proveedor
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1',true);
do $$ begin perform pg_temp.r('Empleado no ve cuentas, movimientos ni extractos', (select count(*) from cuentas_tes)+(select count(*) from mov_tes)+(select count(*) from extracto_tes)=0); end $$;
do $$ begin insert into mov_tes(cuenta_id,empresa_id,tipo,monto) values(1,1,'ingreso',1); perform pg_temp.r('Empleado no carga movimientos', false); exception when others then perform pg_temp.r('Empleado no carga movimientos', true); end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000f1',true);
do $$ begin perform pg_temp.r('Proveedor no ve la tesorería', (select count(*) from cuentas_tes)+(select count(*) from mov_tes)=0); end $$;
rollback;

-- Contadora (empresa 1)
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000c1',true);
do $$ begin perform pg_temp.r('Contadora ve las cuentas de su empresa y no las de otra', (select count(*) from cuentas_tes where empresa_id=1)=1 and (select count(*) from cuentas_tes where empresa_id=2)=0); end $$;
do $$ begin insert into mov_tes(cuenta_id,empresa_id,tipo,monto) values(1,1,'ingreso',1); perform pg_temp.r('Contadora no carga movimientos', false); exception when others then perform pg_temp.r('Contadora no carga movimientos', true); end $$;
do $$ declare n int; begin update cuentas_tes set saldo_inicial=0; get diagnostics n=row_count; perform pg_temp.r('Contadora no cambia saldos', n=0); end $$;
rollback;

-- Gerente de empresa 1
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a1',true);
do $$ begin perform pg_temp.r('Gerente no ve cuentas ni movimientos de otra empresa', (select count(*) from cuentas_tes where empresa_id=2)+(select count(*) from mov_tes where empresa_id=2)+(select count(*) from extracto_tes where empresa_id=2)=0); end $$;
do $$ begin insert into mov_tes(cuenta_id,empresa_id,tipo,monto) values(2,1,'egreso',999); perform pg_temp.r('Gerente no carga movimientos en la cuenta de otra empresa (aunque diga empresa 1)', false); exception when others then perform pg_temp.r('Gerente no carga movimientos en la cuenta de otra empresa (aunque diga empresa 1)', true); end $$;
do $$ begin insert into cuentas_tes(empresa_id,nombre) values(2,'Trucha'); perform pg_temp.r('Gerente no crea cuentas en otra empresa', false); exception when others then perform pg_temp.r('Gerente no crea cuentas en otra empresa', true); end $$;
do $$ begin insert into extracto_tes(cuenta_id,empresa_id,fecha,monto) values(2,1,current_date,1); perform pg_temp.r('Gerente no importa extracto a cuenta de otra empresa', false); exception when others then perform pg_temp.r('Gerente no importa extracto a cuenta de otra empresa', true); end $$;
do $$ begin insert into extracto_tes(cuenta_id,empresa_id,fecha,monto,mov_id) values(1,1,current_date,-300,1); perform pg_temp.r('No se concilia con un movimiento de otra cuenta', false); exception when others then perform pg_temp.r('No se concilia con un movimiento de otra cuenta', true); end $$;
do $$ begin insert into mov_tes(cuenta_id,empresa_id,tipo,monto,origen) values(1,1,'ingreso',10,'cobranza'); perform pg_temp.r('No se inventa un movimiento de cobranza', false); exception when others then perform pg_temp.r('No se inventa un movimiento de cobranza', true); end $$;
do $$ begin insert into mov_tes(cuenta_id,empresa_id,tipo,monto,pago_id) values(1,1,'egreso',10,1); perform pg_temp.r('No se cuelga un movimiento de un pago ajeno', false); exception when others then perform pg_temp.r('No se cuelga un movimiento de un pago ajeno', true); end $$;
do $$ begin update mov_tes set cuenta_id=2 where id=2; perform pg_temp.r('Gerente no pasa un movimiento a la cuenta de otra empresa', false); exception when others then perform pg_temp.r('Gerente no pasa un movimiento a la cuenta de otra empresa', true); end $$;
do $$ begin insert into cuentas_tes(id,empresa_id,nombre) overriding system value values(50,1,'Mía'); update cuentas_tes set empresa_id=2 where id=1; perform pg_temp.r('Gerente no pasa su cuenta a otra empresa', false); exception when others then perform pg_temp.r('Gerente no pasa su cuenta a otra empresa', true); end $$;
do $$ begin insert into cobranzas(factura_id,empresa_id,monto,cuenta_id) values('60000000-0000-0000-0000-000000000006',1,10,2); perform pg_temp.r('Cobranza no entra en la cuenta de otra empresa', false); exception when others then perform pg_temp.r('Cobranza no entra en la cuenta de otra empresa', true); end $$;
rollback;

-- Admin: lo conciliado y lo automático no se toca a mano
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',true);
do $$ begin update mov_tes set monto=1 where id=1; perform pg_temp.r('No se cambia el monto de un movimiento conciliado', false); exception when others then perform pg_temp.r('No se cambia el monto de un movimiento conciliado', true); end $$;
do $$ begin delete from mov_tes where id=1; perform pg_temp.r('No se borra un movimiento conciliado', false); exception when others then perform pg_temp.r('No se borra un movimiento conciliado', true); end $$;
do $$ declare m bigint; c bigint; begin
  insert into cobranzas(factura_id,empresa_id,monto,cuenta_id) values('60000000-0000-0000-0000-000000000006',1,20,1) returning id into c;
  select id into m from mov_tes where cobranza_id=c;
  begin update mov_tes set monto=99999 where id=m; perform pg_temp.r('No se cambia a mano el movimiento de una cobranza', false); exception when others then perform pg_temp.r('No se cambia a mano el movimiento de una cobranza', true); end;
  begin delete from mov_tes where id=m; perform pg_temp.r('No se borra a mano el movimiento de una cobranza', false); exception when others then perform pg_temp.r('No se borra a mano el movimiento de una cobranza', true); end;
  insert into extracto_tes(cuenta_id,empresa_id,fecha,descripcion,monto,mov_id) values(1,1,current_date,'TRANSF',20,m);
  begin delete from cobranzas where id=c; perform pg_temp.r('No se borra una cobranza conciliada con el banco', false); exception when others then perform pg_temp.r('No se borra una cobranza conciliada con el banco', true); end;
  begin update cobranzas set monto=5 where id=c; perform pg_temp.r('No se cambia el monto de una cobranza conciliada', false); exception when others then perform pg_temp.r('No se cambia el monto de una cobranza conciliada', true); end;
end $$;
rollback;

begin; set local role anon;
do $$ begin perform 1 from mov_tes; perform pg_temp.r('Sin login no se lee la tesorería', false); exception when others then perform pg_temp.r('Sin login no se lee la tesorería', true); end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',true);
do $$ begin perform pg_temp.r('Usuarios no llaman las funciones internas de tesorería', not has_function_privilege('authenticated','public.mov_desde_pago()','execute') and not has_function_privilege('anon','public.etes_marca()','execute')); end $$;
rollback;
