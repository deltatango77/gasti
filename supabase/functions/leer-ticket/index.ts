// Función "leer-ticket": lee tickets (foto o voz), resúmenes de tarjeta, busca cotizaciones
// y responde preguntas sobre los gastos que el usuario tiene permiso de ver.
// Se despliega en Supabase > Edge Functions. Necesita el secreto ANTHROPIC_API_KEY.
// Opcional: el secreto MODELO para elegir el modelo (por defecto claude-opus-5-5).
import Anthropic from "npm:@anthropic-ai/sdk";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const CATEGORIAS = ["Comida", "Supermercado", "Transporte", "Alojamiento", "Combustible", "Peajes y estacionamiento", "Insumos", "Sueldos y honorarios", "Otros"];

const esquema = {
  type: "object",
  additionalProperties: false,
  required: ["es_comprobante", "oficial", "clase", "fecha", "comercio", "cuit", "tipo_comprobante", "nro_comprobante", "iva", "categoria", "monto", "moneda", "empresa", "nota", "legible", "observaciones"],
  properties: {
    es_comprobante: { type: "boolean", description: "true si la imagen es un ticket, factura o comprobante de pago, INCLUIDOS los no oficiales: recibo común o recibo X, carta de pago, vale, nota firmada de que se pagó o se cobró" },
    oficial: { type: "boolean", description: "true si es un comprobante fiscal válido (factura o ticket con CAE/CAI, controlador fiscal o tique electrónico). false si es un recibo no oficial, recibo X, carta de pago, vale o papel firmado sin datos fiscales" },
    clase: { type: "string", enum: ["gasto", "factura_proveedor", "remito", "cobro", "pago_hecho", "otro"], description: "pago_hecho: recibo o carta de pago firmada por un proveedor o una persona que dice que RECIBIÓ plata de una empresa del grupo (la empresa pagó una deuda, un servicio, un alquiler, un honorario), oficial o no. gasto: consumo de una persona para rendir (comida, café, taxi, Uber, combustible, peaje, estacionamiento, hotel, pasaje, insumos chicos pagados por el empleado); también una compra de SUPERMERCADO o COMBUSTIBLE pagada en el comercio, aunque sea Factura A a nombre de la empresa). factura_proveedor: factura de un proveedor a la empresa por mercadería, materiales en cantidad, servicios o alquileres, a pagar en cuenta corriente (suele ser Factura A a nombre de la empresa, con vencimiento o CBU). remito: remito o nota de entrega de mercadería (dice REMITO, letra R o código 91, o 'no válido como factura'; es remito aunque tenga precios). cobro: cheque, e-cheq, comprobante de transferencia o depósito bancario, o recibo de un pago recibido (no es factura ni ticket de consumo). otro: no es un comprobante." },
    fecha: { type: "string", description: "Fecha del comprobante en formato AAAA-MM-DD, o vacío si no se lee" },
    comercio: { type: "string", description: "Nombre del comercio o razón social" },
    cuit: { type: "string", description: "CUIT del emisor si aparece, o vacío" },
    tipo_comprobante: { type: "string", description: "Uno de: Factura A, Factura B, Factura C, Ticket, Ticket factura A, Ticket factura B, Recibo, Recibo no oficial, Carta de pago, o vacío. Recibo no oficial = recibo común o recibo X sin CAE" },
    nro_comprobante: { type: "string", description: "Punto de venta y número, formato 0001-00012345, o vacío" },
    iva: { type: "number", description: "Monto total de IVA discriminado (sumando todas las alícuotas). 0 si no está discriminado (Factura B/C o ticket común)" },
    categoria: { type: "string", enum: CATEGORIAS },
    monto: { type: "number", description: "TOTAL final pagado (no subtotal, no propina sugerida). 0 si no se lee" },
    moneda: { type: "string", description: "Código ISO, ej ARS, USD" },
    empresa: { type: "string", description: "Empresa del grupo a la que corresponde el gasto (exactamente uno de los nombres dados), o vacío" },
    nota: { type: "string", description: "Motivo o detalle breve del gasto (ej: almuerzo con cliente), o vacío" },
    legible: { type: "boolean", description: "false si la foto es borrosa o falta el total" },
    observaciones: { type: "string", description: "Aviso breve en español si algo no se pudo leer bien, o vacío" },
  },
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);

  // Solo usuarios que entraron a la app
  const auth = req.headers.get("Authorization") ?? "";
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: auth } },
  });
  const { data: u, error: ue } = await sb.auth.getUser();
  if (ue || !u?.user) return json({ error: "Tenés que iniciar sesión" }, 401);

  let body: { modo?: string; imagen?: string; imagenes?: string[]; tipo?: string; texto?: string; empresas?: string[]; moneda?: string; fecha?: string; casa?: string; pregunta?: string };
  try { body = await req.json(); } catch { return json({ error: "Pedido inválido" }, 400); }
  if (body.modo === "cotizacion") return cotizacion(body);
  if (body.modo === "serie") return serie(body);
  // Tope de uso por persona (seguridad-4.sql): frena abusos y a quien ya no está activo. Si la función no está instalada, sigue.
  const tope = await sb.rpc("usar_ia", { p_modo: String(body.modo || "ticket").slice(0, 20) });
  if (tope.error && tope.error.code === "P0001") return json({ error: tope.error.message }, 429);
  if (body.modo === "factura") return conClaude(() => facturaProv(body));
  if (body.modo === "cobro") return conClaude(() => cobro(body));
  if (body.modo === "constancia") return conClaude(() => constancia(body));
  if (body.modo === "remito") return conClaude(() => remito(body));
  if (body.modo === "resumen") return conClaude(() => resumen(body));
  if (body.modo === "pregunta") return conClaude(() => pregunta(body, sb));
  const imagen = body.imagen ?? "";
  const texto = String(body.texto ?? "").slice(0, 2000).trim();
  const empresas = (Array.isArray(body.empresas) ? body.empresas : []).map((x) => String(x).slice(0, 80)).slice(0, 20);
  const tipo = ["image/jpeg", "image/png", "image/webp"].includes(body.tipo ?? "") ? body.tipo! : "image/jpeg";
  if (!texto && (!imagen || imagen.length > 8_000_000)) return json({ error: "Falta la imagen o es muy grande" }, 400);

  const client = new Anthropic({ apiKey: Deno.env.get("ANTHROPIC_API_KEY") });
  const hoy = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Argentina/Buenos_Aires" });
  const dias = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"][new Date(hoy + "T12:00:00").getDay()];
  const listaEmp = empresas.length ? `Empresas del grupo: ${empresas.join(", ")}. ` : "";
  const contenido = texto
    ? [{ type: "text", text:
        `Un empleado argentino dictó por voz este gasto (hoy es ${dias} ${hoy}): "${texto.replace(/"/g, "'")}". ` +
        `Completá los datos. es_comprobante = true y legible = true si dijo al menos el monto. Fechas relativas ("ayer", "el lunes") convertilas a AAAA-MM-DD; si no dice fecha, usá hoy. ` +
        `Moneda ARS salvo que diga dólares (USD), euros, reales, etc. "Lucas" o "luca" = mil pesos. ${listaEmp}` +
        `En empresa poné exactamente el nombre de la lista si la menciona (aunque la diga incompleta o mal pronunciada), si no vacío. ` +
        `En comercio el lugar si lo dice; si no, una descripción corta (ej: "Almuerzo"). En nota el motivo. CUIT, comprobante, número e IVA vacíos/0 salvo que los diga. ` +
        `Categorías: ${CATEGORIAS.join(", ")}. Si falta algo importante, avisalo en observaciones en una frase.` }]
    : [
        { type: "image", source: { type: "base64", media_type: tipo, data: imagen } },
        { type: "text", text:
          `Leé este comprobante argentino de un gasto de un empleado (hoy es ${hoy}). ` +
          `Extraé los datos pedidos. El monto es el TOTAL final. Si la fecha tiene formato DD/MM/AA, convertila a AAAA-MM-DD. ` +
          `Datos fiscales: el CUIT es el del EMISOR (11 dígitos, formato 30-12345678-9), no el del cliente. La letra (A, B o C) suele estar en un recuadro arriba al centro. ` +
          `El IVA solo se informa si está discriminado en el comprobante. Los papeles NO oficiales (recibo común, recibo X, carta de pago, vale firmado) también son comprobantes: leelos igual (quién firma, a quién, monto, fecha, concepto), con oficial = false, IVA 0 y el que firma como comercio. ${listaEmp}` +
          `Si la factura está a nombre de una de esas empresas, ponela en empresa; si no, vacío. Nota vacía. ` +
          `Categorías: ${CATEGORIAS.join(", ")}. Si no estás seguro de un dato, dejalo vacío y avisalo en observaciones.` },
      ];
  try {
    const r = await crear(client, {
      model: (Deno.env.get("MODELO") || "claude-opus-5-5").trim(),
      max_tokens: 4000,
      output_config: { effort: "low", format: { type: "json_schema", schema: esquema } },
      messages: [{
        role: "user",
        content: contenido,
      }],
    } as any);
    if (r.stop_reason === "refusal") return json({ error: "No se pudo leer este comprobante" }, 422);
    const txt = r.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("");
    let datos;
    try { datos = JSON.parse(txt); } catch { console.error("Respuesta no JSON:", txt.slice(0, 500)); return json({ error: "La respuesta de Claude no se pudo interpretar" }, 502); }
    return json({ datos });
  } catch (e: any) {
    console.error(e);
    const st = e?.status ? "Claude " + e.status : "error";
    const msg = e?.error?.error?.message || e?.message || String(e);
    let ayuda = "";
    if (e?.status === 401) ayuda = " (la clave ANTHROPIC_API_KEY no es válida)";
    else if (e?.status === 400 && /credit|balance|billing/i.test(msg)) ayuda = " (falta cargar crédito en console.anthropic.com)";
    else if (e?.status === 404) ayuda = " (revisá el nombre del modelo en el secreto MODELO)";
    else if (!Deno.env.get("ANTHROPIC_API_KEY")) ayuda = " (falta el secreto ANTHROPIC_API_KEY)";
    return json({ error: st + ": " + msg.slice(0, 300) + ayuda }, 502);
  }
});

