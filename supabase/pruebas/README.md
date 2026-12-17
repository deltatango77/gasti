# Pruebas de seguridad (Postgres local, no toca producción)

Simulan Supabase (roles anon/authenticated, auth.uid(), storage) en un Postgres 16 local,
corren los SQL de producción y prueban ataques reales por nivel (empleado, jefe, gerente,
contadora, proveedor, sin login).

```bash
createdb g && P="psql -d g -q"
$P -f supabase/pruebas/stub.sql
sed 's/create extension if not exists pg_cron;//' supabase/mejoras-2026-12.sql > /tmp/m.sql
for f in schema permisos identidad; do $P -f supabase/$f.sql; done
$P -f /tmp/m.sql; for f in todo-junto compras arca seguridad documentos permisos-servicio oc-automatica iva seguridad-2 ventas tesoreria stock contabilidad roles stock-facturas stock-auto cobros remitos-firmados comprobantes remito-paga remito-cobra seguridad-3 conexiones dos-caminos asesores seguridad-4; do $P -f supabase/$f.sql; done
$P -f supabase/pruebas/seed.sql
$P -f supabase/pruebas/ataques.sql   2>&1 | grep -E "OK|FALLA"   # todo tiene que dar OK
$P -f supabase/pruebas/ataques2.sql  2>&1 | grep -E "OK|FALLA"   # lo agregado el 13/12
$P -f supabase/pruebas/ataques3.sql  2>&1 | grep -E "OK|FALLA"   # ventas (14/12)
$P -f supabase/pruebas/ataques4.sql  2>&1 | grep -E "OK|FALLA"   # tesorería (14/12)
$P -f supabase/pruebas/ataques5.sql  2>&1 | grep -E "OK|FALLA"   # stock (14/12)
$P -f supabase/pruebas/ataques6.sql  2>&1 | grep -E "OK|FALLA"   # contabilidad (14/12)
$P -f supabase/pruebas/ataques7.sql  2>&1 | grep -E "OK|FALLA"   # roles compras, tesorería y ventas (14/12)
$P -f supabase/pruebas/ataques8.sql  2>&1 | grep -E "OK|FALLA"   # detalle de productos en facturas (14/12)
$P -f supabase/pruebas/ataques9.sql  2>&1 | grep -E "OK|FALLA"   # remitos de entrega (14/12)
$P -f supabase/pruebas/normales.sql  2>&1 | grep -E "OK|FALLA"   # lo que sí tiene que funcionar
$P -f supabase/pruebas/normales2.sql 2>&1 | grep -E "OK|FALLA"   # ventas que sí tienen que funcionar
$P -f supabase/pruebas/normales3.sql 2>&1 | grep -E "OK|FALLA"   # tesorería que sí tiene que funcionar
$P -f supabase/pruebas/normales4.sql 2>&1 | grep -E "OK|FALLA"   # stock que sí tiene que funcionar
$P -f supabase/pruebas/normales5.sql 2>&1 | grep -E "OK|FALLA"   # contabilidad que sí tiene que funcionar
$P -f supabase/pruebas/normales6.sql 2>&1 | grep -E "OK|FALLA"   # roles que sí tienen que funcionar (después de ataques7)
$P -f supabase/pruebas/normales7.sql 2>&1 | grep -E "OK|FALLA"   # detalle de productos que sí tiene que funcionar
$P -f supabase/pruebas/normales8.sql 2>&1 | grep -E "OK|FALLA"   # stock automático al comprar (remito y factura)
$P -f supabase/pruebas/normales9.sql 2>&1 | grep -E "OK|FALLA"   # remitos de entrega bajan stock sin duplicar con la factura
$P -f supabase/pruebas/normales10.sql 2>&1 | grep -E "OK|FALLA"  # facturas viejas (pagadas) pasan al stock una sola vez
for t in ataques10 normales11 ataques11 ataques12 normales12 normales13 ataques13; do $P -f supabase/pruebas/$t.sql 2>&1 | grep -E "OK|FALLA"; done   # 15/12; ataques14 = revisión 3 (seguridad-3.sql)
for t in ataques14 normales14 normales15 ataques16 ataques15; do $P -f supabase/pruebas/$t.sql 2>&1 | grep -E "OK|FALLA"; done   # 16/12: ataques14 = dos caminos, ataques16 = revisión 3, ataques15 = revisión 4 (seguridad-4.sql)
```
