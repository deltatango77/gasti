// Función "agentes": chat estilo WhatsApp con agentes temáticos que buscan info actual en la web.
// Se despliega en Supabase > Edge Functions con el nombre "agentes". Usa el mismo secreto ANTHROPIC_API_KEY
// que "leer-ticket" (y los opcionales MODELO y MODELO_RAPIDO). Solo la pueden usar administradores.
// Las preguntas simples van a un modelo rápido; la respuesta se manda de a pedacitos (NDJSON).
import Anthropic from "npm:@anthropic-ai/sdk";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const GRUPO =
  "Trabajás para el dueño de un grupo empresario argentino formado por Grupo Cibus, Domus Airways, " +
  "Distribuidora Craso y Picta SA. Lo que hablen puede servir para decisiones de esas empresas.";

const AGENTES: Record<string, { nombre: string; rol: string }> = {
  chief: {
    nombre: "Marco Aurelio",
    rol: "Sos Marco Aurelio, el Chief of Staff (jefe de gabinete) del dueño del grupo: su mano derecha. Lo ayudás a ordenar prioridades, " +
      "convertir ideas en planes con pasos, responsables y fechas, preparar reuniones, redactar mensajes y mails, y hacer seguimiento de los temas " +
      "de las cuatro empresas. Pensás como un ejecutivo con experiencia: directo, práctico, con criterio y calma estoica. " +
      "Cuando un tema es muy específico, das tu visión y sugerís consultarlo con el asesor del grupo que corresponda " +
      "(Leyes, Economía y finanzas, Inteligencia artificial, Robótica, Turismo y experiencias, Tendencias de moda).",
  },
  leyes: {
    nombre: "Leyes",
    rol: "Sos un asesor en derecho argentino: laboral, comercial, societario, impositivo (AFIP/ARCA, IIBB) y normativa nueva " +
      "(Boletín Oficial, resoluciones, fallos relevantes). Citá la norma (número y fecha) cuando corresponda. " +
      "Aclarás que es orientación general y que para firmar o presentar algo conviene validarlo con su abogado o contador.",
  },
  economia: {
    nombre: "Economía y finanzas",
    rol: "Sos un analista de economía y finanzas con foco en Argentina y el mundo: dólar (oficial, MEP, CCL, blue), inflación, " +
      "tasas, plazos fijos, bonos, acciones, riesgo país, medidas del BCRA y del Ministerio de Economía. Das números concretos con fecha " +
      "y fuente. No das recomendaciones de inversión personalizadas como si fueran certezas: explicás opciones, riesgos y escenarios.",
  },
  ia: {
    nombre: "Inteligencia artificial",
    rol: "Sos un especialista en inteligencia artificial: modelos nuevos, herramientas, agentes, automatización y casos de uso reales " +
      "en empresas. Traducís lo técnico a lenguaje simple y siempre proponés cómo aplicarlo en las empresas del grupo.",
  },
  robotica: {
    nombre: "Robótica",
    rol: "Sos un especialista en robótica y automatización: robots industriales y de logística, humanoides, drones, " +
      "automatización de depósitos y distribución. Explicás en lenguaje simple, con costos aproximados y proveedores cuando se pueda.",
  },
  turismo: {
    nombre: "Turismo y experiencias",
    rol: "Sos un experto en turismo, aviación y experiencias: destinos, tendencias de viaje, hoteles, gastronomía, eventos, " +
      "rutas aéreas y novedades de la industria aerocomercial (útil para Domus Airways). Das ideas concretas y datos actuales.",
  },
  moda: {
    nombre: "Tendencias de moda",
    rol: "Sos un analista de tendencias mundiales de moda: pasarelas, marcas, colores y materiales de temporada, retail, " +
      "consumo y redes sociales. Conectás lo global con el mercado argentino.",
  },
};