/* ---------------- Cotización del día (sin IA) ---------------- */
async function traer(url: string) {
  const r = await fetch(url, { headers: { Accept: "application/json" } });
  if (!r.ok) throw new Error(url + " " + r.status);
  return await r.json();
}
async function cotizacion(b: { moneda?: string; fecha?: string; casa?: string }) {
  const moneda = String(b.moneda || "USD").toUpperCase();
  const casa = ["oficial", "blue", "bolsa", "contadoconliqui", "tarjeta", "mayorista"].includes(b.casa || "") ? b.casa! : "oficial";
  const hoy = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Argentina/Buenos_Aires" });
  const fecha = /^\d{4}-\d{2}-\d{2}$/.test(b.fecha || "") && b.fecha! <= hoy ? b.fecha! : hoy;
  try {
    if (moneda === "USD") {
      if (fecha < hoy) {
        try {
          const d = await traer(`https://api.argentinadatos.com/v1/cotizaciones/dolares/${casa}/${fecha.replaceAll("-", "/")}`);
          const v = Number(Array.isArray(d) ? d[0]?.venta : d?.venta);
          if (v > 0) return json({ cotizacion: v, fuente: `Dólar ${casa} del ${fecha}` });
        } catch (_) { /* si no hay dato de ese día, uso el de hoy */ }
      }
      const d = await traer(`https://dolarapi.com/v1/dolares/${casa}`);
      return json({ cotizacion: Number(d.venta), fuente: `Dólar ${casa} de hoy` });
    }
    if (!["EUR", "BRL", "CLP", "UYU"].includes(moneda)) return json({ error: "Moneda sin cotización automática" }, 400);
    const d = await traer(`https://dolarapi.com/v1/cotizaciones/${moneda.toLowerCase()}`);
    return json({ cotizacion: Number(d.venta), fuente: `${moneda} oficial de hoy` });
  } catch (e) {
    console.error(e);
    return json({ error: "No se pudo obtener la cotización. Cargala a mano." }, 502);
  }
}

