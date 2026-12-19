// Función "fronteras": la misma pregunta a las 4 IA de frontera (Claude, ChatGPT, Gemini y Grok) y el cruce de sus respuestas.
// Página: web/fronteras.html. Solo el dueño (es_dueno(), supabase/asesores.sql). La charla se guarda en asesores_mensajes
// con agente "ia-claude", "ia-chatgpt", "ia-gemini", "ia-grok" y "ia-cruce".
// Secretos en Supabase: ANTHROPIC_API_KEY (ya está), OPENAI_API_KEY, GEMINI_API_KEY, XAI_API_KEY.
// Opcionales para cambiar de modelo sin tocar el código: MODELO_CLAUDE, MODELO_OPENAI, MODELO_GEMINI, MODELO_GROK.
import Anthropic from "npm:@anthropic-ai/sdk";
import { createClient } from "npm:@supabase/supabase-js@2";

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

class SinModelo extends Error {}
type Msg = { rol: "user" | "assistant"; contenido: string };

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

  let body: { ia?: string; texto?: string; rol?: string; modo?: string; respuestas?: Record<string, string> };
  try { body = await req.json(); } catch { return json({ error: "Pedido inválido" }, 400); }

  // Qué claves están cargadas (para que la página muestre cuáles faltan)
  if (body.modo === "estado") return json({ claves: Object.fromEntries(IAS.map((i) => [i, !!Deno.env.get(SECRETO[i])])) });

  const hoy = new Date().toLocaleDateString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const texto = String(body.texto ?? "").slice(0, 20000).trim();
  if (!texto) return json({ error: "Falta la pregunta" }, 400);

  let ia: IA, agente: string, system: string, conv: Msg[];
  if (body.modo === "cruzar") {
    // Claude compara las respuestas de las 4 IA a la misma pregunta
    ia = "claude"; agente = "ia-cruce";
    const r = body.respuestas || {};
    const partes = IAS.filter((i) => (r[i] || "").trim()).map((i) => `### Respuesta de ${NOMBRE[i]}\n${String(r[i]).slice(0, 15000)}`);
    if (partes.length < 2) return json({ error: "Hacen falta al menos 2 respuestas para cruzar" }, 400);
    system = `Hoy es ${hoy}. Sos un analista imparcial. El dueño de un grupo de empresas argentino le hizo la misma pregunta a varias IA ` +
      `y querés ayudarlo a decidir. Escribí en español rioplatense, claro y sin relleno, con estas secciones en markdown: ` +
      `**En qué coinciden**, **En qué difieren** (quién dice qué), **Lo que aportó solo una**, **Ojo con** (datos dudosos, contradicciones o cosas a verificar) ` +
      `y **Conclusión** (la mejor respuesta combinada, en pocas líneas, con el próximo paso). No favorezcas a ninguna IA por su nombre, incluida Claude.`;
    conv = [{ rol: "user", contenido: `Pregunta: """${texto}"""\n\n${partes.join("\n\n")}` }];
    await sb.from("asesores_mensajes").insert({ agente, rol: "user", contenido: texto });
  } else {
    if (!IAS.includes(body.ia as IA)) return json({ error: "IA desconocida" }, 400);
    ia = body.ia as IA; agente = "ia-" + ia;
    const rol = ROLES[String(body.rol || "")] || "";
    system = `Hoy es ${hoy}. Conversás con el dueño de un grupo de empresas argentino (aviación, turismo, distribución, alimentos). ` +
      `Respondé en español rioplatense, directo y útil, con el largo que pida la pregunta; usá markdown solo si ayuda a leer. ` +
      `Si un dato puede haber cambiado hace poco, aclaralo. Si no sabés algo, decilo. ${rol}`;
    const { error: ie } = await sb.from("asesores_mensajes").insert({ agente, rol: "user", contenido: texto });
    if (ie) return json({ error: "No se pudo guardar: " + ie.message }, 500);
    const { data: filas } = await sb.from("asesores_mensajes").select("rol,contenido").eq("agente", agente).order("id", { ascending: false }).limit(20);
    conv = [];
    for (const f of (filas || []).reverse() as Msg[]) {
      if (!f.contenido?.trim()) continue;
      const prev = conv[conv.length - 1];
      if (prev && prev.rol === f.rol) prev.contenido += "\n\n" + f.contenido; else conv.push({ rol: f.rol, contenido: f.contenido });
    }
    while (conv.length && conv[0].rol !== "user") conv.shift();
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
        const lista = fijo ? [fijo] : MODELOS[ia];
        const t = (s: string) => { respuesta += s; enviar({ t: s }); };
        for (let i = 0; i < lista.length; i++) {
          modelo = lista[i];
          try { await LLAMAR[ia](clave, modelo, system, conv, t); break; }
          catch (e) { if (e instanceof SinModelo && !respuesta && i < lista.length - 1) continue; throw e; }
        }
        if (!respuesta.trim()) t("(no devolvió texto)");
        const { data: g } = await sb.from("asesores_mensajes").insert({ agente, rol: "assistant", contenido: respuesta, fuentes: [{ titulo: modelo, url: "" }] }).select("id").single();
        enviar({ fin: true, id: g?.id, modelo });
      } catch (e: any) {
        console.error(ia, e);
        if (respuesta) await sb.from("asesores_mensajes").insert({ agente, rol: "assistant", contenido: respuesta + "\n\n(la respuesta se cortó)" });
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
  const ayuda = r.status === 401 || r.status === 403 ? " (revisá la clave)" : r.status === 429 ? " (sin crédito o demasiados pedidos: revisá el saldo de la cuenta)" : /credit|billing|quota|balance/i.test(msg) ? " (falta cargar crédito)" : "";
  throw new Error(`${quien} ${r.status}: ${msg}${ayuda}`);
}

const LLAMAR: Record<IA, (k: string, m: string, sys: string, conv: Msg[], t: (s: string) => void) => Promise<void>> = {
  async claude(k, m, sys, conv, t) {
    const client = new Anthropic({ apiKey: k });
    try {
      const st = client.beta.messages.stream({
        model: m, max_tokens: 16000, system: sys,
        output_config: { effort: "medium" },
        betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
        messages: conv.map((x) => ({ role: x.rol, content: x.contenido })),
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
  async chatgpt(k, m, sys, conv, t) {
    const r = await fetch("https://api.openai.com/v1/responses", {
      method: "POST", headers: { Authorization: "Bearer " + k, "Content-Type": "application/json" },
      body: JSON.stringify({ model: m, instructions: sys, stream: true, input: conv.map((x) => ({ role: x.rol, content: x.contenido })) }),
    });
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
        contents: conv.map((x) => ({ role: x.rol === "assistant" ? "model" : "user", parts: [{ text: x.contenido }] })),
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
    const r = await fetch("https://api.x.ai/v1/chat/completions", {
      method: "POST", headers: { Authorization: "Bearer " + k, "Content-Type": "application/json" },
      body: JSON.stringify({ model: m, stream: true, messages: [{ role: "system", content: sys }, ...conv.map((x) => ({ role: x.rol, content: x.contenido }))] }),
    });
    if (!r.ok) return fallo(r, "Grok");
    await sse(r, (d) => { const c = d.choices?.[0]?.delta?.content; if (c) t(c); });
  },
};
