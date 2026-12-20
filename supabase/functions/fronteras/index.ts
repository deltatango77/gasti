// Función "fronteras": la misma pregunta a las 4 IA de frontera (Claude, ChatGPT, Gemini y Grok) y el cruce de sus respuestas.
// Página: web/fronteras.html. Solo el dueño (es_dueno(), supabase/asesores.sql). La charla se guarda en asesores_mensajes
// con agente "ia-claude", "ia-chatgpt", "ia-gemini", "ia-grok" y "ia-cruce".
// Secretos en Supabase: ANTHROPIC_API_KEY (ya está), OPENAI_API_KEY, GEMINI_API_KEY, XAI_API_KEY.
// Opcionales para cambiar de modelo sin tocar el código: MODELO_CLAUDE, MODELO_OPENAI, MODELO_GEMINI, MODELO_GROK.
import Anthropic from "npm:@anthropic-ai/sdk";
import { createClient } from "npm:@supabase/supabase-js@2";
import * as XLSX from "npm:xlsx@0.18.5";
import mammoth from "npm:mammoth@1.8.0";
import { extractText, getDocumentProxy } from "npm:unpdf@0.12.1";
import { Buffer } from "node:buffer";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

const IAS = ["claude", "chatgpt", "gemini", "grok"] as const;
type IA = typeof IAS[number];
const NOMBRE: Record<IA, string> = { claude: "Claude", chatgpt: "ChatGPT", gemini: "Gemini", grok: "Grok" };
const SECRETO: Record<IA, string> = { claude: "ANTHROPIC_API_KEY", chatgpt: "OPENAI_API_KEY", gemini: "GEMINI_API_KEY", grok: "XAI_API_KEY" };
// Se prueba el primero; si el proveedor dice que ese modelo no existe, se pasa al siguiente.
const MODELOS: Record<IA, string[]> = {
  claude: ["claude-opus-5-5"],
  chatgpt: ["gpt-6.3-astra", "gpt-6.2-sol", "gpt-5.2", "gpt-5"],
  gemini: ["gemini-3.1-pro-preview", "gemini-3.8-flash", "gemini-flash-latest"],
  grok: ["grok-4.7", "grok-4"],
};
// Modo rápido (por defecto): modelos y esfuerzo más livianos. "A fondo" usa los de arriba con más razonamiento.
const RAPIDOS: Record<IA, string[]> = {
  claude: ["claude-sonnet-5-5", "claude-opus-5-5"],
  chatgpt: MODELOS.chatgpt,
  gemini: ["gemini-3.8-flash", "gemini-flash-latest"],
  grok: MODELOS.grok,
};
const ENV_MODELO: Record<IA, string> = { claude: "MODELO_CLAUDE", chatgpt: "MODELO_OPENAI", gemini: "MODELO_GEMINI", grok: "MODELO_GROK" };

const ROLES: Record<string, string> = {
  chief: "Respondé como un Chief of Staff: ordená prioridades, proponé próximos pasos concretos y quién hace qué.",
  leyes: "Respondé como abogado argentino (comercial, laboral, societario, tributario, aeronáutico); citá la norma cuando puedas y avisá si hace falta un abogado matriculado.",
  economia: "Respondé como economista y asesor financiero en Argentina: dólar, inflación, tasas, inversiones, impuestos y flujo de caja.",
  ia: "Respondé como especialista en inteligencia artificial aplicada a empresas.",
  robotica: "Respondé como especialista en robótica, drones y automatización industrial y logística.",
  turismo: "Respondé como experto en turismo, aviación, hotelería y experiencias.",
  moda: "Respondé como analista de tendencias de moda, marcas y consumo.",
};

// Contexto fijo sobre el dueño: lo edita él en la página (botón "👤 Mi contexto"); se guarda como agente "ia-contexto".
// Ojo: se manda a las 4 IA (Anthropic, OpenAI, Google, xAI); no poner datos sensibles.
const CONTEXTO_INICIAL = "Soy Damiano, dueño de un grupo argentino de 5 empresas: Grupo Cibus (alimentos), Domus Airways (aerolínea), Distribuidora Craso (distribución), Picta (comercializadora) y Viatana Travel (operadora turística). Uso Gasti, mi sistema propio de gestión (gastos, compras, proveedores, ventas, IVA, stock, tesorería, contabilidad). Equipo: Ariel (admin), una contadora para todas las empresas, Maxi (CTO). En Domus estoy armando un modelo OCOP (Open Cost Open Profit) con Avion Express: Domus toma un avión en temporada baja europea, paga personal, comercial y 50% de fijos; Avion Express el otro 50% y variables. No soy técnico: quiero respuestas prácticas, directas, en español rioplatense, con próximos pasos concretos.";