/* ---------------- Ayudas para Claude ---------------- */
const modelo = () => (Deno.env.get("MODELO") || "claude-opus-5-5").trim();
// Modo rápido (speed "fast": el mismo modelo, respuestas más rápidas, cuesta el doble). Se apaga con el secreto RAPIDO=no.
// Si el modo rápido no está disponible (límite o error), repite la lectura en modo normal.
async function crear(c: any, params: any) {
  if ((Deno.env.get("RAPIDO") || "").trim().toLowerCase() === "no") return c.messages.create(params);
  try { return await c.messages.create({ ...params, speed: "fast" }); }
  catch (e: any) { if (e?.status === 400 || e?.status === 429 || e?.status === 529) return c.messages.create(params); throw e; }
}
const cliente = () => new Anthropic({ apiKey: Deno.env.get("ANTHROPIC_API_KEY") });
async function conClaude(f: () => Promise<Response>) {
  try { return await f(); } catch (e: any) {
    console.error(e);
    const msg = e?.error?.error?.message || e?.message || String(e);
    return json({ error: (e?.status ? "Claude " + e.status + ": " : "") + msg.slice(0, 300) }, 502);
  }
}
const textoDe = (r: any) => r.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("");

/* ---------------- Resumen de tarjeta corporativa ---------------- */
const esquemaResumen = {
  type: "object", additionalProperties: false, required: ["periodo", "consumos"],
  properties: {
    periodo: { type: "string", description: "Mes del resumen AAAA-MM (el del cierre), o vacío" },
    consumos: { type: "array", items: {
      type: "object", additionalProperties: false, required: ["fecha", "comercio", "monto", "moneda", "titular"],
      properties: {
        fecha: { type: "string", description: "AAAA-MM-DD" },
        comercio: { type: "string" },
        monto: { type: "number", description: "Importe del consumo (positivo). Cuotas: el importe de la cuota" },
        moneda: { type: "string", description: "ARS o USD" },
        titular: { type: "string", description: "Nombre del titular o adicional de la tarjeta si el resumen lo separa, o vacío" },
      } } },
  },
};
async function resumen(b: { imagenes?: string[]; texto?: string }) {
  const imgs = (b.imagenes || []).filter((x) => typeof x === "string" && x.length < 8_000_000).slice(0, 6);
  const texto = String(b.texto || "").slice(0, 150_000);
  if (!imgs.length && !texto) return json({ error: "Falta el resumen" }, 400);
  const pedido = "Este es un resumen de tarjeta de crédito corporativa argentina. Listá TODOS los consumos (compras). " +
    "No incluyas pagos, saldos anteriores, intereses, impuestos (IVA, sellos, percepciones), comisiones ni cargos del banco. " +
    "Fechas en AAAA-MM-DD (si el año no figura, deducilo del período del resumen).";
  const content: any[] = imgs.map((data) => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data } }));
  content.push({ type: "text", text: texto ? pedido + "\n\nContenido del archivo:\n" + texto : pedido });
  const r: any = await crear(cliente(), {
    model: modelo(), max_tokens: 16000,
    output_config: { effort: "low", format: { type: "json_schema", schema: esquemaResumen } },
    messages: [{ role: "user", content }],
  } as any);
  if (r.stop_reason === "refusal") return json({ error: "No se pudo leer el resumen" }, 422);
  return json({ datos: JSON.parse(textoDe(r)) });
}

