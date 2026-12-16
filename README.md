# Gasti · Rendición de gastos para empleados

App web instalable (Android y iPhone) para que cada empleado escanee sus tickets, y una central
para revisar todo por empresa, empleado y mes, y bajar el Excel para la contadora.

- `web/index.html` – app del empleado (entrar con código al mail, escanear/subir ticket, ver sus gastos)
- `web/admin.html` – central (filtros, aprobar/rechazar, Excel, empleados y empresas)
- `web/asesores.html` – asesores privados del dueño (chat tipo WhatsApp con historial en la nube, adjuntos y archivos)
- `supabase/schema.sql` – base de datos, permisos y carpeta privada de fotos
- `supabase/functions/leer-ticket` – lee el ticket con Claude (necesita el secreto `ANTHROPIC_API_KEY`;
  opcional `MODELO`, por defecto `claude-opus-5-5`)

## Puesta en marcha

1. **Supabase**: crear proyecto → SQL Editor → pegar `supabase/schema.sql` → Run.
2. **Supabase → Authentication → Emails**: en la plantilla "Magic Link" incluir `{{ .Token }}` para que llegue el código de 6 dígitos.
3. **Supabase → Edge Functions**: crear la función `leer-ticket` con el contenido de `index.ts`
   y en *Secrets* agregar `ANTHROPIC_API_KEY` (de console.anthropic.com).
4. Copiar *Project URL* y *anon public key* (Project Settings → API) en `web/config.js`.
5. **Vercel**: importar este repositorio, carpeta raíz `web`, sin build. Queda un link tipo `https://gasti-xxx.vercel.app`.
6. Entrar una vez a la app con tu mail y en el SQL Editor correr
   `update public.perfiles set rol = 'admin' where email = 'TU_MAIL';`
7. La central queda en `<link>/admin.html`. A los empleados se les manda `<link>`.

## Asesores privados

Página `asesores.html`, solo para el dueño (el mail cargado en la tabla `asesores_acceso`).
1. SQL Editor: correr `supabase/asesores.sql` (o `asesores-celu.sql`, sin comentarios). Habilita al primer usuario de la app y muestra su mail.
2. Edge Functions: función `agentes` con `supabase/functions/agentes/index.ts` (usa `ANTHROPIC_API_KEY`; opcionales `MODELO`, `MODELO_RAPIDO`).
El historial queda en la base (`asesores_mensajes`), los asesores propios en `asesores_propios` y los adjuntos en el bucket privado `asesores`.

## App en Google Play (Android)

La app de Google Play es la misma web envuelta como *Trusted Web Activity* (TWA): abre
`https://gasti-web.vercel.app` a pantalla completa, sin barra del navegador. Cada cambio que se publica
en la web aparece solo en la app, sin subir versiones nuevas a Play.

- Política de privacidad (la pide Play): `https://gasti-web.vercel.app/privacidad.html`
  (la sección para borrar la cuenta está en `privacidad.html#borrar`).
- El paquete Android se genera en pwabuilder.com con este link.
- Cuando Play Console dé la huella SHA-256 de la clave de firma, se agrega
  `web/.well-known/assetlinks.json` para que la app se abra sin barra del navegador.
