// Utilidades compartidas entre la app del empleado y la central
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n, m = "ARS") => { try { return new Intl.NumberFormat("es-AR", { style: "currency", currency: m || "ARS" }).format(Number(n) || 0); } catch { return (m || "") + " " + n; } };
const hoy = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
const mesActual = () => hoy().slice(0, 7);
const fechaLinda = (f) => f ? f.split("-").reverse().join("/") : "";
const CATEGORIAS = ["Comida", "Supermercado", "Transporte", "Alojamiento", "Combustible", "Peajes y estacionamiento", "Insumos", "Kilometraje", "Sueldos y honorarios", "Otros"];
const ESTADOS = { pendiente: "Pendiente", aprobado: "Aprobado", observado: "A corregir", rechazado: "Rechazado" };
const badge = (e) => `<span class="badge b-${esc(e)}">${esc(ESTADOS[e] || e)}</span>`;

const configurado = window.CONFIG && !String(window.CONFIG.SUPABASE_URL).startsWith("PEGAR");
const sb = configurado ? window.supabase.createClient(window.CONFIG.SUPABASE_URL, window.CONFIG.SUPABASE_ANON_KEY) : null;

function toast(t, ms = 2600) { try { const x = String(t); if (/^(no se pudo|no pude|error|⚠️|❌)/i.test(x)) gastiAnimo("enojo"); else if (/pagada|cerrad|aprobad|🎉/i.test(x)) gastiAnimo("fiesta", 4000); else if (/^(✅|guardad|listo|pago registrado|¡)/i.test(x)) gastiAnimo("risa"); } catch {} const d = document.createElement("div"); d.className = "toast"; d.textContent = t; document.body.appendChild(d); setTimeout(() => d.remove(), ms); }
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
// Gasti McCoin: la cara cambia según lo que pasa (g-risa, g-enojo, g-preoc, g-cafe, g-birra) y el momento del día (x-cafe, x-birra)
function gastiMomento(d = new Date()) {
  const h = d.getHours(), dia = d.getDay();
  if (dia === 5 && h >= 16) return { x: "x-birra", txt: "¡Es viernes! En un rato me voy por una pinta al pub 🍺" };
  if (dia === 5) return { x: "", txt: "Viernes: casual day, hoy sin corbata 😎" };
  if (dia >= 1 && dia <= 5 && h >= 7 && h < 11) return { x: "x-cafe", txt: "Arranco con un café ☕ y los números." };
  if (h >= 21 || h < 6) return { x: "", txt: "¿Todavía trabajando? Yo ya estaría en el pub 😴" };
  if (h >= 19) return { x: "", txt: "Uf, largo el día… ya se me cierran los ojos 🥱" };
  if (dia === 0 || dia === 6) return { x: "", txt: "Fin de semana… igual acá estoy, ¿eh?" };
  return { x: "", txt: "" };
}
// Ropa de cada día (lunes azul, martes gris, miércoles tweed, jueves verde inglés, viernes casual day, finde buzo) y cansancio a la noche
function gastiPinta(d = new Date()) { const dia = d.getDay(), h = d.getHours(); return ["d" + dia, dia === 5 || dia === 6 || dia === 0 ? "casual" : "", h >= 19 || h < 6 ? "cansado" : ""].filter(Boolean).join(" "); }
const GASTI_MOM = gastiMomento();
const GASTI_SVG = `<svg class="gasti ${GASTI_MOM.x} ${gastiPinta()}" viewBox="0 0 200 200" aria-hidden="true"><style>.ojo{transform-box:fill-box;transform-origin:center;animation:parpadeo 4.5s infinite}@keyframes parpadeo{0%,93%,100%{transform:scaleY(1)}96%{transform:scaleY(.08)}}
.gasti .alt{display:none}.gasti.g-risa .m-r,.gasti.g-fiesta .m-r,.gasti.g-fiesta .confeti,.gasti.casual .casual,.gasti.cansado .ojeras,.gasti.cansado .m-c,.gasti.g-enojo .m-e,.gasti.g-enojo .c-e,.gasti.g-enojo .mej,.gasti.g-preoc .m-p,.gasti.g-preoc .c-p,.gasti.g-cafe .m-o,.gasti.g-cafe .x-cafe,.gasti.g-birra .x-birra,.gasti.x-cafe .x-cafe,.gasti.x-birra .x-birra{display:inline}
.gasti.casual .formal,.gasti.g-fiesta .m-n,.gasti.cansado .m-n,.gasti.cansado.g-risa .m-c,.gasti.cansado.g-fiesta .m-c,.gasti.cansado.g-enojo .m-c,.gasti.cansado.g-preoc .m-c,.gasti.cansado.g-cafe .m-c,.gasti.g-cafe .x-birra,.gasti.g-birra .x-cafe,.gasti.g-risa .m-n,.gasti.g-enojo .m-n,.gasti.g-enojo .c-n,.gasti.g-preoc .m-n,.gasti.g-preoc .c-n,.gasti.g-cafe .m-n{display:none}
.gasti{overflow:visible;cursor:pointer}.gasti.cansado:not(.g-risa):not(.g-fiesta) .ojo{animation:none;transform:scaleY(.45);transform-origin:center;transform-box:fill-box}.gasti.g-fiesta{animation:g-salta .4s 5}.gasti .confeti{animation:g-cae 1.6s 2}@keyframes g-cae{0%{transform:translateY(-20px);opacity:0}20%{opacity:1}100%{transform:translateY(60px);opacity:0}}.gasti.d1{--traje:#1b2a4a;--solapa:#24365e;--corbata:#1a8a4a;--nudo:#14713b}.gasti.d2{--traje:#3a3f47;--solapa:#4a515b;--corbata:#8b1e3f;--nudo:#6d1631}.gasti.d3{--traje:#5a4632;--solapa:#6e5840;--corbata:#d4772c;--nudo:#a85a1f}.gasti.d4{--traje:#1f4d3a;--solapa:#2a614a;--corbata:#c9a227;--nudo:#9c7d1c;--camisa:#eaf2ff}.gasti.d5{--traje:#e9dfc8;--camisa:#e9dfc8}.gasti.d6,.gasti.d0{--traje:#6b4f8a;--camisa:#6b4f8a}.gasti.g-risa{animation:g-salta .45s 3}.gasti.g-enojo{animation:g-sacude .12s 6}.gasti.g-preoc{animation:g-inclina 1.6s 1}.gasti.g-birra .x-birra,.gasti.x-birra .x-birra{transform-box:fill-box;transform-origin:bottom;animation:g-brinda 2.5s 1}
.gasti .vap{animation:g-vapor 2s infinite}.gasti .burb{animation:g-vapor 1.6s infinite}
@keyframes g-salta{50%{transform:translateY(-8px)}}@keyframes g-sacude{25%{transform:translateX(-3px)}75%{transform:translateX(3px)}}@keyframes g-inclina{30%,70%{transform:rotate(-4deg)}}@keyframes g-vapor{0%{opacity:0;transform:translateY(4px)}50%{opacity:1}100%{opacity:0;transform:translateY(-6px)}}@keyframes g-brinda{40%{transform:rotate(-12deg)}}
@media(prefers-reduced-motion:reduce){.ojo,.gasti,.gasti *{animation:none!important}}</style><path d="M38 192c0-40 28-60 62-60s62 20 62 60z" style="fill:var(--traje,#1b2a4a)"/><path class="camisa" d="M78 134l22 32 22-32z" style="fill:var(--camisa,#fff)"/><g class="formal"><path d="M78 134l22 32-14-2-18-26z" style="fill:var(--solapa,#24365e)"/><path d="M122 134l-22 32 14-2 18-26z" style="fill:var(--solapa,#24365e)"/><path d="M95 138h10l-2 7h-6z" style="fill:var(--nudo,#14713b)"/><path d="M97 145h6l5 28-8 9-8-9z" style="fill:var(--corbata,#1a8a4a)"/></g><g class="alt casual"><path d="M80 134q20 14 40 0" stroke="#c9b994" stroke-width="4" fill="none"/><path d="M128 160c-3-5 4-8 6-3 2-5 9-2 6 3 5 1 4 8-1 7 3 4-3 8-6 4-1 5-8 4-6-1-5 0-5-7 1-10z" fill="#26A261"/><path d="M134 168l2 8" stroke="#26A261" stroke-width="2"/></g><rect x="88" y="118" width="24" height="20" fill="#ebc3a9"/><ellipse cx="51" cy="92" rx="8" ry="12" fill="#f0c9b1"/><ellipse cx="149" cy="92" rx="8" ry="12" fill="#f0c9b1"/><rect x="52" y="34" width="96" height="104" rx="46" fill="#f6d7c3"/><path d="M50 84c-5-36 15-58 52-58 36 0 56 22 50 54-4-12-10-19-18-23-24 3-54 0-70-10-6 8-11 20-14 37z" fill="#c8602f"/><path d="M86 30q-12 10-16 26" stroke="#a84a22" stroke-width="2.5" fill="none" stroke-linecap="round"/><path d="M50 84c0 6 1 12 3 16l3-18zM150 84c0 6-1 12-3 16l-3-18z" fill="#c8602f"/><g stroke="#b4532a" stroke-width="4" fill="none" stroke-linecap="round"><path class="c-n" d="M66 72q11-6 22 0M112 72q11-6 22 0"/><path class="alt c-e" d="M66 68l22 8M134 68l-22 8"/><path class="alt c-p" d="M66 76l22-8M134 76l-22-8"/></g><g class="ojo"><ellipse cx="77" cy="88" rx="6" ry="7" fill="#2e6b4f"/><circle cx="79" cy="85.5" r="2.2" fill="#fff"/></g><g class="ojo"><ellipse cx="123" cy="88" rx="6" ry="7" fill="#2e6b4f"/><circle cx="125" cy="85.5" r="2.2" fill="#fff"/></g><g fill="#d9926b"><circle cx="66" cy="104" r="1.8"/><circle cx="72" cy="108" r="1.6"/><circle cx="62" cy="110" r="1.5"/><circle cx="134" cy="104" r="1.8"/><circle cx="128" cy="108" r="1.6"/><circle cx="138" cy="110" r="1.5"/><circle cx="96" cy="102" r="1.2"/><circle cx="104" cy="102" r="1.2"/></g><path d="M100 92q-5 12 0 14" stroke="#d6a88c" stroke-width="2.5" fill="none" stroke-linecap="round"/><g class="boca"><path class="m-n" d="M84 116q16 12 32 0" stroke="#8a3b2a" stroke-width="3.5" fill="none" stroke-linecap="round"/><g class="alt m-r"><path d="M82 112q18 24 36 0z" fill="#7a2e22"/><path d="M85 113h30q-1 3-3 5h-24q-2-2-3-5z" fill="#fff"/></g><path class="alt m-e" d="M85 123q15-10 30 0" stroke="#8a3b2a" stroke-width="3.5" fill="none" stroke-linecap="round"/><path class="alt m-p" d="M86 120q7-5 14 0t14 0" stroke="#8a3b2a" stroke-width="3.5" fill="none" stroke-linecap="round"/><ellipse class="alt m-o" cx="100" cy="119" rx="5" ry="6" fill="#7a2e22"/></g><g class="alt ojeras" stroke="#b98a7a" stroke-width="2" fill="none" opacity=".7"><path d="M68 99q9 4 18 0M114 99q9 4 18 0"/></g><path class="alt m-c" d="M88 118h24" stroke="#8a3b2a" stroke-width="3.5" stroke-linecap="round"/><g class="alt mej" fill="#e0533a" opacity=".35"><ellipse cx="68" cy="106" rx="9" ry="5"/><ellipse cx="132" cy="106" rx="9" ry="5"/></g><g fill="none" stroke="#1d1d1d" stroke-width="3.5"><rect x="62" y="77" width="30" height="23" rx="8"/><rect x="108" y="77" width="30" height="23" rx="8"/><path d="M92 86q8-5 16 0M62 84l-11-4M138 84l11-4"/></g><g class="alt confeti"><rect x="30" y="20" width="6" height="10" fill="#26A261"/><rect x="60" y="6" width="6" height="10" fill="#e8a21a"/><rect x="150" y="14" width="6" height="10" fill="#c0260a"/><rect x="172" y="40" width="6" height="10" fill="#1f5fd6"/><rect x="20" y="60" width="6" height="10" fill="#7b3fbf"/><rect x="120" y="2" width="6" height="10" fill="#26A261"/><circle cx="96" cy="10" r="4" fill="#e8a21a"/><circle cx="180" cy="80" r="4" fill="#26A261"/></g><g class="alt x-cafe"><path class="vap" d="M150 142q-5-6 0-12t0-12M160 142q-5-6 0-12t0-12" stroke="#9aa" stroke-width="2.5" fill="none" stroke-linecap="round"/><path d="M142 146h28l-3 30q-1 5-6 5h-10q-5 0-6-5z" fill="#fff" stroke="#5a3a2a" stroke-width="2.5"/><rect x="143" y="156" width="26" height="7" fill="#1B7F4B"/><path d="M170 152q10 2 8 11-2 7-10 6" stroke="#5a3a2a" stroke-width="3" fill="none"/><ellipse cx="146" cy="176" rx="9" ry="7" fill="#f0c9b1"/></g>
<g class="alt x-birra"><rect x="140" y="128" width="30" height="54" rx="4" fill="#e8a21a" stroke="#a0680a" stroke-width="2.5"/><path d="M138 132q4-10 12-6q5-8 12-2q8-3 10 8z" fill="#fffbe8" stroke="#ddd" stroke-width="1.5"/><g fill="#fff6c8" class="burb"><circle cx="150" cy="168" r="2"/><circle cx="160" cy="158" r="1.6"/><circle cx="154" cy="148" r="1.4"/></g><path d="M170 140q10 0 10 12t-10 12" stroke="#a0680a" stroke-width="3" fill="none"/><ellipse cx="144" cy="176" rx="9" ry="7" fill="#f0c9b1"/></g></svg>`;
let gastiT = null;
function gastiAnimo(m, ms = 3500) {
  document.querySelectorAll("svg.gasti").forEach((s) => { s.classList.remove("g-risa", "g-enojo", "g-preoc", "g-cafe", "g-birra", "g-fiesta"); void s.getBoundingClientRect(); if (m) s.classList.add("g-" + m); });
  clearTimeout(gastiT); if (m && ms) gastiT = setTimeout(() => gastiAnimo(null), ms);
}
document.addEventListener("click", (e) => { if (e.target.closest && e.target.closest("svg.gasti")) gastiAnimo(["risa", "risa", "cafe", GASTI_MOM.x === "x-birra" ? "birra" : "risa"][Math.floor(Math.random() * 4)]); });