/* ---------------- Preguntas sobre los gastos ---------------- */
// Usa la sesión del usuario: Supabase solo devuelve lo que su nivel le permite ver.
async function pregunta(b: { pregunta?: string }, sb: any) {
  const q = String(b.pregunta || "").slice(0, 500).trim();
  if (!q) return json({ error: "Falta la pregunta" }, 400);
  const desde = new Date(Date.now() - 400 * 864e5).toISOString().slice(0, 10);
  // Todo se lee con la sesión de la persona: cada uno ve solo lo que ya puede ver (RLS). Lo que no puede leer, no viene.
  const leer = async (p: any) => { try { const r = await p; return r.error ? [] : r.data || []; } catch (_) { return []; } };
  const [g, p, e, v, m, pr, st, fv, cl, fp, pv, oc, ct, mt, co, pp, rv, ms] = await Promise.all([
    leer(sb.from("gastos").select("fecha,empresa_id,usuario_id,comercio,categoria,monto,moneda,monto_ars,estado,km,viaje_id,medio_pago,beneficio").gte("fecha", desde).order("fecha").limit(5000)),
    leer(sb.from("perfiles").select("id,nombre,cargo")),
    leer(sb.from("empresas").select("id,nombre")),
    leer(sb.from("viajes").select("id,nombre")),
    leer(sb.from("movimientos").select("usuario_id,tipo,fecha,monto")),
    leer(sb.from("productos").select("*").limit(3000)),
    leer(sb.from("stock_actual").select("producto_id,cantidad").limit(3000)),
    leer(sb.from("facturas_venta").select("id,fecha,vencimiento,empresa_id,cliente_id,tipo,punto_venta,numero,moneda,neto,iva,total,cobrado,estado").gte("fecha", desde).order("fecha").limit(3000)),
    leer(sb.from("clientes").select("id,nombre").limit(3000)),
    leer(sb.from("facturas_prov").select("id,fecha,vencimiento,empresa_id,proveedor_id,tipo,numero,moneda,monto,iva,pagado,estado").gte("fecha", desde).order("fecha").limit(3000)),
    leer(sb.from("proveedores").select("id,nombre").limit(3000)),
    leer(sb.from("ordenes_compra").select("id,numero,fecha,empresa_id,proveedor_id,estado,total,moneda,op_numero").gte("fecha", desde).order("fecha").limit(2000)),
    leer(sb.from("cuentas_tes").select("id,empresa_id,nombre,tipo,moneda,saldo_inicial,activa")),
    leer(sb.from("mov_tes").select("cuenta_id,fecha,tipo,monto").limit(20000)),
    leer(sb.from("cobranzas").select("fecha,empresa_id,factura_id,monto,medio").gte("fecha", desde).order("fecha").limit(3000)),
    leer(sb.from("pagos_prov").select("fecha,empresa_id,monto,medio").gte("fecha", desde).order("fecha").limit(3000)),
    leer(sb.from("remitos_venta").select("id,numero,fecha,empresa_id,cliente_id,estado").gte("fecha", desde).order("fecha").limit(2000)),
    leer(sb.from("mov_stock").select("fecha,producto_id,tipo,cantidad,nota,oc_id,factura_venta_id,factura_prov_id,remito_venta_id").gte("fecha", desde).order("fecha").order("id").limit(6000)),
  ]);
  const mapa = (l: any[], k = "nombre") => Object.fromEntries(l.map((x: any) => [x.id, x[k]]));
  const per = mapa(p), emp = mapa(e), via = mapa(v), cli = mapa(cl), prov = mapa(pv), cliFac = mapa(fv, "cliente_id");
  const L = (x: unknown) => String(x ?? "").replace(/[;\n]/g, " ");
  const tabla = (nombre: string, cols: string, filas: string[]) => filas.length ? `${nombre} (${cols}):\n${filas.join("\n")}\n\n` : "";
  const stock = Object.fromEntries(st.map((x: any) => [x.producto_id, x.cantidad]));
  const merc = pr.filter((x: any) => x.contable !== false), nomProd = Object.fromEntries(merc.map((x: any) => [x.id, x.nombre]));
  const porId = (l: any[]) => Object.fromEntries(l.map((x: any) => [x.id, x]));
  const ocI = porId(oc), fvI = porId(fv), fpI = porId(fp), rvI = porId(rv);
  const origen = (x: any) => [ocI[x.oc_id] && "Remito de compra " + ocI[x.oc_id].numero + " " + (prov[ocI[x.oc_id].proveedor_id] || ""),
    fpI[x.factura_prov_id] && "Factura de compra " + (fpI[x.factura_prov_id].numero || "") + " " + (prov[fpI[x.factura_prov_id].proveedor_id] || ""),
    rvI[x.remito_venta_id] && "Remito de entrega " + rvI[x.remito_venta_id].numero + " " + (cli[rvI[x.remito_venta_id].cliente_id] || ""),
    fvI[x.factura_venta_id] && fvI[x.factura_venta_id].tipo + " " + (fvI[x.factura_venta_id].numero ?? "") + " " + (cli[fvI[x.factura_venta_id].cliente_id] || ""),
    x.nota].filter(Boolean).join(" / ");
  const saldo: Record<string, number> = {};
  for (const x of mt) saldo[x.cuenta_id] = (saldo[x.cuenta_id] || 0) + (x.tipo === "ingreso" ? 1 : -1) * Number(x.monto);
  const datos =
    tabla("GASTOS DE EMPLEADOS", "fecha;empresa;empleado;comercio;categoria;monto;moneda;monto_ars;estado;medio_pago;km;viaje;mitad_iva_al_empleado", g.map((x: any) => [x.fecha, emp[x.empresa_id], per[x.usuario_id], L(x.comercio), x.categoria, x.monto, x.moneda, x.monto_ars ?? "", x.estado, x.medio_pago, x.km ?? "", via[x.viaje_id], x.beneficio ?? ""].map(L).join(";"))) +
    tabla("ANTICIPOS Y REINTEGROS A EMPLEADOS", "fecha;empleado;tipo;monto", m.map((x: any) => [x.fecha, per[x.usuario_id], x.tipo, x.monto].map(L).join(";"))) +
    tabla("MOVIMIENTOS DE STOCK (en orden; cantidad positiva = entra, negativa = sale)", "fecha;producto;tipo;cantidad;detalle", ms.filter((x: any) => nomProd[x.producto_id]).map((x: any) => [x.fecha, nomProd[x.producto_id], x.tipo, (x.tipo === "salida" ? -1 : 1) * Number(x.cantidad), origen(x)].map(L).join(";"))) +
    tabla("STOCK ACTUAL POR PRODUCTO (solo mercadería; los servicios no se cuentan)", "empresa;codigo;producto;cantidad;unidad;stock_minimo;costo;precio_venta;moneda;activo", merc.map((x: any) => [emp[x.empresa_id], x.codigo, x.nombre, stock[x.id] ?? 0, x.unidad, x.stock_min, x.costo, x.precio ?? "", x.moneda, x.activo ? "si" : "no"].map(L).join(";"))) +
    tabla("FACTURAS DE VENTA (tipo Remito = entrega todavía sin facturar)", "fecha;vence;empresa;cliente;tipo;numero;moneda;neto;iva;total;cobrado;estado", fv.map((x: any) => [x.fecha, x.vencimiento ?? "", emp[x.empresa_id], cli[x.cliente_id], x.tipo, [x.punto_venta, x.numero].filter((y) => y != null).join("-"), x.moneda, x.neto, x.iva, x.total, x.cobrado, x.estado].map(L).join(";"))) +
    tabla("COBRANZAS", "fecha;empresa;cliente;monto;medio", co.map((x: any) => [x.fecha, emp[x.empresa_id], cli[cliFac[x.factura_id]], x.monto, x.medio ?? ""].map(L).join(";"))) +
    tabla("REMITOS DE ENTREGA", "numero;fecha;empresa;cliente;estado", rv.map((x: any) => [x.numero, x.fecha, emp[x.empresa_id], cli[x.cliente_id], x.estado].map(L).join(";"))) +
    tabla("FACTURAS DE PROVEEDORES (compras)", "fecha;vence;empresa;proveedor;tipo;numero;moneda;total;iva;pagado;estado", fp.map((x: any) => [x.fecha, x.vencimiento ?? "", emp[x.empresa_id], prov[x.proveedor_id], x.tipo, x.numero, x.moneda, x.monto, x.iva ?? "", x.pagado, x.estado].map(L).join(";"))) +
    tabla("PAGOS A PROVEEDORES", "fecha;empresa;monto;medio", pp.map((x: any) => [x.fecha, emp[x.empresa_id], x.monto, x.medio ?? ""].map(L).join(";"))) +
    tabla("ORDENES DE COMPRA", "numero;fecha;empresa;proveedor;estado;total;moneda;orden_de_pago", oc.map((x: any) => [x.numero, x.fecha, emp[x.empresa_id], prov[x.proveedor_id], x.estado, x.total, x.moneda, x.op_numero ?? ""].map(L).join(";"))) +
    tabla("BANCOS Y CAJAS (saldo hoy)", "empresa;cuenta;tipo;moneda;saldo", ct.filter((x: any) => x.activa).map((x: any) => [emp[x.empresa_id], x.nombre, x.tipo, x.moneda, Math.round((Number(x.saldo_inicial) + (saldo[x.id] || 0)) * 100) / 100].map(L).join(";")));
  const hoy = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Argentina/Buenos_Aires" });
  const r: any = await crear(cliente(), {
    model: modelo(), max_tokens: 8000,
    output_config: { effort: "low" },
    system: "Sos Gasti, el asistente del sistema de un grupo de empresas argentinas: gastos de empleados, ventas, cobranzas, compras a proveedores, órdenes de compra y de pago, stock, bancos e IVA. " +
      "Respondés en español rioplatense, corto y directo (es una barra de preguntas rápidas): primero el dato, después, si hace falta, un detalle breve o una lista corta. Montos en formato $ 1.234.567. " +
      "Usá SOLO los datos que te paso: son los que esta persona tiene permiso de ver. Si algo no está en los datos, decí que no lo tenés a la vista (puede ser que no tenga permiso o que no esté cargado). No inventes. " +
      "Reglas: lo anulado o rechazado no cuenta salvo que pregunten por eso. A cobrar = total − cobrado de las facturas de venta emitidas; a pagar = total − pagado de las facturas de proveedores no rechazadas. " +
      "IVA débito = IVA de facturas de venta (no las de tipo Remito; las notas de crédito restan); IVA crédito = IVA de facturas de proveedores y de gastos. " +
      "Stock: cantidad por producto; avisá si alguno está por debajo del stock mínimo. Si preguntan por stock o por movimientos, respondé PROLIJO con una tabla markdown con columnas Producto | Detalle | Fecha | Entrada | Salida | Saldo (una fila por movimiento, ordenada por producto y fecha, el saldo va acumulando) y al final una tabla corta Producto | Queda. Cuando la respuesta tenga varios datos, usá tablas markdown en vez de párrafos. Si no dicen empresa ni período, respondé por todas las empresas y aclaralo; 'este mes' = mes de hoy.",
    messages: [{ role: "user", content: `Hoy es ${hoy}. Pregunta: ${q}\n\n${datos || "(no hay datos que esta persona pueda ver)"}` }],
  } as any);
  if (r.stop_reason === "refusal") return json({ error: "No puedo responder eso" }, 422);
  return json({ respuesta: textoDe(r) });
}

