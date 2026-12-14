-- Ataques sobre Ventas (14/12): clientes, facturas de venta, cobranzas
\set VERBOSITY terse
create or replace function pg_temp.r(t text, ok boolean) returns void language plpgsql as $$ begin raise notice '% %', case when ok then 'OK   ' else 'FALLA' end, t; end $$;
-- datos: cliente, factura de empresa 2 con CAE (puesta por el sistema) y factura de empresa 1
insert into clientes (id,nombre,cuit) overriding system value values (1,'Cliente Uno','30-44444444-4'),(2,'Cliente Dos','30-55555555-5') on conflict do nothing;
alter table clientes alter column id restart with 100;
insert into facturas_venta (id,empresa_id,cliente_id,tipo,punto_venta,numero,neto,iva,total) values
 ('50000000-0000-0000-0000-000000000005',2,2,'Factura A',3,77,1000,210,1210),
 ('60000000-0000-0000-0000-000000000006',1,1,'Factura A',3,78,1000,210,1210) on conflict do nothing;
update facturas_venta set cae='71234567890123', cae_vto=current_date+10, origen='arca' where id='50000000-0000-0000-0000-000000000005';
insert into cobranzas (factura_id,empresa_id,monto) values ('60000000-0000-0000-0000-000000000006',1,100);

-- Empleado
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1',true);
do $$ begin perform pg_temp.r('Empleado no ve clientes, facturas de venta ni cobranzas', (select count(*) from clientes)+(select count(*) from facturas_venta)+(select count(*) from cobranzas)=0); end $$;
do $$ begin insert into clientes(nombre) values('x'); perform pg_temp.r('Empleado no da de alta clientes', false); exception when others then perform pg_temp.r('Empleado no da de alta clientes', true); end $$;
do $$ begin insert into facturas_venta(empresa_id,cliente_id,neto,iva,total) values(1,1,100,21,121); perform pg_temp.r('Empleado no carga facturas de venta', false); exception when others then perform pg_temp.r('Empleado no carga facturas de venta', true); end $$;
rollback;

-- Proveedor
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000f1',true);
do $$ begin perform pg_temp.r('Proveedor no ve clientes ni ventas', (select count(*) from clientes)+(select count(*) from facturas_venta)+(select count(*) from cobranzas)=0); end $$;
rollback;

-- Contadora (empresa 1, solo lectura)
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000c1',true);
do $$ begin perform pg_temp.r('Contadora ve ventas de su empresa y no las de otra', (select count(*) from facturas_venta where empresa_id=1)=1 and (select count(*) from facturas_venta where empresa_id=2)=0); end $$;
do $$ begin insert into facturas_venta(empresa_id,cliente_id,neto,iva,total) values(1,1,100,21,121); perform pg_temp.r('Contadora no carga facturas de venta', false); exception when others then perform pg_temp.r('Contadora no carga facturas de venta', true); end $$;
do $$ begin insert into cobranzas(factura_id,empresa_id,monto) values('60000000-0000-0000-0000-000000000006',1,10); perform pg_temp.r('Contadora no registra cobranzas', false); exception when others then perform pg_temp.r('Contadora no registra cobranzas', true); end $$;
do $$ declare n int; begin update clientes set nombre='x'; get diagnostics n=row_count; perform pg_temp.r('Contadora no edita clientes', n=0); end $$;
rollback;

-- Gerente de empresa 1
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a1',true);
do $$ begin perform pg_temp.r('Gerente no ve ventas de otra empresa', (select count(*) from facturas_venta where empresa_id=2)=0 and (select count(*) from cobranzas where empresa_id=2)=0); end $$;
do $$ begin insert into facturas_venta(empresa_id,cliente_id,neto,iva,total) values(2,1,100,21,121); perform pg_temp.r('Gerente no factura en otra empresa', false); exception when others then perform pg_temp.r('Gerente no factura en otra empresa', true); end $$;
do $$ begin insert into facturas_venta(empresa_id,cliente_id,neto,iva,total,cae,origen,cobrado) values(1,1,100,21,121,'99999999999999','arca',121);
  perform pg_temp.r('Gerente no inventa un CAE ni lo cobrado al cargar', (select cae is null and origen='manual' and cobrado=0 from facturas_venta where total=121)); end $$;