class SinModelo extends Error {}
// Archivo adjunto ya leído: foto o PDF van como archivo (b64); planillas, Word y textos como texto
type Arch = { nombre: string; tipo: string; b64?: string; bytes?: Uint8Array; texto?: string; clase: "img" | "pdf" | "texto" };
type Msg = { rol: "user" | "assistant"; contenido: string; arch?: Arch[] };
type Adj = { path: string; nombre: string; tipo: string };
const IMAGENES = ["image/jpeg", "image/png", "image/webp", "image/gif"];

async function leerAdjuntos(sb: any, adj: Adj[]): Promise<Arch[]> {
  const out: Arch[] = [];
  for (const a of adj) {
    try {
      const { data: blob, error } = await sb.storage.from("asesores").download(a.path);
      if (error || !blob) continue;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const ext = (a.nombre.split(".").pop() || "").toLowerCase();
      const tipo = a.tipo || ({ jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", pdf: "application/pdf" } as Record<string, string>)[ext] || "";
      const corto = (t: string) => t.length > 60000 ? t.slice(0, 60000) + "\n[… sigue, recortado]" : t;
      if (IMAGENES.includes(tipo) && bytes.length <= 5_000_000) out.push({ nombre: a.nombre, tipo, b64: b64(bytes), clase: "img" });
      else if (tipo === "application/pdf" || ext === "pdf") { if (bytes.length <= 20_000_000) out.push({ nombre: a.nombre, tipo: "application/pdf", b64: b64(bytes), bytes, clase: "pdf" }); }
      else if (["xlsx", "xls", "xlsm", "ods"].includes(ext)) {
        const wb = XLSX.read(bytes, { type: "array" });
        const t = wb.SheetNames.map((n: string) => `--- Hoja "${n}" ---\n` + XLSX.utils.sheet_to_csv(wb.Sheets[n])).join("\n\n");
        out.push({ nombre: a.nombre, tipo, texto: corto(t), clase: "texto" });
      } else if (ext === "docx") {
        const r = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
        out.push({ nombre: a.nombre, tipo, texto: corto(r.value || ""), clase: "texto" });
      } else if (["csv", "txt", "md", "json", "tsv"].includes(ext) || tipo.startsWith("text/")) {
        out.push({ nombre: a.nombre, tipo, texto: corto(new TextDecoder().decode(bytes)), clase: "texto" });
      }
    } catch (e) { console.error("adjunto", a.path, e); }
  }
  return out;
}
// El texto de cada archivo (planillas, Word, textos) se suma al mensaje
const conTextos = (x: Msg) => x.contenido + (x.arch || []).filter((a) => a.clase === "texto").map((a) => `\n\n[Archivo adjunto: ${a.nombre}]\n${a.texto}`).join("");
async function textoPdf(a: Arch) {
  try { const { text } = await extractText(await getDocumentProxy(new Uint8Array(a.bytes!)), { mergePages: true }); return String(text).slice(0, 60000); }
  catch { return "(no se pudo leer el texto de este PDF)"; }
}
function b64(bytes: Uint8Array) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);

  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
  const { data: u, error: ue } = await sb.auth.getUser();
  if (ue || !u?.user) return json({ error: "Tenés que iniciar sesión" }, 401);
  const { data: dueno, error: de } = await sb.rpc("es_dueno");
  if (de) return json({ error: "Falta instalar asesores.sql en Supabase" }, 500);
  if (!dueno) return json({ error: "Esta página es privada" }, 403);

  let body: { velocidad?: string; ia?: string; texto?: string; rol?: string; modo?: string; respuestas?: Record<string, string>; participantes?: string[]; transcript?: { quien: string; texto: string }[]; ronda?: number; rondas?: number; adjuntos?: Adj[] };
  try { body = await req.json(); } catch { return json({ error: "Pedido inválido" }, 400); }

  // Qué claves están cargadas (para que la página muestre cuáles faltan)
  if (body.modo === "estado") return json({ claves: Object.fromEntries(IAS.map((i) => [i, !!Deno.env.get(SECRETO[i])])) });

  const { data: ctxFila } = await sb.from("asesores_mensajes").select("contenido").eq("agente", "ia-contexto").order("id", { ascending: false }).limit(1).maybeSingle();
  const contexto = ((ctxFila?.contenido ?? CONTEXTO_INICIAL) as string).trim();
  if (body.modo === "contexto") return json({ contexto, inicial: CONTEXTO_INICIAL });
  const sobreMi = contexto ? `\n\nQuién te pregunta (contexto que escribió él mismo):\n${contexto.slice(0, 6000)}` : "";
  const hoy = new Date().toLocaleDateString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const uid = u.user.id;
  const adjuntos: Adj[] = (Array.isArray(body.adjuntos) ? body.adjuntos : []).slice(0, 8)
    .filter((a) => a && typeof a.path === "string" && a.path.startsWith(uid + "/") && !a.path.includes(".."))
    .map((a) => ({ path: a.path, nombre: String(a.nombre || "archivo").slice(0, 120), tipo: String(a.tipo || "") }));
  const texto = String(body.texto ?? "").slice(0, 20000).trim() || (adjuntos.length ? "Mirá lo que te mando y decime qué ves." : "");
  if (!texto) return json({ error: "Falta la pregunta" }, 400);

  let ia: IA, agente: string, system: string, conv: Msg[];
  const parts = (Array.isArray(body.participantes) ? body.participantes : []).filter((x) => IAS.includes(x as IA)) as IA[];
  const charla = (Array.isArray(body.transcript) ? body.transcript : []).slice(-40)
    .map((x) => `**${NOMBRE[x.quien as IA] || "?"}:** ${String(x.texto || "").slice(0, 6000)}`).join("\n\n");
  if (body.modo === "debate") {
    // Un turno del debate: la IA ve el tema y lo que dijeron las otras, y responde
    if (!IAS.includes(body.ia as IA)) return json({ error: "IA desconocida" }, 400);
    ia = body.ia as IA; agente = "";
    const otras = parts.filter((x) => x !== ia).map((x) => NOMBRE[x]).join(", ");
    system = `Hoy es ${hoy}. Sos ${NOMBRE[ia]} y estás en una mesa de debate con ${otras || "otras IA"}, moderada por el dueño de un grupo de empresas argentino. ` +
      `Hablá en español rioplatense, como en una reunión: directo, con argumentos y ejemplos concretos. Respondé a lo que dijeron los demás ` +
      `(nombralos: coincidí, refutá o sumá algo nuevo); no repitas lo ya dicho. Máximo 180 palabras, sin títulos.` + sobreMi;
    const r = Number(body.ronda) || 1, n = Number(body.rondas) || 2;
    conv = [{ rol: "user", contenido: `Tema del debate: """${texto}"""\n\n${charla ? "Lo que se dijo hasta ahora:\n\n" + charla + "\n\n" : ""}` +
      `Tu turno (ronda ${r} de ${n})${r === n ? ", es la última: cerrá con tu postura final" : ""}.` }];
  } else if (body.modo === "debate_fin") {
    ia = "claude"; agente = "ia-debate";
    if (!charla) return json({ error: "Falta el debate" }, 400);
    system = `Hoy es ${hoy}. Sos el moderador imparcial de un debate entre IA. Escribí en español rioplatense, claro, en markdown, con: ` +
      `**Acuerdos**, **Desacuerdos** (quién sostiene qué), **Mejores ideas**, **Recomendación** y **Próximos pasos** (concretos, con responsables si se puede). ` +
      `No favorezcas a ninguna IA por su nombre, incluida Claude.` + sobreMi;
    conv = [{ rol: "user", contenido: `Tema: """${texto}"""\n\nDebate:\n\n${charla}` }];
    await sb.from("asesores_mensajes").insert({ agente, rol: "user", contenido: `${texto}\n\n---\n\n${charla}` });
  } else if (body.modo === "cruzar") {
    // Claude compara las respuestas de las 4 IA a la misma pregunta
    ia = "claude"; agente = "ia-cruce";
    const r = body.respuestas || {};
    const partes = IAS.filter((i) => (r[i] || "").trim()).map((i) => `### Respuesta de ${NOMBRE[i]}\n${String(r[i]).slice(0, 15000)}`);
    if (partes.length < 2) return json({ error: "Hacen falta al menos 2 respuestas para cruzar" }, 400);
    system = `Hoy es ${hoy}. Sos un analista imparcial. El dueño de un grupo de empresas argentino le hizo la misma pregunta a varias IA ` +
      `y querés ayudarlo a decidir. Escribí en español rioplatense, claro y sin relleno, con estas secciones en markdown: ` +
      `**En qué coinciden**, **En qué difieren** (quién dice qué), **Lo que aportó solo una**, **Ojo con** (datos dudosos, contradicciones o cosas a verificar) ` +
      `y **Conclusión** (la mejor respuesta combinada, en pocas líneas, con el próximo paso). No favorezcas a ninguna IA por su nombre, incluida Claude.` + sobreMi;
    conv = [{ rol: "user", contenido: `Pregunta: """${texto}"""\n\n${partes.join("\n\n")}` }];
    await sb.from("asesores_mensajes").insert({ agente, rol: "user", contenido: texto });
  } else {
    if (!IAS.includes(body.ia as IA)) return json({ error: "IA desconocida" }, 400);
    ia = body.ia as IA; agente = "ia-" + ia;
    const rol = ROLES[String(body.rol || "")] || "";
    system = `Hoy es ${hoy}. Conversás con el dueño de un grupo de empresas argentino (aviación, turismo, distribución, alimentos). ` +
      `Respondé en español rioplatense, directo y útil, con el largo que pida la pregunta; usá markdown solo si ayuda a leer. ` +
      `Si te manda fotos o documentos, leelos con atención y respondé sobre su contenido concreto. ` +
      `Si un dato puede haber cambiado hace poco, aclaralo. Si no sabés algo, decilo. ${rol}` + sobreMi;
    const { data: nuevo, error: ie } = await sb.from("asesores_mensajes").insert({ agente, rol: "user", contenido: texto, adjuntos }).select("id").single();
    if (ie) return json({ error: "No se pudo guardar: " + ie.message }, 500);
    const { data: filas } = await sb.from("asesores_mensajes").select("id,rol,contenido,adjuntos").eq("agente", agente).order("id", { ascending: false }).limit(20);
    conv = [];
    for (const f0 of (filas || []).reverse() as any[]) {
      const viejos = f0.id !== nuevo?.id && f0.adjuntos?.length ? `\n[Adjuntó: ${f0.adjuntos.map((x: Adj) => x.nombre).join(", ")}]` : "";
      const f: Msg = { rol: f0.rol, contenido: (f0.contenido || "") + viejos };
      if (!f.contenido?.trim()) continue;
      const prev = conv[conv.length - 1];
      if (prev && prev.rol === f.rol) prev.contenido += "\n\n" + f.contenido; else conv.push({ rol: f.rol, contenido: f.contenido });
    }
    while (conv.length && conv[0].rol !== "user") conv.shift();
    // Archivos que mandó antes en esta charla: se vuelven a mandar (los 4 más recientes) para que la IA los siga viendo
    const vistos = new Set(adjuntos.map((a) => a.path));
    const antes: Adj[] = [];
    for (const f0 of (filas || []) as any[]) {
      if (f0.rol !== "user" || f0.id === nuevo?.id) continue;
      for (const a of (f0.adjuntos || []) as Adj[]) if (a?.path && !vistos.has(a.path) && antes.length < 4) { vistos.add(a.path); antes.push(a); }
    }
    const todos = [...adjuntos, ...antes];
    if (todos.length && conv.length) {
      const arch = await leerAdjuntos(sb, todos);
      conv[conv.length - 1].arch = arch;
      if (antes.length) conv[conv.length - 1].contenido += `\n[Te vuelvo a pasar archivos que te mandé antes en esta charla: ${antes.map((a) => a.nombre).join(", ")}]`;
      const no = todos.length - arch.length;
      if (no > 0) conv[conv.length - 1].contenido += `\n[${no} archivo(s) no se pudieron leer]`;
    }
  }

  const clave = Deno.env.get(SECRETO[ia]);
  const enc = new TextEncoder();
  const salida = new ReadableStream({
    async start(ctrl) {
      let abierto = true;
      const enviar = (o: unknown) => { if (abierto) try { ctrl.enqueue(enc.encode(JSON.stringify(o) + "\n")); } catch { abierto = false; } };
      let respuesta = "", modelo = "";
      try {
        if (!clave) throw new Error(`Falta la clave de ${NOMBRE[ia]}: cargala en Supabase > Edge Functions > Secrets con el nombre ${SECRETO[ia]}`);
        const fijo = (Deno.env.get(ENV_MODELO[ia]) || "").trim();
        const rapido = body.velocidad !== "fondo";
        const lista = fijo ? [fijo] : (rapido && body.modo !== "cruzar" && body.modo !== "debate_fin" ? RAPIDOS : MODELOS)[ia];
        const t = (s: string) => { respuesta += s; enviar({ t: s }); };
        for (let i = 0; i < lista.length; i++) {
          modelo = lista[i];
          try { await LLAMAR[ia](clave, modelo, system, conv, t, rapido); break; }
          catch (e: any) {
            if (e instanceof SinModelo && !respuesta && i < lista.length - 1) continue;
            if (e instanceof SinModelo && /429|quota|RESOURCE_EXHAUSTED/i.test(e.message)) throw new Error(e.message.slice(0, 250) + " (sin cuota: activá la facturación o cargá crédito en esa cuenta)");
            throw e;
          }
        }
        if (!respuesta.trim()) t("(no devolvió texto)");
        const { data: g } = agente ? await sb.from("asesores_mensajes").insert({ agente, rol: "assistant", contenido: respuesta, fuentes: [{ titulo: modelo, url: "" }] }).select("id").single() : { data: null };
        enviar({ fin: true, id: g?.id, modelo });
      } catch (e: any) {
        console.error(ia, e);
        if (respuesta && agente) await sb.from("asesores_mensajes").insert({ agente, rol: "assistant", contenido: respuesta + "\n\n(la respuesta se cortó)" });
        enviar({ error: String(e?.message || e).slice(0, 400), modelo });
      }
      try { ctrl.close(); } catch { /* ya cerrado */ }
    },
  });
  return new Response(salida, { headers: { ...cors, "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-cache" } });
});