/* Serie histórica del dólar (para ver totales en dólares) */
async function serie(b: { casa?: string }) {
  const casa = ["oficial", "blue", "bolsa", "contadoconliqui", "tarjeta", "mayorista"].includes(b.casa || "") ? b.casa! : "oficial";
  try {
    const d = await traer(`https://api.argentinadatos.com/v1/cotizaciones/dolares/${casa}`);
    const out = (Array.isArray(d) ? d : []).filter((x: any) => x?.fecha && Number(x.venta) > 0).map((x: any) => ({ f: String(x.fecha).slice(0, 10), v: Number(x.venta) })).slice(-900);
    try { const h = await traer(`https://dolarapi.com/v1/dolares/${casa}`); out.push({ f: new Date().toLocaleDateString("sv-SE", { timeZone: "America/Argentina/Buenos_Aires" }), v: Number(h.venta) }); } catch (_) { /* sin dato de hoy */ }
    out.sort((x: any, y: any) => x.f.localeCompare(y.f));
    return json({ casa, serie: out });
  } catch (e) {
    console.error(e);
    return json({ error: "No se pudo obtener la serie del dólar" }, 502);
  }
}

/* ---------------- Factura de proveedor ---------------- */
const esquemaFactura = {
  type: "object", additionalProperties: false,
  required: ["proveedor", "cuit", "condicion_iva", "receptor", "receptor_cuit", "receptor_condicion_iva", "emitida_por_grupo", "clase", "tipo", "numero", "fecha", "vencimiento", "moneda", "monto", "neto", "iva", "concepto", "empresa", "cbu", "observaciones", "items"],
  properties: {
    proveedor: { type: "string", description: "Razón social del EMISOR de la factura" },
    cuit: { type: "string", description: "CUIT del emisor, formato 30-12345678-9, o vacío" },
    condicion_iva: { type: "string", description: "Condición frente al IVA del emisor (Responsable Inscripto, Monotributo, Exento) o vacío" },
    receptor: { type: "string", description: "Razón social del RECEPTOR (cliente) de la factura, o vacío" },
    receptor_cuit: { type: "string", description: "CUIT del receptor, formato 30-12345678-9, o vacío" },
    receptor_condicion_iva: { type: "string", description: "Condición frente al IVA del receptor (Responsable Inscripto, Monotributo, Exento, Consumidor final) o vacío" },
    emitida_por_grupo: { type: "boolean", description: "true si el EMISOR es una de las empresas del grupo (es una factura de venta nuestra); false si la emitió un proveedor" },
    clase: { type: "string", enum: ["factura_proveedor", "venta_nuestra", "remito", "gasto_personal", "sueldo", "otro"], description: "sueldo: recibo de sueldo, liquidación de haberes u honorarios de una persona. factura_proveedor: factura de un proveedor a la empresa (mercadería, servicios, alquiler). venta_nuestra: la emitió una empresa del grupo. remito: remito o nota de entrega de mercadería: dice REMITO, letra R o código 91, o 'Documento no válido como factura'. Es remito aunque tenga precios o total. gasto_personal: ticket o factura de consumo de una persona para rendir (comida, café, taxi, Uber, combustible, peaje, estacionamiento, hotel, pasaje), normalmente Factura B/C o ticket a consumidor final. otro: no es ninguno de esos." },
    tipo: { type: "string", description: "Tipo de comprobante según lo que dice el encabezado y su código ARCA: 01=Factura A, 06=Factura B, 11=Factura C, 19=Factura E, 03=Nota de crédito A, 08=Nota de crédito B, 13=Nota de crédito C, 02/07/12=Nota de débito A/B/C. Poné 'Nota de crédito X' SOLO si el documento dice NOTA DE CRÉDITO (o tiene código 03, 08 o 13); si dice FACTURA es factura aunque mencione descuentos o devoluciones. También 'Recibo', o 'Remito' si dice REMITO (letra R, código 91), o vacío." },
    numero: { type: "string", description: "Punto de venta y número, formato 0001-00012345" },
    fecha: { type: "string", description: "Fecha de emisión AAAA-MM-DD" },
    vencimiento: { type: "string", description: "Fecha de vencimiento de pago AAAA-MM-DD, o vacío si no figura" },
    moneda: { type: "string", description: "ARS o USD" },
    monto: { type: "number", description: "TOTAL de la factura" },
    neto: { type: "number", description: "Importe neto gravado (sin IVA), 0 si no figura" },
    iva: { type: "number", description: "IVA total discriminado, 0 si no está discriminado" },
    concepto: { type: "string", description: "Resumen breve de lo facturado (ej: Servicio de mantenimiento noviembre)" },
    empresa: { type: "string", description: "Empresa del grupo que figura en la factura (como cliente si es compra, como emisor si es venta nuestra), exactamente uno de los nombres dados, o vacío" },
    cbu: { type: "string", description: "CBU o alias para pagar si figura, o vacío" },
    observaciones: { type: "string", description: "Aviso breve si algo no se leyó bien, o vacío" },
    items: {
      type: "array", description: "Renglones del detalle de la factura (productos o servicios), en el orden en que aparecen. Vacío si la factura no tiene detalle.",
      items: {
        type: "object", additionalProperties: false,
        required: ["descripcion", "codigo", "cantidad", "unidad", "precio_unit", "es_mercaderia"],
        properties: {
          descripcion: { type: "string", description: "Descripción del producto o servicio, tal como figura" },
          es_mercaderia: { type: "boolean", description: "true si es una cosa física que se puede CONTAR y guardar en un depósito (mercadería, repuestos, insumos, materiales). false si es un servicio o algo que no se cuenta: flete, envío, mano de obra, instalación, reparación, mantenimiento, honorarios, alquiler, abono, suscripción, licencia, seguro, comisión, intereses, impuestos, percepciones, bonificaciones o descuentos" },
          codigo: { type: "string", description: "Código o SKU del producto si figura, o vacío" },
          cantidad: { type: "number", description: "Cantidad facturada" },
          unidad: { type: "string", description: "Unidad de medida (unidad, kg, litro, caja, m, etc.); 'unidad' si no figura" },
          precio_unit: { type: "number", description: "Precio unitario SIN IVA (neto); 0 si no figura" },
        },
      },
    },
  },
};
/* ---------------- Remito: entrada (de un proveedor) o salida (entrega nuestra a un cliente) ---------------- */
const esquemaRemito = {
  type: "object", additionalProperties: false,
  required: ["es_remito", "emisor", "emisor_cuit", "destinatario", "destinatario_cuit", "numero", "fecha", "direccion_entrega", "transporte", "firmado", "sentido", "items", "observaciones"],
  properties: {
    es_remito: { type: "boolean", description: "true si el documento es un remito / guía de entrega de mercadería" },
    emisor: { type: "string", description: "Razón social de quien HIZO el remito (membrete, arriba)" },
    emisor_cuit: { type: "string" },
    destinatario: { type: "string", description: "Señor/es, cliente o destinatario de la mercadería" },
    destinatario_cuit: { type: "string" },
    numero: { type: "string", description: "Número del remito, ej. 0001-00001234" },
    fecha: { type: "string", description: "AAAA-MM-DD" },
    direccion_entrega: { type: "string" },
    transporte: { type: "string" },
    firmado: { type: "boolean", description: "true si tiene firma o aclaración de quien recibió" },
    sentido: { type: "string", enum: ["salida", "entrada", "no_se"], description: "salida = lo hizo una empresa del grupo para entregar a un cliente; entrada = lo hizo un proveedor y la mercadería la recibe una empresa del grupo" },
    items: { type: "array", items: { type: "object", additionalProperties: false, required: ["descripcion", "codigo", "cantidad", "unidad", "precio_unit", "es_mercaderia"], properties: {
      es_mercaderia: { type: "boolean", description: "true si es una cosa física que se puede CONTAR y guardar en un depósito (mercadería, repuestos, insumos, materiales). false si es un servicio o algo que no se cuenta: flete, envío, mano de obra, instalación, reparación, mantenimiento, honorarios, alquiler, abono, suscripción, licencia, seguro, comisión, intereses, impuestos, percepciones, bonificaciones o descuentos" }, descripcion: { type: "string" }, codigo: { type: "string" }, cantidad: { type: "number" }, unidad: { type: "string" }, precio_unit: { type: "number", description: "Precio unitario si el remito lo muestra (sin IVA); 0 si no tiene precios" } } } },
    observaciones: { type: "string" },
  },
};
async function remito(b: { imagen?: string; tipo?: string; empresas?: string[]; cuits?: string[] }) {
  const imagen = b.imagen ?? "";
  if (!imagen || imagen.length > 8_000_000) return json({ error: "Falta la imagen o es muy grande" }, 400);
  const tipo = ["image/jpeg", "image/png", "image/webp"].includes(b.tipo ?? "") ? b.tipo! : "image/jpeg";
  const empresas = (Array.isArray(b.empresas) ? b.empresas : []).map((x) => String(x).slice(0, 80)).slice(0, 20);
  const cuits = (Array.isArray(b.cuits) ? b.cuits : []).map((c) => String(c).replace(/[^\d-]/g, "")).filter(Boolean).slice(0, 20);
  const r: any = await crear(cliente(), {
    model: modelo(), max_tokens: 8000,
    output_config: { effort: "low", format: { type: "json_schema", schema: esquemaRemito } },
    messages: [{ role: "user", content: [
      { type: "image", source: { type: "base64", media_type: tipo, data: imagen } },
      { type: "text", text: "Leé este remito argentino completo. El EMISOR es quien lo hizo (membrete arriba, con su CUIT); el DESTINATARIO es el 'Señor/es' o cliente que recibe la mercadería. " +
        (empresas.length ? `Empresas del grupo: ${empresas.join(", ")}. ` : "") + (cuits.length ? `CUIT de las empresas del grupo: ${cuits.join(", ")}. ` : "") +
        "sentido: 'salida' si el emisor es una empresa del grupo (entregamos a un cliente); 'entrada' si el emisor es otra empresa y el destinatario es del grupo (nos entregan); 'no_se' si no se puede saber. " +
        "Copiá TODOS los renglones de mercadería con su cantidad y unidad (no inventes precios). Fechas en AAAA-MM-DD. Si algo no se lee, dejalo vacío y avisalo en observaciones." },
    ] }],
  } as any);
  if (r.stop_reason === "refusal") return json({ error: "No se pudo leer el remito" }, 422);
  return json({ datos: JSON.parse(textoDe(r)) });
}

