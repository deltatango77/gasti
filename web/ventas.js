/* Gasti · Ventas: clientes, facturas de venta y cobranzas por empresa */
{
$("gs").innerHTML = GASTI_SVG; setTimeout(() => gastiSaludoDelDia().catch(() => {}), 1500);
const main = $("main");
let ctasTes = [], productos = [], itemsOk = false, remitos = [], remitosOk = false;
let ses = null, yo = null, empresas = [], clis = [], fvs = [], cobs = [], tab = new URLSearchParams(location.search).get("tab") || "facturas";
const F = { empresa: "", estado: "abiertas", cli: "", desde: hoy().slice(0, 8) + "01", hasta: hoy() };
const TIPOS = ["Factura A", "Factura B", "Factura C", "Factura E", "Nota de crédito A", "Nota de crédito B", "Nota de crédito C", "Nota de débito A", "Nota de débito B", "Nota de débito C"];
const nomEmp = (id) => empresas.find((e) => e.id === Number(id))?.nombre || "";
const cli = (id) => clis.find((c) => c.id === Number(id)) || {};
const esAdmin = () => yo?.rol === "admin";
const puedeCargar = (emp) => puedeArea(yo, emp, "ventas");
const puedeCobrar = (emp) => puedeArea(yo, emp, "tesoreria");
const misEmpresas = () => empresasVisibles(yo, empresas);
const esNC = (f) => f.tipo.startsWith("Nota de crédito");
const saldo = (f) => (f.estado !== "emitida" || esNC(f) ? 0 : Math.max(0, Number(f.total) - Number(f.cobrado || 0)));
const numero = (v) => { let t = String(v || "").trim().replace(/[^\d.,-]/g, ""); if (t.includes(",")) t = t.replace(/\./g, "").replace(",", "."); else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, ""); return Number(t) || 0; };
const sumaPorMon = (l, f) => { const t = {}; l.forEach((x) => (t[x.moneda] = (t[x.moneda] || 0) + f(x))); return Object.keys(t).length ? Object.entries(t).map(([m, v]) => fmt(v, m)).join(" + ") : fmt(0); };
const diasA = (d) => Math.round((new Date(d + "T12:00:00") - new Date(hoy() + "T12:00:00")) / 864e5);
const nroFact = (f) => f.tipo === "Remito" ? "R-" + String(f.numero || 0).padStart(8, "0") + " (entrega, falta la factura)" : f.numero ? String(f.punto_venta || 0).padStart(5, "0") + "-" + String(f.numero).padStart(8, "0") : "sin número";
const estadoF = (f) => f.estado === "anulada" ? '<span class="badge b-rechazado">Anulada</span>' : esNC(f) ? '<span class="badge b-observado">Nota de crédito</span>' : saldo(f) === 0 ? '<span class="badge b-aprobado">Cobrada</span>' : Number(f.cobrado) > 0 ? '<span class="badge b-observado">Cobrada en parte</span>' : '<span class="badge b-pendiente">A cobrar</span>';
const dec = (v) => (v ? String(v).replace(".", ",") : "");

async function iniciar() {
  if (!sb) { main.innerHTML = '<div class="card"><p>Falta configurar config.js.</p></div>'; return; }
  const { data } = await sb.auth.getSession(); ses = data.session;
  if (!ses) return montarLogin(main, (s) => { ses = s; iniciar(); });
  $("salir").classList.remove("hide");
  if (necesitaClave(ses)) return crearClave(main, async () => { const r = await sb.auth.getSession(); ses = r.data.session; iniciar(); });
  const { data: p } = await sb.from("perfiles").select("*").eq("id", ses.user.id).maybeSingle(); yo = p;
  if (!yo || !ROLES_ERP.includes(yo.rol)) { main.innerHTML = '<div class="card"><h2>Sin permiso</h2><p>Ventas lo ven el administrador, los gerentes, la contadora y los niveles Compras, Tesorería y Ventas.</p></div>'; return; }
  const e = await sb.from("empresas").select("*").order("id"); empresas = e.data || [];
  F.empresa = empresaGuardada(misEmpresas()); await cargar(); render();
  barraEmpresa(misEmpresas(), (v) => { F.empresa = v; render(); });
  if (new URLSearchParams(location.search).get("escaneada")) { history.replaceState(null, "", "ventas.html"); abrirEscaneada(); }
  if (new URLSearchParams(location.search).get("cobro")) { const f = await tomarCompartido(); history.replaceState(null, "", "ventas.html?tab=cobranzas"); tab = "cobranzas"; render(); if (f) nuevaCobranza(null, f); return; }
  if (new URLSearchParams(location.search).has("compartido") && !new URLSearchParams(location.search).get("remito")) { const f = await tomarCompartido(); if (f) { tab = "facturas"; render(); escanearVenta(f); } }
  if (new URLSearchParams(location.search).get("remito")) { const f = await tomarCompartido(); history.replaceState(null, "", "ventas.html?tab=remitos"); tab = "remitos"; render(); abrirRemitoEscaneado(f ? await gxImagenJpeg(f, f.name) : null); }
}
async function cargar() {
  const [c, f, k] = await Promise.all([sb.from("clientes").select("*").order("nombre"), sb.from("facturas_venta").select("*").order("fecha", { ascending: false }).limit(10000), sb.from("cobranzas").select("*").order("fecha", { ascending: false }).limit(20000)]);
  if (c.error || f.error || k.error) { main.innerHTML = '<div class="card"><h2>Falta un paso</h2><p>Para usar Ventas hay que correr <b>supabase/ventas.sql</b> en Supabase.</p></div>'; throw new Error("sin tablas"); }
  clis = c.data || []; fvs = f.data || []; cobs = k.data || [];
  const ct = await sb.from("cuentas_tes").select("*").eq("activa", true).order("nombre"); ctasTes = ct.error ? [] : ct.data || [];
  const [pr, fi] = await Promise.all([sb.from("productos").select("id,empresa_id,nombre,codigo,unidad,costo,precio,activo").order("nombre"), sb.from("factura_items").select("id").limit(1)]);
  productos = pr.error ? [] : pr.data || []; itemsOk = !fi.error;
  const rv = await sb.from("remitos_venta").select("*").order("numero", { ascending: false }).limit(5000);
  remitosOk = !rv.error; remitos = rv.data || [];
}
function render() {
  const b = (t, n) => `<button data-t="${t}" class="${tab === t ? "on" : ""}">${n}</button>`;
  main.innerHTML = `<div class="tabs">${b("facturas", "Facturas a cobrar")}${b("cobranzas", "Cobranzas")}${remitosOk ? b("remitos", "🚚 Remitos de entrega") : ""}${b("clientes", "Clientes")}${esAdmin() ? b("arca", "🔌 Facturar con ARCA") : ""}</div><div id="tab"></div>`;
  main.querySelector(".tabs").onclick = (e) => { const t = e.target.dataset.t; if (t) { tab = t; F.cli = ""; render(); } };
  ({ facturas: vistaFacturas, cobranzas: vistaCobranzas, clientes: vistaClientes, arca: vistaArca, remitos: vistaRemitos }[tab] || vistaFacturas)();
}
const filtroEmp = () => `<div><label for="qEmp">Empresa</label><select id="qEmp"><option value="">Todas</option>${misEmpresas().map((e) => `<option value="${e.id}"${String(e.id) === F.empresa ? " selected" : ""}>${esc(e.nombre)}</option>`).join("")}</select></div>`;
const enEmp = (f) => (!F.empresa || String(f.empresa_id) === F.empresa) && misEmpresas().some((e) => e.id === f.empresa_id);