// Lee un stream SSE ("data: ...") y llama a cada(json) por evento
async function sse(r: Response, cada: (d: any) => void) {
  const lector = r.body!.getReader(), dec = new TextDecoder(); let buf = "";
  for (;;) {
    const { value, done } = await lector.read(); if (done) break;
    buf += dec.decode(value, { stream: true });
    let n; while ((n = buf.indexOf("\n")) >= 0) {
      const l = buf.slice(0, n).trim(); buf = buf.slice(n + 1);
      if (!l.startsWith("data:")) continue;
      const d = l.slice(5).trim(); if (!d || d === "[DONE]") continue;
      try { cada(JSON.parse(d)); } catch (e) { if (!(e instanceof SyntaxError)) throw e; }
    }
  }
}
async function fallo(r: Response, quien: string) {
  const txt = await r.text().catch(() => "");
  let msg = txt; try { const j = JSON.parse(txt); msg = j?.error?.message || j?.error || j?.message || txt; } catch { /* texto */ }
  msg = String(typeof msg === "string" ? msg : JSON.stringify(msg)).slice(0, 300);
  if (r.status === 404 || /model.*(not.*found|does not exist|invalid|not supported|unknown)|no such model|not_found/i.test(msg)) throw new SinModelo(`${quien}: ${msg}`);
  // Sin cuota para ese modelo (por ejemplo Gemini Pro en cuenta gratis): se prueba el siguiente, más liviano
  if (r.status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(msg)) throw new SinModelo(`${quien} ${r.status}: ${msg}`);
  const ayuda = r.status === 401 || r.status === 403 ? " (revisá la clave)" : r.status === 429 ? " (sin crédito o demasiados pedidos: revisá el saldo de la cuenta)" : /credit|billing|quota|balance/i.test(msg) ? " (falta cargar crédito)" : "";
  throw new Error(`${quien} ${r.status}: ${msg}${ayuda}`);
}