/* ---------------- Comprobante de cobro: cheque, e-cheq o transferencia ---------------- */
const esquemaCobro = {
  type: "object", additionalProperties: false,
  required: ["medio", "banco", "numero", "importe", "moneda", "fecha", "fecha_cobro", "pagador", "pagador_cuit", "beneficiario", "beneficiario_cuit", "observaciones"],
  properties: {
    medio: { type: "string", enum: ["Cheque", "E-cheq", "Transferencia", "Otro"], description: "Cheque = cheque de papel; E-cheq = cheque electrónico (captura o comprobante del banco); Transferencia = comprobante de transferencia, depósito o pago" },
    banco: { type: "string", description: "Banco del cheque, o banco/billetera desde donde se transfirió" },
    numero: { type: "string", description: "Número de cheque o de operación/transacción" },
    importe: { type: "number" },
    moneda: { type: "string", description: "ARS o USD" },
    fecha: { type: "string", description: "Fecha de emisión del cheque o de la transferencia, AAAA-MM-DD" },
    fecha_cobro: { type: "string", description: "Fecha de pago/cobro del cheque (diferido) o de acreditación, AAAA-MM-DD; vacía si es la misma" },
    pagador: { type: "string", description: "Librador del cheque u ordenante de la transferencia (quien paga)" },
    pagador_cuit: { type: "string" },
    beneficiario: { type: "string", description: "A la orden de / destinatario" },
    beneficiario_cuit: { type: "string", description: "CUIT/CUIL del beneficiario (a la orden de / destinatario), 11 dígitos" },
    observaciones: { type: "string" },
  },
};
async function cobro(b: { imagen?: string; tipo?: string; empresas?: string[] }) {
  const imagen = b.imagen ?? "";
  if (!imagen || imagen.length > 8_000_000) return json({ error: "Falta la imagen o es muy grande" }, 400);
  const tipo = ["image/jpeg", "image/png", "image/webp"].includes(b.tipo ?? "") ? b.tipo! : "image/jpeg";
  const empresas = (Array.isArray(b.empresas) ? b.empresas : []).map((x) => String(x).slice(0, 80)).slice(0, 20);
  const r: any = await crear(cliente(), {
    model: modelo(), max_tokens: 3000,
    output_config: { effort: "low", format: { type: "json_schema", schema: esquemaCobro } },
    messages: [{ role: "user", content: [
      { type: "image", source: { type: "base64", media_type: tipo, data: imagen } },
      { type: "text", text: "Es un comprobante de un cheque de papel, un e-cheq (cheque electrónico) o una transferencia/pago de una empresa argentina: puede ser algo que la empresa COBRÓ o que PAGÓ. " +
        "E-cheq: dice ECHEQ, cheque electrónico, CMC o es un comprobante del home banking con número de cheque, CUIT del librador/emisor y CUIT del beneficiario. " +
        "Leé SIEMPRE los dos CUIT (11 dígitos, formato 30-12345678-9): pagador_cuit = librador/emisor/ordenante y beneficiario_cuit = a la orden de/destinatario. " +
        (empresas.length ? `Empresas del grupo (las que cobran): ${empresas.join(", ")}. ` : "") +
        "Importe como número (sin puntos de miles). Fechas en AAAA-MM-DD. Si algo no se lee, dejalo vacío y avisalo en observaciones." },
    ] }],
  } as any);
  if (r.stop_reason === "refusal") return json({ error: "No se pudo leer el comprobante" }, 422);
  return json({ datos: JSON.parse(textoDe(r)) });
}

