-- Recorrido completo: todo interconectado (compras, ventas, tesorería, stock, IVA, contabilidad, eliminar). Requiere conexiones.sql.
\set VERBOSITY terse
create or replace function pg_temp.r(t text, ok boolean) returns void language plpgsql as $$ begin raise notice '% %', case when ok then 'OK   ' else 'FALLA' end, t; end $$;
update proveedores set arca_estado='ok' where id=1;
insert into clientes (id,nombre) overriding system value values (1400,'Cliente Recorrido') on conflict do nothing;
insert into productos (id,empresa_id,nombre,precio) overriding system value values (1400,4,'Harina 14',1000) on conflict do nothing;
insert into cuentas_tes (id,empresa_id,nombre) overriding system value values (1400,4,'Banco Picta') on conflict do nothing;
-- COMPRAS: remito de entrada → stock; factura → misma OC → OP; aprobar → pago → tesorería
insert into ordenes_compra (id,empresa_id,proveedor_id,total,items,condiciones) overriding system value values (1400,4,1,0,'[{"d":"Harina 14","c":20,"p":0}]','Creada sola desde el remito 0001-14');
update ordenes_compra set remito_path='x/r1400.jpg', remito_nro='0001-14' where id=1400;
do $$ begin perform pg_temp.r('Compras: el remito de entrada sube el stock', (select coalesce(sum(case tipo when 'salida' then -cantidad else cantidad end),0) from mov_stock m join productos p on p.id=m.producto_id where p.empresa_id=4 and p.nombre ilike 'harina 14')=20); end $$;
insert into facturas_prov (id,proveedor_id,empresa_id,monto,iva,numero,moneda,fecha) values ('76000000-0000-0000-0000-000000000001',1,4,24200,4200,'A-14',  'ARS', current_date);
do $$ begin perform pg_temp.r('Compras: la factura cae en la OC del remito y sale la OP', (select op_numero is not null from ordenes_compra where id=1400) and (select oc_id from facturas_prov where numero='A-14')=1400); end $$;
update ordenes_compra set op_aprobada=true where id=1400;
insert into pagos_prov (factura_id,empresa_id,monto,cuenta_id) values ('76000000-0000-0000-0000-000000000001',4,24200,1400);
do $$ begin perform pg_temp.r('Compras: pagada (factura, OC) y el pago está en Tesorería', (select estado from facturas_prov where numero='A-14')='pagada' and (select estado from ordenes_compra where id=1400)='pagada' and exists (select 1 from mov_tes where cuenta_id=1400 and tipo='egreso' and monto=24200)); end $$;
-- VENTAS: remito de salida → stock baja y queda a cobrar → factura lo reemplaza → cobranza → tesorería
insert into remitos_venta (id,empresa_id,cliente_id) values ('76100000-0000-0000-0000-000000000001',4,1400);
insert into factura_items (remito_venta_id,producto_id,cantidad) select '76100000-0000-0000-0000-000000000001', id, 5 from productos where empresa_id=4 and nombre ilike 'harina 14' order by id limit 1;
do $$ begin perform pg_temp.r('Ventas: el remito de salida baja el stock', (select coalesce(sum(case tipo when 'salida' then -cantidad else cantidad end),0) from mov_stock m join productos p on p.id=m.producto_id where p.empresa_id=4 and p.nombre ilike 'harina 14')=15); end $$;
do $$ begin perform pg_temp.r('Ventas: queda a cobrar por la entrega', exists (select 1 from facturas_venta where remito_venta_id='76100000-0000-0000-0000-000000000001' and tipo='Remito' and estado='emitida')); end $$;
insert into facturas_venta (id,empresa_id,cliente_id,tipo,punto_venta,numero,neto,iva,total,fecha) values ('76200000-0000-0000-0000-000000000001',4,1400,'Factura A',14,1,5000,1050,6050,current_date);
do $$ begin perform pg_temp.r('Ventas: la factura reemplaza lo a cobrar y queda vinculada al remito', (select estado from facturas_venta where remito_venta_id='76100000-0000-0000-0000-000000000001' and tipo='Remito')='anulada' and (select factura_id from remitos_venta where id='76100000-0000-0000-0000-000000000001')='76200000-0000-0000-0000-000000000001'); end $$;
insert into cobranzas (factura_id,empresa_id,monto,cuenta_id) values ('76200000-0000-0000-0000-000000000001',4,6050,1400);
do $$ begin perform pg_temp.r('Ventas: cobrada y el cobro está en Tesorería', (select cobrado from facturas_venta where id='76200000-0000-0000-0000-000000000001')=6050 and exists (select 1 from mov_tes where cuenta_id=1400 and tipo='ingreso' and monto=6050)); end $$;
-- CONTABILIDAD: un asiento por cada cosa, sin la venta provisoria
do $$ declare j jsonb; begin j := generar_asientos(4, current_date - 30, current_date + 1);
  perform pg_temp.r('Contabilidad: asientos de compra, pago, venta y cobranza', (select count(*) from asientos where empresa_id=4 and origen in ('compra','pago','venta','cobranza'))=4); end $$;
do $$ begin perform pg_temp.r('Contabilidad: lo provisorio por entrega no se asienta', not exists (select 1 from asientos a join facturas_venta f on f.id::text=a.origen_id where a.origen='venta' and f.tipo='Remito')); end $$;
do $$ begin perform pg_temp.r('Contabilidad: IVA débito 1050 y crédito 4200', (select sum(l.haber) from asiento_lineas l join asientos a on a.id=l.asiento_id join plan_cuentas c on c.id=l.cuenta_id where a.empresa_id=4 and c.codigo='2.1.02')=1050 and (select sum(l.debe) from asiento_lineas l join asientos a on a.id=l.asiento_id join plan_cuentas c on c.id=l.cuenta_id where a.empresa_id=4 and c.codigo='1.1.03')=4200); end $$;
-- ELIMINAR: borrar la cobranza y anular la factura deshace Tesorería, el saldo y la contabilidad
delete from cobranzas where factura_id='76200000-0000-0000-0000-000000000001';
do $$ begin perform pg_temp.r('Eliminar cobranza: sale de Tesorería y la factura vuelve a cobrar', not exists (select 1 from mov_tes where cuenta_id=1400 and tipo='ingreso' and monto=6050) and (select cobrado from facturas_venta where id='76200000-0000-0000-0000-000000000001')=0); end $$;
do $$ begin perform pg_temp.r('Eliminar cobranza: contra-asiento automático', exists (select 1 from asientos where origen='anulacion' and origen_id like 'cobranza:%')); end $$;
update facturas_venta set estado='anulada' where id='76200000-0000-0000-0000-000000000001';
do $$ begin perform pg_temp.r('Anular factura: contra-asiento automático', exists (select 1 from asientos where origen='anulacion' and origen_id='venta:76200000-0000-0000-0000-000000000001')); end $$;
do $$ begin perform pg_temp.r('Contabilidad: Deudores y Ventas vuelven a cero', (select coalesce(sum(l.debe-l.haber),0) from asiento_lineas l join asientos a on a.id=l.asiento_id join plan_cuentas c on c.id=l.cuenta_id where a.empresa_id=4 and c.codigo in ('1.1.02','4.1.01'))=0); end $$;
do $$ begin perform pg_temp.r('Generar de nuevo no duplica nada', (generar_asientos(4, current_date - 30, current_date + 1)->>'creados')::int=0); end $$;