const LLAMAR: Record<IA, (k: string, m: string, sys: string, conv: Msg[], t: (s: string) => void, rap: boolean) => Promise<void>> = {
  async claude(k, m, sys, conv, t, rap) {
    const sonnet = m.includes("sonnet");
    const client = new Anthropic({ apiKey: k });
    try {
      const st = client.beta.messages.stream({
        model: m, max_tokens: 16000, system: sys,
        output_config: { effort: rap ? "low" : "high" },
        // Rápido con Sonnet: sin razonamiento previo, escribe de entrada
        ...(rap && sonnet ? { thinking: { type: "between_tools" } } : { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" }),
        messages: conv.map((x) => ({ role: x.rol, content: x.arch?.length ? [
          ...x.arch.filter((a) => a.clase !== "texto").map((a) => a.clase === "img"
            ? { type: "image", source: { type: "base64", media_type: a.tipo, data: a.b64 } }
            : { type: "document", title: a.nombre, source: { type: "base64", media_type: "application/pdf", data: a.b64 } }),
          { type: "text", text: conTextos(x) }] : x.contenido })),
      } as any);
      st.on("streamEvent", (ev: any) => { if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta" && ev.delta.text) t(ev.delta.text); });
      const r: any = await st.finalMessage();
      if (r.stop_reason === "refusal") t("\n\nPrefiero no responder eso. Probá preguntarlo de otra forma.");
    } catch (e: any) {
      const msg = e?.error?.error?.message || e?.message || String(e);
      if (e?.status === 404) throw new SinModelo("Claude: " + msg);
      throw new Error("Claude" + (e?.status ? " " + e.status : "") + ": " + msg.slice(0, 300) + (/credit|balance/i.test(msg) ? " (falta cargar crédito en console.anthropic.com)" : ""));
    }
  },
  async chatgpt(k, m, sys, conv, t, rap) {
    const pedir = (razon: boolean) => fetch("https://api.openai.com/v1/responses", {
      method: "POST", headers: { Authorization: "Bearer " + k, "Content-Type": "application/json" },
      body: JSON.stringify({ model: m, instructions: sys, stream: true, ...(razon ? { reasoning: { effort: rap ? "low" : "high" } } : {}), input: conv.map((x) => ({ role: x.rol, content: x.arch?.length ? [
        ...x.arch.filter((a) => a.clase !== "texto").map((a) => a.clase === "img"
          ? { type: "input_image", image_url: `data:${a.tipo};base64,${a.b64}` }
          : { type: "input_file", filename: a.nombre, file_data: `data:application/pdf;base64,${a.b64}` }),
        { type: "input_text", text: conTextos(x) }] : x.contenido })) }),
    });
    let r = await pedir(true);
    // Si ese modelo no acepta el nivel de razonamiento, se pide sin él
    if (r.status === 400 && /reasoning|effort/i.test(await r.clone().text())) r = await pedir(false);
    if (!r.ok) return fallo(r, "ChatGPT");
    let err = "";
    await sse(r, (d) => {
      if (d.type === "response.output_text.delta" && d.delta) t(d.delta);
      if (d.type === "error" || d.type === "response.failed") err = d.message || d.error?.message || d.response?.error?.message || "error";
    });
    if (err) throw new Error("ChatGPT: " + err);
  },
  async gemini(k, m, sys, conv, t) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:streamGenerateContent?alt=sse`, {
      method: "POST", headers: { "x-goog-api-key": k, "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: sys }] },
        contents: conv.map((x) => ({ role: x.rol === "assistant" ? "model" : "user", parts: [
          ...(x.arch || []).filter((a) => a.clase !== "texto").map((a) => ({ inline_data: { mime_type: a.tipo, data: a.b64 } })),
          { text: conTextos(x) }] })),
      }),
    });
    if (!r.ok) return fallo(r, "Gemini");
    let bloqueo = "";
    await sse(r, (d) => {
      for (const p of d.candidates?.[0]?.content?.parts || []) if (p.text && !p.thought) t(p.text);
      if (d.promptFeedback?.blockReason) bloqueo = d.promptFeedback.blockReason;
    });
    if (bloqueo) t(`\n\n(Gemini no respondió: ${bloqueo})`);
  },
  async grok(k, m, sys, conv, t) {
    // Grok ve fotos; los PDF le llegan como texto
    const msgs: any[] = [];
    for (const x of conv) {
      if (!x.arch?.length) { msgs.push({ role: x.rol, content: x.contenido }); continue; }
      let t = conTextos(x);
      for (const a of x.arch.filter((a) => a.clase === "pdf")) t += `\n\n[PDF adjunto: ${a.nombre}]\n${await textoPdf(a)}`;
      msgs.push({ role: x.rol, content: [...x.arch.filter((a) => a.clase === "img").map((a) => ({ type: "image_url", image_url: { url: `data:${a.tipo};base64,${a.b64}` } })), { type: "text", text: t }] });
    }
    const r = await fetch("https://api.x.ai/v1/chat/completions", {
      method: "POST", headers: { Authorization: "Bearer " + k, "Content-Type": "application/json" },
      body: JSON.stringify({ model: m, stream: true, messages: [{ role: "system", content: sys }, ...msgs] }),
    });
    if (!r.ok) return fallo(r, "Grok");
    await sse(r, (d) => { const c = d.choices?.[0]?.delta?.content; if (c) t(c); });
  },
};