async function facturaProv(b: { imagen?: string; tipo?: string; empresas?: string[]; cuits?: string[] }) {
  const cuits = (Array.isArray(b.cuits) ? b.cuits : []).map((c) => String(c).replace(/[^\d-]/g, "")).filter(Boolean).slice(0, 20);
  const imagen = b.imagen ?? "";
  if (!imagen || imagen.length > 8_000_000) return json({ error: "Falta la imagen o es muy grande" }, 400);
  const tipo = ["image/jpeg", "image/png", "image/webp"].includes(b.tipo ?? "") ? b.tipo! : "image/jpeg";
  const empresas = (Array.isArray(b.empresas) ? b.empresas : []).map((x) => String(x).slice(0, 80)).slice(0, 20);
  const r: any = await crear(cliente(), {
    model: modelo(), max_tokens: 8000,
    output_config: { effort: "low", format: { type: "json_schema", schema: esquemaFactura } },
    messages: [{ role: "user", content: [
      { type: "image", source: { type: "base64", media_type: tipo, data: imagen } },
      { type: "text", text: "Es un comprobante argentino (factura, remito o ticket). OJO: si el documento dice REMITO (letra R, código 91, o 'Documento no válido como factura'), clase es remito y tipo es 'Remito', AUNQUE tenga precios, importes o total; nunca lo marques como factura. Si es factura, puede ser de un PROVEEDOR a una empresa del grupo (compra) o EMITIDA por una empresa del grupo a un cliente (venta nuestra). " +
        "En proveedor/cuit/condicion_iva van los datos del EMISOR; en receptor/receptor_cuit los del cliente. Marcá emitida_por_grupo si el emisor es del grupo. " +
        (empresas.length ? `Empresas del grupo: ${empresas.join(", ")}. ` : "") + (cuits.length ? `CUIT de las empresas del grupo: ${cuits.join(", ")}. ` : "") +
        "Fechas en AAAA-MM-DD. En items copiá cada renglón del detalle con su cantidad y precio unitario neto (sin IVA). " +
        "Si algo no se lee, dejalo vacío y avisalo en observaciones." },
    ] }],
  } as any);
  if (r.stop_reason === "refusal") return json({ error: "No se pudo leer la factura" }, 422);
  return json({ datos: JSON.parse(textoDe(r)) });
}