/* Cuando la persona entra con el link del mail, la sesión llega después de cargar */
function alCambiarSesion(fn) { if (sb) sb.auth.onAuthStateChange((ev) => { if (ev === "SIGNED_IN") setTimeout(fn, 0); }); }

/* Orden de compra / orden de pago imprimible (se guarda como PDF desde el diálogo de impresión) */
const OC_EST = { emitida: "OC emitida", remito: "Remito recibido", facturada: "Facturada", op: "Orden de pago emitida", pagada: "Pagada", anulada: "Anulada" };
const OC_PASOS = ["emitida", "remito", "facturada", "op", "pagada"];
function imprimirOC(oc, { empresa = "", proveedor = {}, factura = null, tipo = "OC" } = {}) {
  const items = Array.isArray(oc.items) ? oc.items : [];
  const esOP = tipo === "OP", num = esOP ? oc.op_numero : oc.numero;
  const filas = items.map((i, n) => `<tr><td>${n + 1}</td><td>${esc(i.d)}</td><td class="n">${esc(String(i.c).replace(".", ","))}</td><td class="n">${esc(fmt(i.p, oc.moneda))}</td><td class="n">${esc(fmt(Number(i.c) * Number(i.p), oc.moneda))}</td></tr>`).join("");
  const cuerpo = esOP
    ? `<table><tr><th>Orden de compra</th><td>${esc(oc.numero)}</td></tr><tr><th>Factura</th><td>${esc(factura ? [factura.tipo, factura.numero].filter(Boolean).join(" ") + " del " + fechaLinda(factura.fecha) : "—")}</td></tr><tr><th>Remito</th><td>${esc(oc.remito_nro || (oc.remito_path ? "Adjunto" : "—"))}</td></tr><tr><th>Medio de pago</th><td>${esc(oc.op_medio || "")}</td></tr>${proveedor.cbu || proveedor.alias ? `<tr><th>Cuenta</th><td>${esc([proveedor.cbu && "CBU " + proveedor.cbu, proveedor.alias && "Alias " + proveedor.alias].filter(Boolean).join(" · "))}</td></tr>` : ""}${oc.op_nota ? `<tr><th>Nota</th><td>${esc(oc.op_nota)}</td></tr>` : ""}</table>
       <p class="big">Importe a pagar: <b>${esc(fmt(oc.op_monto, factura?.moneda || oc.moneda))}</b></p>`
    : `<table class="it"><thead><tr><th>#</th><th>Descripción</th><th class="n">Cantidad</th><th class="n">Precio unitario</th><th class="n">Subtotal</th></tr></thead><tbody>${filas}</tbody><tfoot><tr><td colspan="4" class="n">TOTAL</td><td class="n">${esc(fmt(oc.total, oc.moneda))}</td></tr></tfoot></table>
       ${oc.entrega ? `<p><b>Fecha de entrega:</b> ${esc(fechaLinda(oc.entrega))}</p>` : ""}${oc.condiciones ? `<p><b>Condiciones:</b> ${esc(oc.condiciones)}</p>` : ""}
       <p class="mut">Al entregar, subí el remito firmado en el Área Proveedores de Gasti indicando este número de orden. La factura debe hacer referencia a ${esc(oc.numero)}.</p>`;
  const html = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>${esc(num)}</title><style>
    body{font:14px/1.45 Arial,sans-serif;color:#111;margin:32px}h1{font-size:26px;margin:0}header{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #111;padding-bottom:12px;margin-bottom:16px}
    .num{font-size:20px;font-weight:700;text-align:right}.mut{color:#555}table{width:100%;border-collapse:collapse;margin:12px 0}th,td{border:1px solid #bbb;padding:6px 8px;text-align:left}th{background:#f1f1f1}
    .n{text-align:right}tfoot td{font-weight:700}.big{font-size:18px}.firmas{display:flex;gap:40px;margin-top:60px}.firmas div{flex:1;border-top:1px solid #111;padding-top:6px;text-align:center}
    .anul{color:#c0260a;font-size:22px;font-weight:700;border:3px solid #c0260a;display:inline-block;padding:4px 12px;transform:rotate(-4deg)}
    @media print{button{display:none}body{margin:12mm}}</style></head><body>
    <header><div><h1>${esc(empresa)}</h1><div class="mut">${esOP ? "Orden de pago" : "Orden de compra"}</div></div><div class="num">${esc(num)}<div class="mut" style="font-size:13px;font-weight:400">Fecha ${esc(fechaLinda(esOP ? oc.op_fecha : oc.fecha))}</div></div></header>
    ${oc.estado === "anulada" ? '<p class="anul">ANULADA</p>' : ""}
    <p><b>Proveedor:</b> ${esc(proveedor.nombre || "")}${proveedor.cuit ? " · CUIT " + esc(proveedor.cuit) : ""}${proveedor.condicion_iva ? " · " + esc(proveedor.condicion_iva) : ""}</p>
    ${cuerpo}
    <div class="firmas"><div>${esOP ? "Autorizó" : "Emitió"}</div><div>${esOP ? "Recibí conforme" : "Aprobó"}</div></div>
    <p style="margin-top:24px"><button onclick="print()">Imprimir o guardar PDF</button></p>
    <script>setTimeout(()=>print(),400)<\/script></body></html>`;
  const w = window.open("", "_blank");
  if (!w) return toast("Permití las ventanas emergentes para ver el documento.");
  w.document.open(); w.document.write(html); w.document.close();
}

/* Archivo compartido a Gasti desde otra app (WhatsApp, Archivos…) */
async function tomarCompartido(borrar = true) {
  if (!new URLSearchParams(location.search).has("compartido") || !("caches" in window)) return null;
  try {
    const c = await caches.open("gasti-compartido"), r = await c.match("archivo");
    if (!r) return null;
    const b = await r.blob(), f = new File([b], decodeURIComponent(r.headers.get("X-Nombre") || "archivo"), { type: b.type || r.headers.get("Content-Type") || "" });
    if (borrar) { await c.delete("archivo"); history.replaceState(null, "", location.pathname); }
    return f;
  } catch { return null; }
}

/* Roles por tarea: qué áreas maneja cada nivel y en qué empresas (igual que puede_area() en la base) */
const AREAS_ROL = { gerente: ["compras", "tesoreria", "ventas", "contable", "aprobar"], compras: ["compras"], tesoreria: ["tesoreria"], ventas: ["ventas"], contadora: ["contable"] };
const ROLES_ERP = ["admin", "gerente", "contadora", "compras", "tesoreria", "ventas"];
function empresasDeRol(p) {
  if (!p) return [];
  if (["compras", "tesoreria", "ventas"].includes(p.rol)) return [...new Set([...(p.empresas_ver || []), p.empresa_id].filter((x) => x != null).map(Number))];
  return (p.empresas_ver || []).map(Number);
}
function puedeArea(p, emp, area) {
  if (!p || emp == null || emp === "") return false;
  if (p.rol === "admin") return true;
  if (!(AREAS_ROL[p.rol] || []).includes(area)) return false;
  const l = empresasDeRol(p);
  if (p.rol === "contadora" && !l.length) return true;
  return l.includes(Number(emp));
}
function empresasVisibles(p, todas) {
  if (!p || p.rol === "admin" || !ROLES_ERP.includes(p.rol)) return todas;
  const l = empresasDeRol(p);
  return l.length ? todas.filter((e) => l.includes(e.id)) : todas;
}

/* Detalle de productos y unidades de una factura (compras y ventas). El stock se mueve solo en la base.
   nuevos: permite "➕ Producto nuevo" (lo crea la base al guardar). Las líneas con buscar:true (leídas por la IA) se emparejan solas con los productos de la empresa. */
function detalleItems(box, { productos, empresa, items = [], moneda = () => "ARS", usarTotal = null, bloqueado = false, nuevos = false, soloProductos = false }) {
  const filas = items.map((i) => ({ producto_id: i.producto_id || "", descripcion: i.descripcion || "", codigo: i.codigo || "", unidad: i.unidad || "", cantidad: i.cantidad, precio_unit: i.precio_unit, buscar: !!i.buscar }));
  const num = (v) => { let t = String(v ?? "").trim(); if (t.includes(",")) t = t.replace(/\./g, "").replace(",", "."); return Number(t) || 0; };
  const norm = () => filas.map((f) => f.producto_id === "nuevo"
    ? { producto_id: null, descripcion: String(f.descripcion || "").trim(), cantidad: num(f.cantidad), precio_unit: num(f.precio_unit), nuevo: true, codigo: f.codigo || null, unidad: f.unidad || null }
    : { producto_id: f.producto_id ? Number(f.producto_id) : null, descripcion: f.producto_id ? null : String(f.descripcion || "").trim(), cantidad: num(f.cantidad), precio_unit: num(f.precio_unit) });
  const dec = (v) => (v === "" || v == null ? "" : String(v).replace(".", ","));
  const limpio = (t) => String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  const emparejar = () => {
    const ps = productos.filter((p) => p.activo !== false && p.empresa_id === Number(empresa()));
    filas.forEach((f) => {
      if (!f.buscar) return;
      const c = limpio(f.codigo), n = limpio(f.descripcion);
      const p = (c && ps.find((x) => limpio(x.codigo) === c)) || ps.find((x) => limpio(x.nombre) === n) || (n.length > 3 && ps.find((x) => { const m = limpio(x.nombre); return m.length > 3 && (n.includes(m) || m.includes(n)); }));
      f.producto_id = p ? String(p.id) : nuevos ? "nuevo" : "";
    });
  };
  const leerDom = () => box.querySelectorAll("tr[data-i]").forEach((tr) => { const f = filas[Number(tr.dataset.i)]; const v = tr.querySelector(".iP").value; if (v !== f.producto_id) f.buscar = false; f.producto_id = v; f.descripcion = tr.querySelector(".iD").value; f.cantidad = tr.querySelector(".iC").value; f.precio_unit = tr.querySelector(".iU").value; });
  const total = () => filas.reduce((t, f) => t + num(f.cantidad) * num(f.precio_unit), 0);
  const pinta = () => {
    const ps = productos.filter((p) => p.activo !== false && p.empresa_id === Number(empresa()));
    const nNuevos = filas.filter((f) => f.producto_id === "nuevo").length;
    box.innerHTML = `<details class="cot" style="margin-top:14px"${filas.length ? " open" : ""}><summary style="cursor:pointer;font-weight:600">📦 Detalle de productos y unidades${filas.length ? ` (${filas.length})` : " (opcional)"}</summary>
     <p class="mut" style="font-size:13px;margin:6px 0">Cada producto de acá mueve el stock solo.${nuevos ? ' Si no existe, elegí "➕ Producto nuevo" y se crea al guardar.' : ""} ${soloProductos ? "" : 'Para servicios elegí "Otro" y escribí el concepto.'}</p>
     ${nNuevos ? `<div class="aviso" style="margin:6px 0">Se van a crear ${nNuevos} producto${nNuevos > 1 ? "s" : ""} nuevo${nNuevos > 1 ? "s" : ""} en Stock. Revisá que no esté ya cargado con otro nombre.</div>` : ""}
     <div class="scroll"><table class="items"><thead><tr><th>Producto</th><th style="width:110px">Cantidad</th><th style="width:130px">Precio unit.</th><th class="num" style="width:120px">Subtotal</th><th></th></tr></thead><tbody>
     ${filas.map((f, i) => `<tr data-i="${i}"><td><select class="iP" aria-label="Producto"${bloqueado ? " disabled" : ""}><option value="">${soloProductos ? "Elegí el producto…" : "Otro / servicio"}</option>${nuevos ? `<option value="nuevo"${f.producto_id === "nuevo" ? " selected" : ""}>➕ Producto nuevo</option>` : ""}${ps.map((p) => `<option value="${p.id}"${String(p.id) === String(f.producto_id) ? " selected" : ""}>${esc(p.nombre)}${p.codigo ? " · " + esc(p.codigo) : ""} (${esc(p.unidad || "unidad")})</option>`).join("")}</select><input class="iD${(f.producto_id && f.producto_id !== "nuevo") || soloProductos ? " hide" : ""}" placeholder="${f.producto_id === "nuevo" ? "Nombre del producto nuevo" : "Concepto"}" value="${esc(f.descripcion)}" aria-label="Concepto" style="margin-top:4px"${bloqueado ? " disabled" : ""}></td>
       <td><input class="iC" inputmode="decimal" value="${esc(dec(f.cantidad))}" aria-label="Cantidad"${bloqueado ? " disabled" : ""}></td><td><input class="iU" inputmode="decimal" value="${esc(dec(f.precio_unit))}" aria-label="Precio unitario"${bloqueado ? " disabled" : ""}></td>
       <td class="num iS">${esc(fmt(num(f.cantidad) * num(f.precio_unit), moneda()))}</td><td>${bloqueado ? "" : `<button class="btn sm" data-q="${i}" type="button" aria-label="Quitar línea">✕</button>`}</td></tr>`).join("")}
     </tbody></table></div>
     ${bloqueado ? '<p class="mut">Esta factura ya no admite cambios en el detalle.</p>' : `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:8px"><button class="btn sm" data-add type="button">➕ Agregar línea</button>${ps.length || nuevos ? "" : '<span class="mut" style="font-size:13px">Esta empresa todavía no tiene productos cargados en 📦 Stock.</span>'}<span style="flex:1"></span>${filas.length ? `<b class="iT">Total del detalle: ${esc(fmt(total(), moneda()))}</b>${usarTotal ? ' <button class="btn sm" data-usar type="button">Usar como total</button>' : ""}` : ""}</div>`}</details>`;
  };
  box.oninput = () => { leerDom(); box.querySelectorAll("tr[data-i]").forEach((tr) => { const f = filas[Number(tr.dataset.i)]; tr.querySelector(".iS").textContent = fmt(num(f.cantidad) * num(f.precio_unit), moneda()); }); const t = box.querySelector(".iT"); if (t) t.textContent = "Total del detalle: " + fmt(total(), moneda()); };
  box.onchange = (e) => { if (e.target.classList.contains("iP")) { leerDom(); const p = productos.find((x) => String(x.id) === e.target.value); const f = filas[Number(e.target.closest("tr").dataset.i)]; if (p && !num(f.precio_unit)) f.precio_unit = p.precio || p.costo || ""; pinta(); } };
  box.onclick = (e) => {
    if (e.target.closest("[data-add]")) { leerDom(); filas.push({ producto_id: "", descripcion: "", codigo: "", unidad: "", cantidad: 1, precio_unit: "" }); pinta(); box.querySelector("details").open = true; }
    const q = e.target.closest("[data-q]"); if (q) { leerDom(); filas.splice(Number(q.dataset.q), 1); pinta(); }
    if (e.target.closest("[data-usar]")) { leerDom(); usarTotal(Math.round(total() * 100) / 100); }
  };
  emparejar();
  const orig = JSON.stringify(items.some((i) => i.buscar) ? [] : norm());
  pinta();
  return {
    refrescar: () => { leerDom(); emparejar(); pinta(); },
    leer: () => {
      leerDom();
      const l = norm();
      const mal = l.findIndex((f) => f.cantidad <= 0 || (soloProductos ? !f.producto_id : !f.producto_id && !f.descripcion));
      if (mal >= 0) return { error: `Revisá la línea ${mal + 1} del detalle: falta la cantidad o el producto/concepto.` };
      return { items: l, cambio: JSON.stringify(l) !== orig };
    },
  };
}
// Reemplaza el detalle de una factura (borra y vuelve a cargar). campo: "factura_prov_id" o "factura_venta_id"
async function guardarItems(campo, id, items) {
  const b = await sb.from("factura_items").delete().eq(campo, id); if (b.error) return b.error;
  if (!items.length) return null;
  const { error } = await sb.from("factura_items").insert(items.map((i) => ({ ...i, [campo]: id })));
  return error;
}

/* Remito de entrega (ventas): documento para imprimir o guardar como PDF */
function imprimirRemito(r, { empresa = {}, cliente = {}, items = [], factura = null } = {}) {
  const num = "R-" + String(r.numero || 0).padStart(8, "0");
  const filas = items.map((i, n) => `<tr><td>${n + 1}</td><td>${esc(i.codigo || "")}</td><td>${esc(i.nombre || "")}</td><td class="n">${esc(String(i.cantidad).replace(".", ","))}</td><td>${esc(i.unidad || "")}</td></tr>`).join("");
  const html = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>${esc(num)}</title><style>
    body{font:14px/1.45 Arial,sans-serif;color:#111;margin:32px}h1{font-size:26px;margin:0}header{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #111;padding-bottom:12px;margin-bottom:16px}
    .num{font-size:20px;font-weight:700;text-align:right}.mut{color:#555}table{width:100%;border-collapse:collapse;margin:12px 0}th,td{border:1px solid #bbb;padding:6px 8px;text-align:left}th{background:#f1f1f1}
    .n{text-align:right}.firmas{display:flex;gap:40px;margin-top:70px}.firmas div{flex:1;border-top:1px solid #111;padding-top:6px;text-align:center}.r{font-size:34px;font-weight:700;border:2px solid #111;padding:0 12px;display:inline-block}
    .anul{color:#c0260a;font-size:22px;font-weight:700;border:3px solid #c0260a;display:inline-block;padding:4px 12px;transform:rotate(-4deg)}
    @media print{button{display:none}body{margin:12mm}}</style></head><body>
    <header><div><h1>${esc(empresa.nombre || "")}</h1><div class="mut">${empresa.cuit ? "CUIT " + esc(empresa.cuit) : ""}${empresa.condicion_iva ? " · " + esc(empresa.condicion_iva) : ""}</div></div><div class="r">R</div><div class="num">Remito ${esc(num)}<div class="mut" style="font-size:13px;font-weight:400">Fecha ${esc(fechaLinda(r.fecha))}</div><div class="mut" style="font-size:12px;font-weight:400">Documento no válido como factura</div></div></header>
    ${r.estado === "anulado" ? '<p class="anul">ANULADO</p>' : ""}
    <p><b>Cliente:</b> ${esc(cliente.nombre || "")}${cliente.cuit ? " · CUIT " + esc(cliente.cuit) : ""}${cliente.condicion_iva ? " · " + esc(cliente.condicion_iva) : ""}</p>
    ${r.direccion ? `<p><b>Lugar de entrega:</b> ${esc(r.direccion)}</p>` : ""}${r.transporte ? `<p><b>Transporte:</b> ${esc(r.transporte)}</p>` : ""}${factura ? `<p><b>Factura:</b> ${esc(factura)}</p>` : ""}
    <table><thead><tr><th>#</th><th>Código</th><th>Producto</th><th class="n">Cantidad</th><th>Unidad</th></tr></thead><tbody>${filas}</tbody></table>
    ${r.nota ? `<p><b>Observaciones:</b> ${esc(r.nota)}</p>` : ""}
    <div class="firmas"><div>Entregó</div><div>Recibí conforme (firma, aclaración y DNI)</div></div>
    <p style="margin-top:24px"><button onclick="print()">Imprimir o guardar PDF</button></p>
    <script>setTimeout(()=>print(),400)<\/script></body></html>`;
  const w = window.open("", "_blank");
  if (!w) return toast("Permití las ventanas emergentes para ver el documento.");
  w.document.open(); w.document.write(html); w.document.close();
}

/* Llama a la función "arca" de Supabase y devuelve el error legible */
async function arcaFn(body) {
  let det = "";
  try {
    const { data, error } = await sb.functions.invoke("arca", { body });
    if (!error) return data;
    const r = error.context;
    if (r && typeof r.status === "number") {
      det = "código " + r.status;
      try { const t = await r.clone().text(); try { const j = JSON.parse(t); if (j.error || j.motivo || j.msg || j.message) return { estado: "error", motivo: j.error || j.motivo || j.msg || j.message, codigo: r.status }; } catch {} if (t) det += ": " + t.slice(0, 160); } catch {}
    } else det = error.message || String(error);
  } catch (e) { det = e.message || String(e); }
  return { estado: "error", motivo: "No se pudo conectar con la función arca de Supabase (detalle para soporte: " + (det || "sin respuesta") + ")." };
}

/* ---------- Facturas escaneadas: ¿la emitió una empresa nuestra (venta) o un proveedor (compra)? ---------- */
const soloDig = (s) => String(s ?? "").replace(/\D/g, "");
function facturaEsNuestra(x, empresas) {
  if (!x) return null;
  const c = soloDig(x.cuit);
  let e = c ? empresas.find((m) => soloDig(m.cuit) === c) : null;
  if (!e && x.emitida_por_grupo) {
    const n = String(x.proveedor || x.empresa || "").toLowerCase().trim();
    e = empresas.find((m) => { const k = m.nombre.toLowerCase(); return n && (k === n || n.includes(k) || k.includes(n) || n.includes(k.split(" ")[0])); }) || null;
  }
  return e || null;
}
/* ---------- Remitos: se leen completos y se distingue ENTRADA (nos entrega un proveedor) de SALIDA (entregamos nosotros) ---------- */
const EMP_ALIAS = { picta: ["hindistri", "indistri"], craso: ["craso"], cibus: ["cibus"], domus: ["domus"], viatana: ["viatana"] };
function empresaPorNombre(n, empresas) {
  n = String(n || "").toLowerCase(); if (!n) return null;
  return empresas.find((e) => { const k = e.nombre.toLowerCase(), clave = Object.keys(EMP_ALIAS).find((x) => k.includes(x)); return (clave && EMP_ALIAS[clave].some((w) => n.includes(w))) || n.includes(k); }) || null;
}
async function gxLeerRemito(jpg, empresas) {
  const { data, error } = await sb.functions.invoke("leer-ticket", { body: { modo: "remito", imagen: await gxB64(jpg), tipo: "image/jpeg", empresas: empresas.map((e) => e.nombre), cuits: empresas.map((e) => e.cuit).filter(Boolean) } });
  if (error) { let m = error.message; try { const j = await error.context.json(); if (j?.error) m = j.error; } catch {} throw new Error(m); }
  if (!data?.datos) throw new Error(data?.error || "La lectura no devolvió datos");
  const r = data.datos, porCuit = (c) => { const d = soloDig(c); return d ? empresas.find((e) => soloDig(e.cuit) === d) || null : null; };
  let em = porCuit(r.emisor_cuit), de = porCuit(r.destinatario_cuit), por = "CUIT";
  if (!em && !de) { em = empresaPorNombre(r.emisor, empresas); de = empresaPorNombre(r.destinatario, empresas); por = "nombre"; }
  if (em && de && em.id !== de.id) { r.sentido = "salida"; r.nuestra = em; r.otra = de; r.por = por; r.entreEmpresas = true; }
  else if (em) { r.sentido = "salida"; r.nuestra = em; r.por = por; }
  else if (de) { r.sentido = "entrada"; r.nuestra = de; r.por = por; }
  else { r.por = "lectura"; r.nuestra = null; if (!["salida", "entrada"].includes(r.sentido)) r.sentido = "no_se"; }
  r.items = (Array.isArray(r.items) ? r.items : []).filter((i) => Number(i.cantidad) > 0 && (i.descripcion || i.codigo));
  return r;
}
/* Procesa un remito leído SIN preguntar: ENTRADA → se adjunta a la orden de compra del proveedor (o se crea una) y entra al stock;
   SALIDA → si ya existe en Gasti se le adjunta la copia firmada, si no se carga el remito de entrega y baja el stock.
   Devuelve { ok, html } o { ok:false, motivo } para que la pantalla muestre la carga manual. yo = perfil del usuario. */
async function procesarRemitoAuto(r, jpg, yo) {
  const nada = (motivo) => ({ ok: false, motivo });
  if (!r || !r.nuestra || !["entrada", "salida"].includes(r.sentido)) return nada("No pude saber con seguridad si es de entrada o de salida.");
  if (!r.items?.length && r.sentido === "entrada") return nada("No pude leer los productos del remito.");
  const emp = r.nuestra, limpio = (t) => String(t || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  const subir = async (pref) => { const path = (await sb.auth.getSession()).data.session.user.id + "/" + pref + "-" + crypto.randomUUID() + ".jpg"; const up = await sb.storage.from("tickets").upload(path, jpg, { contentType: "image/jpeg" }); if (up.error) throw up.error; return path; };
  const lista = r.items.map((i) => `<li>${esc(String(i.cantidad).replace(".", ","))} ${esc(i.unidad || "")} · ${esc(i.descripcion || i.codigo)}</li>`).join("");
  try {
    if (r.sentido === "entrada") {
      if (!puedeArea(yo, emp.id, "compras")) return nada(`Los remitos de entrada de ${emp.nombre} los carga Compras.`);
      const cuit = soloDig(r.emisor_cuit), pv = await sb.from("proveedores").select("id,nombre,cuit");
      let prov = (pv.data || []).find((p) => cuit && soloDig(p.cuit) === cuit) || (pv.data || []).find((p) => r.emisor && limpio(p.nombre) === limpio(r.emisor)), provNuevo = false;
      if (!prov) { if (!r.emisor) return nada("No pude leer quién hizo el remito."); const n = await sb.from("proveedores").insert({ nombre: r.emisor, cuit: r.emisor_cuit || null }).select().single(); if (n.error) return nada("No pude dar de alta al proveedor: " + n.error.message); prov = n.data; provNuevo = true; }
      const oc = await sb.from("ordenes_compra").select("id,numero,items,estado,remito_path,factura_id").eq("empresa_id", emp.id).eq("proveedor_id", prov.id).in("estado", ["emitida", "facturada"]).is("remito_path", null);
      let abiertas = oc.data || [], ocId = null, ocNum = "", nueva = false;
      if (abiertas.length > 1) { const pal = new Set(r.items.flatMap((i) => limpio(i.descripcion).split(" ").filter((w) => w.length > 3))); const pun = abiertas.map((o) => ({ o, n: (o.items || []).filter((i) => limpio(i.d).split(" ").some((w) => pal.has(w))).length })).sort((a, b) => b.n - a.n); abiertas = pun[0].n > 0 && pun[0].n > pun[1].n ? [pun[0].o] : abiertas; }
      let ocAnt = null; if (abiertas.length === 1) { ocId = abiertas[0].id; ocNum = abiertas[0].numero; ocAnt = abiertas[0]; }
      else if (!abiertas.length) {
        const it = r.items.map((i) => ({ d: i.descripcion || i.codigo, c: Number(i.cantidad), p: 0, codigo: i.codigo || "", u: i.unidad || "" }));
        const n = await sb.from("ordenes_compra").insert({ empresa_id: emp.id, proveedor_id: prov.id, moneda: "ARS", condiciones: "Creada sola desde el remito " + (r.numero || ""), items: it, total: 0 }).select().single();
        if (n.error) return nada("No pude crear la orden de compra: " + n.error.message.replace(/^.*?: /, "")); ocId = n.data.id; ocNum = n.data.numero; nueva = true;
      } else return nada(`${prov.nombre} tiene varias órdenes de compra abiertas: elegí a cuál va este remito.`);
      const path = await subir("remito");
      const u = await sb.from("ordenes_compra").update({ remito_path: path, remito_nro: r.numero || null, remito_fecha: r.fecha || hoy() }).eq("id", ocId);
      if (u.error) return nada("No pude adjuntar el remito: " + u.error.message.replace(/^.*?: /, ""));
      // Gasti compara lo que llegó contra la factura (o la orden de compra) y cuenta si salió la orden de pago
      let ctl = "", dif = [];
      if (ocAnt) {
        const fi = ocAnt.factura_id ? (await sb.from("factura_items").select("descripcion,codigo,cantidad,precio_unit").eq("factura_prov_id", ocAnt.factura_id)).data || [] : [];
        const contra = fi.length ? fi : ocAnt.items, nom = fi.length ? "la factura" : "la orden de compra";
        dif = gxComparar(r.items, contra, "el remito", nom); ctl = htmlControl(dif, "El remito y " + nom);
        await sb.from("ordenes_compra").update({ control: dif.length ? "Remito vs " + nom + ": " + dif.join(" · ") : "Remito coincide con " + nom }).eq("id", ocId);
      }
      const op = (await sb.from("ordenes_compra").select("op_numero,op_aprobada").eq("id", ocId).maybeSingle()).data;
      const pago = op?.op_numero ? `<div style="margin-top:8px">💸 Con la entrega salió la <b>orden de pago ${esc(op.op_numero)}</b>${op.op_aprobada ? "" : ": queda para aprobar"}.</div>` : ocAnt?.factura_id ? "" : `<div style="margin-top:8px" class="mut">Cuando llegue la factura, Gasti la engancha a esta orden y sale la orden de pago.</div>`;
      return { ok: true, html: `<b>📥 Remito de ENTRADA cargado solo.</b> Lo hizo <b>${esc(prov.nombre)}</b>${provNuevo ? " (proveedor nuevo, dado de alta)" : ""} y lo recibió <b>${esc(emp.nombre)}</b>. Quedó en la orden de compra <b>${esc(ocNum || "")}</b>${nueva ? " (creada sola)" : ""} y <b>entró al stock</b>:<ul style="margin:6px 0 0 18px;padding:0">${lista}</ul>${ctl}${pago}` };
    }
    // SALIDA
    if (!puedeArea(yo, emp.id, "ventas")) return nada(`Los remitos de entrega de ${emp.nombre} los carga Ventas.`);
    const [cl, rv, pr] = await Promise.all([sb.from("clientes").select("id,nombre,cuit"), sb.from("remitos_venta").select("*").eq("empresa_id", emp.id).eq("estado", "emitido"), sb.from("productos").select("id,empresa_id,nombre,codigo,activo").eq("empresa_id", emp.id)]);
    const cc = soloDig(r.destinatario_cuit);
    let cli = (cl.data || []).find((c) => cc && soloDig(c.cuit) === cc) || (cl.data || []).find((c) => r.destinatario && limpio(c.nombre) === limpio(r.destinatario));
    const nro = soloDig(String(r.numero || "").split("-").pop());
    const ya = (rv.data || []).filter((x) => !x.firmado_path && ((nro && (Number(nro) === x.numero || soloDig(x.nro_papel) === nro)) || (cli && x.cliente_id === cli.id && r.fecha && x.fecha === r.fecha)));
    if (ya.length === 1) {
      const path = await subir("remito-firmado");
      const u = await sb.from("remitos_venta").update({ firmado_path: path, ...(r.numero ? { nro_papel: String(r.numero) } : {}) }).eq("id", ya[0].id);
      if (u.error) return nada("No pude adjuntar la copia firmada: " + u.error.message.replace(/^.*?: /, ""));
      return { ok: true, html: `<b>📤 Remito de SALIDA.</b> Ya estaba cargado en Gasti como <b>R-${String(ya[0].numero).padStart(8, "0")}</b> (la mercadería ya había salido del stock): le adjunté esta copia firmada.` };
    }
    if (!r.items.length) return nada("No pude leer los productos del remito.");
    const prods = (pr.data || []).filter((p) => p.activo !== false), sinProd = [];
    const items = r.items.map((i) => { const c = limpio(i.codigo), d = limpio(i.descripcion); const p = prods.find((q) => c && limpio(q.codigo) === c) || prods.find((q) => d && limpio(q.nombre) === d) || prods.find((q) => d && (limpio(q.nombre).includes(d) || d.includes(limpio(q.nombre)))); if (!p) sinProd.push(i.descripcion || i.codigo); return p ? { producto_id: p.id, cantidad: Number(i.cantidad), precio_unit: Number(i.precio_unit) || 0 } : null; });
    if (sinProd.length) return nada(`Estos productos no están en el stock de ${emp.nombre}: ${sinProd.join(", ")}. Elegí cuál es cada uno.`);
    if (!cli) { if (!r.destinatario) return nada("No pude leer a qué cliente se entregó."); const n = await sb.from("clientes").insert({ nombre: r.destinatario, cuit: r.destinatario_cuit || null }).select().single(); if (n.error) return nada("No pude dar de alta al cliente: " + n.error.message); cli = n.data; }
    const ins = await sb.from("remitos_venta").insert({ empresa_id: emp.id, cliente_id: cli.id, fecha: r.fecha || hoy(), direccion: r.direccion_entrega || null, transporte: r.transporte || null, nota: r.numero ? "Remito en papel Nº " + r.numero : null }).select().single();
    if (ins.error) return nada("No pude cargar el remito: " + ins.error.message.replace(/^.*?: /, ""));
    const e2 = await guardarItems("remito_venta_id", ins.data.id, items);
    if (e2) { await sb.from("remitos_venta").delete().eq("id", ins.data.id); return nada("No pude bajar el stock: " + e2.message.replace(/^.*?: /, "")); }
    try { const path = await subir("remito-firmado"); await sb.from("remitos_venta").update({ firmado_path: path, ...(r.numero ? { nro_papel: String(r.numero) } : {}) }).eq("id", ins.data.id); } catch {}
    const ac = (await sb.from("facturas_venta").select("total").eq("remito_venta_id", ins.data.id).eq("tipo", "Remito").neq("estado", "anulada").maybeSingle()).data;
    const cobrar = ac ? `<div style="margin-top:8px">💰 Con la entrega quedó <b>a cobrar ${esc(fmt(ac.total))}</b> (precio de lista + IVA). Cuando hagas la factura, la reemplaza.</div>` : `<div style="margin-top:8px" class="mut">No quedó nada a cobrar porque estos productos no tienen precio de lista: cargalo en Stock › Productos.</div>`;
    return { ok: true, html: `<b>📤 Remito de SALIDA cargado solo.</b> Lo hizo <b>${esc(emp.nombre)}</b> para <b>${esc(cli.nombre)}</b>. Quedó como <b>R-${String(ins.data.numero).padStart(8, "0")}</b> en Ventas › Remitos de entrega y la mercadería <b>salió del stock</b>:<ul style="margin:6px 0 0 18px;padding:0">${lista}</ul>${cobrar}` };
  } catch (e) { return nada("Algo falló: " + String(e.message || e)); }
}
// Pasa el remito leído al formato que usan las pantallas de Proveedores y Ventas
const remitoAX = (r) => ({ clase: "remito", proveedor: r.emisor, cuit: r.emisor_cuit, receptor: r.destinatario, receptor_cuit: r.destinatario_cuit, empresa: r.destinatario, numero: r.numero, fecha: r.fecha, items: r.items, observaciones: r.observaciones });
// Lo que Gasti leyó del remito, con el cartel de ENTRADA o SALIDA bien visible
function htmlRemitoLeido(r, sentido) {
  const s = sentido || r.sentido, sal = s === "salida";
  const cartel = s === "no_se" ? `<div style="background:#fff4e0;border:2px solid #b7791f;border-radius:12px;padding:10px 14px;font-weight:700">❓ No pude saber si es de entrada o de salida: elegí abajo.</div>`
    : `<div style="background:${sal ? "#fde5df" : "#e3f5ea"};border:2px solid ${sal ? "#c0260a" : "#1f8a4c"};border-radius:12px;padding:10px 14px"><div style="font:800 22px 'Sofia Sans Condensed',sans-serif;color:${sal ? "#c0260a" : "#1f8a4c"}">${sal ? "📤 REMITO DE SALIDA" : "📥 REMITO DE ENTRADA"}</div>
       <div style="font-size:14px">${sal ? `Lo hizo <b>${esc(r.nuestra?.nombre || r.emisor || "")}</b> para entregar mercadería${r.destinatario ? ` a <b>${esc(r.destinatario)}</b>` : ""}: <b>sale del stock</b>.` : `Lo hizo <b>${esc(r.emisor || "un proveedor")}</b> y la mercadería la recibe <b>${esc(r.nuestra?.nombre || r.destinatario || "una de nuestras empresas")}</b>: <b>entra al stock</b>.`}
       ${r.por ? `<span class="mut">(Gasti lo reconoció por ${r.por === "lectura" ? "la lectura del remito" : "el " + esc(r.por) + " de " + (sal ? "quien lo hizo" : "quien lo recibe")})</span>` : ""}${r.entreEmpresas ? `<div class="mut">Es entre dos empresas del grupo: para ${esc(r.otra.nombre)} es una entrada.</div>` : ""}</div></div>`;
  const fila = (t, v) => v ? `<div><span class="mut">${t}:</span> ${esc(v)}</div>` : "";
  return `${cartel}<div style="display:grid;grid-template-columns:1fr 1fr;gap:2px 14px;font-size:14px;margin:8px 0">${fila("Hizo el remito", [r.emisor, r.emisor_cuit && "CUIT " + r.emisor_cuit].filter(Boolean).join(" · "))}${fila("Recibe", [r.destinatario, r.destinatario_cuit && "CUIT " + r.destinatario_cuit].filter(Boolean).join(" · "))}${fila("Número", r.numero)}${fila("Fecha", fechaLinda(r.fecha))}${fila("Entrega en", r.direccion_entrega)}${fila("Transporte", r.transporte)}${fila("Firmado por quien recibió", r.firmado ? "Sí ✍️" : r.firmado === false ? "No se ve firma" : "")}</div>
   ${r.items?.length ? `<div class="scroll"><table class="items"><thead><tr><th>Producto</th><th>Código</th><th class="num">Cantidad</th></tr></thead><tbody>${r.items.map((i) => `<tr><td>${esc(i.descripcion || "")}</td><td>${esc(i.codigo || "")}</td><td class="num">${esc(String(i.cantidad).replace(".", ","))} ${esc(i.unidad || "")}</td></tr>`).join("")}</tbody></table></div>` : '<p class="mut">No pude leer los productos del remito.</p>'}
   ${r.observaciones ? `<p class="mut" style="margin:4px 0">Gasti: ${esc(r.observaciones)}</p>` : ""}`;
}
let gxPdf = null;
async function gxImagenJpeg(blob, nombre = "") {
  let src;
  if (/pdf/i.test(blob.type) || /\.pdf$/i.test(nombre)) {
    if (!gxPdf) { const u = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/"; await new Promise((ok, ko) => { const s = document.createElement("script"); s.src = u + "pdf.min.js"; s.onload = ok; s.onerror = ko; document.head.appendChild(s); }); gxPdf = window.pdfjsLib; gxPdf.GlobalWorkerOptions.workerSrc = u + "pdf.worker.min.js"; }
    const doc = await gxPdf.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false }).promise;
    const pg = await doc.getPage(1), v = pg.getViewport({ scale: 2.2 }); src = document.createElement("canvas"); src.width = v.width; src.height = v.height;
    const x = src.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, src.width, src.height); await pg.render({ canvasContext: x, viewport: v }).promise;
  } else src = await new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ko; i.src = URL.createObjectURL(blob); });
  const k = Math.min(1, 2000 / Math.max(src.width, src.height)), c = document.createElement("canvas"); c.width = Math.round(src.width * k); c.height = Math.round(src.height * k);
  const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(src, 0, 0, c.width, c.height);
  return new Promise((r) => c.toBlob(r, "image/jpeg", 0.85));
}
const gxB64 = (b) => new Promise((r) => { const f = new FileReader(); f.onload = () => r(String(f.result).split(",")[1]); f.readAsDataURL(b); });
// Lee una factura (foto o PDF) con Gasti. Devuelve los datos o tira error.
async function gxLeerFactura(jpg, empresas) {
  const { data, error } = await sb.functions.invoke("leer-ticket", { body: { modo: "factura", imagen: await gxB64(jpg), tipo: "image/jpeg", empresas: empresas.map((e) => e.nombre), cuits: empresas.map((e) => e.cuit).filter(Boolean) } });
  if (error || !data?.datos) throw error || new Error("sin datos");
  return data.datos;
}
// Pasa los datos leídos de una factura NUESTRA al formulario de Ventas
function guardarVentaEscaneada(x, empresa) {
  const pv = String(x.numero || "").split("-"), num = pv.length > 1 ? Number(soloDig(pv[1])) : Number(soloDig(x.numero));
  const iva = Number(x.iva) || 0, neto = Number(x.neto) || (Number(x.monto) ? Math.round((Number(x.monto) - iva) * 100) / 100 : 0);
  sessionStorage.setItem("gasti-venta-escaneada", JSON.stringify({ empresa_id: empresa.id, tipo: x.tipo || "", punto_venta: pv.length > 1 ? Number(soloDig(pv[0])) || "" : "", numero: num || "", fecha: x.fecha || "", vencimiento: x.vencimiento || "",
    moneda: x.moneda || "ARS", neto, iva, otros: Math.max(0, Math.round(((Number(x.monto) || 0) - neto - iva) * 100) / 100), concepto: x.concepto || "",
    cliente: { nombre: x.receptor || "", cuit: x.receptor_cuit || "", condicion_iva: x.receptor_condicion_iva || "" },
    items: (Array.isArray(x.items) ? x.items : []).filter((r) => Number(r.cantidad) > 0 && (r.descripcion || r.codigo)).map((r) => ({ descripcion: r.descripcion || r.codigo, codigo: r.codigo || "", unidad: r.unidad || "", cantidad: r.cantidad, precio_unit: r.precio_unit || "", buscar: true })) }));
}
// Pasa los datos leídos de un remito de ENTREGA (emitido por una de nuestras empresas) a Ventas > Remitos de entrega
function guardarRemitoEscaneado(x, empresa) {
  sessionStorage.setItem("gasti-remito-escaneado", JSON.stringify({ empresa_id: empresa.id, numero: x.numero || "", fecha: x.fecha || "",
    cliente: { nombre: x.receptor || "", cuit: x.receptor_cuit || "", condicion_iva: x.receptor_condicion_iva || "" },
    items: (Array.isArray(x.items) ? x.items : []).filter((r) => Number(r.cantidad) > 0 && (r.descripcion || r.codigo)).map((r) => ({ descripcion: r.descripcion || r.codigo, codigo: r.codigo || "", unidad: r.unidad || "", cantidad: r.cantidad, buscar: true })) }));
}
// Lleva una foto o PDF a otra pantalla de Gasti (la recibe con tomarCompartido)
async function pasarArchivo(blob, nombre, destino) {
  try {
    const c = await caches.open("gasti-compartido");
    await c.put("archivo", new Response(blob, { headers: { "Content-Type": blob.type || "image/jpeg", "X-Nombre": encodeURIComponent(nombre || "comprobante.jpg") } }));
    location.href = destino + (destino.includes("?") ? "&" : "?") + "compartido=1"; return true;
  } catch { toast("No pude pasar el archivo: abrí " + destino.replace(/\.html.*/, "") + " y subilo ahí.", 6000); return false; }
}

/* ---------- Empresa elegida: se elige una vez arriba y todas las pantallas muestran esa empresa ---------- */
const EMP_TONO = { cibus: "#1e8e3e", domus: "#1f5fd6", craso: "#e8710a", picta: "#7b3fbf", viatana: "#0f9d9a" };
const tonoEmp = (e) => { const n = String(e?.nombre || "").toLowerCase(), k = Object.keys(EMP_TONO).find((x) => n.includes(x)); return k ? EMP_TONO[k] : "#444"; };
function empresaGuardada(visibles) { const v = localStorage.getItem("gasti-empresa") || ""; return visibles.some((e) => String(e.id) === v) ? v : ""; }
function barraEmpresa(visibles, alCambiar) {
  if (!visibles || visibles.length < 2) return;
  if (!document.getElementById("barEmpCss")) { const st = document.createElement("style"); st.id = "barEmpCss"; st.textContent = "#barEmp{display:flex;gap:8px;flex-wrap:wrap;align-items:center;padding:10px 16px;background:#fff;border-bottom:1px solid #e3e3e3;position:sticky;top:0;z-index:5}#barEmp b{font-size:14px;margin-right:4px}#barEmp button{border:2px solid;border-radius:999px;padding:6px 14px;font:600 14px inherit;font-family:inherit;background:#fff;cursor:pointer;min-height:38px}"; document.head.appendChild(st); }
  let bar = document.getElementById("barEmp");
  if (!bar) { bar = document.createElement("div"); bar.id = "barEmp"; bar.setAttribute("role", "toolbar"); bar.setAttribute("aria-label", "Empresa"); (document.querySelector(".bar") || document.body.firstElementChild).after(bar); }
  const pinta = () => {
    const v = empresaGuardada(visibles);
    bar.innerHTML = "<b>🏢 Empresa:</b>" + [{ id: "", nombre: "Todas" }, ...visibles].map((e) => { const on = String(e.id) === v, t = e.id ? tonoEmp(e) : "#111"; return `<button type="button" data-emp="${e.id}" aria-pressed="${on}" style="${on ? `background:${t};color:#fff;border-color:${t}` : `border-color:${t};color:${t}`}">${esc(e.nombre)}</button>`; }).join("");
    if (!/empresa\.html/.test(location.pathname)) { const e = visibles.find((x) => String(x.id) === v); bar.innerHTML += `<a href="empresa.html" style="margin-left:auto;font-weight:700;font-size:14px;color:#111;border:2px solid #111;border-radius:999px;padding:6px 14px;text-decoration:none;min-height:38px;display:inline-flex;align-items:center">📋 ${e ? "Todo de " + esc(e.nombre) : "Todo junto"} en una pantalla</a>`; }
  };
  pinta();
  bar.onclick = (ev) => { const b = ev.target.closest("[data-emp]"); if (!b) return; localStorage.setItem("gasti-empresa", b.dataset.emp); pinta(); alCambiar(b.dataset.emp); };
  if (!window.__barEmpSync) { window.__barEmpSync = true; document.addEventListener("change", (ev) => { if (ev.target.id === "qEmp") { localStorage.setItem("gasti-empresa", ev.target.value); pinta(); } }); }
}

/* ---------- Gasti compara los papeles: factura vs orden de compra vs remito (cantidades y precios) ---------- */
function gxComparar(a, b, nA, nB) {
  const norm = (l) => (Array.isArray(l) ? l : []).map((i) => ({ d: String(i.descripcion ?? i.d ?? i.codigo ?? ""), cod: gxLimpio(i.codigo || ""), c: Number(i.cantidad ?? i.c) || 0, p: Number(i.precio_unit ?? i.p) || 0 })).filter((i) => i.d && i.c > 0);
  const A = norm(a), B = norm(b), usados = new Set(), dif = [];
  if (!A.length || !B.length) return dif;
  const pal = (t) => new Set(gxLimpio(t).split(" ").filter((w) => w.length > 3));
  for (const x of A) {
    const px = pal(x.d); let mejor = -1, pts = 0;
    B.forEach((y, k) => { if (usados.has(k)) return; const n = (x.cod && x.cod === y.cod ? 10 : 0) + [...pal(y.d)].filter((w) => px.has(w)).length; if (n > pts) { pts = n; mejor = k; } });
    if (mejor < 0) { dif.push(`"${x.d}" está en ${nA} y no en ${nB}`); continue; }
    usados.add(mejor); const y = B[mejor];
    if (Math.abs(x.c - y.c) > 0.001) dif.push(`${x.d}: ${nA} dice ${String(x.c).replace(".", ",")}, ${nB} dice ${String(y.c).replace(".", ",")}`);
    if (x.p > 0 && y.p > 0 && Math.abs(x.p - y.p) > Math.max(1, y.p * 0.02)) dif.push(`${x.d}: precio ${fmt(x.p)} en ${nA} y ${fmt(y.p)} en ${nB}`);
  }
  B.forEach((y, k) => { if (!usados.has(k)) dif.push(`"${y.d}" está en ${nB} y no en ${nA}`); });
  return dif;
}
const htmlControl = (dif, que) => dif.length ? `<div style="margin-top:8px;padding:8px 10px;border-radius:8px;background:#fff4e0"><b>⚠️ ${esc(que)} no coinciden:</b><ul style="margin:4px 0 0 18px;padding:0">${dif.map((d) => `<li>${esc(d)}</li>`).join("")}</ul></div>` : `<div style="margin-top:8px">✅ ${esc(que)} coinciden.</div>`;

/* ---------- Un solo botón: cada comprobante se carga solo en su lugar ---------- */
const TIPOS_VENTA = ["Factura A", "Factura B", "Factura C", "Factura E", "Nota de crédito A", "Nota de crédito B", "Nota de crédito C", "Nota de débito A", "Nota de débito B", "Nota de débito C"];
const gxLimpio = (t) => String(t || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
async function gxSubirFoto(jpg, pref) { const path = (await sb.auth.getSession()).data.session.user.id + "/" + pref + "-" + crypto.randomUUID() + ".jpg"; const up = await sb.storage.from("tickets").upload(path, jpg, { contentType: "image/jpeg" }); if (up.error) throw up.error; return path; }
function gxTipoVenta(t) {
  t = String(t || "").toLowerCase(); const l = (t.match(/\b([abce])\b\s*$/) || t.match(/\b([abce])\b/) || [])[1];
  const base = /cr[eé]dito|\bnc\b/.test(t) ? "Nota de crédito" : /d[eé]bito|\bnd\b/.test(t) ? "Nota de débito" : "Factura";
  return TIPOS_VENTA.find((k) => k.toLowerCase() === t) || (l ? base + " " + l.toUpperCase() : base + " A");
}
// Factura o NC EMITIDA por una de nuestras empresas → Ventas (con cliente, detalle y stock). Devuelve {ok, html, dup} o {ok:false, motivo}
async function crearVentaAuto(x, emp, jpg, yo) {
  const nada = (motivo) => ({ ok: false, motivo });
  if (x.clase === "remito" || /remito/i.test(String(x.tipo || ""))) return nada("Es un remito, no una factura: un remito no es una venta.");
  if (x.tipo && !/factura|cr[eé]dito|d[eé]bito/i.test(x.tipo)) return nada(`No parece una factura (dice "${x.tipo}").`);
  if (!puedeArea(yo, emp.id, "ventas")) return nada(`Las facturas de ${emp.nombre} las carga Ventas.`);
  const total = Number(x.monto) || 0; if (!(total > 0)) return nada("No pude leer el total de la factura.");
  const iva = Math.min(Number(x.iva) || 0, total), neto = Math.min(Number(x.neto) || total - iva, total - iva);
  const pv = String(x.numero || "").split("-"), pto = pv.length > 1 ? Number(soloDig(pv[0])) || null : null, num = Number(soloDig(pv.length > 1 ? pv[1] : pv[0])) || null;
  const tipo = gxTipoVenta(x.tipo), nc = tipo.startsWith("Nota de crédito");
  try {
    if (num) { let q = sb.from("facturas_venta").select("id,numero,punto_venta").eq("empresa_id", emp.id).eq("tipo", tipo).eq("numero", num).neq("estado", "anulada"); if (pto) q = q.eq("punto_venta", pto); const d = await q.limit(1); if (d.data?.length) return { ok: true, dup: true, html: `<b>Esta ${esc(tipo)} ${esc(x.numero)} de ${esc(emp.nombre)} ya estaba cargada en Ventas.</b> No la cargué de nuevo.` }; }
    const cl = await sb.from("clientes").select("id,nombre,cuit"), clis = cl.data || [], cc = soloDig(x.receptor_cuit);
    let cli = clis.find((c) => cc && soloDig(c.cuit) === cc) || clis.find((c) => x.receptor && gxLimpio(c.nombre) === gxLimpio(x.receptor)), cliNuevo = false;
    if (!cli) { const n = await sb.from("clientes").insert({ nombre: x.receptor || "Cliente sin nombre", cuit: x.receptor_cuit || null, condicion_iva: x.receptor_condicion_iva || null }).select().single(); if (n.error) return nada("No pude dar de alta al cliente: " + n.error.message); cli = n.data; cliNuevo = true; }
    let foto = null; try { foto = await gxSubirFoto(jpg, "venta"); } catch {}
    const fila = { empresa_id: emp.id, cliente_id: cli.id, tipo, punto_venta: pto, numero: num, fecha: x.fecha || hoy(), vencimiento: x.vencimiento || null, moneda: x.moneda || "ARS", neto, iva, otros: Math.max(0, Math.round((total - neto - iva) * 100) / 100), total, concepto: x.concepto || null };
    let fv = await sb.from("facturas_venta").insert({ ...fila, foto_path: foto }).select().single();
    if (fv.error && /foto_path|foto_por|column/i.test(fv.error.message)) fv = await sb.from("facturas_venta").insert(fila).select().single();
    if (fv.error) return nada("No pude cargarla en Ventas: " + fv.error.message.replace(/^.*?: /, ""));
    const its = (Array.isArray(x.items) ? x.items : []).filter((i) => Number(i.cantidad) > 0 && (i.descripcion || i.codigo)); let enStock = 0;
    if (its.length) {
      const pr = await sb.from("productos").select("id,nombre,codigo,activo").eq("empresa_id", emp.id), prods = (pr.data || []).filter((p) => p.activo !== false);
      for (const i of its) {
        const c = gxLimpio(i.codigo), d = gxLimpio(i.descripcion), p = prods.find((q) => c && gxLimpio(q.codigo) === c) || prods.find((q) => d && gxLimpio(q.nombre) === d);
        const base = { factura_venta_id: fv.data.id, cantidad: Number(i.cantidad), precio_unit: Number(i.precio_unit) || 0 };
        const e = p ? (await sb.from("factura_items").insert({ ...base, producto_id: p.id })).error : "sin producto";
        if (e) await sb.from("factura_items").insert({ ...base, descripcion: String(i.descripcion || i.codigo).slice(0, 200) }); else enStock++;
      }
    }
    let ctl = ""; try {
      const v2 = (await sb.from("facturas_venta").select("control").eq("id", fv.data.id).maybeSingle()).data, rv = (await sb.from("remitos_venta").select("id,numero").eq("factura_id", fv.data.id).limit(1)).data?.[0];
      if (rv) { const ri = (await sb.from("factura_items").select("cantidad,precio_unit,producto_id,productos(nombre,codigo)").eq("remito_venta_id", rv.id)).data || []; enStock = 0; const dif = gxComparar(its, ri.map((i) => ({ descripcion: i.productos?.nombre || "", codigo: i.productos?.codigo || "", cantidad: i.cantidad, precio_unit: i.precio_unit })), "la factura", "el remito"); ctl = `<div style="margin-top:8px">🔗 Es la factura de la entrega <b>R-${String(rv.numero).padStart(8, "0")}</b>: reemplaza lo que había quedado a cobrar (los cobros pasaron a esta factura y el stock no se descuenta dos veces).</div>` + htmlControl(dif, "La factura y el remito"); }
      if (v2?.control && !/^Coincide/.test(v2.control)) ctl += `<div style="margin-top:6px;padding:8px 10px;border-radius:8px;background:#fff4e0">⚠️ ${esc(v2.control)}</div>`;
    } catch {}
    return { ok: true, id: fv.data.id, html: `<b>💰 ${nc ? "Nota de crédito EMITIDA" : "Factura EMITIDA"} — cargada sola en Ventas.</b> La hizo <b>${esc(emp.nombre)}</b> a <b>${esc(cli.nombre)}</b>${cliNuevo ? " (cliente nuevo, dado de alta)" : ""}: ${esc(tipo)} ${esc(x.numero || "")} por <b>${esc(fmt(total, fila.moneda))}</b>. ${nc ? "Resta de lo facturado y de lo que te deben." : "Quedó para cobrar."}${enStock ? ` 📦 El stock no se toca con la factura: la mercadería ${nc ? "vuelve" : "sale"} con el remito.` : ""}${ctl}` };
  } catch (e) { return nada("Algo falló: " + String(e.message || e)); }
}
// Factura RECIBIDA de un proveedor → Proveedores (a pagar e IVA; el stock entra con el remito, no con la factura)
async function crearCompraAuto(x, emp, jpg, yo) {
  const nada = (motivo) => ({ ok: false, motivo });
  if (!emp) return nada("No pude saber a cuál de nuestras empresas le facturaron.");
  if (!puedeArea(yo, emp.id, "compras")) return nada(`Las facturas de proveedores de ${emp.nombre} las carga Compras.`);
  const total = Number(x.monto) || 0; if (!(total > 0)) return nada("No pude leer el total de la factura.");
  try {
    const pv = await sb.from("proveedores").select("id,nombre,cuit"), c2 = soloDig(x.cuit);
    let prov = (pv.data || []).find((q) => c2 && soloDig(q.cuit) === c2) || (pv.data || []).find((q) => x.proveedor && gxLimpio(q.nombre) === gxLimpio(x.proveedor)), provNuevo = false;
    if (prov && x.numero) { const d = await sb.from("facturas_prov").select("id").eq("proveedor_id", prov.id).eq("numero", x.numero).neq("estado", "rechazada").limit(1); if (d.data?.length) return { ok: true, dup: true, html: `<b>Esta factura ${esc(x.numero)} de ${esc(prov.nombre)} ya estaba cargada en Proveedores.</b> No la cargué de nuevo.` }; }
    if (!prov) { if (!x.proveedor) return nada("No pude leer quién hizo la factura."); const n = await sb.from("proveedores").insert({ nombre: x.proveedor, cuit: x.cuit || null, condicion_iva: x.condicion_iva || null }).select().single(); if (n.error) return nada("No pude dar de alta al proveedor: " + n.error.message); prov = n.data; provNuevo = true; }
    const foto = await gxSubirFoto(jpg, "prov"), iva = Math.min(Number(x.iva) || 0, total);
    const fp = await sb.from("facturas_prov").insert({ proveedor_id: prov.id, empresa_id: emp.id, tipo: x.tipo || null, numero: x.numero || null, fecha: x.fecha || hoy(), vencimiento: x.vencimiento || null, monto: total, moneda: x.moneda || "ARS", iva: iva || null, concepto: x.concepto || null, foto_path: foto }).select().single();
    if (fp.error) return nada("No pude cargarla en Proveedores: " + fp.error.message.replace(/^.*?: /, ""));
    const its = (Array.isArray(x.items) ? x.items : []).filter((i) => Number(i.cantidad) > 0 && (i.descripcion || i.codigo));
    let enStock = 0; if (its.length) { const e = await sb.from("factura_items").insert(its.map((i) => ({ factura_prov_id: fp.data.id, producto_id: null, descripcion: String(i.descripcion || i.codigo).slice(0, 200), codigo: i.codigo || null, unidad: i.unidad || null, cantidad: Number(i.cantidad), precio_unit: Number(i.precio_unit) || 0, nuevo: i.es_mercaderia !== false }))); if (!e.error) enStock = its.length; }
    const f2 = (await sb.from("facturas_prov").select("oc_id").eq("id", fp.data.id).maybeSingle()).data;
    const oc = f2?.oc_id ? (await sb.from("ordenes_compra").select("id,numero,items,remito_path,op_numero,op_aprobada,origen,condiciones").eq("id", f2.oc_id).maybeSingle()).data : null;
    let ctl = "", stockTxt = enStock ? ` 📦 El stock no se toca con la factura: ${enStock === 1 ? "el producto entra" : "los " + enStock + " productos entran"} cuando llegue el remito.` : "";
    if (oc) {
      const delRemito = oc.remito_path && oc.origen !== "factura";
      if (delRemito && enStock) stockTxt = " 📦 La mercadería ya había entrado al stock con el remito.";
      if (oc.origen !== "factura") { const dif = gxComparar(its, oc.items, "la factura", delRemito ? "el remito" : "la orden de compra"); ctl = htmlControl(dif, "La factura y " + (delRemito ? "el remito" : "la orden de compra")); await sb.from("ordenes_compra").update({ control: dif.length ? "Factura vs " + (delRemito ? "remito" : "OC") + ": " + dif.join(" · ") : "Factura coincide con " + (delRemito ? "el remito" : "la OC") }).eq("id", oc.id); }
    }
    const pago = oc?.op_numero ? `💸 Como la mercadería ya llegó, salió la <b>orden de pago ${esc(oc.op_numero)}</b>${oc.op_aprobada ? "" : " para aprobar"}.` : oc && its.length ? `🚚 Todavía no llegó la mercadería: <b>el pago se habilita cuando llegue el remito</b> (sale la orden de pago sola).` : "Quedó para pagar.";
    return { ok: true, id: fp.data.id, html: `<b>🏭 Factura RECIBIDA — cargada sola en Proveedores.</b> La hizo <b>${esc(prov.nombre)}</b>${provNuevo ? " (proveedor nuevo, dado de alta)" : ""} a <b>${esc(emp.nombre)}</b>: ${esc(x.tipo || "")} ${esc(x.numero || "")} por <b>${esc(fmt(total, x.moneda || "ARS"))}</b>${oc ? `, en la orden de compra <b>${esc(oc.numero)}</b>` : ""}${x.vencimiento ? " (vence " + esc(fechaLinda(x.vencimiento)) + ")" : ""}. Suma al crédito de IVA.${stockTxt}<div style="margin-top:8px">${pago}</div>${ctl}` };
  } catch (e) { return nada("Algo falló: " + String(e.message || e)); }
}
// ¿A cuál de nuestras empresas le facturaron? (CUIT del receptor, si no por nombre)
function empresaReceptora(x, empresas) {
  const c = soloDig(x.receptor_cuit); return (c && empresas.find((e) => soloDig(e.cuit) === c)) || empresaPorNombre(x.receptor, empresas) || empresaPorNombre(x.empresa, empresas) || null;
}

/* ---------- Eliminar un comprobante deshaciendo todo lo que movió (stock, a cobrar/pagar, tesorería, IVA) ---------- */
// tipo: gasto | venta | compra | remito_salida | remito_entrada | cobranza. Devuelve {ok} o {ok:false, motivo}
async function eliminarComprobante(tipo, f, yo, motivo = "") {
  const m = "Eliminado por " + (yo?.nombre || "usuario") + (motivo ? ": " + motivo : ""), limpia = (e) => String(e?.message || e).replace(/^.*?: /, "");
  const hecho = (r) => (r.error ? { ok: false, motivo: limpia(r.error) } : r.data && !r.data.length ? { ok: false, motivo: "No tenés permiso para eliminarlo." } : { ok: true });
  try {
    if (tipo === "gasto") {
      if (f.usuario_id === yo.id && ["pendiente", "observado"].includes(f.estado) && yo.rol !== "admin") return hecho(await sb.from("gastos").delete().eq("id", f.id).select("id"));
      return hecho(await sb.from("gastos").update({ estado: "rechazado", motivo: m, revisado_por: yo.id, revisado_en: new Date().toISOString() }).eq("id", f.id).select("id"));
    }
    if (tipo === "venta") {
      if (f.cae) return { ok: false, motivo: "Tiene CAE de ARCA: no se elimina, se hace una nota de crédito." };
      if (Number(f.cobrado) > 0) return { ok: false, motivo: "Tiene cobranzas: eliminá primero esas cobranzas (pestaña Cobranzas)." };
      return hecho(await sb.from("facturas_venta").update({ estado: "anulada", concepto: [f.concepto, "(" + m + ")"].filter(Boolean).join(" ") }).eq("id", f.id).select("id"));
    }
    if (tipo === "compra") {
      if (Number(f.pagado) > 0) return { ok: false, motivo: "Ya tiene pagos cargados: eliminá primero esos pagos en Proveedores." };
      return hecho(await sb.from("facturas_prov").update({ estado: "rechazada", motivo: m }).eq("id", f.id).select("id"));
    }
    if (tipo === "remito_salida") return hecho(await sb.from("remitos_venta").update({ estado: "anulado" }).eq("id", f.id).select("id"));
    if (tipo === "remito_entrada") { const r = await sb.rpc("quitar_remito_oc", { p_oc: f.id }); return r.error ? { ok: false, motivo: /function|schema cache/i.test(r.error.message) ? "Falta instalar comprobantes.sql en Supabase." : limpia(r.error) } : { ok: true }; }
    if (tipo === "cobranza") return hecho(await sb.from("cobranzas").delete().eq("id", f.id).select("id"));
    return { ok: false, motivo: "Tipo desconocido." };
  } catch (e) { return { ok: false, motivo: limpia(e) }; }
}
const QUE_DESHACE = {
  gasto: "Sale de las rendiciones y de los totales.",
  venta: "Deja de sumar a ventas, a cobrar y al IVA; si tenía productos, vuelven al stock (una NC: se descuentan de nuevo).",
  compra: "Deja de sumar a pagar y al crédito de IVA; si tenía productos, salen del stock.",
  remito_salida: "La mercadería vuelve al stock.",
  remito_entrada: "La mercadería que entró con ese remito sale del stock y la orden de compra vuelve a quedar abierta.",
  cobranza: "La factura vuelve a quedar a cobrar y se borra el movimiento en Tesorería."
};
// Ventanita de confirmación (sin alert del navegador). Resuelve con el motivo o null si cancela
function confirmarEliminar(titulo, tipo) {
  return new Promise((ok) => {
    const ov = document.createElement("div"); ov.className = "prevx";
    ov.innerHTML = `<div class="prevbox" style="max-width:480px"><h2 style="font-size:22px;margin:0">🗑️ ¿Eliminar ${esc(titulo)}?</h2><p style="margin:6px 0">${esc(QUE_DESHACE[tipo] || "")}</p>
     <label for="elMot">¿Por qué? (opcional)</label><input id="elMot" placeholder="Ej.: estaba duplicado, era de otra empresa">
     <div style="display:flex;gap:8px;margin-top:12px"><button class="btn pri" id="elSi" type="button" style="background:#c0260a;border-color:#c0260a">Sí, eliminar</button><button class="btn" id="elNo" type="button">Cancelar</button></div></div>`;
    document.body.appendChild(ov);
    ov.querySelector("#elSi").onclick = () => { const v = ov.querySelector("#elMot").value.trim(); ov.remove(); ok(v); };
    ov.querySelector("#elNo").onclick = () => { ov.remove(); ok(null); };
  });
}

/* ---------- En todas las pantallas de la Central: "📷 Subir comprobante" y "📂 Comprobantes" arriba ---------- */
(function barraComprobantes() {
  if (!/(admin|proveedores|ventas|tesoreria|stock|contabilidad|empresa|comprobantes)\.html/.test(location.pathname)) return;
  const bar = document.querySelector(".bar"); if (!bar || document.getElementById("bSubirComp")) return;
  const st = document.createElement("style"); st.textContent = ".bcomp{color:#fff;font-weight:700;border:1px solid rgba(255,255,255,.7);border-radius:10px;padding:7px 12px;text-decoration:none;font-size:14px;white-space:nowrap;background:rgba(255,255,255,.12);cursor:pointer;font-family:inherit;min-height:38px;display:inline-flex;align-items:center}.bcomp:hover{background:rgba(255,255,255,.25)}@media(max-width:640px){.bcomp .tx{display:none}}"; document.head.appendChild(st);
  const sal = document.getElementById("salir"), ref = sal && sal.parentNode === bar ? sal : null;
  const sub = document.createElement("label"); sub.className = "bcomp"; sub.id = "bSubirComp"; sub.title = "Gasti reconoce solo qué es y lo manda a su lugar";
  sub.innerHTML = '📷<span class="tx">&nbsp;Subir comprobante</span><input type="file" accept="image/*,application/pdf" class="hide">';
  sub.querySelector("input").onchange = (e) => { const f = e.target.files[0]; if (f) pasarArchivo(f, f.name, "index.html"); };
  bar.insertBefore(sub, ref);
  if (!/comprobantes\.html/.test(location.pathname)) { const a = document.createElement("a"); a.className = "bcomp"; a.href = "comprobantes.html"; a.innerHTML = '📂<span class="tx">&nbsp;Comprobantes</span>'; bar.insertBefore(a, ref); }
})();

/* Markdown simple de las respuestas de Gasti → HTML (tablas, negritas, listas, títulos). Todo el texto pasa por esc(). */
function mdHtml(t) {
  const inl = (x) => esc(x).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
  const out = [], L = String(t || "").replace(/\r/g, "").split("\n");
  for (let i = 0; i < L.length; i++) {
    const l = L[i];
    if (/^\s*\|.*\|\s*$/.test(l) && /^\s*\|?\s*:?-{2,}/.test(L[i + 1] || "")) {
      const celdas = (x) => x.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
      const cab = celdas(l); i += 2; const filas = [];
      while (i < L.length && /^\s*\|.*\|\s*$/.test(L[i])) filas.push(celdas(L[i++])); i--;
      const num = (c) => /^[−\-+]?\s*(US)?\$?\s*[\d.,]+\s*[a-z%]{0,6}$/i.test(c);
      out.push(`<div style="overflow-x:auto"><table><thead><tr>${cab.map((c) => `<th>${inl(c)}</th>`).join("")}</tr></thead><tbody>${filas.map((f) => `<tr>${f.map((c) => `<td${num(c) ? ' class="n"' : ""}>${inl(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
    } else if (/^\s*[-*•]\s+/.test(l)) {
      const it = []; while (i < L.length && /^\s*[-*•]\s+/.test(L[i])) it.push(L[i++].replace(/^\s*[-*•]\s+/, "")); i--;
      out.push(`<ul>${it.map((x) => `<li>${inl(x)}</li>`).join("")}</ul>`);
    } else if (/^#{1,4}\s+/.test(l)) out.push(`<h3>${inl(l.replace(/^#+\s+/, ""))}</h3>`);
    else if (l.trim()) out.push(`<p>${inl(l)}</p>`);
  }
  return out.join("");
}

/* Barra de preguntas rápidas: "¿cuánto stock tengo?", "¿cuánto nos deben?"… Gasti responde con los datos que esta persona puede ver */
(function barraPreguntas() {
  const pag = location.pathname;
  if (/\/proveedor\//.test(pag) || !(/(admin|proveedores|ventas|tesoreria|stock|contabilidad|empresa|comprobantes|index)\.html$/.test(pag) || /\/$/.test(pag))) return;
  const EJ = ["¿Cuánto stock tengo?", "¿Cuánto nos deben los clientes?", "¿Qué tengo que pagar esta semana?", "¿Cuánta plata hay en los bancos?", "¿Cuánto se gastó este mes?", "¿Cuánto IVA vamos a pagar este mes?"];
  let intentos = 0;
  async function poner() {
    const bar = document.querySelector(".bar");
    if (!bar) { if (intentos++ < 40) setTimeout(poner, 250); return; }
    if (document.getElementById("gpreg")) return;
    try { const { data } = await sb.auth.getSession(); if (!data?.session) { if (intentos++ < 240) setTimeout(poner, 1500); return; } } catch (_) { return; }
    if (document.body.classList.contains("prov")) return;
    const st = document.createElement("style");
    st.textContent = `#gpreg{background:#fff;border-bottom:1px solid #e3e6ee;padding:10px max(4vw,16px);position:relative;z-index:30}
      #gpreg form{display:flex;gap:8px;max-width:900px;margin:0 auto}
      #gpreg input{flex:1;min-width:0;font-size:16px;padding:10px 14px;border:1.5px solid #c9cfdc;border-radius:12px;font-family:inherit}
      #gpreg input:focus{outline:none;border-color:var(--red,#1B7F4B)}
      #gpreg button{white-space:nowrap}
      #gpreg .ej{max-width:900px;margin:8px auto 0;display:flex;gap:6px;flex-wrap:wrap}
      #gpreg .ej button{background:#f1f3f8;border:1px solid #BFE3CE;border-radius:999px;padding:5px 11px;font-size:13px;cursor:pointer;font-family:inherit;color:#333}
      #gpreg .resp{max-width:900px;margin:10px auto 0;background:#f7f9fc;border:1px solid #BFE3CE;border-radius:12px;padding:12px 40px 12px 14px;white-space:pre-wrap;line-height:1.45;position:relative;font-size:15px}
      #gpreg .resp .x{position:absolute;top:6px;right:8px;background:none;border:0;font-size:20px;cursor:pointer;color:#666}
      #gpreg .resp .q{font-weight:700;margin-bottom:4px;color:#555;font-size:13px}
      body.prov #gpreg{display:none}
      #gpreg .resp{white-space:normal;max-height:70vh;overflow:auto}
      #gpreg .md p{margin:0 0 8px}#gpreg .md h3{font-size:16px;margin:10px 0 6px}#gpreg .md ul{margin:0 0 8px;padding-left:20px}
      #gpreg .md table{border-collapse:collapse;margin:6px 0 12px;font-size:14px;background:#fff;width:100%}
      #gpreg .md th{background:#E8F5EE;text-align:left;font-weight:700;padding:6px 8px;border:1px solid #BFE3CE;white-space:nowrap}
      #gpreg .md td{padding:5px 8px;border:1px solid #e6e9f0;vertical-align:top}
      #gpreg .md td.n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
      #gpreg .md tr:nth-child(even) td{background:#fafbfd}`;
    document.head.appendChild(st);
    const box = document.createElement("div"); box.id = "gpreg";
    box.innerHTML = `<form autocomplete="off"><input id="gpregQ" placeholder="💬 Preguntale a Gasti lo que quieras" aria-label="Pregunta para Gasti" maxlength="500"><button class="btn pri" type="submit">Preguntar</button></form>
      <div class="ej hide">${EJ.map((q) => `<button type="button">${esc(q)}</button>`).join("")}</div><div class="resp hide" aria-live="polite"></div>`;
    bar.after(box);
    const inp = box.querySelector("input"), ej = box.querySelector(".ej"), resp = box.querySelector(".resp");
    inp.onfocus = () => { if (resp.classList.contains("hide")) ej.classList.remove("hide"); };
    document.addEventListener("click", (e) => { if (!box.contains(e.target)) ej.classList.add("hide"); });
    ej.onclick = (e) => { const b = e.target.closest("button"); if (!b) return; inp.value = b.textContent; preguntar(); };
    box.querySelector("form").onsubmit = (e) => { e.preventDefault(); preguntar(); };
    let ocupado = false;
    async function preguntar() {
      const q = inp.value.trim(); if (!q || ocupado) return;
      ocupado = true; ej.classList.add("hide"); resp.classList.remove("hide");
      resp.innerHTML = `<div class="q">${esc(q)}</div><span class="spin"></span> Gasti está mirando los números…`;
      let txt;
      try {
        const { data, error } = await sb.functions.invoke("leer-ticket", { body: { modo: "pregunta", pregunta: q } });
        if (error) { let m = ""; try { m = (await error.context.json()).error; } catch (_) {} throw new Error(m || "No pude responder ahora. Probá de nuevo en un rato."); }
        txt = data?.respuesta || "No encontré una respuesta.";
      } catch (x) { txt = "⚠️ " + (x.message || x); }
      resp.innerHTML = `<button class="x" type="button" aria-label="Cerrar">×</button><div class="q">${esc(q)}</div><div class="md">${mdHtml(txt)}</div>`;
      resp.querySelector(".x").onclick = () => { resp.classList.add("hide"); inp.value = ""; };
      ocupado = false;
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", poner); else poner();
})();

/* Menú a la derecha (pantallas grandes): acciones de la barra azul + solapas de la pantalla, todo en una columna fija a la derecha */
(function menuDerecha() {
  if (!/(admin|proveedores|ventas|tesoreria|stock|contabilidad|empresa|comprobantes)\.html$/.test(location.pathname)) return;
  const st = document.createElement("style");
  st.textContent = `#gmenu{display:none}
  @media (min-width:1000px){
    body.gmenu-on{padding-right:250px}
    #gmenu{display:block;position:fixed;top:0;right:0;bottom:0;width:250px;background:#fff;border-left:1px solid #e3e6ee;overflow-y:auto;padding:16px 14px 24px;z-index:40;box-shadow:-4px 0 18px rgba(0,0,0,.04)}
    #gmenu h4{margin:14px 4px 6px;font:700 12px "Instrument Sans",sans-serif;text-transform:uppercase;letter-spacing:.06em;color:#7a8194}
    #gmenu h4:first-child{margin-top:0}
    #gmenu .acc{display:flex;flex-direction:column;gap:6px}
    #gmenu .acc > a,#gmenu .acc > button,#gmenu .acc > label{display:flex;align-items:center;justify-content:flex-start;width:100%;box-sizing:border-box;color:#111!important;background:#f4f6fb!important;border:1px solid #BFE3CE!important;border-radius:10px!important;padding:9px 12px!important;min-height:40px;text-decoration:none;font:600 15px "Instrument Sans",sans-serif!important;cursor:pointer;white-space:normal}
    #gmenu .acc > a:hover,#gmenu .acc > button:hover,#gmenu .acc > label:hover{background:#e8ecf6}
    #gmenu .acc .tx{display:inline!important}
    #gmenu .tabs{flex-direction:column;flex-wrap:nowrap;gap:4px;margin:0}
    #gmenu .tabs button,#gmenu .tabs a.tablink{width:100%;justify-content:flex-start;text-align:left;border-radius:10px;min-height:40px;box-sizing:border-box}
    #gmenu .tabs > span{margin:6px 4px 0!important}
    #gmenu .hide{display:none!important}
    #gmenu #salir{margin-top:14px;background:#fff!important;color:#b42318!important;border-color:#f0c9c4!important}
  }`;
  document.head.appendChild(st);
  function armar() {
    const bar = document.querySelector(".bar"); if (!bar) return setTimeout(armar, 200);
    let m = document.getElementById("gmenu");
    if (!m) {
      m = document.createElement("aside"); m.id = "gmenu"; m.setAttribute("aria-label", "Menú");
      m.innerHTML = '<h4>Acciones</h4><div class="acc" id="gmAcc"></div><h4 id="gmTabsT" class="hide">En esta pantalla</h4><div id="gmTabs"></div><div class="acc" id="gmFin"></div>';
      document.body.appendChild(m);
    }
    const grande = matchMedia("(min-width:1000px)").matches;
    document.body.classList.toggle("gmenu-on", grande);
    if (!grande) return;
    // Botones de la barra azul (Central, Subir comprobante, Comprobantes, Asesores…) → columna derecha; Salir al final
    [...bar.children].forEach((el) => { if (el.matches("a, button, label")) (el.id === "salir" ? m.querySelector("#gmFin") : m.querySelector("#gmAcc")).appendChild(el); });
    // Solapas de la pantalla: cada vez que la pantalla las vuelve a dibujar, se mudan a la derecha (conservan sus clics)
    const t = [...document.querySelectorAll(".tabs")].find((x) => !m.contains(x));
    if (t) { const box = m.querySelector("#gmTabs"); box.innerHTML = ""; box.appendChild(t); m.querySelector("#gmTabsT").classList.remove("hide"); }
  }
  const go = () => { armar(); new MutationObserver(() => { const bar = document.querySelector(".bar"); if ((bar && [...bar.children].some((el) => el.matches("a, button, label"))) || [...document.querySelectorAll(".tabs")].some((x) => !document.getElementById("gmenu")?.contains(x))) armar(); }).observe(document.body, { childList: true, subtree: true }); };
  let ancho = matchMedia("(min-width:1000px)").matches;
  addEventListener("resize", () => { const a = matchMedia("(min-width:1000px)").matches; if (a !== ancho) location.reload(); });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go); else go();
})();

// Gasti McCoin espontáneo: una vez por día tira algo del clima (Buenos Aires) y del dólar. Sin IA, gratis.
async function gastiCharla() {
  const hoyK = new Date().toISOString().slice(0, 10);
  try { const c = JSON.parse(localStorage.getItem("gasti-charla") || "null"); if (c && c.d === hoyK) return c.txt; } catch {}
  const partes = [];
  const conTiempo = (p, ms = 5000) => Promise.race([p, new Promise((_, r) => setTimeout(() => r(new Error("tiempo")), ms))]);
  try {
    const w = await conTiempo(fetch("https://api.open-meteo.com/v1/forecast?latitude=-34.61&longitude=-58.38&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=America%2FArgentina%2FBuenos_Aires&forecast_days=1").then((r) => r.json()));
    const t = Math.round(w.current.temperature_2m), mx = Math.round(w.daily.temperature_2m_max[0]), ll = w.daily.precipitation_probability_max[0], c = w.current.weather_code;
    const cielo = c === 0 ? "despejado" : c <= 3 ? "algo nublado" : c <= 48 ? "con niebla" : c <= 67 || (c >= 80 && c <= 82) ? "lloviendo" : c >= 95 ? "con tormenta" : "raro";
    let f = `En Buenos Aires hay ${t}° y está ${cielo} (máxima ${mx}°).`;
    if (ll >= 60 && cielo !== "lloviendo") f += " Va a llover: llevá paraguas, que en Dublín lo aprendemos de chicos ☔.";
    else if (mx >= 32) f += " Un calor que en Irlanda no conocemos 🥵.";
    else if (mx <= 10) f += " Fresco como en casa, me gusta 🧥.";
    partes.push(f);
  } catch {}
  try {
    const d = await conTiempo(fetch("https://dolarapi.com/v1/dolares").then((r) => r.json()));
    const of = d.find((x) => x.casa === "oficial"), bl = d.find((x) => x.casa === "blue"), mep = d.find((x) => x.casa === "bolsa");
    const n = (v) => "$ " + Math.round(v).toLocaleString("es-AR");
    if (of) partes.push(`Dólar oficial ${n(of.venta)}${mep ? `, MEP ${n(mep.venta)}` : ""}${bl ? ` y blue ${n(bl.venta)}` : ""}.`);
  } catch {}
  const txt = partes.join(" ");
  if (txt) localStorage.setItem("gasti-charla", JSON.stringify({ d: hoyK, txt }));
  return txt;
}
// En la Central y los módulos: la primera vez del día, Gasti saluda con el momento + clima y dólar
async function gastiSaludoDelDia() {
  const k = "gasti-saludo-" + new Date().toISOString().slice(0, 10); if (localStorage.getItem(k)) return;
  const txt = [GASTI_MOM.txt, await gastiCharla()].filter(Boolean).join(" ");
  if (!txt) return;
  localStorage.setItem(k, "1");
  gastiAnimo(GASTI_MOM.x === "x-birra" ? "birra" : GASTI_MOM.x === "x-cafe" ? "cafe" : "risa", 5000);
  toast("🍀 Gasti McCoin: " + txt, 9000);
}
