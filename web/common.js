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
const GASTI_SVG = `<svg viewBox="0 0 200 200" aria-hidden="true"><path d="M40 190c0-38 27-58 60-58s60 20 60 58z" fill="#111"/><path d="M86 132h28l-14 22z" fill="#fff"/><rect x="44" y="24" width="112" height="118" rx="52" fill="#ffd9c7"/><path d="M44 78c0-36 22-58 56-58s56 22 56 58c-10-18-30-28-56-28S54 60 44 78z" fill="#111"/><ellipse cx="78" cy="88" rx="8" ry="10" fill="#111"/><ellipse cx="122" cy="88" rx="8" ry="10" fill="#111"/><circle cx="81" cy="84" r="3" fill="#fff"/><circle cx="125" cy="84" r="3" fill="#fff"/><g fill="none" stroke="#111" stroke-width="4"><circle cx="78" cy="88" r="15"/><circle cx="122" cy="88" r="15"/><path d="M93 86q7-5 14 0M63 84l-17-4M137 84l17-4"/></g><path d="M84 112q16 12 32 0" stroke="#111" stroke-width="4" fill="none" stroke-linecap="round"/></svg>`;

/* Cuando la persona entra con el link del mail, la sesión llega después de cargar */
function alCambiarSesion(fn) { if (sb) sb.auth.onAuthStateChange((ev) => { if (ev === "SIGNED_IN") setTimeout(fn, 0); }); }
