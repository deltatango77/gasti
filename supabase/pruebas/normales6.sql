-- Lo que sí tiene que funcionar con los roles por tarea (14/12). Requiere roles.sql y que antes corra ataques7.sql (crea los usuarios).
\set VERBOSITY terse
create or replace function pg_temp.r(t text, ok boolean) returns void language plpgsql as $$ begin raise notice '% %', case when ok then 'OK   ' else 'FALLA' end, t; end $$;
create temp table n6 (k text primary key, v text); grant all on n6 to authenticated;

-- COMPRAS: alta de proveedor, factura, OP (queda para aprobar), stock
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1',true);
do $$ declare p bigint; o bigint; pr bigint; begin
  insert into proveedores(nombre,cuit) values('Prov Compras','30-55555555-5') returning id into p;
  perform pg_temp.r('Compras da de alta un proveedor', p is not null);
  insert into facturas_prov(proveedor_id,empresa_id,monto,numero) values(p,1,1210,'C-1');
  perform pg_temp.r('Compras carga una factura (queda pendiente)', (select estado from facturas_prov where numero='C-1')='pendiente');
  select oc_id into o from facturas_prov where numero='C-1';
  perform pg_temp.r('La factura arma su orden de compra', o is not null);
  update ordenes_compra set op_fecha=current_date where id=o;
  perform pg_temp.r('Compras hace la orden de pago y queda para aprobar', (select op_numero is not null and not op_aprobada from ordenes_compra where id=o));
  insert into n6 values('oc', o::text);
  insert into productos(empresa_id,nombre) values(1,'Tornillos') returning id into pr;
  insert into mov_stock(producto_id,empresa_id,tipo,cantidad) values(pr,1,'entrada',10);
  perform pg_temp.r('Compras ingresa mercadería al stock', (select count(*) from mov_stock where producto_id=pr)=1);
end $$;
commit;

-- GERENTE aprueba la OP
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a1',true);
update ordenes_compra set op_aprobada=true where id=(select v::bigint from n6 where k='oc');
do $$ begin perform pg_temp.r('Gerente aprueba la orden de pago de compras', (select op_aprobada from ordenes_compra where id=(select v::bigint from n6 where k='oc'))); end $$;
commit;

-- TESORERÍA paga, crea cuenta, cobra
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d2',true);
do $$ declare c bigint; begin
  insert into cuentas_tes(empresa_id,nombre) values(1,'Banco Tesorería') returning id into c;
  perform pg_temp.r('Tesorería crea una cuenta', c is not null);
  insert into pagos_prov(factura_id,empresa_id,monto,cuenta_id) select id,1,1210,c from facturas_prov where numero='C-1';
  perform pg_temp.r('Tesorería paga la OP aprobada', (select estado from facturas_prov where numero='C-1')='pagada');
  perform pg_temp.r('El pago aparece en el banco', (select count(*) from mov_tes where cuenta_id=c and origen='pago')=1);
  insert into cobranzas(factura_id,empresa_id,monto,cuenta_id) values('71000000-0000-0000-0000-000000000001',1,400,c);
  perform pg_temp.r('Tesorería registra una cobranza', (select cobrado from facturas_venta where id='71000000-0000-0000-0000-000000000001')=400);
end $$;
commit;

-- VENTAS: cliente y factura
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d3',true);
do $$ declare c bigint; f uuid; begin
  insert into clientes(nombre,cuit) values('Cliente de Ventas','30-77777777-7') returning id into c;
  perform pg_temp.r('Ventas da de alta un cliente', c is not null);
  insert into facturas_venta(empresa_id,cliente_id,tipo,punto_venta,numero,neto,iva,total) values(1,c,'Factura A',9,1,1000,210,1210) returning id into f;
  perform pg_temp.r('Ventas carga una factura de venta', f is not null);
  perform pg_temp.r('Ventas ve las cobranzas de su empresa', (select count(*) from cobranzas where empresa_id=1)>0);
end $$;
commit;

-- CONTADORA: IVA, plan de cuentas, asientos
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000c1',true);
do $$ declare a bigint; begin
  insert into iva_mensual(empresa_id,mes,debito) values(1,'2026-09',100);
  perform pg_temp.r('Contadora carga el IVA del mes', true);
  insert into plan_cuentas(codigo,nombre,tipo) values('5.1.99','Gastos varios contadora','egreso');
  perform pg_temp.r('Contadora agrega una cuenta al plan', true);
  insert into asientos(empresa_id,descripcion) values(1,'Apertura') returning id into a;
  insert into asiento_lineas(asiento_id,cuenta_id,debe) values(a,(select id from plan_cuentas where codigo='1.1.01'),500);
  insert into asiento_lineas(asiento_id,cuenta_id,haber) values(a,(select id from plan_cuentas where codigo='3.1.01'),500);
  perform pg_temp.r('Contadora carga un asiento manual', true);
  perform generar_asientos(1, '2000-01-01', '2100-01-01');
  perform pg_temp.r('Contadora genera los asientos automáticos', (select count(*) from asientos where empresa_id=1 and origen<>'manual')>0);
exception when others then perform pg_temp.r('Contadora: '||sqlerrm, false);
end $$;
commit;
