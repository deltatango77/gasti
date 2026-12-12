// Función "leer-ticket": recibe la foto de un ticket y devuelve sus datos leídos por Claude.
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

const CATEGORIAS = ["Comida", "Transporte", "Alojamiento", "Combustible", "Peajes y estacionamiento", "Insumos", "Otros"];

const esquema = {
  type: "object",
  additionalProperties: false,
  required: ["es_comprobante", "fecha", "comercio", "cuit", "tipo_comprobante", "nro_comprobante", "iva", "categoria", "monto", "moneda", "empresa", "nota", "legible", "observaciones"],
  properties: {
    es_comprobante: { type: "boolean", description: "true si la imagen es un ticket, factura o comprobante de pago" },
    fecha: { type: "string", description: "Fecha del comprobante en formato AAAA-MM-DD, o vacío si no se lee" },
    comercio: { type: "string", description: "Nombre del comercio o razón social" },
    cuit: { type: "string", description: "CUIT del emisor si aparece, o vacío" },
    tipo_comprobante: { type: "string", description: "Uno de: Factura A, Factura B, Factura C, Ticket, Ticket factura A, Ticket factura B, Recibo, o vacío" },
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

  let body: { imagen?: string; tipo?: string; texto?: string; empresas?: string[] };
  try { body = await req.json(); } catch { return json({ error: "Pedido inválido" }, 400); }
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
          `El IVA solo se informa si está discriminado en el comprobante. ${listaEmp}` +
          `Si la factura está a nombre de una de esas empresas, ponela en empresa; si no, vacío. Nota vacía. ` +
          `Categorías: ${CATEGORIAS.join(", ")}. Si no estás seguro de un dato, dejalo vacío y avisalo en observaciones.` },
      ];
  try {
    const r = await client.messages.create({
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
