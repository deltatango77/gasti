-- Datos "viejos" (antes de compras-sin-stock.sql): se corre ANTES de ese SQL; después, normales18.sql verifica.
insert into productos (id,empresa_id,nombre) overriding system value values (18001,3,'Viejo con remito'),(18002,3,'Viejo sin remito'),(18003,3,'Viejo vendido') on conflict do nothing;
-- compra con OC que después tuvo remito: entró por factura
insert into ordenes_compra (id,empresa_id,proveedor_id,total,items) overriding system value values (18100,3,1,0,'[]');
insert into facturas_prov (id,proveedor_id,empresa_id,monto,numero,oc_id) values ('78000000-0000-0000-0000-000000000001',1,3,100,'V-1',18100);
insert into factura_items (factura_prov_id,producto_id,cantidad) values ('78000000-0000-0000-0000-000000000001',18001,7);
update ordenes_compra set remito_path='x/v1.jpg' where id=18100;
-- compra sin remito: entró por factura
insert into facturas_prov (id,proveedor_id,empresa_id,monto,numero) values ('78000000-0000-0000-0000-000000000002',1,3,100,'V-2');
insert into factura_items (factura_prov_id,producto_id,cantidad) values ('78000000-0000-0000-0000-000000000002',18002,4);
-- otra compra sin remito de un producto que después se vendió con factura
insert into facturas_prov (id,proveedor_id,empresa_id,monto,numero) values ('78000000-0000-0000-0000-000000000003',1,3,100,'V-3');
insert into factura_items (factura_prov_id,producto_id,cantidad) values ('78000000-0000-0000-0000-000000000003',18003,10);
insert into facturas_venta (id,empresa_id,cliente_id,tipo,punto_venta,numero,neto,iva,total) values ('78100000-0000-0000-0000-000000000001',3,700,'Factura A',9,1801,100,21,121);
insert into factura_items (factura_venta_id,producto_id,cantidad) values ('78100000-0000-0000-0000-000000000001',18003,6);
select producto_id, cantidad from stock_actual where producto_id between 18001 and 18003 order by 1;