/* ------------------------------ FACTURAS ------------------------------ */
function vistaFacturas() {
  const T = $("tab"), carga = misEmpresas().some((e) => puedeCargar(e.id));
  const vivas = fvs.filter(enEmp), abiertas = vivas.filter((f) => saldo(f) > 0), venc = abiertas.filter((f) => f.vencimiento && diasA(f.vencimiento) < 0);
  const cobMes = cobs.filter((c) => c.fecha?.startsWith(mesActual()) && (!F.empresa || String(c.empresa_id) === F.empresa)).map((c) => ({ moneda: fvs.find((f) => f.id === c.factura_id)?.moneda || "ARS", v: Number(c.monto) }));
  const est = (f) => F.estado === "todas" || (F.estado === "abiertas" ? saldo(f) > 0 : F.estado === "cobradas" ? f.estado === "emitida" && !esNC(f) && saldo(f) === 0 : f.estado === "anulada");
  T.innerHTML = `${carga ? '<div style="margin-bottom:14px;display:flex;gap:8px;flex-wrap:wrap"><button class="btn pri" id="bNueva" type="button">➕ Nueva factura de venta</button><label class="btn" for="bEsc" style="cursor:pointer">📷 Escanear factura emitida</label><input id="bEsc" type="file" accept="image/*,application/pdf" class="hide"></div>' : ""}
   <div class="kpis"><div class="kpi main">A cobrar<b>${esc(sumaPorMon(abiertas, saldo))}</b></div><div class="kpi">Vencido<b style="color:${venc.length ? "#c0260a" : "inherit"}">${esc(sumaPorMon(venc, saldo))}</b></div><div class="kpi">Cobrado este mes<b>${esc(sumaPorMon(cobMes, (x) => x.v))}</b></div></div>
   <div class="filt card" style="grid-template-columns:repeat(2,minmax(0,1fr))">${filtroEmp()}
    <div><label for="qEst">Mostrar</label><select id="qEst">${Object.entries({ abiertas: "A cobrar", cobradas: "Cobradas", anuladas: "Anuladas", todas: "Todas" }).map(([k, v]) => `<option value="${k}"${k === F.estado ? " selected" : ""}>${v}</option>`).join("")}</select></div></div>
   <div id="lista"></div>`;
  const L = $("lista");
  if (!F.cli) {
    const l = clis.map((c) => { const fs = vivas.filter((f) => f.cliente_id === c.id), ab = fs.filter((f) => saldo(f) > 0); return { c, n: fs.filter(est).length, ab, venc: ab.filter((f) => f.vencimiento && diasA(f.vencimiento) < 0) }; })
      .filter((x) => x.n).sort((a, b) => b.venc.length - a.venc.length || b.ab.length - a.ab.length || a.c.nombre.localeCompare(b.c.nombre));
    L.innerHTML = `<h2 style="font-size:22px;margin:16px 0 6px">Buscá el cliente para ver sus facturas</h2><input id="qBus" placeholder="Nombre o CUIT del cliente" aria-label="Buscar cliente" style="margin-bottom:8px">
     ${l.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Cliente</th><th class="num">Facturas</th><th class="num">A cobrar</th><th class="num">Vencido</th><th></th></tr></thead><tbody id="cliF">
     ${l.map(({ c, n, ab, venc: v }) => `<tr data-c="${c.id}" data-n="${esc(c.nombre.toLowerCase())}" data-k="${esc((c.cuit || "").replace(/\D/g, ""))}" style="cursor:pointer"><td><b>${esc(c.nombre)}</b><div class="mut">${esc(c.cuit || "")}</div></td><td class="num">${n}</td><td class="num"><b>${esc(sumaPorMon(ab, saldo))}</b></td><td class="num"${v.length ? ' style="color:#c0260a"' : ""}>${v.length ? esc(sumaPorMon(v, saldo)) : "—"}</td><td><button class="btn sm" type="button">Ver facturas</button></td></tr>`).join("")}</tbody></table></div>`
      : `<p class="mut">${clis.length ? "No hay facturas con estos filtros." : "Todavía no hay clientes. Cargá la primera factura de venta y el cliente se crea ahí mismo."}</p>`}`;
    $("qBus").oninput = () => { const q = $("qBus").value.trim().toLowerCase(), qd = q.replace(/\D/g, ""); L.querySelectorAll("#cliF tr").forEach((tr) => tr.classList.toggle("hide", !!q && !(tr.dataset.n.includes(q) || (qd && tr.dataset.k.includes(qd))))); };
    $("cliF")?.addEventListener("click", (e) => { const tr = e.target.closest("tr[data-c]"); if (tr) { F.cli = tr.dataset.c; vistaFacturas(); } });
  } else {
    const c = cli(F.cli), l = vivas.filter((f) => String(f.cliente_id) === F.cli && est(f));
    L.innerHTML = `<div style="display:flex;gap:10px;flex-wrap:wrap;margin:16px 0 6px;align-items:center"><button class="btn sm" id="qVol" type="button">← Todos los clientes</button><h2 style="font-size:22px;margin:0;flex:1">${esc(c.nombre)} · facturas (${l.length})</h2><button class="btn sm" id="qFicha" type="button">📂 Ficha</button></div>
     ${l.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Comprobante</th><th>Empresa</th><th>Vence</th><th class="num">Total</th><th class="num">Saldo</th><th>Estado</th><th></th></tr></thead><tbody id="fvT">
     ${l.map((f) => { const d = f.vencimiento ? diasA(f.vencimiento) : null, pc = puedeCargar(f.empresa_id), pk = puedeCobrar(f.empresa_id);
       return `<tr data-id="${esc(f.id)}"><td><b>${esc(f.tipo)}</b> ${esc(nroFact(f))}<div class="mut">${esc(fechaLinda(f.fecha))}${f.cae ? " · CAE " + esc(f.cae) : ""}${f.concepto ? " · " + esc(f.concepto) : ""}</div>${f.control ? `<div style="font-size:12px;margin-top:2px">${/^Coincide/.test(f.control) ? "✅" : "⚠️"} ${esc(f.control)}</div>` : ""}</td><td>${esc(nomEmp(f.empresa_id))}</td>
        <td>${f.vencimiento ? esc(fechaLinda(f.vencimiento)) : "—"}${saldo(f) > 0 && d !== null ? `<div class="${d < 0 ? "venc" : "mut"}">${d < 0 ? "Vencida hace " + -d + " días" : d === 0 ? "Vence hoy" : "En " + d + " días"}</div>` : ""}</td>
        <td class="num">${esc(fmt(f.total, f.moneda))}</td><td class="num"><b>${esc(fmt(saldo(f), f.moneda))}</b></td><td>${estadoF(f)}</td>
        <td class="wide"><div class="acc">${pk && saldo(f) > 0 ? '<button class="btn sm pri" data-a="cobrar" type="button">Registrar cobranza</button>' : ""}<button class="btn sm" data-a="cobros" type="button">Cobranzas</button>${pc && !f.cae && f.estado !== "anulada" && f.tipo !== "Remito" ? '<button class="btn sm" data-a="editar" type="button">Editar</button>' : ""}${pc && !f.cae && f.estado === "emitida" && !Number(f.cobrado) ? '<button class="btn sm" data-a="anular" type="button">Anular</button>' : ""}</div></td></tr>`; }).join("")}
     </tbody></table></div>` : '<p class="mut">No hay facturas de este cliente con estos filtros.</p>'}`;
    $("qVol").onclick = () => { F.cli = ""; vistaFacturas(); };
    $("qFicha").onclick = () => fichaCliente(c);
    $("fvT")?.addEventListener("click", accionFactura);
  }
  $("qEmp").onchange = () => { F.empresa = $("qEmp").value; vistaFacturas(); };
  $("qEst").onchange = () => { F.estado = $("qEst").value; vistaFacturas(); };
  if (carga) $("bNueva").onclick = () => formFactura({ cliente_id: Number(F.cli) || null });
  if (carga) $("bEsc").onchange = (e) => { escanearVenta(e.target.files[0]); e.target.value = ""; };
}
async function accionFactura(e) {
  const a = e.target.dataset.a; if (!a) return; const tr = e.target.closest("tr"), f = fvs.find((x) => x.id === tr.dataset.id);
  if (a === "editar") return formFactura(f);
  if (a === "cobros") return verCobranzas(f);
  if (a === "anular") {
    if (tr.querySelector(".rech")) return;
    const d = document.createElement("div"); d.className = "rech"; d.innerHTML = '<span class="mut">¿Seguro?</span><button class="btn sm pri" type="button">Sí, anular</button>'; e.target.closest(".acc").after(d);
    d.querySelector("button").onclick = async () => { const { error } = await sb.from("facturas_venta").update({ estado: "anulada" }).eq("id", f.id); if (error) return toast(error.message.replace(/^.*?: /, ""), 5000); toast("Factura anulada."); await cargar(); vistaFacturas(); };
    return;
  }
  if (a === "cobrar") return nuevaCobranza(f);
  if (a === "cobrarViejo") {
    tr.querySelector(".rech")?.remove();
    const d = document.createElement("div"); d.className = "rech"; d.style.flexWrap = "wrap";
    d.innerHTML = `<input class="cM" inputmode="decimal" value="${esc(dec(saldo(f)))}" aria-label="Monto cobrado" style="max-width:130px"><select class="cMed" aria-label="Medio" style="max-width:150px;min-height:36px"><option>Transferencia</option><option>Cheque</option><option>E-cheq</option><option>Efectivo</option><option>Tarjeta</option><option>Retención</option></select><input class="cF" type="date" value="${hoy()}" aria-label="Fecha" style="max-width:150px"><input class="cR" placeholder="Nº de operación (opcional)" aria-label="Referencia" style="max-width:200px">${(() => { const l = ctasTes.filter((c) => c.empresa_id === f.empresa_id && c.moneda === f.moneda); return l.length ? `<select class="cCta" aria-label="Cuenta" style="max-width:220px;min-height:36px"><option value="">¿A qué cuenta entró?</option>${l.map((c) => `<option value="${c.id}">${c.tipo === "caja" ? "💵" : "🏦"} ${esc(c.nombre)}</option>`).join("")}</select>` : ""; })()}<button class="btn sm pri" type="button">Guardar cobranza</button>`;
    e.target.closest(".acc").after(d);
    d.querySelector("button").onclick = async () => {
      const monto = numero(d.querySelector(".cM").value); if (monto <= 0) return toast("Poné el monto.");
      const { error } = await sb.from("cobranzas").insert({ factura_id: f.id, empresa_id: f.empresa_id, monto, medio: d.querySelector(".cMed").value, fecha: d.querySelector(".cF").value || hoy(), referencia: d.querySelector(".cR").value.trim() || null, ...(Number(d.querySelector(".cCta")?.value) ? { cuenta_id: Number(d.querySelector(".cCta").value) } : {}) });
      if (error) return toast(error.message.replace(/^.*?: /, ""), 5000);
      toast("Cobranza registrada."); await cargar(); vistaFacturas();
    };
  }
}
function verCobranzas(f) {
  const l = cobs.filter((c) => c.factura_id === f.id), pc = puedeCobrar(f.empresa_id);
  const ov = document.createElement("div"); ov.className = "prevx";
  ov.innerHTML = `<div class="prevbox" style="max-width:640px"><div class="prevtop"><h2 style="font-size:22px;flex:1">Cobranzas · ${esc(cli(f.cliente_id).nombre || "")} ${esc(f.tipo)} ${esc(nroFact(f))}</h2><button class="btn sm" data-x type="button">Cerrar</button></div>
   ${l.length ? `<table><thead><tr><th>Fecha</th><th>Medio</th><th class="num">Monto</th><th></th></tr></thead><tbody>${l.map((c) => `<tr><td>${esc(fechaLinda(c.fecha))}</td><td>${esc([c.medio, c.referencia].filter(Boolean).join(" · "))}</td><td class="num">${esc(fmt(c.monto, f.moneda))}</td><td>${pc ? `<button class="btn sm" data-del="${c.id}" type="button">Borrar</button>` : ""}</td></tr>`).join("")}</tbody></table>` : '<p class="mut">Todavía no hay cobranzas.</p>'}
   <p><b>Total ${esc(fmt(f.total, f.moneda))}</b> · cobrado ${esc(fmt(f.cobrado, f.moneda))} · saldo ${esc(fmt(saldo(f), f.moneda))}</p></div>`;
  ov.onclick = async (e) => {
    if (e.target === ov || e.target.closest("[data-x]")) return ov.remove();
    const b = e.target.closest("[data-del]"); if (!b) return;
    const { error } = await sb.from("cobranzas").delete().eq("id", Number(b.dataset.del)); if (error) return toast(error.message);
    ov.remove(); toast("Cobranza borrada."); await cargar(); render();
  };
  document.body.appendChild(ov);
}
async function escanearVenta(file) {
  if (!file) return;
  $("tab").innerHTML = '<div class="leyendo"><span class="spin"></span>Gasti está leyendo la factura…</div>';
  let x;
  try { x = await gxLeerFactura(await gxImagenJpeg(file, file.name), empresas); } catch { toast("No pude leer la factura. Cargala a mano.", 5000); return formFactura({}); }
  // Un REMITO no es una venta (aunque tenga precios): va a Remitos de entrega y mueve el stock
  if (x.clase === "remito" || /remito/i.test(String(x.tipo || ""))) { toast("📤 Es un remito, no una factura: lo cargo como remito.", 5000); tab = "remitos"; history.replaceState(null, "", "ventas.html?tab=remitos"); render(); return subirRemitoFoto(file); }
  const emp = facturaEsNuestra(x, empresas);
  if (!emp) {
    $("tab").innerHTML = `<div class="card" style="max-width:640px"><h2 style="font-size:22px">Esta factura es de un proveedor</h2>
     <p>La emitió <b>${esc(x.proveedor || "otra empresa")}</b>${x.cuit ? " (CUIT " + esc(x.cuit) + ")" : ""}, que no es una de nuestras empresas. Es una <b>compra</b>: cargala en 🏭 Proveedores, que suma a pagar y al IVA compras (la mercadería entra con el remito).</p>
     <p class="mut">Si es nuestra, revisá que la empresa tenga su CUIT cargado en la pestaña 🔌 Facturar con ARCA.</p>
     <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px"><a class="btn pri" href="proveedores.html" style="flex:1;text-align:center">🏭 Ir a Proveedores</a><button class="btn" id="vxIgual" type="button">Es nuestra igual</button><button class="btn" id="vxNo" type="button">Cancelar</button></div></div>`;
    $("vxNo").onclick = () => vistaFacturas();
    $("vxIgual").onclick = () => { guardarVentaEscaneada(x, misEmpresas()[0] || empresas[0]); abrirEscaneada(); };
    return;
  }
  guardarVentaEscaneada(x, emp); abrirEscaneada();
}
function abrirEscaneada() {
  let d; try { d = JSON.parse(sessionStorage.getItem("gasti-venta-escaneada") || "null"); } catch {} sessionStorage.removeItem("gasti-venta-escaneada");
  if (!d) return false;
  const cuit = soloDig(d.cliente?.cuit), c = cuit ? clis.find((k) => soloDig(k.cuit) === cuit) : clis.find((k) => d.cliente?.nombre && k.nombre.toLowerCase() === d.cliente.nombre.toLowerCase());
  const tipos = TIPOS.find((t) => t.toLowerCase() === String(d.tipo || "").toLowerCase());
  formFactura({ ...d, tipo: tipos || "", cliente_id: c?.id || null, _items: d.items, _cliNuevo: c ? null : d.cliente });
  return true;
}
function formFactura(d) {
  const ed = d.id ? d : null, emps = misEmpresas().filter((e) => puedeCargar(e.id));
  if (!emps.length) return toast("No tenés permiso para cargar facturas de venta.");
  const ultimo = (emp, tipo, pv) => Math.max(0, ...fvs.filter((f) => f.empresa_id === emp && f.tipo === tipo && Number(f.punto_venta) === pv && f.numero).map((f) => Number(f.numero)));
  $("tab").innerHTML = `<div class="card" style="max-width:760px"><h2 style="font-size:22px">${ed ? "Editar factura de venta" : "Nueva factura de venta"}</h2>
   <div class="aviso">Por ahora se registran las facturas que hacés en tu sistema de facturación o en la web de ARCA. Cuando conectemos cada empresa con ARCA, Gasti las va a emitir con CAE desde acá.</div>
   <div class="grid2"><div><label for="fEmp">Empresa que factura</label><select id="fEmp">${emps.map((e) => `<option value="${e.id}"${e.id === d.empresa_id ? " selected" : ""}>${esc(e.nombre)}</option>`).join("")}</select></div>
   <div><label for="fCli">Cliente</label><select id="fCli"><option value="">Elegí…</option>${clis.filter((c) => c.activo !== false || c.id === d.cliente_id).map((c) => `<option value="${c.id}"${c.id === d.cliente_id ? " selected" : ""}>${esc(c.nombre)}${c.cuit ? " · " + esc(c.cuit) : ""}</option>`).join("")}<option value="nuevo">➕ Cliente nuevo…</option></select></div></div>
   <div id="nvBox" class="hide grid2"><div><label for="nvNom">Razón social del cliente</label><input id="nvNom"></div><div><label for="nvCuit">CUIT</label><input id="nvCuit" inputmode="numeric"></div><div><label for="nvIva">Condición IVA</label><select id="nvIva"><option>Responsable Inscripto</option><option>Monotributo</option><option>Exento</option><option>Consumidor final</option></select></div><div><label for="nvMail">Mail</label><input id="nvMail" type="email"></div></div>
   <div class="grid2"><div><label for="fTipo">Comprobante</label><select id="fTipo">${TIPOS.map((t) => `<option${t === (d.tipo || "Factura A") ? " selected" : ""}>${t}</option>`).join("")}</select></div>
   <div style="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2fr);gap:8px"><div><label for="fPV">Punto de venta</label><input id="fPV" inputmode="numeric" value="${esc(d.punto_venta || "")}"></div><div><label for="fNum">Número</label><input id="fNum" inputmode="numeric" value="${esc(d.numero || "")}"></div></div>
   <div><label for="fFecha">Fecha</label><input id="fFecha" type="date" value="${esc(d.fecha || hoy())}"></div><div><label for="fVto">Vencimiento</label><input id="fVto" type="date" value="${esc(d.vencimiento || "")}"></div>
   <div><label for="fMon">Moneda</label><select id="fMon">${["ARS", "USD", "EUR"].map((m) => `<option${m === (d.moneda || "ARS") ? " selected" : ""}>${m}</option>`).join("")}</select></div><div id="cotBox" class="${(d.moneda || "ARS") === "ARS" ? "hide" : ""}"><label for="fCot">Cotización (pesos por unidad)</label><input id="fCot" inputmode="decimal" value="${esc(dec(d.cotizacion))}"></div>
   <div><label for="fNeto">Neto gravado</label><input id="fNeto" inputmode="decimal" value="${esc(dec(d.neto))}"></div><div><label for="fAli">Alícuota de IVA</label><select id="fAli">${["21", "10,5", "27", "0"].map((x) => `<option>${x}</option>`).join("")}</select></div>
   <div><label for="fIva">IVA</label><input id="fIva" inputmode="decimal" value="${esc(dec(d.iva))}"></div><div><label for="fOtros">Otros (percepciones, no gravado)</label><input id="fOtros" inputmode="decimal" value="${esc(dec(d.otros))}"></div>
   <div><label for="fTot">Total</label><input id="fTot" inputmode="decimal" value="${esc(dec(d.total))}" readonly style="font-weight:700"></div><div><label for="fCon">Concepto</label><input id="fCon" value="${esc(d.concepto || "")}" placeholder="Ej: venta de mercadería"></div></div>
   ${remitosOk ? '<div id="fRemBox" class="hide"><label for="fRem">Remito de esta venta (si la mercadería ya se entregó con remito, no se descuenta dos veces)</label><select id="fRem"></select></div>' : ""}
   <div id="fItems"></div>
   <div style="display:flex;gap:8px;margin-top:16px;flex-wrap:wrap"><button class="btn pri" id="fOk" type="button" style="flex:1">Guardar factura</button><button class="btn" id="fArca" type="button" disabled title="Se activa cuando la empresa esté conectada con ARCA">⚡ Emitir con ARCA (pronto)</button><button class="btn" id="fNo" type="button">Cancelar</button></div><p class="err" id="fErr"></p></div>`;
  const tot = () => { $("fTot").value = dec(Math.round((numero($("fNeto").value) + numero($("fIva").value) + numero($("fOtros").value)) * 100) / 100) || ""; };
  const calcIva = () => { $("fIva").value = dec(Math.round(numero($("fNeto").value) * numero($("fAli").value) * 100) / 10000) || ""; tot(); };
  const sugerir = () => { if (ed) return; const emp = Number($("fEmp").value), e = empresas.find((x) => x.id === emp); if (!$("fPV").value && e?.punto_venta) $("fPV").value = e.punto_venta; const pv = Number($("fPV").value); if (pv) $("fNum").value = ultimo(emp, $("fTipo").value, pv) + 1; };
  $("fNeto").oninput = calcIva; $("fAli").onchange = calcIva; $("fIva").oninput = tot; $("fOtros").oninput = tot;
  $("fEmp").onchange = () => { $("fPV").value = ""; sugerir(); }; $("fTipo").onchange = sugerir; $("fPV").onchange = () => { $("fNum").value = ""; sugerir(); };
  $("fMon").onchange = () => $("cotBox").classList.toggle("hide", $("fMon").value === "ARS");
  $("fCli").onchange = () => { $("nvBox").classList.toggle("hide", $("fCli").value !== "nuevo"); const c = cli($("fCli").value); if (!ed && c.condicion_iva) $("fTipo").value = /inscripto/i.test(c.condicion_iva) ? "Factura A" : "Factura B"; sugerir(); };
  if (!d.numero) sugerir();
  if (!ed && d._cliNuevo && d._cliNuevo.nombre) { $("fCli").value = "nuevo"; $("nvBox").classList.remove("hide"); $("nvNom").value = d._cliNuevo.nombre; $("nvCuit").value = d._cliNuevo.cuit || ""; if (d._cliNuevo.condicion_iva) { const o = [...$("nvIva").options].find((k) => k.text.toLowerCase() === d._cliNuevo.condicion_iva.toLowerCase()); if (o) $("nvIva").value = o.text; } }
  if (!ed && d.neto && !d.iva) calcIva();
  if (!ed && (d.neto || d.iva)) tot();
  if (!ed && d._items) toast("Revisá los datos que leyó Gasti y tocá Guardar.", 4000);
  const remOpts = () => {
    if (!remitosOk) return;
    const emp = Number($("fEmp").value), c = Number($("fCli").value), ya = ed ? remitos.find((r) => r.factura_id === ed.id) : null;
    const l = remitos.filter((r) => r.estado === "emitido" && r.empresa_id === emp && r.cliente_id === c && (!r.factura_id || r.factura_id === ed?.id));
    $("fRem").innerHTML = '<option value="">Sin remito</option>' + l.map((r) => `<option value="${r.id}"${ya && ya.id === r.id ? " selected" : ""}>R-${String(r.numero).padStart(8, "0")} · ${esc(fechaLinda(r.fecha))}</option>`).join("");
    $("fRemBox").classList.toggle("hide", !l.length);
  };
  remOpts(); $("fEmp").addEventListener("change", remOpts); $("fCli").addEventListener("change", remOpts);
  let det = null;
  const armarDet = (items) => { if (!itemsOk || !$("fItems")) return; det = detalleItems($("fItems"), { productos, empresa: () => $("fEmp").value, items, moneda: () => $("fMon").value, bloqueado: !!(ed && (ed.cae || ed.estado === "anulada")), usarTotal: (t) => { $("fNeto").value = dec(t); calcIva(); } }); };
  if (ed && itemsOk) sb.from("factura_items").select("*").eq("factura_venta_id", ed.id).order("id").then(({ data }) => armarDet(data || [])); else armarDet(d._items || []);
  $("fEmp").addEventListener("change", () => det?.refrescar());
  $("fMon").addEventListener("change", () => det?.refrescar());
  $("fNo").onclick = () => vistaFacturas();
  $("fOk").onclick = async () => {
    const err = (t) => { $("fErr").textContent = t; $("fOk").disabled = false; };
    const neto = numero($("fNeto").value), iva = numero($("fIva").value), otros = numero($("fOtros").value), total = Math.round((neto + iva + otros) * 100) / 100;
    if (total <= 0) return err("Poné el neto (y el IVA).");
    const it = det ? det.leer() : { items: [], cambio: false }; if (it.error) return err(it.error);
    const moneda = $("fMon").value, cotizacion = moneda === "ARS" ? null : numero($("fCot").value) || null;
    if (moneda !== "ARS" && !cotizacion) return err("Poné la cotización del día de la factura.");
    $("fOk").disabled = true;
    let cliente_id = Number($("fCli").value) || null;
    if ($("fCli").value === "nuevo") {
      const nombre = $("nvNom").value.trim(); if (!nombre) return err("Poné la razón social del cliente.");
      const { data, error } = await sb.from("clientes").insert({ nombre, cuit: $("nvCuit").value.trim() || null, condicion_iva: $("nvIva").value, email: $("nvMail").value.trim() || null }).select().single();
      if (error) return err("No se pudo crear el cliente: " + (/duplicate|unique/i.test(error.message) ? "ya existe uno con ese CUIT." : error.message));
      clis.push(data); cliente_id = data.id;
    }
    if (!cliente_id) return err("Elegí el cliente.");
    const fila = { empresa_id: Number($("fEmp").value), cliente_id, tipo: $("fTipo").value, punto_venta: Number($("fPV").value) || null, numero: Number($("fNum").value) || null, fecha: $("fFecha").value || hoy(), vencimiento: $("fVto").value || null, moneda, cotizacion, neto, iva, otros, total, concepto: $("fCon").value.trim() || null };
    const r = ed ? await sb.from("facturas_venta").update(fila).eq("id", ed.id).select().single() : await sb.from("facturas_venta").insert(fila).select().single();
    if (r.error) return err(/duplicate|unique/i.test(r.error.message) ? "Ya hay una factura con ese tipo, punto de venta y número en esa empresa." : "No se pudo guardar: " + r.error.message.replace(/^.*?: /, ""));
    let aviso = "";
    if (remitosOk && $("fRem").value) { const u = await sb.from("remitos_venta").update({ factura_id: r.data?.id || ed.id }).eq("id", $("fRem").value); if (u.error) aviso += " ⚠️ No se pudo vincular el remito: " + u.error.message.replace(/^.*?: /, ""); }
    if (det && (it.cambio || (!ed && it.items.length))) { const e2 = await guardarItems("factura_venta_id", r.data?.id || ed.id, it.items); if (e2) aviso = " ⚠️ El detalle de productos no se guardó: " + e2.message.replace(/^.*?: /, ""); }
    toast((ed ? "Factura actualizada." : "Factura cargada.") + aviso, aviso ? 8000 : 3000); F.cli = String(cliente_id); await cargar(); vistaFacturas();
  };
}

