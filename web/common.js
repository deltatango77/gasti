// Utilidades compartidas entre la app del empleado y la central
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n, m = "ARS") => { try { return new Intl.NumberFormat("es-AR", { style: "currency", currency: m || "ARS" }).format(Number(n) || 0); } catch { return (m || "") + " " + n; } };
const hoy = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
const mesActual = () => hoy().slice(0, 7);
const fechaLinda = (f) => f ? f.split("-").reverse().join("/") : "";
const CATEGORIAS = ["Comida", "Transporte", "Alojamiento", "Combustible", "Peajes y estacionamiento", "Insumos", "Kilometraje", "Otros"];
const ESTADOS = { pendiente: "Pendiente", aprobado: "Aprobado", observado: "A corregir", rechazado: "Rechazado" };
const badge = (e) => `<span class="badge b-${esc(e)}">${esc(ESTADOS[e] || e)}</span>`;

const configurado = window.CONFIG && !String(window.CONFIG.SUPABASE_URL).startsWith("PEGAR");
const sb = configurado ? window.supabase.createClient(window.CONFIG.SUPABASE_URL, window.CONFIG.SUPABASE_ANON_KEY) : null;

function toast(t, ms = 2600) { const d = document.createElement("div"); d.className = "toast"; d.textContent = t; document.body.appendChild(d); setTimeout(() => d.remove(), ms); }
function zoom(url) { const z = document.createElement("div"); z.className = "zoom"; const i = document.createElement("img"); i.src = url; i.alt = "Ticket"; z.appendChild(i); z.onclick = () => z.remove(); document.body.appendChild(z); }

/* Login: mail + contraseña. La primera vez (o si se olvidó la contraseña) entra con un link al mail
   y después crea su contraseña. cont: contenedor; alEntrar: callback(session) */
function montarLogin(cont, alEntrar) {
  cont.innerHTML = `<div class="card" style="max-width:420px;margin:30px auto">
    <h2>Entrar</h2>
    <div id="lg1"><label for="lgMail">Tu mail</label><input id="lgMail" type="email" autocomplete="username" inputmode="email" placeholder="nombre@empresa.com">
    <label for="lgPass">Contraseña</label><input id="lgPass" type="password" autocomplete="current-password">
    <button class="btn pri" id="lgEntrar" style="width:100%;margin-top:14px">Entrar</button>
    <button class="btn" id="lgLink" style="width:100%;margin-top:8px">Es mi primera vez / olvidé la contraseña</button></div>
    <div id="lg2" class="hide"><div class="card" style="background:#e3f5ea;color:#145c33;margin-top:12px"><b>¡Listo! Revisá tu mail.</b><br>Abrí el mail de Gasti y tocá el link <b>"Log In"</b>. Se abre la app y ahí creás tu contraseña. Si no lo ves, buscá en Spam o Promociones.</div>
    <button class="btn" id="lgVolver" style="width:100%;margin-top:8px">Volver</button></div>
    <p class="err" id="lgErr"></p></div>`;
  const err = (t) => ($("lgErr").textContent = t || "");
  const mail = () => $("lgMail").value.trim().toLowerCase();
  $("lgEntrar").onclick = async () => {
    if (!/^\S+@\S+\.\S+$/.test(mail())) return err("Revisá el mail.");
    if (!$("lgPass").value) return err("Escribí tu contraseña. Si es tu primera vez, tocá el botón de abajo.");
    $("lgEntrar").disabled = true; err("");
    const { data, error } = await sb.auth.signInWithPassword({ email: mail(), password: $("lgPass").value });
    $("lgEntrar").disabled = false;
    if (error) return err("Mail o contraseña incorrectos. Si es tu primera vez o te la olvidaste, tocá el botón de abajo.");
    alEntrar(data.session);
  };
  $("lgLink").onclick = async () => {
    if (!/^\S+@\S+\.\S+$/.test(mail())) return err("Escribí tu mail arriba primero.");
    $("lgLink").disabled = true; err("");
    const { error } = await sb.auth.signInWithOtp({ email: mail(), options: { shouldCreateUser: true, emailRedirectTo: location.origin + location.pathname } });
    $("lgLink").disabled = false;
    if (error) return err(/database error|saving new user|no autorizado/i.test(error.message) ? "Este mail no está habilitado. Pedile a administración que te agregue." : /rate|limit|seconds/i.test(error.message) ? "Se mandaron muchos mails seguidos. Esperá unos minutos y probá de nuevo." : "No pudimos mandar el mail: " + error.message);
    try { localStorage.setItem("gasti-nueva-clave", "1"); } catch {}
    $("lg1").classList.add("hide"); $("lg2").classList.remove("hide");
  };
  $("lgPass").addEventListener("keydown", (e) => { if (e.key === "Enter") $("lgEntrar").click(); });
  $("lgVolver").onclick = () => { $("lg2").classList.add("hide"); $("lg1").classList.remove("hide"); };
}

