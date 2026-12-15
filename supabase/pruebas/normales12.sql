-- La factura crea la OC; el remito (entrega) dispara la OP; el pago espera la entrega. Requiere remito-paga.sql.
\set VERBOSITY terse
create or replace function pg_temp.r(t text, ok boolean) returns void language plpgsql as $$ begin raise notice '% %', case when ok then 'OK   ' else 'FALLA' end, t; end $$;
update proveedores set arca_estado='ok' where id=1;
insert into productos (id,empresa_id,nombre) overriding system value values (1220,3,'Tornillo N12') on conflict do nothing;
-- A) remito primero (OC creada sola, sin precio) y después la factura
insert into ordenes_compra (id,empresa_id,proveedor_id,total,items,condiciones) overriding system value values (1220,3,1,0,'[{"d":"Tornillo N12","c":10,"p":0}]','Creada sola desde el remito 0001-1');
update ordenes_compra set remito_path='x/r1220.jpg', remito_nro='0001-1' where id=1220;
do $$ begin perform pg_temp.r('El remito entró al stock', (select sum(cantidad) from mov_stock where oc_id=1220)=10); end $$;
insert into facturas_prov (id,proveedor_id,empresa_id,monto,numero,moneda) values ('73000000-0000-0000-0000-000000000001',1,3,12100,'A-1220','ARS');
do $$ begin perform pg_temp.r('La factura se engancha a la OC del remito (no crea otra)', (select oc_id from facturas_prov where numero='A-1220')=1220 and (select count(*) from ordenes_compra where proveedor_id=1 and empresa_id=3 and origen='factura' and factura_id='73000000-0000-0000-0000-000000000001')=0); end $$;
do $$ begin perform pg_temp.r('La OC toma el total de la factura', (select total from ordenes_compra where id=1220)=12100); end $$;
do $$ begin perform pg_temp.r('Con remito + factura sale la OP para aprobar', (select op_numero is not null and not op_aprobada from ordenes_compra where id=1220)); end $$;
-- B) factura de mercadería primero: no se paga hasta que llega el remito
insert into facturas_prov (id,proveedor_id,empresa_id,monto,numero,moneda) values ('73000000-0000-0000-0000-000000000002',1,3,5000,'A-1221','ARS');
insert into factura_items (factura_prov_id,descripcion,cantidad,precio_unit,nuevo) values ('73000000-0000-0000-0000-000000000002','Arandela N12',5,1000,true);
do $$ begin insert into pagos_prov (factura_id,empresa_id,monto) values ('73000000-0000-0000-0000-000000000002',3,100);
  perform pg_temp.r('No se paga mercadería que no llegó', false); exception when others then perform pg_temp.r('No se paga mercadería que no llegó', sqlerrm like 'Todavía no llegó%'); end $$;
update ordenes_compra set remito_path='x/r1221.jpg' where factura_id='73000000-0000-0000-0000-000000000002';
do $$ begin perform pg_temp.r('Llega el remito: sale la OP', (select op_numero is not null from ordenes_compra where factura_id='73000000-0000-0000-0000-000000000002')); end $$;
update ordenes_compra set op_aprobada=true where factura_id='73000000-0000-0000-0000-000000000002';
do $$ begin insert into pagos_prov (factura_id,empresa_id,monto) values ('73000000-0000-0000-0000-000000000002',3,100);
  perform pg_temp.r('Con la OP aprobada se paga', true); exception when others then perform pg_temp.r('Con la OP aprobada se paga: '||sqlerrm, false); end $$;
-- C) servicio (sin detalle de productos): se paga como siempre
insert into facturas_prov (id,proveedor_id,empresa_id,monto,numero,moneda) values ('73000000-0000-0000-0000-000000000003',1,3,777,'A-1222','ARS');
do $$ begin insert into pagos_prov (factura_id,empresa_id,monto) values ('73000000-0000-0000-0000-000000000003',3,100);
  perform pg_temp.r('Un servicio sin remito se paga igual', true); exception when others then perform pg_temp.r('Un servicio sin remito se paga igual: '||sqlerrm, false); end $$;