/* -------------------- REGISTRAR COBRANZA CON COMPROBANTE --------------------
   Un cobro puede ser COMBINADO: cheques, e-cheqs, transferencias (con foto o captura que Gasti lee) y efectivo.
   Se elige el cliente y a qué factura(s) va; el total se reparte entre las facturas y cada parte guarda su medio. */
const MEDIOS_COBRO = { Cheque: "📝 Cheque", "E-cheq": "💻 E-cheq", Transferencia: "🏦 Transferencia o pago", Efectivo: "💵 Efectivo" };
function nuevaCobranza(pre = null, archivo = null) {
  const emps = misEmpresas().filter((e) => puedeCobrar(e.id)); if (!emps.length) return toast("Tu nivel no registra cobranzas.");
  const C = { emp: pre ? pre.empresa_id : Number(F.empresa) && emps.some((e) => e.id === Number(F.empresa)) ? Number(F.empresa) : emps[0].id, cli: pre ? pre.cliente_id : "", fecha: hoy(), pagos: [], asig: {}, manual: false };
  const ov = document.createElement("div"); ov.className = "prevx"; document.body.appendChild(ov);
  const cerrar = () => ov.remove();
  const total = () => Math.round(C.pagos.reduce((t, p) => t + (Number(p.imp) || 0), 0) * 100) / 100;
  const nuevoPago = (medio) => ({ k: crypto.randomUUID(), medio, jpg: null, foto: "", imp: C.pagos.length ? 0 : pre ? saldo(pre) : 0, banco: "", numero: "", cobro: "", pagador: "", cuit: "", obs: "", cta: "" });
  const pend = () => fvs.filter((f) => f.empresa_id === C.emp && f.cliente_id === Number(C.cli) && saldo(f) > 0).sort((a, b) => a.fecha.localeCompare(b.fecha));
  const repartir = () => { let r = total(); C.asig = {}; const l = pre && !C.cli ? [] : pend(); if (pre && l.some((f) => f.id === pre.id)) { l.splice(l.findIndex((f) => f.id === pre.id), 1); l.unshift(pre); } for (const f of l) { if (r <= 0) break; const v = Math.min(r, saldo(f)); C.asig[f.id] = Math.round(v * 100) / 100; r -= v; } };
  // Lee la foto de un medio y completa sus datos (y el cliente, si se reconoce)
  const leer = async (p, file) => {
    if (!file) return; p.leyendo = true; form();
    try {
      p.jpg = await gxImagenJpeg(file, file.name); p.foto = URL.createObjectURL(p.jpg);
      const { data, error } = await sb.functions.invoke("leer-ticket", { body: { modo: "cobro", imagen: await gxB64(p.jpg), tipo: "image/jpeg", empresas: empresas.map((e) => e.nombre) } });
      if (error || !data?.datos) throw error || new Error("sin datos");
      const x = data.datos;
      if (x.medio && MEDIOS_COBRO[x.medio] && x.medio !== "Efectivo") p.medio = x.medio;
      if (Number(x.importe) > 0) p.imp = Number(x.importe);
      const cheque = p.medio !== "Transferencia";
      Object.assign(p, { banco: x.banco || "", numero: x.numero || "", cobro: x.fecha_cobro || (cheque ? x.fecha || "" : ""), pagador: x.pagador || "", cuit: x.pagador_cuit || "", obs: x.observaciones || "" });
      if (!cheque && x.fecha) C.fecha = x.fecha;
      if (!C.cli) {
        const cc = soloDig(x.pagador_cuit), pn = String(x.pagador || "").toLowerCase().trim();
        const c = clis.find((k) => cc && soloDig(k.cuit) === cc) || clis.find((k) => pn && (k.nombre.toLowerCase().includes(pn) || pn.includes(k.nombre.toLowerCase())));
        if (c) { C.cli = c.id; const o = fvs.find((f) => f.cliente_id === c.id && saldo(f) > 0 && emps.some((e) => e.id === f.empresa_id)); if (o && !pend().length) C.emp = o.empresa_id; }
      }
    } catch { toast("No pude leer el comprobante: completá los datos a mano.", 5000); }
    p.leyendo = false; if (!C.manual) repartir(); form();
  };
  const paso1 = () => {
    ov.innerHTML = `<div class="prevbox" style="max-width:640px"><div class="prevtop"><h2 style="font-size:24px;flex:1">¿Cómo pagó?</h2><button class="btn sm" data-x type="button">Cancelar</button></div>
     <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">${Object.entries(MEDIOS_COBRO).map(([k, v]) => `<button class="btn" data-m="${k}" type="button" style="min-height:70px;font-size:18px">${v}</button>`).join("")}</div>
     <p class="mut" style="margin:0">Si pagó combinado (por ejemplo, un cheque y el resto en efectivo), elegí el primero y después tocás "➕ Agregar otro medio".</p></div>`;
  };
  // Guarda en el estado lo que se tipeó antes de volver a dibujar
  const sync = () => {
    ov.querySelectorAll("[data-pago]").forEach((d) => { const p = C.pagos.find((x) => x.k === d.dataset.pago); if (!p) return; d.querySelectorAll("[data-c]").forEach((i) => { p[i.dataset.c] = i.dataset.c === "imp" ? numero(i.value) : i.value.trim(); }); });
    if ($("cbFec")) C.fecha = $("cbFec").value || hoy();
  };
  const tarjeta = (p, i) => {
    const cheque = p.medio === "Cheque" || p.medio === "E-cheq", ef = p.medio === "Efectivo", l = ctasTes.filter((c) => c.empresa_id === C.emp);
    const inp = (c, t, extra = "") => `<div><label>${t}</label><input data-c="${c}" value="${esc(c === "imp" ? dec(p.imp || "") : p[c] || "")}" ${extra}></div>`;
    return `<div data-pago="${p.k}" style="border:1px solid var(--line);border-radius:12px;padding:10px 12px;background:#fff">
     <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><b style="flex:1;font-size:16px">${i + 1}. ${MEDIOS_COBRO[p.medio]}</b>
      ${ef ? "" : `${p.leyendo ? '<span class="mut">Gasti está leyendo…</span>' : `<label class="btn sm" style="cursor:pointer">📷 ${p.foto ? "Otra foto" : "Sacar foto"}<input type="file" accept="image/*" capture="environment" class="hide" data-file="${p.k}"></label><label class="btn sm" style="cursor:pointer">📎 Subir captura o PDF<input type="file" accept="image/*,application/pdf" class="hide" data-file="${p.k}"></label>`}`}
      ${C.pagos.length > 1 ? `<button class="btn sm" data-quitar="${p.k}" type="button" aria-label="Quitar este medio">✕</button>` : ""}</div>
     <div style="display:grid;grid-template-columns:${p.foto ? "minmax(0,150px) " : ""}minmax(0,1fr);gap:12px;margin-top:4px">${p.foto ? `<img src="${p.foto}" alt="Comprobante" data-z="${p.foto}" style="width:100%;border-radius:8px;border:1px solid var(--line);cursor:zoom-in;align-self:start;margin-top:12px">` : ""}
     <div class="grid2" style="gap:0 10px">${inp("imp", "Importe", 'inputmode="decimal" class="cbImp"')}
      ${ef ? "" : inp("banco", "Banco") + inp("numero", cheque ? "Número de cheque" : "Número de operación") + `<div><label>${cheque ? "Fecha de pago del cheque" : "Fecha de acreditación"}</label><input type="date" data-c="cobro" value="${esc(p.cobro)}"></div>` + inp("pagador", cheque ? "Librador" : "Quién transfirió") + inp("cuit", "CUIT de quien paga")}
      <div><label>¿A qué cuenta entra?</label><select data-c="cta"><option value="">${l.length ? "Elegí la cuenta (opcional)" : "No hay cuentas en Tesorería"}</option>${l.map((c) => `<option value="${c.id}"${String(c.id) === String(p.cta) || (!p.cta && ((ef && c.tipo === "caja") || (cheque && /cheque|valores/i.test(c.nombre)))) ? " selected" : ""}>${c.tipo === "caja" ? "💵" : "🏦"} ${esc(c.nombre)} (${esc(c.moneda)})</option>`).join("")}</select></div></div></div>
     ${p.obs ? `<p class="mut" style="margin:4px 0 0">Gasti: ${esc(p.obs)}</p>` : ""}</div>`;
  };
  const form = () => {
    const cliOpts = clis.filter((c) => c.activo !== false).map((c) => `<option value="${c.id}"${c.id === Number(C.cli) ? " selected" : ""}>${esc(c.nombre)}${c.cuit ? " · " + esc(c.cuit) : ""}</option>`).join("");
    ov.innerHTML = `<div class="prevbox" style="max-width:900px"><div class="prevtop"><h2 style="font-size:24px;flex:1">Registrar cobranza</h2><button class="btn sm" data-x type="button">Cancelar</button></div>
     <div style="overflow:auto;display:flex;flex-direction:column;gap:10px">
     <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:0 10px">
      <div><label for="cbEmp">Empresa que cobra</label><select id="cbEmp">${emps.map((e) => `<option value="${e.id}"${e.id === C.emp ? " selected" : ""}>${esc(e.nombre)}</option>`).join("")}</select></div>
      <div><label for="cbCli">Cliente que paga</label><select id="cbCli"><option value="">Elegí el cliente…</option>${cliOpts}</select></div>
      <div><label for="cbFec">Fecha en que lo recibiste</label><input id="cbFec" type="date" value="${esc(C.fecha)}"></div></div>
     <h3 style="margin:6px 0 0;font-size:18px">¿Cómo pagó?</h3>
     ${C.pagos.map(tarjeta).join("")}
     <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><span class="mut">➕ Agregar otro medio:</span>${Object.entries(MEDIOS_COBRO).map(([k, v]) => `<button class="btn sm" data-add="${k}" type="button">${v}</button>`).join("")}</div>
     <h3 style="margin:6px 0 0;font-size:18px">¿Qué factura(s) paga?</h3><div id="cbFacts"></div></div>
     <div class="prevbot"><span id="cbTot" style="flex:1"></span><button class="btn pri" id="cbOk" type="button">Guardar cobranza</button></div><p class="err" id="cbErr"></p></div>`;
    facts();
    $("cbEmp").onchange = () => { sync(); C.emp = Number($("cbEmp").value); C.manual = false; repartir(); form(); };
    $("cbCli").onchange = () => { sync(); C.cli = $("cbCli").value; if (!pend().length) { const o = fvs.find((f) => f.cliente_id === Number(C.cli) && saldo(f) > 0 && emps.some((e) => e.id === f.empresa_id)); if (o) C.emp = o.empresa_id; } C.manual = false; repartir(); form(); };
    ov.oninput = (e) => { if (e.target.classList.contains("cbImp")) { sync(); tot(); } };
    $("cbOk").onclick = guardar;
  };
  const facts = () => {
    const l = pend();
    $("cbFacts").innerHTML = !C.cli ? '<p class="mut">Elegí el cliente para ver sus facturas a cobrar.</p>' : !l.length ? '<p class="mut">Este cliente no tiene facturas a cobrar en esta empresa.</p>'
      : `<div style="display:flex;gap:8px;margin-bottom:6px"><button class="btn sm" data-rep type="button">Repartir solo (las más viejas primero)</button></div><table><thead><tr><th></th><th>Factura</th><th>Fecha</th><th class="num">Saldo</th><th class="num">Aplica</th></tr></thead><tbody>${l.map((f) => `<tr data-f="${f.id}"><td><input type="checkbox" class="cbCk" aria-label="Elegir factura"${C.asig[f.id] ? " checked" : ""}></td><td>${esc(f.tipo)} ${esc(nroFact(f))}${f.vencimiento && f.vencimiento < hoy() ? ' <span class="badge b-rechazado">Vencida</span>' : ""}</td><td>${esc(fechaLinda(f.fecha))}</td><td class="num">${esc(fmt(saldo(f), f.moneda))}</td><td class="num"><input class="cbAp" inputmode="decimal" value="${esc(dec(C.asig[f.id] || ""))}" aria-label="Monto que aplica" style="max-width:130px;min-height:38px"></td></tr>`).join("")}</tbody></table>`;
    tot();
  };
  const tot = () => {
    const a = Object.values(C.asig).reduce((t, v) => t + (Number(v) || 0), 0), T = total(), dif = Math.round((T - a) * 100) / 100;
    $("cbTot").innerHTML = `Cobrado <b>${esc(fmt(T))}</b>${C.pagos.length > 1 ? ` (${C.pagos.length} medios)` : ""} · asignado ${esc(fmt(a))}${dif > 0.009 ? ` · <span style="color:#b7791f">quedan ${esc(fmt(dif))} sin asignar</span>` : dif < -0.009 ? ` · <span style="color:#c0260a">asignaste ${esc(fmt(-dif))} de más</span>` : " ✅"}`;
  };
  ov.onclick = (e) => {
    const t = e.target;
    if (t.closest("[data-x]")) return cerrar();
    const z = t.closest("[data-z]"); if (z) return zoom(z.dataset.z);
    const ad = t.closest("[data-add]"); if (ad) { sync(); C.pagos.push(nuevoPago(ad.dataset.add)); return form(); }
    const q = t.closest("[data-quitar]"); if (q) { sync(); C.pagos = C.pagos.filter((p) => p.k !== q.dataset.quitar); if (!C.manual) repartir(); return form(); }
    if (t.closest("[data-rep]")) { sync(); C.manual = false; repartir(); return facts(); }
    const m = t.closest("[data-m]"); if (m && !C.pagos.length) { C.pagos.push(nuevoPago(m.dataset.m)); if (!C.manual) repartir(); form(); }
  };
  ov.onchange = (e) => {
    const t = e.target;
    if (t.dataset.file) { sync(); const p = C.pagos.find((x) => x.k === t.dataset.file); return leer(p, t.files[0]); }
    if (t.classList.contains("cbImp")) { sync(); if (!C.manual) { repartir(); facts(); } else tot(); return; }
    const tr = t.closest("tr[data-f]"); if (!tr) return; const f = fvs.find((k) => k.id === tr.dataset.f); sync(); C.manual = true;
    if (t.classList.contains("cbCk")) { if (t.checked) { const ya = Object.entries(C.asig).filter(([k]) => k !== f.id).reduce((s, [, v]) => s + Number(v), 0); C.asig[f.id] = Math.max(0, Math.min(saldo(f), Math.round((total() - ya) * 100) / 100)) || saldo(f); } else delete C.asig[f.id]; facts(); }
    if (t.classList.contains("cbAp")) { const v = numero(t.value); if (v > 0) C.asig[f.id] = Math.min(v, saldo(f)); else delete C.asig[f.id]; facts(); }
  };
  // Reparte cada medio entre las facturas elegidas (en orden) y guarda una cobranza por cada parte
  async function guardar() {
    sync();
    const err = (t) => ($("cbErr").textContent = t);
    const asig = Object.entries(C.asig).filter(([, v]) => Number(v) > 0), suma = asig.reduce((t, [, v]) => t + Number(v), 0), T = total();
    if (!C.cli) return err("Elegí el cliente."); if (!(T > 0)) return err("Poné el importe de cada medio.");
    if (C.pagos.some((p) => !(Number(p.imp) > 0))) return err("Cada medio tiene que tener su importe (o quitalo con ✕).");
    if (!asig.length) return err("Elegí al menos una factura."); if (suma > T + 0.009) return err("Lo asignado supera lo cobrado.");
    $("cbOk").disabled = true; $("cbOk").textContent = "Guardando…";
    const lote = crypto.randomUUID(), filas = [];
    for (const p of C.pagos) {
      if (p.jpg) { p.path = ses.user.id + "/cobro-" + crypto.randomUUID() + ".jpg"; const up = await sb.storage.from("tickets").upload(p.path, p.jpg, { contentType: "image/jpeg" }); if (up.error) p.path = null; }
      p.resto = Number(p.imp);
    }
    for (const [fid, m] of asig) {
      const f = fvs.find((k) => k.id === fid); let falta = Math.round(Number(m) * 100) / 100;
      for (const p of C.pagos) {
        if (falta <= 0.004) break; if (p.resto <= 0.004) continue;
        const v = Math.round(Math.min(falta, p.resto) * 100) / 100; falta -= v; p.resto -= v;
        const tr = p.medio === "Transferencia", cta = Number(p.cta) || null;
        const ref = [p.banco, p.numero && (tr ? "Op. " : "Nº ") + p.numero, p.cobro && (tr ? "acred. " : "pago ") + fechaLinda(p.cobro), p.pagador].filter(Boolean).join(" · ") || null;
        filas.push({ base: { factura_id: fid, empresa_id: f.empresa_id, monto: v, medio: p.medio, fecha: C.fecha || hoy(), referencia: ref, ...(cta && ctasTes.find((c) => c.id === cta)?.moneda === f.moneda ? { cuenta_id: cta } : {}) },
          extra: { foto_path: p.path || null, pago_banco: p.banco || null, pago_numero: p.numero || null, pago_fecha_cobro: p.cobro || null, pago_emisor: p.pagador || null, pago_cuit: p.cuit || null, pago_lote: lote } });
      }
    }
    let r = await sb.from("cobranzas").insert(filas.map((x) => ({ ...x.base, ...x.extra }))), sinFoto = false;
    if (r.error && /column|pago_|foto_path/i.test(r.error.message)) { sinFoto = true; r = await sb.from("cobranzas").insert(filas.map((x) => x.base)); }
    if (r.error) { $("cbOk").disabled = false; $("cbOk").textContent = "Guardar cobranza"; return err("No se pudo guardar: " + r.error.message); }
    const nf = asig.length, conCta = filas.some((x) => x.base.cuenta_id);
    cerrar(); toast(`✅ Cobranza registrada: ${fmt(suma)} en ${nf} factura${nf === 1 ? "" : "s"}${C.pagos.length > 1 ? ` con ${C.pagos.length} medios` : ""}${conCta ? ", y entró en Tesorería" : ""}.${sinFoto && C.pagos.some((p) => p.path) ? " (Las fotos se guardan cuando corras cobros.sql.)" : ""}`, 6000);
    await cargar(); render();
  }
  if (archivo) { const p = nuevoPago("Transferencia"); C.pagos.push(p); form(); leer(p, archivo); } else paso1();
}