/* Si entró por el link y todavía no tiene contraseña (o pidió cambiarla), se la hace crear. */
function necesitaClave(ses) {
  let pidio = false; try { pidio = localStorage.getItem("gasti-nueva-clave") === "1"; } catch {}
  return pidio || !ses.user.user_metadata?.tiene_clave;
}
function crearClave(cont, listo) {
  cont.innerHTML = `<div class="card" style="max-width:420px;margin:30px auto"><h2>Creá tu contraseña</h2>
    <p class="mut">La vas a usar para entrar las próximas veces, junto con tu mail.</p>
    <label for="cc1">Contraseña nueva (mínimo 8 caracteres)</label><input id="cc1" type="password" autocomplete="new-password">
    <label for="cc2">Repetila</label><input id="cc2" type="password" autocomplete="new-password">
    <button class="btn pri" id="ccOk" style="width:100%;margin-top:14px">Guardar contraseña</button><p class="err" id="ccErr"></p></div>`;
  $("ccOk").onclick = async () => {
    const a = $("cc1").value, b = $("cc2").value;
    if (a.length < 8) return ($("ccErr").textContent = "Tiene que tener al menos 8 caracteres.");
    if (a !== b) return ($("ccErr").textContent = "Las dos contraseñas no coinciden.");
    $("ccOk").disabled = true;
    const { error } = await sb.auth.updateUser({ password: a, data: { tiene_clave: true } });
    $("ccOk").disabled = false;
    if (error) return ($("ccErr").textContent = /weak|short|easy|pwned/i.test(error.message) ? "Esa contraseña es muy fácil. Probá con otra más larga." : "No se pudo guardar: " + error.message);
    try { localStorage.removeItem("gasti-nueva-clave"); } catch {}
    toast("¡Contraseña guardada!"); listo();
  };
}

/* Gasti, el personaje */
const GASTI_SVG = `<svg viewBox="0 0 200 200" aria-hidden="true"><style>.ojo{transform-box:fill-box;transform-origin:center;animation:parpadeo 4.5s infinite}@keyframes parpadeo{0%,93%,100%{transform:scaleY(1)}96%{transform:scaleY(.08)}}@media(prefers-reduced-motion:reduce){.ojo{animation:none}}</style><path d="M38 192c0-40 28-60 62-60s62 20 62 60z" fill="#1b2a4a"/><path d="M78 134l22 32 22-32z" fill="#fff"/><path d="M78 134l22 32-14-2-18-26z" fill="#24365e"/><path d="M122 134l-22 32 14-2 18-26z" fill="#24365e"/><path d="M95 138h10l-2 7h-6z" fill="#14713b"/><path d="M97 145h6l5 28-8 9-8-9z" fill="#1a8a4a"/><rect x="88" y="118" width="24" height="20" fill="#ebc3a9"/><ellipse cx="51" cy="92" rx="8" ry="12" fill="#f0c9b1"/><ellipse cx="149" cy="92" rx="8" ry="12" fill="#f0c9b1"/><rect x="52" y="34" width="96" height="104" rx="46" fill="#f6d7c3"/><path d="M50 84c-5-36 15-58 52-58 36 0 56 22 50 54-4-12-10-19-18-23-24 3-54 0-70-10-6 8-11 20-14 37z" fill="#c8602f"/><path d="M86 30q-12 10-16 26" stroke="#a84a22" stroke-width="2.5" fill="none" stroke-linecap="round"/><path d="M50 84c0 6 1 12 3 16l3-18zM150 84c0 6-1 12-3 16l-3-18z" fill="#c8602f"/><path d="M66 72q11-6 22 0M112 72q11-6 22 0" stroke="#b4532a" stroke-width="4" fill="none" stroke-linecap="round"/><g class="ojo"><ellipse cx="77" cy="88" rx="6" ry="7" fill="#2e6b4f"/><circle cx="79" cy="85.5" r="2.2" fill="#fff"/></g><g class="ojo"><ellipse cx="123" cy="88" rx="6" ry="7" fill="#2e6b4f"/><circle cx="125" cy="85.5" r="2.2" fill="#fff"/></g><g fill="#d9926b"><circle cx="66" cy="104" r="1.8"/><circle cx="72" cy="108" r="1.6"/><circle cx="62" cy="110" r="1.5"/><circle cx="134" cy="104" r="1.8"/><circle cx="128" cy="108" r="1.6"/><circle cx="138" cy="110" r="1.5"/><circle cx="96" cy="102" r="1.2"/><circle cx="104" cy="102" r="1.2"/></g><path d="M100 92q-5 12 0 14" stroke="#d6a88c" stroke-width="2.5" fill="none" stroke-linecap="round"/><path d="M84 116q16 12 32 0" stroke="#8a3b2a" stroke-width="3.5" fill="none" stroke-linecap="round"/><g fill="none" stroke="#1d1d1d" stroke-width="3.5"><rect x="62" y="77" width="30" height="23" rx="8"/><rect x="108" y="77" width="30" height="23" rx="8"/><path d="M92 86q8-5 16 0M62 84l-11-4M138 84l11-4"/></g></svg>`;

/* Cuando la persona entra con el link del mail, la sesión llega después de cargar */
function alCambiarSesion(fn) { if (sb) sb.auth.onAuthStateChange((ev) => { if (ev === "SIGNED_IN") setTimeout(fn, 0); }); }
