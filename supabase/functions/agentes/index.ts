// Función "agentes": los asesores privados del dueño (página asesores.html).
// Se despliega en Supabase > Edge Functions con el nombre "agentes". Usa el secreto ANTHROPIC_API_KEY
// (y los opcionales MODELO y MODELO_RAPIDO). Solo la puede usar el mail cargado en asesores_acceso (supabase/asesores.sql).
// Guarda la charla en la base, lee fotos/PDF/Excel adjuntos, busca en la web, arma archivos y responde en vivo (NDJSON).
import Anthropic, { toFile } from "npm:@anthropic-ai/sdk";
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

type Adj = { path: string; nombre: string; tipo: string };
type Fila = { id: number; rol: "user" | "assistant"; contenido: string; adjuntos: Adj[] };

const TIPOS: Record<string, string> = {
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  pdf: "application/pdf", csv: "text/csv", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", txt: "text/plain",
};
const IMAGENES = ["image/jpeg", "image/png", "image/webp", "image/gif"];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);

  // Solo el dueño
  const auth = req.headers.get("Authorization") ?? "";
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: auth } },
  });
  const { data: u, error: ue } = await sb.auth.getUser();
  if (ue || !u?.user) return json({ error: "Tenés que iniciar sesión" }, 401);
  const { data: dueno, error: de } = await sb.rpc("es_dueno");
  if (de) return json({ error: "Falta instalar asesores.sql en Supabase" }, 500);
  if (!dueno) return json({ error: "Los asesores son privados" }, 403);
  const uid = u.user.id;

  let body: { agente?: string; texto?: string; adjuntos?: Adj[]; voz?: boolean };
  try { body = await req.json(); } catch { return json({ error: "Pedido inválido" }, 400); }
  const id = String(body.agente ?? "");
  let agente = AGENTES[id];
  if (!agente) {
    const { data: p } = await sb.from("asesores_propios").select("nombre,descripcion,instrucciones").eq("id", id).maybeSingle();
    if (p) agente = { nombre: p.nombre, rol: `Sos ${p.nombre}. Tu especialidad: ${p.descripcion}. ${p.instrucciones || ""}` };
  }
  if (!agente) return json({ error: "Asesor desconocido" }, 400);

  const texto = String(body.texto ?? "").slice(0, 20000).trim();
  const adjuntos: Adj[] = (Array.isArray(body.adjuntos) ? body.adjuntos : []).slice(0, 8)
    .filter((a) => a && typeof a.path === "string" && a.path.startsWith(uid + "/") && !a.path.includes(".."))
    .map((a) => ({ path: a.path, nombre: String(a.nombre || "archivo").slice(0, 120), tipo: String(a.tipo || "") }));
  if (!texto && !adjuntos.length) return json({ error: "Falta el mensaje" }, 400);

  // Se guarda el mensaje y se arma la charla desde la base (los últimos 30)
  const { data: nuevo, error: ie } = await sb.from("asesores_mensajes")
    .insert({ agente: id, rol: "user", contenido: texto, adjuntos }).select("id").single();
  if (ie) return json({ error: "No se pudo guardar el mensaje: " + ie.message }, 500);
  const { data: filas } = await sb.from("asesores_mensajes").select("id,rol,contenido,adjuntos")
    .eq("agente", id).order("id", { ascending: false }).limit(30);
  const hist = ((filas || []) as Fila[]).reverse();

  const client = new Anthropic({ apiKey: Deno.env.get("ANTHROPIC_API_KEY") });
  const files: any = (client as any).files ?? client.beta.files;

  // Adjuntos del último mensaje: fotos y PDF se leen directo; Excel, Word y otros van a la "compu" de Claude
  const bloques: any[] = [];
  let paraCompu = false;
  for (const a of adjuntos) {
    try {
      const { data: blob, error } = await sb.storage.from("asesores").download(a.path);
      if (error || !blob) continue;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const ext = (a.nombre.split(".").pop() || "").toLowerCase();
      const tipo = a.tipo || TIPOS[ext] || "application/octet-stream";
      if (IMAGENES.includes(tipo) && bytes.length <= 5_000_000) {
        bloques.push({ type: "image", source: { type: "base64", media_type: tipo, data: b64(bytes) } });
      } else if (tipo === "application/pdf" && bytes.length <= 25_000_000) {
        bloques.push({ type: "document", title: a.nombre, source: { type: "base64", media_type: "application/pdf", data: b64(bytes) } });
      } else if (bytes.length <= 30_000_000) {
        const f = await files.upload({ file: await toFile(bytes, a.nombre, { type: tipo }) });
        bloques.push({ type: "container_upload", file_id: f.id });
        paraCompu = true;
      }
    } catch (e) { console.error("adjunto", a.path, e); }
  }

  // Charla para Claude: texto de los mensajes anteriores (con aviso de lo que se adjuntó) y el último completo
  const conv: any[] = [];
  for (const f of hist) {
    const ultimo = f.id === nuevo.id;
    const nota = !ultimo && f.adjuntos?.length ? `\n[Adjuntó: ${f.adjuntos.map((x) => x.nombre).join(", ")}]` : "";
    const content: any[] = ultimo ? [...bloques] : [];
    const t = (f.contenido || "") + nota || (ultimo && adjuntos.length ? "Mirá lo que te mando." : "");
    if (t.trim()) content.push({ type: "text", text: t });
    if (!content.length) continue;
    const prev = conv[conv.length - 1];
    if (prev && prev.role === f.rol) prev.content.push(...content);
    else conv.push({ role: f.rol, content });
  }
  while (conv.length && conv[0].role !== "user") conv.shift();

  const hoy = new Date().toLocaleDateString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const system =
    `${agente.rol}\n\n${GRUPO}\n\nHoy es ${hoy}. Conversás con el dueño del grupo en su chat privado. ` +
    `Hablale como un colega experto de confianza: natural, cálido y directo, en español rioplatense. ` +
    `Ajustá el largo a lo que pide: breve para charla o datos puntuales, completo cuando pide análisis, planes o comparaciones. ` +
    `Usá formato (listas, **negrita**, tablas en markdown) solo cuando ayude a leer. Recordá lo que se habló antes en la charla. ` +
    `Si te manda fotos, PDF o planillas, leelos con atención y respondé sobre su contenido concreto. ` +
    `Buscá en la web solo si la respuesta depende de algo que puede haber cambiado hace poco (precios, cotizaciones, normas, noticias, lanzamientos); ` +
    `hacé una búsqueda (dos si no alcanza) y decí la fecha del dato. Si no sabés algo, decilo; no inventes.` +
    (body.voz
      ? `\n\nAHORA ESTÁN EN UNA LLAMADA DE VOZ: tu respuesta se va a leer en voz alta. Contestá como en una charla por teléfono: ` +
        `frases cortas y naturales, en general 2 a 5 oraciones; nada de markdown, tablas, listas, emojis ni links. ` +
        `Decí los números como se dicen ("unos tres millones de pesos"). Si el tema da para más, ofrecé seguir o mandárselo por escrito al chat.`
      : "");

  const MODELO = (Deno.env.get("MODELO") || "claude-sonnet-5-5").trim();
  const RAPIDO = (Deno.env.get("MODELO_RAPIDO") || "claude-haiku-5-5").trim();

  // ¿Simple, compleja o pide un archivo? Un modelo rápido decide en un instante.
  let simple = false, archivo = false;
  if (!bloques.length) {
    try {
      const c: any = await client.messages.create({
        model: RAPIDO, max_tokens: 300, thinking: { type: "disabled" },
        output_config: { effort: "low", format: { type: "json_schema", schema: {
          type: "object", additionalProperties: false, required: ["simple", "archivo"],
          properties: { simple: { type: "boolean" }, archivo: { type: "boolean" } } } } },
        messages: [{ role: "user", content:
          `Clasificá este mensaje que recibe un asesor de "${agente.nombre}". simple=true si es un saludo, charla, ` +
          `agradecimiento o una pregunta corta de un dato puntual. simple=false si pide análisis, comparar opciones, un plan, ` +
          `consejo para decidir, redactar algo largo, cálculos o un tema legal o financiero con consecuencias. archivo=true si pide ` +
          `crear, armar o descargar un archivo (Excel, planilla, Word, documento, PDF, PowerPoint, presentación, CSV).\n\nMensaje: """${texto.slice(0, 2000)}"""` }],
      } as any);
      if (c.stop_reason !== "refusal") {
        const j = JSON.parse(c.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join(""));
        archivo = !!j.archivo; simple = !!j.simple && !archivo;
      }
    } catch (e) { console.error("clasificador:", e); }
  }
  const compu = archivo || paraCompu;
  const modelo = simple ? RAPIDO : MODELO;
  const params: any = {
    model: modelo,
    max_tokens: compu ? 32000 : 16000,
    system: compu
      ? system + `\n\nTenés una computadora con Python y las skills de Excel, Word, PDF y PowerPoint. Usala para leer los archivos ` +
        `que te mandó y, si te pide un archivo, armalo con buen formato, títulos y gráficos si suman, con un nombre claro en español. ` +
        `En el chat contá en pocas líneas qué encontraste o qué contiene el archivo; no pegues todo su contenido.`
      : system,
    output_config: { effort: compu ? "medium" : "low" },
    thinking: { type: compu || bloques.length ? "adaptive" : modelo.includes("sonnet-5-5") ? "between_tools" : modelo.includes("haiku") ? "disabled" : "adaptive" },
    tools: [{
      type: "web_search_20260318", name: "web_search", max_uses: 2,
      user_location: { type: "approximate", country: "AR", city: "Buenos Aires", timezone: "America/Argentina/Buenos_Aires" },
    }],
  };
  if (params.thinking.type === "adaptive" && modelo.includes("haiku")) params.thinking = { type: "disabled" };
  const SKILLS = ["xlsx", "docx", "pdf", "pptx"].map((skill_id) => ({ type: "anthropic", skill_id, version: "latest" }));
  if (compu) {
    params.container = { skills: SKILLS };
    params.tools.push({ type: "code_execution_20260521", name: "code_execution" });
  }

  const enc = new TextEncoder();
  const salida = new ReadableStream({
    async start(ctrl) {
      let abierto = true;
      const enviar = (o: unknown) => { if (abierto) try { ctrl.enqueue(enc.encode(JSON.stringify(o) + "\n")); } catch { abierto = false; } };
      let respuesta = "";
      const fuentes: { url: string; titulo: string }[] = [];
      const archivos: { nombre: string; path: string }[] = [];
      const vistos = new Set<string>(), vistosArch = new Set<string>();
      const ids = (x: any, out: string[]) => {
        if (!x || typeof x !== "object") return out;
        if (typeof x.file_id === "string") out.push(x.file_id);
        for (const v of Object.values(x)) ids(v, out);
        return out;
      };
      // Archivos que generó Claude: se guardan en la carpeta privada del dueño
      const juntarArchivos = async (content: any[]) => {
        for (const b of content) {
          if (!/_tool_result$/.test(b.type) || /web_(search|fetch)/.test(b.type)) continue;
          for (const fid of ids(b.content, [])) {
            if (vistosArch.has(fid)) continue; vistosArch.add(fid);
            try {
              const meta = await files.retrieveMetadata(fid);
              const nombre = String(meta.filename || "archivo").split("/").pop()!.slice(0, 100);
              const ext = (nombre.split(".").pop() || "").toLowerCase();
              if (!TIPOS[ext] || ["jpg", "jpeg", "txt"].includes(ext) && !archivo) continue;
              const bytes = new Uint8Array(await (await files.download(fid)).arrayBuffer());
              if (bytes.length > 25_000_000) continue;
              const path = `${uid}/generados/${Date.now()}-${nombre.normalize("NFD").replace(/[^\w.\-]/g, "_")}`;
              const { error } = await sb.storage.from("asesores").upload(path, bytes, { contentType: TIPOS[ext] });
              if (error) { console.error("subir archivo:", error); continue; }
              archivos.push({ nombre, path });
              enviar({ archivo: { nombre, path } });
            } catch (e) { console.error("archivo", fid, e); }
          }
        }
      };
      try {
        for (let i = 0; i < 5; i++) {
          const st = client.beta.messages.stream({ ...params, messages: conv });
          st.on("streamEvent", (ev: any) => {
            if (ev.type === "content_block_start" && ev.content_block?.type === "server_tool_use")
              enviar({ estado: /web_(search|fetch)/.test(ev.content_block.name || "") ? "buscando" : "archivo" });
            if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta" && ev.delta.text) { respuesta += ev.delta.text; enviar({ t: ev.delta.text }); }
          });
          const r: any = await st.finalMessage();
          for (const b of r.content) {
            if (b.type !== "text" || !Array.isArray(b.citations)) continue;
            for (const c of b.citations) if (c.url && !vistos.has(c.url)) { vistos.add(c.url); fuentes.push({ url: c.url, titulo: c.title || c.url }); }
          }
          if (compu) await juntarArchivos(r.content);
          if (r.stop_reason === "refusal") { const t = (respuesta ? "\n\n" : "") + "Perdón, sobre eso no puedo ayudarte. Probá preguntarlo de otra forma."; respuesta += t; enviar({ t }); break; }
          if (r.stop_reason !== "pause_turn") break;
          conv.push({ role: "assistant", content: r.content });
          if (compu && r.container?.id) params.container = { id: r.container.id, skills: SKILLS };
        }
        if (!respuesta.trim() && !archivos.length) { respuesta = "No tengo una respuesta para eso. ¿Me lo preguntás de otra forma?"; enviar({ t: respuesta }); }
        const { data: guardado } = await sb.from("asesores_mensajes")
          .insert({ agente: id, rol: "assistant", contenido: respuesta, archivos, fuentes: fuentes.slice(0, 6) }).select("id,creado").single();
        enviar({ fin: true, fuentes: fuentes.slice(0, 6), id: guardado?.id, idUsuario: nuevo.id, rapido: simple });
      } catch (e: any) {
        console.error(e);
        // Si no llegó a responder nada, se borra la pregunta para que se pueda mandar de nuevo
        if (!respuesta) await sb.from("asesores_mensajes").delete().eq("id", nuevo.id);
        else await sb.from("asesores_mensajes").insert({ agente: id, rol: "assistant", contenido: respuesta + "\n\n(la respuesta se cortó)", archivos, fuentes });
        const msg = e?.error?.error?.message || e?.message || String(e);
        let ayuda = "";
        if (e?.status === 401) ayuda = " (la clave ANTHROPIC_API_KEY no es válida)";
        else if (e?.status === 400 && /credit|balance|billing/i.test(msg)) ayuda = " (falta cargar crédito en console.anthropic.com)";
        else if (e?.status === 429) ayuda = " (demasiados pedidos seguidos, esperá un minuto)";
        enviar({ error: (e?.status ? "Claude " + e.status + ": " : "") + msg.slice(0, 300) + ayuda, borrado: !respuesta });
      }
      try { ctrl.close(); } catch { /* ya cerrado */ }
    },
  });
  return new Response(salida, { headers: { ...cors, "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-cache" } });
});

function b64(bytes: Uint8Array) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