/* ------------------------------ COBRANZAS ------------------------------ */
function vistaCobranzas() {
  const T = $("tab");
  const l = cobs.filter((c) => c.fecha >= F.desde && c.fecha <= F.hasta && (!F.empresa || String(c.empresa_id) === F.empresa)).map((c) => ({ ...c, f: fvs.find((f) => f.id === c.factura_id) || {} }));
  const cobra = misEmpresas().some((e) => puedeCobrar(e.id));
  T.innerHTML = `${cobra ? '<div style="margin-bottom:14px;display:flex;gap:8px;flex-wrap:wrap"><button class="btn pri" id="bCobro" type="button">➕ Registrar cobranza</button><span class="mut" style="align-self:center">Cheque, e-cheq, transferencia o efectivo. Sacale una foto y elegí a qué factura va.</span></div>' : ""}<div class="filt card" style="grid-template-columns:repeat(3,minmax(0,1fr))">${filtroEmp()}<div><label for="qD">Desde</label><input id="qD" type="date" value="${esc(F.desde)}"></div><div><label for="qH">Hasta</label><input id="qH" type="date" value="${esc(F.hasta)}"></div></div>
   <div class="kpis"><div class="kpi main">Cobrado en el período<b>${esc(sumaPorMon(l.map((c) => ({ moneda: c.f.moneda || "ARS", v: Number(c.monto) })), (x) => x.v))}</b></div><div class="kpi">Cobranzas<b>${l.length}</b></div></div>
   ${l.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Fecha</th><th>Cliente</th><th>Empresa</th><th>Factura</th><th>Medio</th><th class="num">Monto</th></tr></thead><tbody>
   ${l.map((c) => `<tr><td>${esc(fechaLinda(c.fecha))}</td><td>${esc(cli(c.f.cliente_id).nombre || "")}</td><td>${esc(nomEmp(c.empresa_id))}</td><td>${esc((c.f.tipo || "") + " " + nroFact(c.f))}</td><td>${esc([c.medio, c.referencia].filter(Boolean).join(" · "))}${c.pago_fecha_cobro ? `<div class="mut">${c.medio === "Transferencia" ? "Acreditación" : "Se cobra el"} ${esc(fechaLinda(c.pago_fecha_cobro))}${c.pago_fecha_cobro > hoy() ? " ⏳" : ""}</div>` : ""}${c.pago_emisor ? `<div class="mut">${esc(c.pago_emisor)}</div>` : ""}${c.foto_path ? `<button class="btn sm" data-foto="${esc(c.foto_path)}" type="button" style="margin-top:4px">📷 Ver comprobante</button>` : ""}</td><td class="num"><b>${esc(fmt(c.monto, c.f.moneda || "ARS"))}</b></td></tr>`).join("")}</tbody></table></div>` : '<p class="mut">No hay cobranzas en el período.</p>'}`;
  if ($("bCobro")) $("bCobro").onclick = () => nuevaCobranza();
  T.onclick = async (e) => { const b = e.target.closest("[data-foto]"); if (!b) return; const { data, error } = await sb.storage.from("tickets").createSignedUrl(b.dataset.foto, 600); if (error) return toast("No se pudo abrir la foto."); zoom(data.signedUrl); };
  $("qEmp").onchange = () => { F.empresa = $("qEmp").value; vistaCobranzas(); };
  $("qD").onchange = () => { F.desde = $("qD").value || F.desde; vistaCobranzas(); };
  $("qH").onchange = () => { F.hasta = $("qH").value || F.hasta; vistaCobranzas(); };
}

/* ------------------------------ CLIENTES ------------------------------ */
function vistaClientes() {
  const T = $("tab"), edita = esAdmin() || ["gerente", "ventas"].includes(yo.rol);
  T.innerHTML = `${edita ? `<div class="card" style="margin-bottom:16px"><h2 style="font-size:20px">Agregar cliente</h2><div class="grid2">
    <div><label for="cNom">Razón social</label><input id="cNom"></div><div><label for="cCuit">CUIT</label><input id="cCuit" inputmode="numeric"></div>
    <div><label for="cIva">Condición IVA</label><select id="cIva"><option>Responsable Inscripto</option><option>Monotributo</option><option>Exento</option><option>Consumidor final</option></select></div><div><label for="cMail">Mail</label><input id="cMail" type="email"></div>
    <div><label for="cTel">Teléfono</label><input id="cTel"></div><div><label for="cDom">Domicilio</label><input id="cDom"></div></div>
    <div style="margin-top:12px"><button class="btn pri" id="cOk" type="button">Agregar cliente</button></div><p class="err" id="cErr"></p></div>` : ""}
   <input id="qBus" placeholder="Buscar cliente por nombre o CUIT" aria-label="Buscar cliente" style="margin-bottom:8px">
   ${clis.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Cliente</th><th>CUIT</th><th>Contacto</th><th class="num">A cobrar</th><th></th></tr></thead><tbody id="cliT">
   ${clis.map((c) => `<tr data-c="${c.id}" data-n="${esc(c.nombre.toLowerCase())}" data-k="${esc((c.cuit || "").replace(/\D/g, ""))}"><td><b>${esc(c.nombre)}</b><div class="mut">${esc(c.condicion_iva || "")}</div></td><td>${esc(c.cuit || "")}</td><td>${esc([c.email, c.telefono].filter(Boolean).join(" · "))}</td><td class="num"><b>${esc(sumaPorMon(fvs.filter((f) => f.cliente_id === c.id && enEmp(f) && saldo(f) > 0), saldo))}</b></td><td><button class="btn sm" data-ficha type="button">📂 Ficha</button></td></tr>`).join("")}</tbody></table></div>` : '<p class="mut">Todavía no hay clientes.</p>'}`;
  $("qBus").oninput = () => { const q = $("qBus").value.trim().toLowerCase(), qd = q.replace(/\D/g, ""); T.querySelectorAll("#cliT tr").forEach((tr) => tr.classList.toggle("hide", !!q && !(tr.dataset.n.includes(q) || (qd && tr.dataset.k.includes(qd))))); };
  $("cliT")?.addEventListener("click", (e) => { if (e.target.closest("[data-ficha]")) fichaCliente(cli(e.target.closest("tr").dataset.c)); });
  if (!edita) return;
  $("cOk").onclick = async () => {
    const nombre = $("cNom").value.trim(); if (!nombre) return ($("cErr").textContent = "Poné la razón social.");
    const { error } = await sb.from("clientes").insert({ nombre, cuit: $("cCuit").value.trim() || null, condicion_iva: $("cIva").value, email: $("cMail").value.trim() || null, telefono: $("cTel").value.trim() || null, domicilio: $("cDom").value.trim() || null });
    if (error) return ($("cErr").textContent = /duplicate|unique/i.test(error.message) ? "Ya existe un cliente con ese CUIT." : "No se pudo guardar: " + error.message);
    toast("Cliente agregado."); await cargar(); vistaClientes();
  };
}
function fichaCliente(c) {
  if (!c?.id) return;
  document.querySelector(".prevx")?.remove();
  const edita = esAdmin() || ["gerente", "ventas"].includes(yo.rol);
  const fs = fvs.filter((f) => f.cliente_id === c.id && enEmp(f) && f.estado === "emitida"), ks = cobs.filter((k) => fs.some((f) => f.id === k.factura_id));
  const mov = [...fs.map((f) => ({ fecha: f.fecha, moneda: f.moneda, det: f.tipo + " " + nroFact(f) + " · " + nomEmp(f.empresa_id), debe: esNC(f) ? 0 : Number(f.total), haber: esNC(f) ? Number(f.total) : 0 })),
    ...ks.map((k) => { const f = fs.find((x) => x.id === k.factura_id); return { fecha: k.fecha, moneda: f.moneda, det: "Cobranza " + [k.medio, k.referencia].filter(Boolean).join(" · ") + " · " + f.tipo + " " + nroFact(f), debe: 0, haber: Number(k.monto) }; })].sort((a, b) => a.fecha.localeCompare(b.fecha));
  const monedas = [...new Set(mov.map((m) => m.moneda))].sort();
  const ov = document.createElement("div"); ov.className = "prevx";
  ov.innerHTML = `<div class="prevbox" style="max-width:820px"><div class="prevtop"><div style="flex:1"><h2 style="margin:0">${esc(c.nombre)}</h2><div class="mut">${esc([c.cuit && "CUIT " + c.cuit, c.condicion_iva, c.domicilio, c.email, c.telefono].filter(Boolean).join(" · "))}</div></div><button class="btn sm" data-vfac type="button">🧾 Ver facturas</button><button class="btn" data-x type="button">Cerrar</button></div>
   <div style="overflow:auto">
   ${edita ? `<details class="card" style="margin-bottom:10px"><summary style="cursor:pointer;font-weight:600">Editar datos</summary><div class="grid2"><div><label for="eNom">Razón social</label><input id="eNom" value="${esc(c.nombre)}"></div><div><label for="eCuit">CUIT</label><input id="eCuit" value="${esc(c.cuit || "")}"></div><div><label for="eMail">Mail</label><input id="eMail" value="${esc(c.email || "")}"></div><div><label for="eTel">Teléfono</label><input id="eTel" value="${esc(c.telefono || "")}"></div><div><label for="eDom">Domicilio</label><input id="eDom" value="${esc(c.domicilio || "")}"></div><div><label for="eIva">Condición IVA</label><input id="eIva" value="${esc(c.condicion_iva || "")}"></div></div><button class="btn sm pri" data-guardar type="button" style="margin-top:8px">Guardar</button></details>` : ""}
   <h3 style="margin:6px 0">Cuenta corriente</h3>
   ${monedas.length ? monedas.map((m) => { let s = 0; return `<div class="scroll"><table class="cc"><thead><tr><th>Fecha</th><th>Movimiento</th><th class="num">Facturado</th><th class="num">Cobrado</th><th class="num">Saldo ${esc(m)}</th></tr></thead><tbody>${mov.filter((x) => x.moneda === m).map((x) => { s += x.debe - x.haber; return `<tr><td>${esc(fechaLinda(x.fecha))}</td><td>${esc(x.det)}</td><td class="num">${x.debe ? esc(fmt(x.debe, m)) : ""}</td><td class="num">${x.haber ? esc(fmt(x.haber, m)) : ""}</td><td class="num"><b>${esc(fmt(s, m))}</b></td></tr>`; }).join("")}</tbody></table></div>`; }).join("") : '<p class="mut">Sin movimientos.</p>'}
   <p class="mut" style="font-size:13px">Saldo = lo facturado menos lo cobrado (lo que el cliente nos debe). Las notas de crédito restan.</p></div><p class="err" id="eErr"></p></div>`;
  ov.onclick = async (ev) => {
    if (ev.target === ov || ev.target.closest("[data-x]")) return ov.remove();
    if (ev.target.closest("[data-vfac]")) { ov.remove(); tab = "facturas"; F.cli = String(c.id); return render(); }
    if (ev.target.closest("[data-guardar]")) {
      const { error } = await sb.from("clientes").update({ nombre: ov.querySelector("#eNom").value.trim() || c.nombre, cuit: ov.querySelector("#eCuit").value.trim() || null, email: ov.querySelector("#eMail").value.trim() || null, telefono: ov.querySelector("#eTel").value.trim() || null, domicilio: ov.querySelector("#eDom").value.trim() || null, condicion_iva: ov.querySelector("#eIva").value.trim() || null }).eq("id", c.id);
      if (error) return (ov.querySelector("#eErr").textContent = error.message);
      ov.remove(); toast("Cliente actualizado."); await cargar(); render();
    }
  };
  document.body.appendChild(ov);
}

