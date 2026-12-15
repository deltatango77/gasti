// Función "arca": conexión de Gasti con ARCA (ex AFIP).
// - preparar / certificado / estado: el admin conecta Gasti con ARCA (la clave privada se genera acá y nunca sale de Supabase).
// - invitar: da de alta al proveedor como usuario (Área Proveedores) y le manda el mail de invitación.
// - consultar: trae la constancia de inscripción de un CUIT (padrón ws_sr_constancia_inscripcion),
//   la evalúa, guarda un PDF y marca al proveedor "ok" o "problema".
// Se despliega en Supabase > Edge Functions con el nombre "arca". No necesita secretos propios:
// usa SUPABASE_URL, SUPABASE_ANON_KEY y SUPABASE_SERVICE_ROLE_KEY, que Supabase ya pone solo.
import { createClient } from "npm:@supabase/supabase-js@2";
import forge from "npm:node-forge@1.3.1";
import { XMLParser } from "npm:fast-xml-parser@4.5.0";
import { PDFDocument, StandardFonts, rgb } from "npm:pdf-lib@1.17.1";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const URLS = {
  produccion: {
    wsaa: ["https://wsaa.afip.gov.ar/ws/services/LoginCms", "https://wsaa.arca.gob.ar/ws/services/LoginCms"],
    padron: ["https://aws.arca.gob.ar/sr-padron/webservices/personaServiceA5", "https://aws.afip.gov.ar/sr-padron/webservices/personaServiceA5"],
  },
  homologacion: {
    wsaa: ["https://wsaahomo.afip.gov.ar/ws/services/LoginCms", "https://wsaahomo.arca.gob.ar/ws/services/LoginCms"],
    padron: ["https://awshomo.arca.gob.ar/sr-padron/webservices/personaServiceA5", "https://awshomo.afip.gov.ar/sr-padron/webservices/personaServiceA5"],
  },
} as const;
type Entorno = keyof typeof URLS;

class Tecnico extends Error {}   // ARCA caído o mal configurado: no es culpa del proveedor

const parser = new XMLParser({ ignoreAttributes: true, removeNSPrefix: true, parseTagValue: false, trimValues: true, isArray: (n) => ["impuesto", "actividad", "error", "caracterizacion", "actividadMonotributista"].includes(n) });

export const soloDigitos = (s: unknown) => String(s ?? "").replace(/\D/g, "");
// Seguridad: el link del mail solo puede llevar a Gasti (si no, quien invita podría mandar el link a una página falsa)
function sitioGasti(req: Request) {
  try { const o = new URL(req.headers.get("origin") || ""); if (o.origin === "https://gasti-web.vercel.app" || /^http:\/\/localhost(:\d+)?$/.test(o.origin)) return o.origin + "/"; } catch { /* sin origin */ }
  return "https://gasti-web.vercel.app/";
}
export function cuitValido(c: string) {
  if (!/^\d{11}$/.test(c)) return false;
  const m = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const s = m.reduce((t, k, i) => t + k * Number(c[i]), 0);
  let v = 11 - (s % 11); if (v === 11) v = 0; if (v === 10) v = 9;
  return v === Number(c[10]);
}

async function soap(urls: readonly string[], body: string, accion = "") {
  let ultimo: unknown = null;
  for (const url of urls) {
    try {
      const r = await fetch(url, { method: "POST", headers: { "Content-Type": "text/xml; charset=utf-8", SOAPAction: accion }, body, signal: AbortSignal.timeout(20000) });
      const t = await r.text();
      if (!t.includes("Envelope")) { ultimo = new Error(`HTTP ${r.status}`); continue; }
      return parser.parse(t)?.Envelope?.Body ?? {};
    } catch (e) { ultimo = e; }
  }
  throw new Tecnico("ARCA no responde en este momento (" + ((ultimo as Error)?.message || "sin conexión") + "). Probá de nuevo en unos minutos.");
}