do $$ begin update facturas_venta set cae='99999999999999' where id='60000000-0000-0000-0000-000000000006'; perform pg_temp.r('Gerente no pone un CAE a mano', false); exception when others then perform pg_temp.r('Gerente no pone un CAE a mano', true); end $$;
do $$ begin update facturas_venta set cobrado=1210 where id='60000000-0000-0000-0000-000000000006'; perform pg_temp.r('Gerente no marca cobrada sin cobranza', false); exception when others then perform pg_temp.r('Gerente no marca cobrada sin cobranza', true); end $$;
do $$ begin update facturas_venta set empresa_id=2 where id='60000000-0000-0000-0000-000000000006'; perform pg_temp.r('Gerente no pasa una factura a otra empresa', false); exception when others then perform pg_temp.r('Gerente no pasa una factura a otra empresa', true); end $$;
do $$ begin insert into cobranzas(factura_id,empresa_id,monto) values('50000000-0000-0000-0000-000000000005',1,10); perform pg_temp.r('Gerente no cobra facturas de otra empresa', false); exception when others then perform pg_temp.r('Gerente no cobra facturas de otra empresa', true); end $$;
do $$ begin insert into cobranzas(factura_id,empresa_id,monto) values('60000000-0000-0000-0000-000000000006',1,5000); perform pg_temp.r('No se cobra más que el total', false); exception when others then perform pg_temp.r('No se cobra más que el total', true); end $$;
do $$ begin insert into facturas_venta(empresa_id,cliente_id,neto,iva,total) values(1,1,100,21,500); perform pg_temp.r('Neto + IVA + otros tiene que dar el total', false); exception when others then perform pg_temp.r('Neto + IVA + otros tiene que dar el total', true); end $$;
do $$ begin insert into facturas_venta(empresa_id,cliente_id,tipo,punto_venta,numero,neto,iva,total) values(1,1,'Factura A',3,78,10,2.1,12.1); perform pg_temp.r('No se repite el número de factura', false); exception when others then perform pg_temp.r('No se repite el número de factura', true); end $$;
do $$ begin update facturas_venta set estado='anulada' where id='60000000-0000-0000-0000-000000000006'; perform pg_temp.r('No se anula una factura con cobranzas', false); exception when others then perform pg_temp.r('No se anula una factura con cobranzas', true); end $$;
do $$ declare n int; begin update empresas set cuit='20999999999', punto_venta=9; get diagnostics n=row_count; perform pg_temp.r('Gerente no cambia CUIT ni punto de venta de las empresas', n=0); end $$;
rollback;

-- Admin con factura con CAE
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-00000000000a',true);
do $$ begin update facturas_venta set total=1, neto=1, iva=0 where id='50000000-0000-0000-0000-000000000005'; perform pg_temp.r('Ni el admin cambia una factura con CAE', false); exception when others then perform pg_temp.r('Ni el admin cambia una factura con CAE', true); end $$;
do $$ begin delete from facturas_venta where id='50000000-0000-0000-0000-000000000005'; perform pg_temp.r('Ni el admin borra una factura con CAE', false); exception when others then perform pg_temp.r('Ni el admin borra una factura con CAE', true); end $$;
do $$ begin update facturas_venta set cae=null where id='50000000-0000-0000-0000-000000000005'; perform pg_temp.r('Ni el admin le saca el CAE', false); exception when others then perform pg_temp.r('Ni el admin le saca el CAE', true); end $$;
do $$ begin perform set_config('gasti.sistema','si',true); update facturas_venta set cobrado=1210 where id='60000000-0000-0000-0000-000000000006';
  perform pg_temp.r('El permiso de sistema no se puede usar desde afuera', false); exception when others then perform pg_temp.r('El permiso de sistema no se puede usar desde afuera ', true); end $$;
rollback;

-- Sin login
begin; set local role anon;
do $$ begin perform 1 from clientes; perform pg_temp.r('Sin login no se leen clientes', false); exception when others then perform pg_temp.r('Sin login no se leen clientes', true); end $$;
do $$ begin perform 1 from facturas_venta; perform pg_temp.r('Sin login no se leen ventas', false); exception when others then perform pg_temp.r('Sin login no se leen ventas', true); end $$;
rollback;