/* ------------------------------ FACTURAR CON ARCA (preparación) ------------------------------ */
function vistaArca() {
  const T = $("tab");
  T.innerHTML = `<div class="card"><h2 style="font-size:22px">Facturar con ARCA desde Gasti</h2>
   <p>Para emitir facturas electrónicas con CAE, cada empresa se conecta con ARCA por separado. Cargá acá el CUIT y el punto de venta "Web Services" de cada una. Cuando esté el certificado, se activa el botón <b>⚡ Emitir con ARCA</b>.</p>
   <div class="scroll"><table class="stack"><thead><tr><th>Empresa</th><th>CUIT</th><th>Condición IVA</th><th>Punto de venta</th><th>ARCA</th><th></th></tr></thead><tbody id="eT">
   ${empresas.map((e) => `<tr data-e="${e.id}"><td><b>${esc(e.nombre)}</b></td><td><input class="eCuit" value="${esc(e.cuit || "")}" placeholder="30-12345678-9" style="max-width:160px"></td><td><select class="eIva" style="max-width:200px"><option value="">—</option>${["Responsable Inscripto", "Monotributo", "Exento"].map((x) => `<option${x === e.condicion_iva ? " selected" : ""}>${x}</option>`).join("")}</select></td><td><input class="ePV" inputmode="numeric" value="${esc(e.punto_venta || "")}" style="max-width:90px"></td><td><span class="badge b-pendiente">Sin certificado</span></td><td><button class="btn sm" data-g type="button">Guardar</button></td></tr>`).join("")}</tbody></table></div>
   <p class="mut" style="font-size:13px">Lo que falta por empresa (con la clave fiscal): 1) dar de alta un punto de venta "Web Services", 2) el certificado (Gasti genera el pedido), 3) autorizar el servicio de factura electrónica. Te guío paso a paso cuando la tengas.</p></div>`;
  $("eT").onclick = async (ev) => {
    if (!ev.target.closest("[data-g]")) return;
    const tr = ev.target.closest("tr");
    const { error } = await sb.from("empresas").update({ cuit: tr.querySelector(".eCuit").value.trim() || null, condicion_iva: tr.querySelector(".eIva").value || null, punto_venta: Number(tr.querySelector(".ePV").value) || null }).eq("id", Number(tr.dataset.e));
    if (error) return toast("No se pudo guardar: " + error.message, 5000);
    const r = await sb.from("empresas").select("*").order("id"); empresas = r.data || empresas; toast("Guardado.");
  };
}