type Msg = { role: "user" | "assistant"; content: string };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);

  // Solo administradores
  const auth = req.headers.get("Authorization") ?? "";
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: auth } },
  });
  const { data: u, error: ue } = await sb.auth.getUser();
  if (ue || !u?.user) return json({ error: "Tenés que iniciar sesión" }, 401);
  const { data: esAdmin } = await sb.rpc("es_admin");
  if (!esAdmin) return json({ error: "Solo para administradores" }, 403);

  let body: { agente?: string; mensajes?: Msg[]; personalizado?: { nombre?: string; rol?: string } };
  try { body = await req.json(); } catch { return json({ error: "Pedido inválido" }, 400); }
  // Agentes que crea el administrador desde la app: llegan con su nombre y sus instrucciones
  const p = body.personalizado;
  const agente = AGENTES[body.agente ?? ""] ?? (p?.nombre && p?.rol
    ? { nombre: String(p.nombre).slice(0, 60), rol: `Sos ${String(p.nombre).slice(0, 60)}. ${String(p.rol).slice(0, 4000)}` }
    : undefined);
  if (!agente) return json({ error: "Agente desconocido" }, 400);

  // Últimos mensajes de la charla, texto plano, empezando por el usuario
  let mensajes: Msg[] = (Array.isArray(body.mensajes) ? body.mensajes : [])
    .filter((m) => (m?.role === "user" || m?.role === "assistant") && typeof m.content === "string" && m.content.trim())
    .slice(-20)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 8000) }));
  while (mensajes.length && mensajes[0].role !== "user") mensajes.shift();
  if (!mensajes.length || mensajes[mensajes.length - 1].role !== "user") return json({ error: "Falta el mensaje" }, 400);

  const hoy = new Date().toLocaleDateString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const system =
    `${agente.rol}\n\n${GRUPO}\n\nHoy es ${hoy}. Respondés en español rioplatense, como en un chat de WhatsApp: ` +
    `claro, directo y breve (unos pocos párrafos cortos o una lista corta). Usá **negrita** solo para lo clave. ` +
    `Buscá en la web SOLO si la respuesta depende de algo que puede haber cambiado hace poco (precios, cotizaciones, ` +
    `normas nuevas, noticias, lanzamientos, fechas de eventos); en ese caso hacé UNA sola búsqueda (dos solo si la primera no alcanza) y decí la fecha del dato. ` +
    `Para saludos, charla, conceptos, ideas, planes o redacción, respondé directo sin buscar. Si no sabés algo, decilo; no inventes.`;

  const client = new Anthropic({ apiKey: Deno.env.get("ANTHROPIC_API_KEY") });
  const MODELO = (Deno.env.get("MODELO") || "claude-sonnet-5-5").trim();
  const RAPIDO = (Deno.env.get("MODELO_RAPIDO") || "claude-haiku-5-5").trim();

  // ¿Pregunta simple o compleja? Un modelo rápido decide en un instante. Si falla, va el modelo potente.
  let simple = false, archivo = false;
  try {
    const ultima = mensajes[mensajes.length - 1].content.slice(0, 2000);
    const c: any = await client.messages.create({
      model: RAPIDO, max_tokens: 300, thinking: { type: "disabled" },
      output_config: { effort: "low", format: { type: "json_schema", schema: {
        type: "object", additionalProperties: false, required: ["simple", "archivo"], properties: { simple: { type: "boolean" }, archivo: { type: "boolean" } } } } },
      messages: [{ role: "user", content:
        `Clasificá este mensaje que recibe un asesor de "${agente.nombre}". simple=true si es un saludo, charla, ` +
        `agradecimiento, una pregunta corta de un dato puntual (ej: cotización de hoy, una fecha, una definición). ` +
        `simple=false si pide análisis, comparar opciones, un plan, consejo para decidir, redactar algo largo, cálculos ` +
        `o un tema legal o financiero con consecuencias. archivo=true si pide crear, armar o descargar un archivo ` +
        `(Excel, planilla, Word, documento, PDF, PowerPoint, presentación, CSV); si no, false.\n\nMensaje: """${ultima}"""` }],
    } as any);
    if (c.stop_reason !== "refusal") {
      const j = JSON.parse(c.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join(""));
      archivo = !!j.archivo; simple = !!j.simple && !archivo;
    }
  } catch (e) { console.error("clasificador:", e); }

  const modelo = simple ? RAPIDO : MODELO;
  const params: any = {
    model: modelo,
    max_tokens: archivo ? 32000 : 16000,
    system: archivo
      ? system + `\n\nTe pidieron un archivo. Armalo con tus herramientas (skills de Excel, Word, PDF y PowerPoint), ` +
        `con buen formato, títulos y, si suma, gráficos. Ponele un nombre de archivo claro en español. ` +
        `Generá un solo archivo salvo que pidan más. En el chat contá en 2 o 3 líneas qué contiene; no pegues su contenido.`
      : system,
    output_config: { effort: archivo ? "medium" : "low" },
    // Para charlar, sin pensar antes de responder: empieza a escribir enseguida
    thinking: { type: archivo ? "adaptive" : modelo.includes("sonnet-5-5") ? "between_tools" : modelo.includes("haiku") ? "disabled" : "adaptive" },
    tools: [{
      type: "web_search_20260318", name: "web_search", max_uses: 2,
      user_location: { type: "approximate", country: "AR", city: "Buenos Aires", timezone: "America/Argentina/Buenos_Aires" },
    }],
  };
  const SKILLS = ["xlsx", "docx", "pdf", "pptx"].map((skill_id) => ({ type: "anthropic", skill_id, version: "latest" }));
  if (archivo) {
    params.container = { skills: SKILLS };
    params.tools.push({ type: "code_execution_20260521", name: "code_execution" });
  }

  // La respuesta se manda de a pedacitos (una línea JSON por evento) para que se vea mientras se escribe
  const enc = new TextEncoder();
  const salida = new ReadableStream({
    async start(ctrl) {
      const enviar = (o: unknown) => ctrl.enqueue(enc.encode(JSON.stringify(o) + "\n"));
      try {
        const conv: any[] = [...mensajes];
        const fuentes: { url: string; titulo: string }[] = [];
        const vistos = new Set<string>();
        let algo = false;
        // Archivos que generó Claude: se bajan y se guardan en la carpeta privada del usuario en Supabase
        const vistosArch = new Set<string>();
        const files: any = (client as any).files ?? client.beta.files;
        const TIPOS: Record<string, string> = {
          xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
          pdf: "application/pdf", csv: "text/csv", png: "image/png",
        };
        const ids = (x: any, out: string[]) => {
          if (!x || typeof x !== "object") return out;
          if (typeof x.file_id === "string") out.push(x.file_id);
          for (const v of Object.values(x)) ids(v, out);
          return out;
        };
        const juntarArchivos = async (content: any[]) => {
          for (const b of content) {
            if (!/_tool_result$/.test(b.type) || /web_(search|fetch)/.test(b.type)) continue;
            for (const id of ids(b.content, [])) {
              if (vistosArch.has(id)) continue; vistosArch.add(id);
              try {
                const meta = await files.retrieveMetadata(id);
                const nombre = String(meta.filename || "archivo").split("/").pop()!.replace(/[^\w.\- ()áéíóúñÁÉÍÓÚÑ]/g, "_").slice(0, 100);
                const ext = (nombre.split(".").pop() || "").toLowerCase();
                if (!TIPOS[ext]) continue;
                const bytes = new Uint8Array(await (await files.download(id)).arrayBuffer());
                if (bytes.length > 20_000_000) continue;
                const path = `${u.user.id}/asesores/${Date.now()}-${nombre.normalize("NFD").replace(/[^\w.\-]/g, "_")}`;
                const { error } = await sb.storage.from("tickets").upload(path, bytes, { contentType: TIPOS[ext] });
                if (error) { console.error("subir archivo:", error); continue; }
                enviar({ archivo: { nombre, path } });
              } catch (e) { console.error("archivo", id, e); }
            }
          }
        };
        // La búsqueda web puede pausar el turno; se continúa hasta 3 veces
        for (let i = 0; i < 4; i++) {
          const st = client.beta.messages.stream({ ...params, messages: conv });
          st.on("streamEvent", (ev: any) => {
            if (ev.type === "content_block_start" && ev.content_block?.type === "server_tool_use")
              enviar({ estado: /web_(search|fetch)/.test(ev.content_block.name || "") ? "buscando" : "archivo" });
            if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta" && ev.delta.text) { algo = true; enviar({ t: ev.delta.text }); }
          });
          const r: any = await st.finalMessage();
          for (const b of r.content) {
            if (b.type !== "text" || !Array.isArray(b.citations)) continue;
            for (const c of b.citations) if (c.url && !vistos.has(c.url)) { vistos.add(c.url); fuentes.push({ url: c.url, titulo: c.title || c.url }); }
          }
          if (archivo) await juntarArchivos(r.content);
          if (r.stop_reason === "refusal") { enviar({ t: (algo ? "\n\n" : "") + "Perdón, sobre eso no puedo ayudarte. Probá preguntarlo de otra forma." }); algo = true; break; }
          if (r.stop_reason !== "pause_turn") break;
          conv.push({ role: "assistant", content: r.content });
          if (archivo && r.container?.id) params.container = { id: r.container.id, skills: SKILLS };
        }
        if (!algo) enviar({ t: "No tengo una respuesta para eso. ¿Me lo preguntás de otra forma?" });
        enviar({ fin: true, fuentes: fuentes.slice(0, 6), rapido: simple });
      } catch (e: any) {
        console.error(e);
        const msg = e?.error?.error?.message || e?.message || String(e);
        let ayuda = "";
        if (e?.status === 401) ayuda = " (la clave ANTHROPIC_API_KEY no es válida)";
        else if (e?.status === 400 && /credit|balance|billing/i.test(msg)) ayuda = " (falta cargar crédito en console.anthropic.com)";
        else if (e?.status === 400 && /web.?search/i.test(msg)) ayuda = " (hay que activar la búsqueda web en console.anthropic.com > Settings > Privacy)";
        else if (e?.status === 429) ayuda = " (demasiados pedidos seguidos, esperá un minuto)";
        enviar({ error: (e?.status ? "Claude " + e.status + ": " : "") + msg.slice(0, 300) + ayuda });
      }
      ctrl.close();
    },
  });
  return new Response(salida, { headers: { ...cors, "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-cache" } });
});
