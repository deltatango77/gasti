select x.paso, x.que, case when x.ok then '✅ instalado' else '❌ FALTA' end as estado from (values
(1,'Proveedores, compras y OC automática', exists(select 1 from information_schema.columns where table_schema='public' and table_name='ordenes_compra' and column_name='origen')),
(2,'Documentos de proveedores', to_regclass('public.docs_proveedor') is not null),
(3,'Control de IVA', to_regclass('public.iva_mensual') is not null),
(4,'Ventas y cobranzas (ventas.sql)', to_regclass('public.facturas_venta') is not null),
(5,'Tesorería (tesoreria.sql)', to_regclass('public.mov_tes') is not null),
(6,'Stock (stock.sql)', to_regclass('public.mov_stock') is not null),
(7,'Contabilidad (contabilidad.sql)', to_regclass('public.asientos') is not null),
(8,'Roles Compras/Tesorería/Ventas (roles.sql)', to_regprocedure('public.puede_area(integer,text)') is not null),
(9,'Stock desde facturas (stock-facturas.sql)', to_regclass('public.factura_items') is not null),
(10,'Remitos de entrega y stock automático (stock-auto.sql)', to_regclass('public.remitos_venta') is not null),
(11,'Cobranzas con foto (cobros.sql)', exists(select 1 from information_schema.columns where table_schema='public' and table_name='cobranzas' and column_name='pago_lote')),
(12,'Remitos firmados (remitos-firmados.sql)', exists(select 1 from information_schema.columns where table_schema='public' and table_name='remitos_venta' and column_name='firmado_path')),
(13,'Comprobantes y eliminar (comprobantes-celu.sql)', to_regprocedure('public.quitar_remito_oc(bigint)') is not null),
(14,'La entrega dispara el pago (remito-paga-celu.sql)', exists(select 1 from information_schema.columns where table_schema='public' and table_name='ordenes_compra' and column_name='control')),
(15,'La entrega deja a cobrar (remito-cobra-celu.sql)', to_regprocedure('public.fventa_remito_blindaje()') is not null),
(16,'CUIT de las 5 empresas cargados', (select count(*) from public.empresas where coalesce(cuit,'')<>'')>=5)
) as x(paso,que,ok) order by x.paso;