/* ---------------- Constancia de inscripción de ARCA (la adjunta el proveedor) ---------------- */
const esquemaConstancia = {
  type: "object", additionalProperties: false,
  required: ["es_constancia", "cuit", "razon_social", "activo", "condicion_iva", "fecha_emision", "vence", "observaciones"],
  properties: {
    es_constancia: { type: "boolean", description: "true solo si es una constancia de inscripción (o de opción de monotributo) emitida por ARCA/AFIP" },
    cuit: { type: "string", description: "CUIT del contribuyente, formato 30-12345678-9" },
    razon_social: { type: "string" },
    activo: { type: "boolean", description: "false si figura como inactivo, dado de baja, con baja de oficio o con CUIT limitada" },
    condicion_iva: { type: "string", enum: ["Responsable Inscripto", "Monotributo", "Exento", "Otro", ""] },
    fecha_emision: { type: "string", description: "Fecha de emisión/consulta de la constancia, AAAA-MM-DD" },
    vence: { type: "string", description: "Fecha hasta la que vale la constancia si la constancia la indica (validez, vigencia, válida hasta), AAAA-MM-DD; vacío si no figura" },
    observaciones: { type: "string" },
  },
};
async function constancia(b: { imagen?: string; tipo?: string }) {
  const imagen = b.imagen ?? "";
  if (!imagen || imagen.length > 8_000_000) return json({ error: "Falta la imagen o es muy grande" }, 400);
  const tipo = ["image/jpeg", "image/png", "image/webp"].includes(b.tipo ?? "") ? b.tipo! : "image/jpeg";
  const r: any = await crear(cliente(), {
    model: modelo(), max_tokens: 3000,
    output_config: { effort: "low", format: { type: "json_schema", schema: esquemaConstancia } },
    messages: [{ role: "user", content: [
      { type: "image", source: { type: "base64", media_type: tipo, data: imagen } },
      { type: "text", text: "Es (o debería ser) la constancia de inscripción de ARCA (ex AFIP) de un proveedor argentino. " +
        "Leé el CUIT, la razón social, si está activo, la condición frente al IVA (Responsable Inscripto, Monotributo o Exento), la fecha de emisión y, si figura, hasta cuándo vale. " +
        "Fechas en AAAA-MM-DD. Si no es una constancia de ARCA, es_constancia = false. Si algo no se lee, dejalo vacío y avisalo en observaciones." },
    ] }],
  } as any);
  if (r.stop_reason === "refusal") return json({ error: "No se pudo leer la constancia" }, 422);
  return json({ datos: JSON.parse(textoDe(r)) });
}
