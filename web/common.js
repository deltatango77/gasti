// Utilidades compartidas entre la app del empleado y la central
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n, m = "ARS") => { try { return new Intl.NumberFormat("es-AR", { style: "currency", currency: m || "ARS" }).format(Number(n) || 0); } catch { return (m || "") + " " + n; } };
const hoy = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
const mesActual = () => hoy().slice(0, 7);
const fechaLinda = (f) => f ? f.split("-").reverse().join("/") : "";
const CATEGORIAS = ["Comida", "Transporte", "Alojamiento", "Combustible", "Peajes y estacionamiento", "Insumos", "Otros"];
const ESTADOS = { pendiente: "Pendiente", aprobado: "Aprobado", rechazado: "Rechazado" };
const badge = (e) => `<span class="badge b-${esc(e)}">${esc(ESTADOS[e] || e)}</span>`;

const configurado = window.CONFIG && !String(window.CONFIG.SUPABASE_URL).startsWith("PEGAR");
const sb = configurado ? window.supabase.createClient(window.CONFIG.SUPABASE_URL, window.CONFIG.SUPABASE_ANON_KEY) : null;

function toast(t, ms = 2600) { const d = document.createElement("div"); d.className = "toast"; d.textContent = t; document.body.appendChild(d); setTimeout(() => d.remove(), ms); }
function zoom(url) { const z = document.createElement("div"); z.className = "zoom"; const i = document.createElement("img"); i.src = url; i.alt = "Ticket"; z.appendChild(i); z.onclick = () => z.remove(); document.body.appendChild(z); }

/* Login por código al mail. pantalla: contenedor; alEntrar: callback(session) */
function montarLogin(cont, alEntrar) {
  cont.innerHTML = `<div class="card" style="max-width:420px;margin:30px auto">
    <h2>Entrar</h2><p class="mut">Te mandamos un mail con un link para entrar. No hace falta contraseña.</p>
    <div id="lg1"><label for="lgMail">Tu mail</label><input id="lgMail" type="email" autocomplete="email" inputmode="email" placeholder="nombre@empresa.com">
    <button class="btn pri" id="lgEnviar" style="width:100%;margin-top:14px">Enviarme el mail</button></div>
    <div id="lg2" class="hide"><div class="card" style="background:#e3f5ea;color:#145c33;margin-top:12px"><b>¡Listo! Revisá tu mail.</b><br>Abrí el mail de Gasti y tocá el link <b>"Log In"</b>. Se abre la app y ya quedás adentro. Si no lo ves, buscá en Spam o Promociones.</div>
    <details style="margin-top:12px"><summary class="mut">¿Te llegó un código de números en vez de un link?</summary><label for="lgCod">Código que te llegó al mail</label><input id="lgCod" inputmode="numeric" autocomplete="one-time-code" maxlength="10" placeholder="123456">
    <button class="btn pri" id="lgOk" style="width:100%;margin-top:14px">Entrar</button></details>
    <button class="btn" id="lgVolver" style="width:100%;margin-top:8px">Usar otro mail</button></div>
    <p class="err" id="lgErr"></p></div>`;
  const err = (t) => ($("lgErr").textContent = t || "");
  $("lgEnviar").onclick = async () => {
    const email = $("lgMail").value.trim().toLowerCase(); if (!/^\S+@\S+\.\S+$/.test(email)) return err("Revisá el mail.");
    $("lgEnviar").disabled = true; err("");
    const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: true, emailRedirectTo: location.origin + location.pathname } });
    $("lgEnviar").disabled = false;
    if (error) return err(/rate|limit|seconds/i.test(error.message) ? "Se mandaron muchos mails seguidos. Esperá unos minutos y probá de nuevo." : "No pudimos mandar el mail: " + error.message);
    $("lg1").classList.add("hide"); $("lg2").classList.remove("hide");
  };
  $("lgOk").onclick = async () => {
    const email = $("lgMail").value.trim().toLowerCase(), token = $("lgCod").value.trim();
    $("lgOk").disabled = true; err("");
    const { data, error } = await sb.auth.verifyOtp({ email, token, type: "email" });
    $("lgOk").disabled = false;
    if (error) return err("El código no es correcto o venció. Pedí uno nuevo.");
    alEntrar(data.session);
  };
  $("lgCod").addEventListener("keydown", (e) => { if (e.key === "Enter") $("lgOk").click(); });
  $("lgMail").addEventListener("keydown", (e) => { if (e.key === "Enter") $("lgEnviar").click(); });
  $("lgVolver").onclick = () => { $("lg2").classList.add("hide"); $("lg1").classList.remove("hide"); };
}

/* Gasti, el personaje */
const GASTI_SVG = `<svg viewBox="0 0 200 200" aria-hidden="true"><path d="M40 190c0-38 27-58 60-58s60 20 60 58z" fill="#111"/><path d="M86 132h28l-14 22z" fill="#fff"/><rect x="44" y="24" width="112" height="118" rx="52" fill="#ffd9c7"/><path d="M44 78c0-36 22-58 56-58s56 22 56 58c-10-18-30-28-56-28S54 60 44 78z" fill="#111"/><ellipse cx="78" cy="88" rx="8" ry="10" fill="#111"/><ellipse cx="122" cy="88" rx="8" ry="10" fill="#111"/><circle cx="81" cy="84" r="3" fill="#fff"/><circle cx="125" cy="84" r="3" fill="#fff"/><path d="M84 112q16 12 32 0" stroke="#111" stroke-width="4" fill="none" stroke-linecap="round"/></svg>`;

/* Cuando la persona entra con el link del mail, la sesión llega después de cargar */
function alCambiarSesion(fn) { if (sb) sb.auth.onAuthStateChange((ev) => { if (ev === "SIGNED_IN") setTimeout(fn, 0); }); }
