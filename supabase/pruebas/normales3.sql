-- Lo que sí tiene que funcionar en Tesorería (14/12)
\set VERBOSITY terse
create or replace function pg_temp.r(t text, ok boolean) returns void language plpgsql as $$ begin raise notice '% %', case when ok then 'OK   ' else 'FALLA' end, t; end $$;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a1',true);
do $$ declare b bigint; cj bigint; c bigint; m bigint; p bigint; t1 bigint; begin
  insert into cuentas_tes(empresa_id,nombre,saldo_inicial) values(1,'Galicia',10000) returning id into b;
  insert into cuentas_tes(empresa_id,nombre,tipo) values(1,'Caja','caja') returning id into cj;
  perform pg_temp.r('Gerente crea cuentas de banco y caja', b is not null and cj is not null);
  insert into cobranzas(factura_id,empresa_id,monto,cuenta_id,medio) values('60000000-0000-0000-0000-000000000006',1,300,b,'Transferencia') returning id into c;
  perform pg_temp.r('Cobranza con cuenta genera el ingreso', (select count(*) from mov_tes where cobranza_id=c and tipo='ingreso' and monto=300 and cuenta_id=b)=1);
  update cobranzas set monto=250 where id=c;
  perform pg_temp.r('Cambiar la cobranza cambia el movimiento', (select monto from mov_tes where cobranza_id=c)=250);
  update cobranzas set cuenta_id=cj where id=c;
  perform pg_temp.r('Cambiar la cuenta de la cobranza lo mueve de cuenta', (select cuenta_id from mov_tes where cobranza_id=c)=cj);
  update cobranzas set cuenta_id=null where id=c;
  perform pg_temp.r('Sacarle la cuenta borra el movimiento', (select count(*) from mov_tes where cobranza_id=c)=0);
  update cobranzas set cuenta_id=b where id=c;
  delete from cobranzas where id=c;
  perform pg_temp.r('Borrar la cobranza borra el movimiento', (select count(*) from mov_tes where cobranza_id=c)=0);
  insert into mov_tes(cuenta_id,empresa_id,tipo,monto,descripcion) values(b,1,'egreso',120,'Comisión') returning id into m;
  insert into extracto_tes(cuenta_id,empresa_id,fecha,descripcion,monto,mov_id) values(b,1,current_date,'COM. MANT',-120,m);
  perform pg_temp.r('Conciliar marca el movimiento', (select conciliado from mov_tes where id=m));
  update extracto_tes set mov_id=null where mov_id=m;
  perform pg_temp.r('Desconciliar lo desmarca', not (select conciliado from mov_tes where id=m));
  delete from mov_tes where id=m;
  perform pg_temp.r('Borra un movimiento manual sin conciliar', (select count(*) from mov_tes where id=m)=0);
  insert into mov_tes(cuenta_id,empresa_id,tipo,monto,origen,descripcion) values(b,1,'egreso',500,'transferencia','A caja') returning id into t1;
  insert into mov_tes(cuenta_id,empresa_id,tipo,monto,origen,descripcion,par_id) values(cj,1,'ingreso',500,'transferencia','Desde banco',t1) returning id into p;
  update mov_tes set par_id=p where id=t1;
  perform pg_temp.r('Transferencia entre cuentas', (select count(*) from mov_tes where origen='transferencia')=2);
end $$;
rollback;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',true);
do $$ declare b bigint; begin
  insert into cuentas_tes(empresa_id,nombre) values(2,'Banco Domus') returning id into b;
  insert into pagos_prov(factura_id,empresa_id,monto,cuenta_id) values('30000000-0000-0000-0000-000000000003',2,100,b);
  perform pg_temp.r('Pago a proveedor con cuenta genera el egreso', (select count(*) from mov_tes where pago_id is not null and tipo='egreso' and cuenta_id=b)=1);
exception when others then perform pg_temp.r('Pago a proveedor con cuenta genera el egreso: '||sqlerrm, false); end $$;
rollback;