// ---------- WSAA: ticket de acceso (se guarda 12 h; ARCA no da otro mientras el anterior siga vigente) ----------
export function firmarTRA(servicio: string, certPem: string, keyPem: string) {
  const ahora = Date.now();
  const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
  const tra = `<?xml version="1.0" encoding="UTF-8"?><loginTicketRequest version="1.0"><header><uniqueId>${Math.floor(ahora / 1000)}</uniqueId><generationTime>${iso(ahora - 600000)}</generationTime><expirationTime>${iso(ahora + 600000)}</expirationTime></header><service>${servicio}</service></loginTicketRequest>`;
  const cert = forge.pki.certificateFromPem(certPem), key = forge.pki.privateKeyFromPem(keyPem);
  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(tra, "utf8");
  p7.addCertificate(cert);
  p7.addSigner({ key, certificate: cert, digestAlgorithm: forge.pki.oids.sha256, authenticatedAttributes: [
    { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
    { type: forge.pki.oids.messageDigest },
    { type: forge.pki.oids.signingTime, value: new Date() as unknown as string },
  ] });
  p7.sign();
  return forge.util.encode64(forge.asn1.toDer(p7.toAsn1()).getBytes());
}

// deno-lint-ignore no-explicit-any
async function ticket(adm: any, cfg: any, servicio: string) {
  const { data: t } = await adm.from("arca_tickets").select("*").eq("servicio", servicio).eq("entorno", cfg.entorno).maybeSingle();
  if (t && new Date(t.vence).getTime() > Date.now() + 5 * 60000) return t;
  const cms = firmarTRA(servicio, cfg.certificado, cfg.clave_privada);
  const env = `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:wsaa="http://wsaa.view.sua.dvadac.desein.afip.gov"><soapenv:Header/><soapenv:Body><wsaa:loginCms><wsaa:in0>${cms}</wsaa:in0></wsaa:loginCms></soapenv:Body></soapenv:Envelope>`;
  const b = await soap(URLS[cfg.entorno as Entorno].wsaa, env);
  if (b.Fault) {
    const f = String(b.Fault.faultstring || "");
    if (/ya posee un TA valido/i.test(f)) throw new Tecnico("ARCA todavía tiene abierta una sesión anterior de Gasti. Se libera sola en unas horas; probá más tarde.");
    if (/no autorizado|notAuthorized|cms.cert|computador/i.test(f)) throw new Tecnico("ARCA no autorizó el certificado de Gasti para este servicio (" + f + "). Revisá la relación en el Administrador de Relaciones.");
    throw new Tecnico("ARCA rechazó el ingreso: " + f);
  }
  const ret = b.loginCmsResponse?.loginCmsReturn;
  const x = parser.parse(String(ret || ""))?.loginTicketResponse;
  if (!x?.credentials?.token) throw new Tecnico("ARCA no devolvió el acceso.");
  const fila = { servicio, entorno: cfg.entorno, token: x.credentials.token, sign: x.credentials.sign, vence: x.header.expirationTime };
  await adm.from("arca_tickets").upsert(fila);
  return fila;
}

// ---------- Padrón: constancia de inscripción ----------
// deno-lint-ignore no-explicit-any
export function evaluar(body: any) {
  if (body.Fault) {
    const f = String(body.Fault.faultstring || "");
    if (/no existe persona/i.test(f)) return { estado: "problema", motivos: ["El CUIT no existe en ARCA"], datos: null };
    if (/inactiv/i.test(f)) return { estado: "problema", motivos: ["CUIT inactiva en ARCA"], datos: null };
    if (/no es una cuit/i.test(f)) return { estado: "problema", motivos: ["La clave no es una CUIT"], datos: null };
    throw new Tecnico("ARCA respondió con un error: " + f);
  }
  const p = body.getPersona_v2Response?.personaReturn;
  if (!p) throw new Tecnico("ARCA no devolvió datos.");
  const dg = p.datosGenerales || {}, rg = p.datosRegimenGeneral || {}, mt = p.datosMonotributo || {};
  const motivos: string[] = [];
  const errs = p.errorConstancia?.error || [];
  errs.forEach((e: string) => motivos.push(String(e)));
  if (dg.estadoClave && dg.estadoClave !== "ACTIVO") motivos.push("CUIT en estado " + dg.estadoClave);
  const activo = (i: { estadoImpuesto?: string }) => !i.estadoImpuesto || /^(AC|ACTIVO)/i.test(i.estadoImpuesto);
  const imps = (rg.impuesto || []).filter(activo);
  const ids = imps.map((i: { idImpuesto: string }) => Number(i.idImpuesto));
  let condicion = "";
  if (ids.includes(30)) condicion = "Responsable Inscripto";
  else if (ids.includes(32)) condicion = "Exento";
  else if (mt.categoriaMonotributo) condicion = "Monotributo";
  else if (dg.idPersona || dg.razonSocial || dg.apellido) motivos.push("No está inscripto en IVA ni en monotributo");
  const d = dg.domicilioFiscal || {};
  const nombre = dg.razonSocial || [dg.apellido, dg.nombre].filter(Boolean).join(", ") || (p.errorConstancia ? [p.errorConstancia.apellido, p.errorConstancia.nombre].filter(Boolean).join(", ") : "");
  const datos = {
    cuit: String(dg.idPersona || p.errorConstancia?.idPersona || ""),
    razon_social: nombre,
    tipo_persona: dg.tipoPersona || "",
    estado_clave: dg.estadoClave || "",
    domicilio: [d.direccion, d.localidad, d.codPostal && "CP " + d.codPostal, d.descripcionProvincia].filter(Boolean).join(", "),
    condicion_iva: condicion,
    monotributo: mt.categoriaMonotributo ? String(mt.categoriaMonotributo.descripcionCategoria || "") : "",
    impuestos: (rg.impuesto || []).map((i: { idImpuesto: string; descripcionImpuesto: string; estadoImpuesto?: string; periodo?: string }) => ({ id: Number(i.idImpuesto), nombre: i.descripcionImpuesto, estado: i.estadoImpuesto || "", desde: i.periodo || "" })),
    actividades: [...(rg.actividad || []), ...(mt.actividadMonotributista || []), ...(mt.actividad || [])].map((a: { idActividad: string; descripcionActividad: string; periodo?: string }) => ({ id: a.idActividad, nombre: a.descripcionActividad, desde: a.periodo || "" })),
    fecha_contrato: dg.fechaContratoSocial ? String(dg.fechaContratoSocial).slice(0, 10) : "",
    consultado: p.metadata?.fechaHora || new Date().toISOString(),
    servidor: p.metadata?.servidor || "",
  };
  return { estado: motivos.length ? "problema" : "ok", motivos, datos };
}

// ---------- PDF de la constancia ----------
const latin = (s: unknown) => String(s ?? "").normalize("NFC").replace(/[^\x20-\x7E\xA0-\xFF]/g, "");
// deno-lint-ignore no-explicit-any
export async function pdfConstancia(cuit: string, r: any, entorno: string) {
  const doc = await PDFDocument.create();
  const f = await doc.embedFont(StandardFonts.Helvetica), fb = await doc.embedFont(StandardFonts.HelveticaBold);
  let pg = doc.addPage([595, 842]), y = 790;
  const linea = (t: string, o: { b?: boolean; s?: number; c?: [number, number, number]; x?: number } = {}) => {
    const s = o.s || 10, font = o.b ? fb : f, x = o.x || 50, ancho = 545 - x;
    let resto = latin(t);
    while (resto.length) {
      let n = resto.length;
      while (n > 1 && font.widthOfTextAtSize(resto.slice(0, n), s) > ancho) n = resto.lastIndexOf(" ", n - 1) > 0 ? resto.lastIndexOf(" ", n - 1) : n - 1;
      if (y < 60) { pg = doc.addPage([595, 842]); y = 790; }
      pg.drawText(resto.slice(0, n), { x, y, size: s, font, color: rgb(...(o.c || [0.07, 0.07, 0.07])) });
      y -= s + 5; resto = resto.slice(n).trimStart();
    }
  };
  const d = r.datos || {};
  linea("Constancia de inscripción", { b: true, s: 20 }); y -= 2;
  linea("Datos del padrón de ARCA consultados por Gasti" + (entorno === "homologacion" ? " (AMBIENTE DE PRUEBA)" : ""), { c: [0.35, 0.35, 0.35] }); y -= 8;
  linea(r.estado === "ok" ? "SIN OBSERVACIONES" : "CON PROBLEMAS EN ARCA", { b: true, s: 13, c: r.estado === "ok" ? [0.0, 0.45, 0.2] : [0.75, 0.15, 0.04] });
  (r.motivos || []).forEach((m: string) => linea("- " + m, { c: [0.75, 0.15, 0.04] })); y -= 8;
  const campo = (k: string, v: unknown) => { if (v) { linea(k, { b: true }); y += 2; linea(String(v), { x: 60 }); y -= 3; } };
  campo("CUIT", cuit.replace(/^(\d{2})(\d{8})(\d)$/, "$1-$2-$3"));
  campo("Apellido y nombre / Razón social", d.razon_social);
  campo("Tipo de persona", d.tipo_persona);
  campo("Estado de la CUIT", d.estado_clave);
  campo("Domicilio fiscal", d.domicilio);
  campo("Condición frente al IVA", d.condicion_iva + (d.monotributo ? " - " + d.monotributo : ""));
  campo("Fecha de contrato social", d.fecha_contrato);
  if (d.impuestos?.length) { linea("Impuestos", { b: true }); d.impuestos.forEach((i: { id: number; nombre: string; estado: string; desde: string }) => linea(`${i.id} - ${i.nombre}${i.estado ? " (" + i.estado + ")" : ""}${i.desde ? " desde " + i.desde : ""}`, { x: 60 })); y -= 3; }
  if (d.actividades?.length) { linea("Actividades", { b: true }); d.actividades.forEach((a: { id: string; nombre: string; desde: string }) => linea(`${a.id} - ${a.nombre}${a.desde ? " desde " + a.desde : ""}`, { x: 60 })); y -= 3; }
  y -= 10;
  linea("Consultado el " + new Date(d.consultado || Date.now()).toLocaleString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", hour12: false }) + (d.servidor ? " - servidor ARCA " + d.servidor : ""), { s: 9, c: [0.35, 0.35, 0.35] });
  linea("Fuente: web service ws_sr_constancia_inscripcion de ARCA. Documento generado por Gasti a partir de esos datos; no reemplaza a la constancia oficial que se descarga de arca.gob.ar.", { s: 9, c: [0.35, 0.35, 0.35] });
  return await doc.save();
}

// ---------- Servidor ----------
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);
  const url = Deno.env.get("SUPABASE_URL")!;
  const sb = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
  const { data: u } = await sb.auth.getUser();
  if (!u?.user) return json({ error: "Tenés que iniciar sesión" }, 401);
  const adm = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  // El perfil se lee con la sesión del usuario (siempre puede ver el suyo) y, si no, con la clave de servicio
  let { data: yo } = await sb.from("perfiles").select("rol, activo, empresas_ver, empresa_id").eq("id", u.user.id).maybeSingle();
  if (!yo) ({ data: yo } = await adm.from("perfiles").select("rol, activo, empresas_ver, empresa_id").eq("id", u.user.id).maybeSingle());
  // Compras trabaja en su empresa + las marcadas; el gerente en las marcadas
  if (yo && yo.rol === "compras") yo.empresas_ver = [...new Set([...(yo.empresas_ver || []), yo.empresa_id].filter(Boolean))];
  if (!yo || yo.activo === false || !["admin", "gerente", "compras"].includes(yo.rol)) return json({ error: "Solo el administrador, un gerente o compras pueden consultar ARCA" + (yo ? " (tu nivel figura como " + yo.rol + ")" : " (no encontré tu perfil)") }, 403);
  // Prueba de que la clave de servicio funciona (sin ella no se puede guardar nada)
  const prueba = await adm.from("arca_config").select("id").limit(1);
  if (prueba.error) return json({ error: "La función arca no puede usar la base con permisos de servicio: " + prueba.error.message }, 500);
  // deno-lint-ignore no-explicit-any
  let b: any; try { b = await req.json(); } catch { return json({ error: "Pedido inválido" }, 400); }
  const { data: cfg } = await adm.from("arca_config").select("*").eq("id", 1).maybeSingle();
  const soloAdmin = () => yo.rol !== "admin" ? json({ error: "Solo el administrador puede configurar ARCA" }, 403) : null;

  try {
    if (b.modo === "estado") {
      return json({ cuit: cfg?.cuit || "", alias: cfg?.alias || "", entorno: cfg?.entorno || "produccion", tiene_csr: !!cfg?.csr, tiene_cert: !!cfg?.certificado, cert_vence: cfg?.cert_vence || null, csr: yo.rol === "admin" ? cfg?.csr || "" : "" });
    }
    if (b.modo === "preparar") {
      const no = soloAdmin(); if (no) return no;
      const cuit = soloDigitos(b.cuit), alias = String(b.alias || "gasti").replace(/[^a-z0-9]/gi, "").slice(0, 30) || "gasti";
      if (!cuitValido(cuit)) return json({ error: "Ese CUIT no es válido" }, 400);
      const entorno: Entorno = b.entorno === "homologacion" ? "homologacion" : "produccion";
      const par = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
      const der = new Uint8Array(await crypto.subtle.exportKey("pkcs8", par.privateKey));
      const keyPem = "-----BEGIN PRIVATE KEY-----\n" + forge.util.encode64(String.fromCharCode(...der)).match(/.{1,64}/g)!.join("\n") + "\n-----END PRIVATE KEY-----\n";
      const key = forge.pki.privateKeyFromPem(keyPem);
      const csr = forge.pki.createCertificationRequest();
      csr.publicKey = forge.pki.setRsaPublicKey(key.n, key.e);
      csr.setSubject([{ name: "countryName", value: "AR" }, { name: "organizationName", value: latin(b.organizacion || "Gasti").slice(0, 60) }, { name: "commonName", value: alias }, { name: "serialNumber", value: "CUIT " + cuit }]);
      csr.sign(key, forge.md.sha256.create());
      const csrPem = forge.pki.certificationRequestToPem(csr);
      await adm.from("arca_config").upsert({ id: 1, cuit, alias, clave_privada: keyPem, csr: csrPem, certificado: null, cert_vence: null, entorno, actualizado: new Date().toISOString() });
      await adm.from("arca_tickets").delete().eq("entorno", entorno);
      return json({ csr: csrPem, alias, cuit });
    }
    if (b.modo === "certificado") {
      const no = soloAdmin(); if (no) return no;
      if (!cfg?.clave_privada) return json({ error: "Primero generá el pedido de certificado" }, 400);
      let cert;
      try { cert = forge.pki.certificateFromPem(String(b.pem || "").trim()); } catch { return json({ error: "Ese archivo no es un certificado válido. Subí el .crt que descargaste de ARCA." }, 400); }
      const key = forge.pki.privateKeyFromPem(cfg.clave_privada);
      // deno-lint-ignore no-explicit-any
      if ((cert.publicKey as any).n.toString(16) !== key.n.toString(16)) return json({ error: "Ese certificado no corresponde al último pedido que generó Gasti. Subí el que ARCA creó con el archivo gasti.csr." }, 400);
      await adm.from("arca_config").update({ certificado: forge.pki.certificateToPem(cert), cert_vence: cert.validity.notAfter.toISOString(), actualizado: new Date().toISOString() }).eq("id", 1);
      await adm.from("arca_tickets").delete().eq("entorno", cfg.entorno);
      return json({ ok: true, vence: cert.validity.notAfter.toISOString() });
    }
    if (b.modo === "invitar") {
      const email = String(b.email || "").trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "Ese mail no es válido" }, 400);
      const { data: prov } = await adm.from("proveedores").select("id, nombre").eq("id", Number(b.proveedor_id)).maybeSingle();
      if (!prov) return json({ error: "Proveedor inexistente" }, 404);
      let empresas = (Array.isArray(b.empresas) ? b.empresas : []).map(Number).filter(Boolean);
      if (yo.rol !== "admin") empresas = empresas.filter((e: number) => (yo.empresas_ver || []).includes(e));
      if (!empresas.length) return json({ error: "Marcá al menos una empresa a la que provee" }, 400);
      const { data: ya } = await adm.from("autorizados").select("rol, proveedor_id, empresas_ver").eq("email", email).maybeSingle();
      if (ya && (ya.rol !== "proveedor" || (ya.proveedor_id && ya.proveedor_id !== prov.id))) return json({ error: "Ese mail ya lo usa otra persona en Gasti (" + ya.rol + "). Usá otro mail del proveedor." }, 400);
      // Seguridad: un gerente no le saca al proveedor las empresas que no son suyas (las que habilitó el admin u otro gerente)
      if (ya && yo.rol !== "admin") {
        const ajenas = (ya.empresas_ver || []).filter((e: number) => !(yo.empresas_ver || []).includes(e));
        empresas = [...new Set([...ajenas, ...empresas])];
      }
      const au = await adm.from("autorizados").upsert({ email, nombre: prov.nombre, rol: "proveedor", proveedor_id: prov.id, empresas_ver: empresas, empresa_id: null });
      if (au.error) return json({ error: "No se pudo habilitar el mail: " + au.error.message }, 500);
      const sitio = sitioGasti(req);
      const { data: existe } = await adm.from("perfiles").select("id").eq("email", email).maybeSingle();
      const env = existe
        ? await adm.auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: sitio } })
        : await adm.auth.admin.inviteUserByEmail(email, { redirectTo: sitio, data: { proveedor: prov.nombre } });
      await adm.from("proveedores").update({ email, invitado: env.error ? null : new Date().toISOString() }).eq("id", prov.id);
      if (env.error) {
        const m = env.error.message || "";
        return json({ error: /sending|smtp|email/i.test(m) ? "El proveedor quedó habilitado, pero no se pudo mandar el mail: falta configurar el envío de mails (Gmail) en Supabase. (" + m + ")" : /rate|seconds/i.test(m) ? "Supabase frenó el envío por demasiados mails seguidos. Probá en unos minutos." : "No se pudo mandar el mail: " + m, habilitado: true }, 502);
      }
      return json({ ok: true, nuevo: !existe });
    }
    if (b.modo === "invitar_persona") {
      // Manda (o reenvía) el mail de invitación a alguien que el admin ya habilitó en Empleados y empresas.
      const no = yo.rol !== "admin" ? json({ error: "Solo el administrador puede invitar personas" }, 403) : null; if (no) return no;
      const email = String(b.email || "").trim().toLowerCase();
      const { data: a } = await adm.from("autorizados").select("email, nombre, rol, empresa_id, empresas_ver, proveedor_id").eq("email", email).maybeSingle();
      if (!a) return json({ error: "Ese mail no está habilitado. Agregalo primero en Empleados y empresas." }, 404);
      const { data: emps } = await adm.from("empresas").select("id, nombre");
      const nomEmp = (id: number) => emps?.find((e) => e.id === id)?.nombre || "";
      const NIV: Record<string, [string, string]> = {
        empleado: ["empleado", "Vas a poder sacarle foto a tus tickets (o dictarlos) y rendir tus gastos desde el celular."],
        jefe: ["jefe de equipo", "Vas a poder rendir tus gastos y aprobar los de tu equipo."],
        gerente: ["gerente", "Vas a poder ver y aprobar los gastos, compras y pagos de tus empresas."],
        compras: ["responsable de compras", "Vas a poder cargar proveedores, órdenes de compra, facturas y stock."],
        tesoreria: ["responsable de tesorería", "Vas a poder registrar pagos, cobranzas y movimientos de bancos y caja."],
        ventas: ["responsable de ventas", "Vas a poder cargar clientes, facturas de venta y remitos de entrega."],
        contadora: ["contadora", "Vas a poder ver los gastos, compras y ventas de las empresas, bajar los Excel y cargar asientos e IVA."],
        admin: ["administrador", "Vas a tener acceso completo al sistema."],
        proveedor: ["proveedor", "Desde tu Área Proveedores vas a poder subir tu documentación, remitos y facturas, y seguir tus pagos."],
      };
      const [rolTexto, tareas] = NIV[a.rol] || [a.rol, ""];
      const empresa = a.rol === "proveedor" ? "" : a.rol === "admin" ? "todas las empresas del grupo" : nomEmp(a.empresa_id) || (a.empresas_ver || []).map(nomEmp).filter(Boolean).join(", ");
      const sitio = sitioGasti(req);
      const datos = a.rol === "proveedor" ? { proveedor: a.nombre, nombre: a.nombre } : { nombre: a.nombre, rol_texto: rolTexto, tareas, empresa };
      const { data: existe } = await adm.from("perfiles").select("id").eq("email", email).maybeSingle();
      let env = existe ? null : await adm.auth.admin.inviteUserByEmail(email, { redirectTo: sitio, data: datos });
      // Ya entró alguna vez, o ya estaba invitado: se le manda un link para entrar
      if (existe || (env?.error && /already|registered|exists/i.test(env.error.message || ""))) env = await adm.auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: sitio } });
      if (env?.error) {
        const m = env.error.message || "";
        return json({ error: /sending|smtp|email/i.test(m) ? "No se pudo mandar el mail: revisá el envío de mails (Gmail) en Supabase. (" + m + ")" : /rate|seconds/i.test(m) ? "Supabase frenó el envío por demasiados mails seguidos. Probá en un minuto." : "No se pudo mandar el mail: " + m }, 502);
      }
      return json({ ok: true, nuevo: !existe });
    }
    if (b.modo === "consultar") {
      const cuit = soloDigitos(b.cuit);
      const pid = b.proveedor_id ? Number(b.proveedor_id) : null;
      // Seguridad: el resultado se guarda en la ficha solo si el CUIT consultado es el de ese proveedor
      // (si no, se podría marcar "ok" a un proveedor con problemas consultando otro CUIT).
      if (pid) {
        const { data: prov } = await adm.from("proveedores").select("cuit").eq("id", pid).maybeSingle();
        if (!prov) return json({ error: "Proveedor inexistente" }, 404);
        if (soloDigitos(prov.cuit) !== cuit) return json({ error: "El CUIT no coincide con el de la ficha del proveedor. Guardá primero el CUIT correcto en la ficha." }, 400);
      }
      let r;
      if (!cuitValido(cuit)) r = { estado: "problema", motivos: ["El CUIT " + (b.cuit || "") + " no es válido (revisá los números)"], datos: null };
      else {
        if (!cfg?.certificado) return json({ estado: "error", motivo: "Gasti todavía no está conectado con ARCA. El administrador lo conecta en Proveedores > Conexión ARCA.", sin_config: true });
        const t = await ticket(adm, cfg, "ws_sr_constancia_inscripcion");
        const env = `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:a5="http://a5.soap.ws.server.puc.sr/"><soapenv:Header/><soapenv:Body><a5:getPersona_v2><token>${t.token}</token><sign>${t.sign}</sign><cuitRepresentada>${cfg.cuit}</cuitRepresentada><idPersona>${cuit}</idPersona></a5:getPersona_v2></soapenv:Body></soapenv:Envelope>`;
        r = evaluar(await soap(URLS[cfg.entorno as Entorno].padron, env));
      }
      const motivo = r.motivos.join(". ");
      let constancia_path: string | null = null;
      if (pid) {
        const pdf = await pdfConstancia(cuit, r, cfg?.entorno || "produccion");
        constancia_path = `constancias/${cuit || "sin-cuit"}/${new Date().toISOString().replace(/[:.]/g, "-")}.pdf`;
        const up = await adm.storage.from("tickets").upload(constancia_path, pdf, { contentType: "application/pdf" });
        if (up.error) constancia_path = null;
        const cambios: Record<string, unknown> = { arca_estado: r.estado, arca_motivo: motivo || null, arca_fecha: new Date().toISOString(), arca_datos: r.datos, constancia_path };
        if (r.datos?.domicilio) cambios.domicilio = r.datos.domicilio;
        if (r.datos?.condicion_iva) cambios.condicion_iva = r.datos.condicion_iva;
        await adm.from("proveedores").update(cambios).eq("id", pid);
        await adm.from("arca_consultas").insert({ proveedor_id: pid, cuit: cuit || String(b.cuit || ""), resultado: r.estado, motivo: motivo || null, constancia_path, usuario_id: u.user.id });
      }
      return json({ estado: r.estado, motivo, datos: r.datos, constancia_path, entorno: cfg?.entorno || "produccion" });
    }
    return json({ error: "Modo desconocido" }, 400);
  } catch (e) {
    if (e instanceof Tecnico) return json({ estado: "error", motivo: e.message });
    console.error(e);
    return json({ estado: "error", motivo: "No se pudo consultar ARCA: " + ((e as Error).message || e) });
  }
});