/* ------------------------------ REMITOS DE ENTREGA ------------------------------ */
const nroRem = (r) => "R-" + String(r.numero || 0).padStart(8, "0");
async function imprimirRem(r) {
  const { data } = await sb.from("factura_items").select("*").eq("remito_venta_id", r.id).order("id");
  const f = r.factura_id ? fvs.find((x) => x.id === r.factura_id) : null;
  imprimirRemito(r, { empresa: empresas.find((e) => e.id === r.empresa_id) || {}, cliente: cli(r.cliente_id), factura: f ? f.tipo + " " + nroFact(f) : null,
    items: (data || []).map((i) => { const p = productos.find((x) => x.id === i.producto_id) || {}; return { codigo: p.codigo, nombre: p.nombre || i.descripcion, unidad: p.unidad, cantidad: i.cantidad }; }) });
}
function vistaRemitos() {
  const T = $("tab"), emps = misEmpresas().filter((e) => puedeCargar(e.id));
  const l = remitos.filter((r) => misEmpresas().some((e) => e.id === r.empresa_id));
  T.innerHTML = `${emps.length ? '<div style="margin-bottom:12px;display:flex;gap:8px;flex-wrap:wrap"><button class="btn pri" id="rNuevo" type="button">🚚 Nuevo remito de entrega</button><label class="btn" for="rFoto" style="cursor:pointer">📷 Subir remito (foto o PDF)</label><input id="rFoto" type="file" accept="image/*,application/pdf" class="hide"></div>' : ""}
   <p class="mut">Al emitir un remito, la mercadería sale del stock. Si después hacés la factura de esa venta y la vinculás al remito, no se descuenta dos veces.</p>
   <input id="rBus" placeholder="Buscar por cliente o número" aria-label="Buscar remito" style="margin:8px 0">
   ${l.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Remito</th><th>Cliente</th><th>Empresa</th><th>Factura</th><th>Estado</th><th></th></tr></thead><tbody id="rT">
   ${l.map((r) => { const f = r.factura_id ? fvs.find((x) => x.id === r.factura_id) : null, pc = puedeCargar(r.empresa_id);
     return `<tr data-r="${r.id}" data-n="${esc((nroRem(r) + " " + (cli(r.cliente_id).nombre || "")).toLowerCase())}"${r.estado === "anulado" ? ' style="opacity:.55"' : ""}><td><b>${esc(nroRem(r))}</b><div class="mut">${esc(fechaLinda(r.fecha))}${r.nro_papel ? " · papel Nº " + esc(r.nro_papel) : ""}${r.firmado_path ? " · ✍️ firmado" : ""}</div></td><td>${esc(cli(r.cliente_id).nombre || "")}</td><td>${esc(nomEmp(r.empresa_id))}</td><td>${f ? esc(f.tipo + " " + nroFact(f)) : '<span class="mut">Sin facturar</span>'}</td>
      <td>${r.estado === "anulado" ? '<span class="badge b-rechazado">Anulado</span>' : '<span class="badge b-aprobado">Entregado</span>'}</td>
      <td class="wide"><div class="acc">${r.firmado_path ? '<button class="btn sm" data-firm type="button">✍️ Ver copia firmada</button>' : ""}<button class="btn sm" data-imp type="button">📄 Imprimir</button>${pc && r.estado !== "anulado" ? '<button class="btn sm" data-anu type="button">Anular</button>' : ""}</div></td></tr>`; }).join("")}</tbody></table></div>` : '<p class="mut">Todavía no hay remitos de entrega.</p>'}
   <div id="rForm"></div>`;
  $("rBus").oninput = () => { const q = $("rBus").value.trim().toLowerCase(); T.querySelectorAll("#rT tr").forEach((tr) => tr.classList.toggle("hide", !!q && !tr.dataset.n.includes(q))); };
  if ($("rNuevo")) $("rNuevo").onclick = () => formRemito();
  if ($("rFoto")) $("rFoto").onchange = (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) subirRemitoFoto(f); };
  T.querySelector("#rT")?.addEventListener("click", async (e) => {
    const tr = e.target.closest("tr[data-r]"); if (!tr) return; const r = remitos.find((x) => x.id === tr.dataset.r);
    if (e.target.closest("[data-imp]")) return imprimirRem(r);
    if (e.target.closest("[data-firm]")) { const { data, error } = await sb.storage.from("tickets").createSignedUrl(r.firmado_path, 600); return error ? toast("No se pudo abrir la copia firmada.") : zoom(data.signedUrl); }
    const b = e.target.closest("[data-anu]"); if (!b) return;
    if (b.dataset.ok !== "1") { b.dataset.ok = "1"; b.textContent = "¿Anular? La mercadería vuelve al stock"; return; }
    const { error } = await sb.from("remitos_venta").update({ estado: "anulado" }).eq("id", r.id);
    if (error) return toast(error.message.replace(/^.*?: /, ""), 5000);
    toast("Remito anulado. La mercadería volvió al stock."); await cargar(); vistaRemitos();
  });
}
// Foto o PDF de un remito subido en Ventas: si es nuestro va a Remitos de entrega; si lo hizo un proveedor es mercadería que RECIBIMOS (va a Proveedores)
async function subirRemitoFoto(f) {
  const ov = document.createElement("div"); ov.className = "prevx"; document.body.appendChild(ov);
  ov.innerHTML = '<div class="prevbox" style="max-width:600px"><div class="leyendo"><span class="spin"></span>Gasti está leyendo el remito completo…</div></div>';
  let jpg, r;
  try { jpg = await gxImagenJpeg(f, f.name); r = await gxLeerRemito(jpg, empresas); } catch { ov.remove(); toast("No pude leer el remito: cargalo a mano.", 5000); return formRemito(); }
  if (r.nuestra && ["entrada", "salida"].includes(r.sentido) && (r.sentido === "salida" || puedeArea(yo, r.nuestra.id, "compras"))) {
    ov.innerHTML = `<div class="prevbox" style="max-width:600px"><div class="leyendo"><span class="spin"></span>${r.sentido === "entrada" ? "📥 Remito de ENTRADA: cargándolo al stock…" : "📤 Remito de SALIDA: cargándolo…"}</div></div>`;
    const a = await procesarRemitoAuto(r, jpg, yo);
    if (a.ok) { ov.innerHTML = `<div class="prevbox" style="max-width:640px"><div style="background:${r.sentido === "entrada" ? "#e3f5ea" : "#fde5df"};border-radius:12px;padding:12px 14px">${a.html}</div><div style="display:flex;gap:8px"><button class="btn pri" data-c type="button">Listo</button></div></div>`; ov.onclick = (e) => { if (e.target.closest("[data-c]") || e.target === ov) ov.remove(); }; await cargar(); return vistaRemitos(); }
    toast(a.motivo, 7000);
  }
  const salida = () => { ov.remove(); const em = r.nuestra && r.sentido === "salida" ? r.nuestra : misEmpresas().find((m) => puedeCargar(m.id) && String(m.id) === F.empresa) || misEmpresas().find((m) => puedeCargar(m.id)); guardarRemitoEscaneado(remitoAX(r), em); abrirRemitoEscaneado(jpg, { ...r, sentido: "salida", nuestra: em }); };
  if (r.sentido === "salida" && r.nuestra) return salida();
  ov.innerHTML = `<div class="prevbox" style="max-width:720px"><div style="overflow:auto"><img src="${URL.createObjectURL(jpg)}" alt="Remito" style="max-height:200px;object-fit:contain;border-radius:8px;border:1px solid var(--line);margin-bottom:8px">${htmlRemitoLeido(r)}</div>
   <p>${r.sentido === "entrada" ? "Es <b>mercadería que recibimos</b>: se carga en 🏭 Proveedores (se adjunta a la orden de compra y entra al stock)." : "Elegí qué es:"}</p>
   <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn pri" data-p type="button">📥 Es de ENTRADA: llevarlo a Proveedores</button><button class="btn" data-n type="button">📤 Es de SALIDA (entregamos nosotros)</button><button class="btn" data-c type="button">Cancelar</button></div></div>`;
  ov.onclick = (e) => {
    if (e.target.closest("[data-p]")) { sessionStorage.setItem("gasti-remito-leido", JSON.stringify({ ...r, sentido: "entrada" })); return pasarArchivo(jpg, "remito.jpg", "proveedores.html?remito=1"); }
    if (e.target.closest("[data-n]")) return salida();
    if (e.target.closest("[data-c]") || e.target === ov) ov.remove();
  };
}
// Remito de entrega escaneado: si ya existe en Gasti se le adjunta la copia firmada; si no, se carga (baja stock)
function abrirRemitoEscaneado(jpg, leido = null) {
  let d; try { d = JSON.parse(sessionStorage.getItem("gasti-remito-escaneado") || "null"); } catch {} sessionStorage.removeItem("gasti-remito-escaneado");
  if (!d) return;
  const cuit = soloDig(d.cliente?.cuit), c = (cuit && clis.find((k) => soloDig(k.cuit) === cuit)) || clis.find((k) => d.cliente?.nombre && k.nombre.toLowerCase() === d.cliente.nombre.toLowerCase());
  const nro = soloDig(String(d.numero || "").split("-").pop());
  const ya = remitos.filter((r) => r.empresa_id === d.empresa_id && r.estado === "emitido" && !r.firmado_path && ((nro && (Number(nro) === r.numero || soloDig(r.nro_papel) === nro)) || (c && r.cliente_id === c.id && (!d.fecha || r.fecha === d.fecha))));
  const nuevo = () => formRemito({ ...d, cliente_id: c?.id || null, jpg, leido });
  if (!ya.length) return nuevo();
  const ov = document.createElement("div"); ov.className = "prevx";
  ov.innerHTML = `<div class="prevbox" style="max-width:600px"><h2 style="font-size:22px;margin-top:0">¿Es la copia firmada de un remito que ya está en Gasti?</h2>
   ${jpg ? `<img src="${URL.createObjectURL(jpg)}" alt="Remito" style="max-height:220px;object-fit:contain;border-radius:8px;border:1px solid var(--line)">` : ""}
   <div style="display:flex;flex-direction:column;gap:8px">${ya.map((r) => `<button class="btn" data-r="${r.id}" type="button" style="justify-content:flex-start">✍️ Sí, es ${esc(nroRem(r))} · ${esc(cli(r.cliente_id).nombre || "")} · ${esc(fechaLinda(r.fecha))}</button>`).join("")}
   <button class="btn pri" data-nuevo type="button">No, es un remito nuevo: cargarlo (baja el stock)</button><button class="btn" data-c type="button">Cancelar</button></div></div>`;
  document.body.appendChild(ov);
  ov.onclick = async (e) => {
    if (e.target.closest("[data-nuevo]")) { ov.remove(); return nuevo(); }
    if (e.target.closest("[data-c]") || e.target === ov) return ov.remove();
    const b = e.target.closest("[data-r]"); if (!b) return; b.disabled = true;
    const ok = await adjuntarFirmado(b.dataset.r, jpg, d.numero); ov.remove();
    toast(ok ? "✍️ Copia firmada adjuntada al remito." : "No se pudo adjuntar la copia firmada (¿falta correr remitos-firmados.sql?).", 5000); await cargar(); vistaRemitos();
  };
}
async function adjuntarFirmado(id, jpg, nroPapel) {
  if (!jpg) return false;
  const path = ses.user.id + "/remito-firmado-" + crypto.randomUUID() + ".jpg";
  const up = await sb.storage.from("tickets").upload(path, jpg, { contentType: "image/jpeg" }); if (up.error) return false;
  const { error } = await sb.from("remitos_venta").update({ firmado_path: path, ...(nroPapel ? { nro_papel: String(nroPapel) } : {}) }).eq("id", id);
  return !error;
}
function formRemito(pre = null) {
  const emps = misEmpresas().filter((e) => puedeCargar(e.id)), B = $("rForm");
  B.innerHTML = `<div class="card" style="max-width:760px;margin-top:16px"><h2 style="font-size:22px">Nuevo remito de entrega</h2>
   <div class="grid2"><div><label for="rEmp">Empresa que entrega</label><select id="rEmp">${emps.map((e) => `<option value="${e.id}">${esc(e.nombre)}</option>`).join("")}</select></div>
   <div><label for="rCli">Cliente</label><select id="rCli"><option value="">Elegí…</option>${pre && !pre.cliente_id && pre.cliente?.nombre ? `<option value="nuevo" selected>➕ Nuevo cliente: ${esc(pre.cliente.nombre)}${pre.cliente.cuit ? " · " + esc(pre.cliente.cuit) : ""}</option>` : ""}${clis.filter((c) => c.activo !== false).map((c) => `<option value="${c.id}"${pre && pre.cliente_id === c.id ? " selected" : ""}>${esc(c.nombre)}${c.cuit ? " · " + esc(c.cuit) : ""}</option>`).join("")}</select></div>
   <div><label for="rFecha">Fecha</label><input id="rFecha" type="date" value="${esc(pre?.fecha || hoy())}"></div><div><label for="rFac">Factura (opcional)</label><select id="rFac"><option value="">Todavía sin factura</option></select></div>
   <div><label for="rDir">Lugar de entrega</label><input id="rDir" placeholder="Dirección"></div><div><label for="rTra">Transporte</label><input id="rTra" placeholder="Ej: camioneta propia, Andreani…"></div></div>
   <label for="rNota">Observaciones</label><input id="rNota" value="${esc(pre?.numero ? "Remito en papel Nº " + pre.numero : "")}">
   ${pre?.leido ? `<details style="margin-top:10px"><summary style="cursor:pointer;font-weight:600">📤 Remito de SALIDA: lo que leyó Gasti</summary>${htmlRemitoLeido(pre.leido, "salida")}</details>` : ""}
   ${pre?.jpg ? `<p class="mut">📷 La foto del remito queda guardada como copia firmada.</p>` : ""}
   <div id="rItems"></div>
   ${clis.length ? "" : '<p class="mut">Primero cargá el cliente en la pestaña Clientes.</p>'}
   <div style="display:flex;gap:8px;margin-top:16px"><button class="btn pri" id="rOk" type="button" style="flex:1">${pre ? "Cargar remito (baja el stock)" : "Emitir remito (baja el stock)"}</button><button class="btn" id="rNo" type="button">Cancelar</button></div><p class="err" id="rErr"></p></div>`;
  B.scrollIntoView({ behavior: "smooth" });
  if (pre?.empresa_id && emps.some((e) => e.id === pre.empresa_id)) $("rEmp").value = String(pre.empresa_id);
  const det = detalleItems($("rItems"), { productos, empresa: () => $("rEmp").value, items: pre?.items?.length ? pre.items.map((i) => ({ ...i, precio_unit: "" })) : [{ producto_id: "", cantidad: 1, precio_unit: "" }], soloProductos: true });
  const facOpts = () => { const emp = Number($("rEmp").value), c = Number($("rCli").value), ocup = new Set(remitos.filter((r) => r.estado === "emitido" && r.factura_id).map((r) => r.factura_id));
    $("rFac").innerHTML = '<option value="">Todavía sin factura</option>' + fvs.filter((f) => f.empresa_id === emp && f.cliente_id === c && f.estado === "emitida" && !esNC(f) && !ocup.has(f.id)).map((f) => `<option value="${f.id}">${esc(f.tipo + " " + nroFact(f))} · ${esc(fechaLinda(f.fecha))}</option>`).join(""); };
  $("rEmp").onchange = () => { det.refrescar(); facOpts(); };
  $("rCli").onchange = () => { const c = cli($("rCli").value); if (c.domicilio && !$("rDir").value) $("rDir").value = c.domicilio; facOpts(); };
  $("rNo").onclick = () => (B.innerHTML = "");
  $("rOk").onclick = async () => {
    const err = (t) => { $("rErr").textContent = t; $("rOk").disabled = false; };
    if (!$("rCli").value) return err("Elegí el cliente.");
    if ($("rCli").value === "nuevo") { const n = await sb.from("clientes").insert({ nombre: pre.cliente.nombre, cuit: pre.cliente.cuit || null, condicion_iva: pre.cliente.condicion_iva || null }).select().single(); if (n.error) return err("No se pudo crear el cliente: " + n.error.message); clis.push(n.data); const o = document.createElement("option"); o.value = n.data.id; o.selected = true; $("rCli").appendChild(o); }
    const it = det.leer(); if (it.error) return err(it.error); if (!it.items.length) return err("Agregá al menos un producto.");
    $("rOk").disabled = true;
    const { data: r, error } = await sb.from("remitos_venta").insert({ empresa_id: Number($("rEmp").value), cliente_id: Number($("rCli").value), fecha: $("rFecha").value || hoy(), factura_id: $("rFac").value || null, direccion: $("rDir").value.trim() || null, transporte: $("rTra").value.trim() || null, nota: $("rNota").value.trim() || null }).select().single();
    if (error) return err("No se pudo emitir: " + error.message.replace(/^.*?: /, ""));
    const e2 = await guardarItems("remito_venta_id", r.id, it.items);
    if (e2) { await sb.from("remitos_venta").delete().eq("id", r.id); return err("No se pudo emitir: " + e2.message.replace(/^.*?: /, "")); }
    if (pre?.jpg) await adjuntarFirmado(r.id, pre.jpg, pre.numero);
    toast(`Remito ${nroRem(r)} cargado. La mercadería salió del stock.`, 4000); await cargar(); vistaRemitos(); if (!pre?.jpg) imprimirRem(r);
  };
}

$("salir").onclick = async () => { await sb.auth.signOut(); location.reload(); };
alCambiarSesion(() => { if (!ses) iniciar(); });
iniciar().catch(() => {});
}
