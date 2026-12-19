/* Gasti · Stock: productos, entradas (remitos), salidas (ventas), ajustes e inventario por empresa */
{
$("gs").innerHTML = GASTI_SVG; setTimeout(() => gastiSaludoDelDia().catch(() => {}), 1500);
const main = $("main");
let ses = null, yo = null, empresas = [], prods = [], movs = [], ocs = [], fvs = [], provs = [], fps = [], rvs = [], clis = [], tab = new URLSearchParams(location.search).get("tab") || "productos";
const F = { empresa: "", desde: (() => { const d = new Date(hoy() + "T12:00:00"); d.setMonth(d.getMonth() - 2, 1); return d.toISOString().slice(0, 10); })(), hasta: hoy(), prod: "" };
const nomEmp = (id) => empresas.find((e) => e.id === Number(id))?.nombre || "";
const prod = (id) => prods.find((p) => p.id === Number(id)) || {};
const esAdmin = () => yo?.rol === "admin";
const puedeCargar = (emp) => puedeArea(yo, emp, "compras");
const misEmpresas = () => empresasVisibles(yo, empresas);
const numero = (v) => { let t = String(v || "").trim(), neg = /^-/.test(t); t = t.replace(/[^\d.,]/g, ""); if (t.includes(",")) t = t.replace(/\./g, "").replace(",", "."); else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, ""); const n = Number(t) || 0; return neg ? -n : n; };
const cant = (n) => Number(n).toLocaleString("es-AR", { maximumFractionDigits: 3 });
const dec = (v) => (v ? String(v).replace(".", ",") : "");
const stockDe = (id) => movs.filter((m) => m.producto_id === id).reduce((t, m) => t + (m.tipo === "salida" ? -1 : 1) * Number(m.cantidad), 0);
const prodTodos = () => prods.filter((p) => misEmpresas().some((e) => e.id === p.empresa_id) && (!F.empresa || String(p.empresa_id) === F.empresa));
/* En el stock solo va lo que se puede contar: los servicios (flete, mano de obra, honorarios…) quedan aparte */
const prodVis = () => prodTodos().filter((p) => p.contable !== false);
/* Cuánto suma o resta cada movimiento, y de qué comprobante viene */
const delta = (m) => (m.tipo === "salida" ? -1 : 1) * Number(m.cantidad);
const nroFv = (f) => f.tipo + " " + String(f.punto_venta || 0).padStart(5, "0") + "-" + String(f.numero || "").padStart(8, "0");
function origenMov(m) {
  const o = ocs.find((x) => x.id === m.oc_id), f = fvs.find((x) => x.id === m.factura_venta_id), fp = fps.find((x) => x.id === m.factura_prov_id), rv = rvs.find((x) => x.id === m.remito_venta_id);
  const pv = (id) => provs.find((x) => x.id === id)?.nombre || "", cl = (id) => clis.find((x) => x.id === id)?.nombre || "";
  const l = [];
  if (o) l.push("🚚 Remito de compra " + o.numero + (pv(o.proveedor_id) ? " · " + pv(o.proveedor_id) : ""));
  if (fp) l.push("🧾 Factura de compra " + [fp.tipo, fp.numero].filter(Boolean).join(" ") + (pv(fp.proveedor_id) ? " · " + pv(fp.proveedor_id) : ""));
  if (rv) l.push("📤 Remito de entrega " + rv.numero + (cl(rv.cliente_id) ? " · " + cl(rv.cliente_id) : ""));
  if (f) l.push((/nota de cr/i.test(f.tipo) ? "↩️ " : "💰 ") + nroFv(f) + (cl(f.cliente_id) ? " · " + cl(f.cliente_id) : ""));
  if (m.nota && !l.some((x) => x.includes(m.nota))) l.push(m.tipo === "ajuste" ? "⚖️ " + m.nota : m.nota);
  return l.join(" · ") || (m.tipo === "ajuste" ? "⚖️ Ajuste" : m.tipo === "entrada" ? "Entrada manual" : "Salida manual");
}
const TIPO = { entrada: ["Entrada", "b-aprobado"], salida: ["Salida", "b-rechazado"], ajuste: ["Ajuste", "b-observado"] };

async function iniciar() {
  if (!sb) { main.innerHTML = '<div class="card"><p>Falta configurar config.js.</p></div>'; return; }
  const { data } = await sb.auth.getSession(); ses = data.session;
  if (!ses) return montarLogin(main, (s) => { ses = s; iniciar(); });
  $("salir").classList.remove("hide");
  if (necesitaClave(ses)) return crearClave(main, async () => { const r = await sb.auth.getSession(); ses = r.data.session; iniciar(); });
  const { data: p } = await sb.from("perfiles").select("*").eq("id", ses.user.id).maybeSingle(); yo = p;
  if (!yo || !ROLES_ERP.includes(yo.rol)) { main.innerHTML = '<div class="card"><h2>Sin permiso</h2><p>Stock lo ven el administrador, los gerentes, la contadora y los niveles Compras, Tesorería y Ventas.</p></div>'; return; }
  const e = await sb.from("empresas").select("*").order("id"); empresas = e.data || [];
  if (!F.empresa && misEmpresas().length > 1) { const c = misEmpresas().find((x) => /craso/i.test(x.nombre)); if (c) F.empresa = String(c.id); }
  if (localStorage.getItem("gasti-empresa") !== null) F.empresa = empresaGuardada(misEmpresas());
  await cargar(); render();
  barraEmpresa(misEmpresas(), (v) => { F.empresa = v; F.prod = ""; render(); });
}
async function cargar() {
  const [p, m] = await Promise.all([sb.from("productos").select("*").order("nombre"), sb.from("mov_stock").select("*").order("fecha").order("id").limit(100000)]);
  if (p.error || m.error) { main.innerHTML = '<div class="card"><h2>Falta un paso</h2><p>Para usar Stock hay que correr <b>supabase/stock.sql</b> en Supabase.</p></div>'; throw new Error("sin tablas"); }
  prods = p.data || []; movs = m.data || [];
  const [o, f, v] = await Promise.all([sb.from("ordenes_compra").select("id,numero,empresa_id,proveedor_id,items,estado,remito_path,remito_fecha,fecha").neq("estado", "anulada").order("id", { ascending: false }).limit(2000), sb.from("facturas_venta").select("id,empresa_id,cliente_id,tipo,punto_venta,numero,fecha,estado").eq("estado", "emitida").order("fecha", { ascending: false }).limit(2000), sb.from("proveedores").select("id,nombre")]);
  ocs = o.data || []; fvs = f.data || []; provs = v.data || [];
  const [fp, rv, cl] = await Promise.all([sb.from("facturas_prov").select("id,tipo,numero,proveedor_id").order("fecha", { ascending: false }).limit(3000), sb.from("remitos_venta").select("id,numero,cliente_id").order("fecha", { ascending: false }).limit(3000), sb.from("clientes").select("id,nombre").limit(3000)]);
  fps = fp.data || []; rvs = rv.data || []; clis = cl.data || [];
}
function render() {
  const b = (t, n) => `<button data-t="${t}" class="${tab === t ? "on" : ""}">${n}</button>`;
  main.innerHTML = `<div class="tabs">${b("productos", "Productos y stock")}${b("movs", "📈 Entradas y salidas")}${b("remitos", "🚚 Ingresar remitos")}${b("inventario", "📋 Inventario")}${b("reporte", "📊 Unidades del período")}${b("facturado", "🧾 Comprado y vendido")}</div><div id="tab"></div>`;
  main.querySelector(".tabs").onclick = (e) => { const t = e.target.dataset.t; if (t) { tab = t; render(); } };
  ({ productos: vistaProductos, movs: vistaMovs, remitos: vistaRemitos, inventario: vistaInventario, reporte: vistaReporte, facturado: vistaFacturado, viejas: vistaViejas }[tab] || vistaProductos)();
}
const selEmp = (todas = true) => `<div><label for="qEmp">Empresa</label><select id="qEmp">${todas ? '<option value="">Todas</option>' : ""}${misEmpresas().map((e) => `<option value="${e.id}"${String(e.id) === F.empresa ? " selected" : ""}>${esc(e.nombre)}</option>`).join("")}</select></div>`;
const onEmp = (fn) => { $("qEmp").onchange = () => { F.empresa = $("qEmp").value; F.prod = ""; fn(); }; };

/* ------------------------------ PRODUCTOS ------------------------------ */
function vistaProductos() {
  const T = $("tab"), l = prodVis(), emps = misEmpresas().filter((e) => puedeCargar(e.id));
  const bajos = l.filter((p) => p.activo && Number(p.stock_min) > 0 && stockDe(p.id) <= Number(p.stock_min));
  const valor = {}; l.forEach((p) => (valor[p.moneda] = (valor[p.moneda] || 0) + Math.max(0, stockDe(p.id)) * Number(p.costo)));
  T.innerHTML = `<div class="filt card" style="grid-template-columns:minmax(0,1fr)">${selEmp()}</div>
   <div class="kpis"><div class="kpi main">Valor del stock (a último costo)<b>${Object.keys(valor).length ? Object.entries(valor).map(([m, v]) => esc(fmt(v, m))).join(" + ") : esc(fmt(0))}</b></div><div class="kpi">Productos<b>${l.filter((p) => p.activo).length}</b></div><div class="kpi">Por debajo del mínimo<b style="color:${bajos.length ? "#c0260a" : "inherit"}">${bajos.length}</b></div></div>
   ${bajos.length ? `<div class="aviso mal">Reponer: ${bajos.map((p) => `<b>${esc(p.nombre)}</b> (${esc(cant(stockDe(p.id)))} ${esc(p.unidad)})`).join(", ")}</div>` : ""}
   <input id="qBus" placeholder="Buscar producto por nombre o código" aria-label="Buscar producto" style="margin:10px 0 8px">
   ${l.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Producto</th><th>Empresa</th><th class="num">Stock</th><th class="num">Mínimo</th><th class="num">Último costo</th><th class="num">Valor</th><th></th></tr></thead><tbody id="pT">
   ${l.map((p) => { const s = stockDe(p.id), bajo = Number(p.stock_min) > 0 && s <= Number(p.stock_min);
     return `<tr data-p="${p.id}" data-n="${esc((p.nombre + " " + (p.codigo || "")).toLowerCase())}"${p.activo ? "" : ' style="opacity:.5"'}><td><b>${esc(p.nombre)}</b><div class="mut">${esc([p.codigo, p.unidad].filter(Boolean).join(" · "))}</div></td><td>${esc(nomEmp(p.empresa_id))}</td><td class="num"><b style="color:${bajo ? "#c0260a" : "inherit"}">${esc(cant(s))}</b> <span class="mut">${esc(p.unidad)}</span></td><td class="num">${Number(p.stock_min) ? esc(cant(p.stock_min)) : "—"}</td><td class="num">${esc(fmt(p.costo, p.moneda))}</td><td class="num">${esc(fmt(Math.max(0, s) * Number(p.costo), p.moneda))}</td>
      <td class="wide"><div class="acc"><button class="btn sm" data-ver type="button">📈 Cómo se movió</button>${puedeCargar(p.empresa_id) ? '<button class="btn sm" data-ed type="button">Editar</button><button class="btn sm" data-serv type="button" title="Servicio, flete, mano de obra: no se cuenta">🚫 No es mercadería</button>' : ""}</div></td></tr>`; }).join("")}</tbody></table></div>` : '<p class="mut">Todavía no hay productos.</p>'}
   ${(() => { const sv = prodTodos().filter((p) => p.contable === false); return sv.length ? `<details class="card" style="margin-top:16px"><summary style="cursor:pointer;font-weight:600">🚫 Servicios y conceptos que no van al stock (${sv.length})</summary><p class="mut">Fletes, mano de obra, honorarios, abonos… Aparecen en las facturas pero no se cuentan. Si alguno sí es mercadería, devolvelo al stock.</p><table><tbody id="sT">${sv.map((p) => `<tr data-p="${p.id}"><td><b>${esc(p.nombre)}</b><div class="mut">${esc(nomEmp(p.empresa_id))}</div></td><td>${puedeCargar(p.empresa_id) ? '<button class="btn sm" data-merc type="button">✅ Sí es mercadería</button>' : ""}</td></tr>`).join("")}</tbody></table></details>` : ""; })()}
   ${emps.length ? '<div class="card" style="margin-top:16px" id="pForm"></div>' : ""}`;
  onEmp(vistaProductos);
  const contable = async (id, v) => { const { error } = await sb.from("productos").update({ contable: v }).eq("id", id); if (error) return toast(/contable/.test(error.message) ? "Falta correr solo-mercaderia.sql en Supabase." : "No se pudo: " + error.message, 6000); toast(v ? "Vuelve a contarse en el stock." : "Listo: ya no se cuenta en el stock."); await cargar(); vistaProductos(); };
  $("sT")?.addEventListener("click", (e) => { if (e.target.closest("[data-merc]")) contable(Number(e.target.closest("tr").dataset.p), true); });
  $("qBus").oninput = () => { const q = $("qBus").value.trim().toLowerCase(); T.querySelectorAll("#pT tr").forEach((tr) => tr.classList.toggle("hide", !!q && !tr.dataset.n.includes(q))); };
  const form = (p = {}) => {
    $("pForm").innerHTML = `<h2 style="font-size:20px">${p.id ? "Editar producto" : "Agregar producto"}</h2><div class="grid2">
     <div><label for="kEmp">Empresa</label><select id="kEmp">${emps.map((e) => `<option value="${e.id}"${e.id === (p.empresa_id || Number(F.empresa)) ? " selected" : ""}>${esc(e.nombre)}</option>`).join("")}</select></div>
     <div><label for="kNom">Nombre</label><input id="kNom" value="${esc(p.nombre || "")}"></div><div><label for="kCod">Código</label><input id="kCod" value="${esc(p.codigo || "")}"></div>
     <div><label for="kUni">Unidad</label><input id="kUni" list="unis" value="${esc(p.unidad || "unidad")}"><datalist id="unis">${["unidad", "kg", "litro", "caja", "bulto", "metro", "pack"].map((x) => `<option>${x}</option>`).join("")}</datalist></div>
     <div><label for="kCos">Costo</label><input id="kCos" inputmode="decimal" value="${esc(dec(p.costo))}"></div><div><label for="kPre">Precio de venta</label><input id="kPre" inputmode="decimal" value="${esc(dec(p.precio))}"></div>
     <div><label for="kMin">Stock mínimo (aviso para reponer)</label><input id="kMin" inputmode="decimal" value="${esc(dec(p.stock_min))}"></div>${p.id ? "" : '<div><label for="kIni">Stock inicial</label><input id="kIni" inputmode="decimal" placeholder="0"></div>'}</div>
     ${p.id ? `<label style="display:flex;gap:8px;align-items:center;margin-top:10px"><input type="checkbox" id="kAct" style="width:20px;height:20px;min-height:0"${p.activo ? " checked" : ""}> Producto activo</label>` : ""}
     <div style="display:flex;gap:8px;margin-top:12px"><button class="btn pri" id="kOk" type="button">${p.id ? "Guardar" : "Agregar producto"}</button>${p.id ? '<button class="btn" id="kNo" type="button">Cancelar</button>' : ""}</div><p class="err" id="kErr"></p>`;
    if (p.id) $("kNo").onclick = () => form();
    $("kOk").onclick = async () => {
      const nombre = $("kNom").value.trim(); if (!nombre) return ($("kErr").textContent = "Poné el nombre.");
      const fila = { empresa_id: Number($("kEmp").value), nombre, codigo: $("kCod").value.trim() || null, unidad: $("kUni").value.trim() || "unidad", costo: numero($("kCos").value), precio: numero($("kPre").value) || null, stock_min: numero($("kMin").value) };
      if (p.id) fila.activo = $("kAct").checked;
      const r = p.id ? await sb.from("productos").update(fila).eq("id", p.id) : await sb.from("productos").insert(fila).select().single();
      if (r.error) return ($("kErr").textContent = /duplicate|unique/i.test(r.error.message) ? "Ya hay un producto con ese código en esa empresa." : "No se pudo guardar: " + r.error.message.replace(/^.*?: /, ""));
      const ini = p.id ? 0 : numero($("kIni").value);
      if (ini > 0) await sb.from("mov_stock").insert({ producto_id: r.data.id, empresa_id: fila.empresa_id, tipo: "entrada", cantidad: ini, costo_unit: fila.costo || null, nota: "Stock inicial" });
      toast("Producto guardado."); await cargar(); vistaProductos();
    };
  };
  if (emps.length) form();
  $("pT")?.addEventListener("click", (e) => { const p = prod(e.target.closest("tr")?.dataset.p); if (e.target.closest("[data-ver]")) { F.prod = String(p.id); tab = "movs"; return render(); } if (e.target.closest("[data-serv]")) return contable(p.id, false); if (e.target.closest("[data-ed]")) { form(p); $("pForm").scrollIntoView({ behavior: "smooth" }); } });
}

/* ------------------------------ MOVIMIENTOS ------------------------------ */
function vistaMovs() {
  const T = $("tab"), ps = prodVis(), carga = ps.some((p) => puedeCargar(p.empresa_id));
  const l = movs.filter((m) => m.fecha >= F.desde && m.fecha <= F.hasta && ps.some((p) => p.id === m.producto_id) && (!F.prod || String(m.producto_id) === F.prod)).reverse();
  const antes = (pid) => movs.filter((m) => m.producto_id === pid && m.fecha < F.desde).reduce((t, m) => t + delta(m), 0);
  const per = `del ${fechaLinda(F.desde)} al ${fechaLinda(F.hasta)}`;
  // Sin producto elegido: por cada producto, cuánto había, cuánto entró, cuánto salió y cuánto queda
  const resumen = () => { const filas = ps.map((p) => { const mm = l.filter((m) => m.producto_id === p.id), ini = antes(p.id), ent = mm.filter((m) => delta(m) > 0).reduce((t, m) => t + delta(m), 0), sal = mm.filter((m) => delta(m) < 0).reduce((t, m) => t - delta(m), 0); return { p, ini, ent, sal, fin: ini + ent - sal, n: mm.length }; }).filter((x) => x.n || x.ini);
    return filas.length ? `<h2 style="font-size:20px;margin:14px 0 4px">Cómo se movió cada producto</h2><p class="mut" style="margin-top:0">${esc(per)}. Tocá un producto para ver cada entrada y salida, de qué comprobante vino y cuánto fue quedando.</p>
     <div class="scroll"><table class="stack"><thead><tr><th>Producto</th><th class="num">Había</th><th class="num" style="color:#137a3a">+ Entró</th><th class="num" style="color:#c0260a">− Salió</th><th class="num">= Queda</th><th></th></tr></thead><tbody id="rT">
     ${filas.map((x) => `<tr data-p="${x.p.id}" style="cursor:pointer"><td><b>${esc(x.p.nombre)}</b><div class="mut">${esc(nomEmp(x.p.empresa_id))}</div></td><td class="num">${esc(cant(x.ini))}</td><td class="num" style="color:#137a3a"><b>${x.ent ? "+" + esc(cant(x.ent)) : "—"}</b></td><td class="num" style="color:#c0260a"><b>${x.sal ? "−" + esc(cant(x.sal)) : "—"}</b></td><td class="num"><b>${esc(cant(x.fin))}</b> <span class="mut">${esc(x.p.unidad)}</span></td><td><button class="btn sm" type="button">Ver detalle</button></td></tr>`).join("")}</tbody></table></div>` : '<p class="mut">No hay movimientos en el período.</p>'; };
  // Producto elegido: ficha con cada movimiento en orden, + o −, comprobante y saldo que va quedando
  const ficha = () => { const p = prod(F.prod), mm = [...l].reverse(); let saldo = antes(p.id); const ini = saldo;
    const filas = mm.map((m) => { const d = delta(m); saldo += d; return `<tr data-m="${m.id}"><td>${esc(fechaLinda(m.fecha))}</td><td>${esc(origenMov(m))}</td><td class="num" style="color:#137a3a"><b>${d > 0 ? "+" + esc(cant(d)) : ""}</b></td><td class="num" style="color:#c0260a"><b>${d < 0 ? "−" + esc(cant(-d)) : ""}</b></td><td class="num"><b>${esc(cant(saldo))}</b></td><td>${puedeCargar(m.empresa_id) ? '<button class="btn sm" data-del type="button">Borrar</button>' : ""}</td></tr>`; });
    const ent = mm.filter((m) => delta(m) > 0).reduce((t, m) => t + delta(m), 0), sal = mm.filter((m) => delta(m) < 0).reduce((t, m) => t - delta(m), 0);
    return `<div class="card" style="margin:14px 0 10px"><div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><h2 style="font-size:22px;margin:0;flex:1">📦 ${esc(p.nombre || "")} <span class="mut" style="font-size:15px">· ${esc(nomEmp(p.empresa_id))} · ${esc(per)}</span></h2><button class="btn sm" id="fVolver" type="button">← Todos los productos</button></div>
     <div class="kpis" style="margin-top:10px"><div class="kpi">Había<b>${esc(cant(ini))}</b></div><div class="kpi">+ Entró<b style="color:#137a3a">${esc(cant(ent))}</b></div><div class="kpi">− Salió<b style="color:#c0260a">${esc(cant(sal))}</b></div><div class="kpi main">= Queda<b>${esc(cant(ini + ent - sal))} ${esc(p.unidad || "")}</b></div></div></div>
     ${filas.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Fecha</th><th>De dónde vino</th><th class="num" style="color:#137a3a">+ Entra</th><th class="num" style="color:#c0260a">− Sale</th><th class="num">Queda</th><th></th></tr></thead><tbody id="mT">
     <tr class="mut"><td>${esc(fechaLinda(F.desde))}</td><td>Stock al empezar el período</td><td></td><td></td><td class="num"><b>${esc(cant(ini))}</b></td><td></td></tr>${filas.join("")}</tbody></table></div>` : '<p class="mut">Este producto no se movió en el período.</p>'}`; };
  T.innerHTML = `<div class="filt card" style="grid-template-columns:repeat(4,minmax(0,1fr))">${selEmp()}<div><label for="qP">Producto</label><select id="qP"><option value="">Todos</option>${ps.map((p) => `<option value="${p.id}"${String(p.id) === F.prod ? " selected" : ""}>${esc(p.nombre)}</option>`).join("")}</select></div><div><label for="qD">Desde</label><input id="qD" type="date" value="${esc(F.desde)}"></div><div><label for="qH">Hasta</label><input id="qH" type="date" value="${esc(F.hasta)}"></div></div>
   ${carga ? '<div style="display:flex;gap:8px;flex-wrap:wrap;margin:12px 0"><button class="btn pri" data-n="entrada" type="button">⬇️ Entrada</button><button class="btn" data-n="salida" type="button">⬆️ Salida</button><button class="btn" data-n="ajuste" type="button">⚖️ Ajuste</button></div><div id="nBox"></div>' : ""}
   ${F.prod ? ficha() : resumen()}`;
  onEmp(vistaMovs);
  $("rT")?.addEventListener("click", (e) => { const tr = e.target.closest("tr[data-p]"); if (tr) { F.prod = tr.dataset.p; vistaMovs(); } });
  if ($("fVolver")) $("fVolver").onclick = () => { F.prod = ""; vistaMovs(); };
  $("qP").onchange = () => { F.prod = $("qP").value; vistaMovs(); };
  $("qD").onchange = () => { F.desde = $("qD").value || F.desde; vistaMovs(); };
  $("qH").onchange = () => { F.hasta = $("qH").value || F.hasta; vistaMovs(); };
  if (!carga) return;
  T.querySelectorAll("[data-n]").forEach((b) => (b.onclick = () => {
    const k = b.dataset.n, pp = ps.filter((p) => p.activo && puedeCargar(p.empresa_id));
    $("nBox").innerHTML = `<div class="card" style="margin-bottom:12px"><h3 style="margin:0 0 6px">${TIPO[k][0]}</h3><div class="grid2">
      <div><label for="nP">Producto</label><select id="nP">${pp.map((p) => `<option value="${p.id}"${String(p.id) === F.prod ? " selected" : ""}>${esc(p.nombre)} · ${esc(nomEmp(p.empresa_id))} (hay ${esc(cant(stockDe(p.id)))})</option>`).join("")}</select></div>
      <div><label for="nC">${k === "ajuste" ? "Cantidad (negativa para restar)" : "Cantidad"}</label><input id="nC" inputmode="decimal"></div>
      <div><label for="nF">Fecha</label><input id="nF" type="date" value="${hoy()}"></div>
      ${k === "entrada" ? '<div><label for="nCos">Costo unitario</label><input id="nCos" inputmode="decimal"></div>' : k === "salida" ? '<div><label for="nFv">Factura de venta (opcional)</label><select id="nFv"><option value="">—</option></select></div>' : ""}
      <div><label for="nN">Nota</label><input id="nN" placeholder="${k === "ajuste" ? "Ej: rotura, conteo" : ""}"></div></div>
      <div style="display:flex;gap:8px;margin-top:10px"><button class="btn pri" id="nOk" type="button">Guardar</button><button class="btn" id="nNo" type="button">Cancelar</button></div><p class="err" id="nErr"></p></div>`;
    const fvSel = () => { if (!$("nFv")) return; const p = prod($("nP").value); $("nFv").innerHTML = '<option value="">—</option>' + fvs.filter((f) => f.empresa_id === p.empresa_id && !f.tipo.startsWith("Nota")).slice(0, 200).map((f) => `<option value="${f.id}">${esc(fechaLinda(f.fecha))} · ${esc(f.tipo)} ${esc(String(f.punto_venta || 0).padStart(5, "0") + "-" + String(f.numero || "").padStart(8, "0"))}</option>`).join(""); };
    $("nP").onchange = fvSel; fvSel();
    $("nNo").onclick = () => ($("nBox").innerHTML = "");
    $("nOk").onclick = async () => {
      const p = prod($("nP").value), c = numero($("nC").value);
      if (!p.id) return ($("nErr").textContent = "Elegí el producto.");
      if (!c || (k !== "ajuste" && c < 0)) return ($("nErr").textContent = "Poné la cantidad.");
      const fila = { producto_id: p.id, empresa_id: p.empresa_id, tipo: k, cantidad: c, fecha: $("nF").value || hoy(), nota: $("nN").value.trim() || null };
      if (k === "entrada") fila.costo_unit = numero($("nCos").value) || null;
      if (k === "salida" && $("nFv").value) fila.factura_venta_id = $("nFv").value;
      const { error } = await sb.from("mov_stock").insert(fila);
      if (error) return ($("nErr").textContent = error.message.replace(/^.*?: /, ""));
      toast("Movimiento guardado."); F.prod = String(p.id); await cargar(); vistaMovs();
    };
  }));
  $("mT")?.addEventListener("click", async (e) => {
    if (!e.target.closest("[data-del]")) return;
    const { error } = await sb.from("mov_stock").delete().eq("id", Number(e.target.closest("tr").dataset.m));
    if (error) return toast(error.message.replace(/^.*?: /, ""), 5000);
    toast("Movimiento borrado."); await cargar(); vistaMovs();
  });
}

/* ------------------------------ REMITOS → STOCK ------------------------------ */
function vistaRemitos() {
  const T = $("tab");
  const pend = ocs.filter((o) => o.remito_path && misEmpresas().some((e) => e.id === o.empresa_id) && (!F.empresa || String(o.empresa_id) === F.empresa) && !movs.some((m) => m.oc_id === o.id));
  T.innerHTML = `<div class="filt card" style="grid-template-columns:minmax(0,1fr)">${selEmp()}</div>
   <p class="mut">Los remitos de las órdenes de compra entran solos al stock. Acá aparecen solo los que no se pudieron ingresar solos: elegí a qué producto corresponde cada ítem y tocá Ingresar.</p>
   ${pend.length ? pend.map((o) => { const pc = puedeCargar(o.empresa_id), ps = prods.filter((p) => p.empresa_id === o.empresa_id && p.activo);
     const match = (d) => { const n = String(d || "").toLowerCase(); return ps.find((p) => n && (n.includes(p.nombre.toLowerCase()) || p.nombre.toLowerCase().includes(n) || (p.codigo && n.includes(p.codigo.toLowerCase())))); };
     return `<div class="card" style="margin-bottom:12px" data-oc="${o.id}"><b>${esc(o.numero)}</b> · ${esc(provs.find((p) => p.id === o.proveedor_id)?.nombre || "")} · ${esc(nomEmp(o.empresa_id))} <span class="mut">· remito ${esc(fechaLinda(o.remito_fecha || o.fecha))}</span>
      <div class="scroll"><table class="items"><thead><tr><th>Ítem de la OC</th><th style="width:110px">Cantidad</th><th style="width:130px">Costo unit.</th><th>Producto</th></tr></thead><tbody>
      ${(o.items || []).map((i, k) => { const m = match(i.d); return `<tr data-i="${k}"><td>${esc(i.d || "")}</td><td><input class="rC" inputmode="decimal" value="${esc(dec(i.c))}"></td><td><input class="rP" inputmode="decimal" value="${esc(dec(i.p))}"></td><td><select class="rProd"><option value="">No va a stock</option><option value="nuevo"${m ? "" : " selected"}>➕ Crear "${esc(String(i.d || "").slice(0, 40))}"</option>${ps.map((p) => `<option value="${p.id}"${m?.id === p.id ? " selected" : ""}>${esc(p.nombre)}</option>`).join("")}</select></td></tr>`; }).join("")}
      </tbody></table></div>${pc ? '<button class="btn pri sm" data-ing type="button" style="margin-top:8px">⬇️ Ingresar al stock</button>' : ""}</div>`; }).join("") : '<p class="mut">No hay remitos pendientes de ingresar.</p>'}`;
  onEmp(vistaRemitos);
  T.onclick = async (e) => {
    const b = e.target.closest("[data-ing]"); if (!b) return;
    const box = b.closest("[data-oc]"), o = ocs.find((x) => x.id === Number(box.dataset.oc)); b.disabled = true;
    try {
      for (const tr of box.querySelectorAll("tr[data-i]")) {
        const it = o.items[Number(tr.dataset.i)], c = numero(tr.querySelector(".rC").value), cos = numero(tr.querySelector(".rP").value); let pid = tr.querySelector(".rProd").value;
        if (!pid || c <= 0) continue;
        if (pid === "nuevo") { const r = await sb.from("productos").insert({ empresa_id: o.empresa_id, nombre: String(it.d || "Producto").slice(0, 120), costo: cos }).select().single(); if (r.error) throw new Error(r.error.message); pid = r.data.id; }
        const { error } = await sb.from("mov_stock").insert({ producto_id: Number(pid), empresa_id: o.empresa_id, tipo: "entrada", cantidad: c, costo_unit: cos || null, oc_id: o.id, fecha: o.remito_fecha || hoy(), nota: "Remito " + o.numero });
        if (error) throw new Error(error.message);
      }
      toast("Remito ingresado al stock."); await cargar(); vistaRemitos();
    } catch (err) { b.disabled = false; toast("No se pudo: " + err.message.replace(/^.*?: /, ""), 5000); }
  };
}

/* ------------------------------ INVENTARIO ------------------------------ */
function vistaInventario() {
  const T = $("tab");
  if (!F.empresa) F.empresa = String(misEmpresas()[0]?.id || "");
  const ps = prodVis().filter((p) => p.activo), pc = puedeCargar(Number(F.empresa));
  T.innerHTML = `<div class="filt card" style="grid-template-columns:minmax(0,1fr)">${selEmp(false)}</div>
   <p class="mut">Contá la mercadería y escribí lo que hay. Gasti hace los ajustes por la diferencia.</p>
   ${ps.length ? `<div class="scroll"><table class="items"><thead><tr><th>Producto</th><th class="num">Según Gasti</th><th style="width:140px">Contado</th><th class="num">Diferencia</th></tr></thead><tbody id="iT">
   ${ps.map((p) => `<tr data-p="${p.id}"><td><b>${esc(p.nombre)}</b> <span class="mut">${esc(p.unidad)}</span></td><td class="num">${esc(cant(stockDe(p.id)))}</td><td><input class="iC" inputmode="decimal"${pc ? "" : " disabled"}></td><td class="num iD"></td></tr>`).join("")}</tbody></table></div>
   ${pc ? '<button class="btn pri" id="iOk" type="button" style="margin-top:10px">Guardar inventario</button>' : ""}` : '<p class="mut">No hay productos en esta empresa.</p>'}`;
  onEmp(vistaInventario);
  $("iT")?.addEventListener("input", (e) => { const tr = e.target.closest("tr"), v = e.target.value.trim(); const d = v === "" ? "" : numero(v) - stockDe(Number(tr.dataset.p)); tr.querySelector(".iD").innerHTML = d === "" ? "" : `<b style="color:${d < 0 ? "#c0260a" : d > 0 ? "#1b7a3a" : "inherit"}">${d > 0 ? "+" : ""}${esc(cant(d))}</b>`; });
  if (!pc || !$("iOk")) return;
  $("iOk").onclick = async () => {
    $("iOk").disabled = true; let n = 0;
    for (const tr of T.querySelectorAll("#iT tr")) {
      const v = tr.querySelector(".iC").value.trim(); if (v === "") continue;
      const p = prod(tr.dataset.p), d = Math.round((numero(v) - stockDe(p.id)) * 1000) / 1000; if (!d) continue;
      const { error } = await sb.from("mov_stock").insert({ producto_id: p.id, empresa_id: p.empresa_id, tipo: "ajuste", cantidad: d, nota: "Inventario " + fechaLinda(hoy()) });
      if (error) { $("iOk").disabled = false; return toast(p.nombre + ": " + error.message.replace(/^.*?: /, ""), 5000); }
      n++;
    }
    toast(n ? n + " ajustes guardados." : "No había diferencias."); await cargar(); vistaInventario();
  };
}

/* ------------------------------ REPORTE DE UNIDADES ------------------------------ */
function filasReporte() {
  const sgn = (m) => (m.tipo === "salida" ? -1 : 1) * Number(m.cantidad);
  return prodVis().map((p) => {
    const ms = movs.filter((m) => m.producto_id === p.id);
    const ini = ms.filter((m) => m.fecha < F.desde).reduce((t, m) => t + sgn(m), 0);
    const per = ms.filter((m) => m.fecha >= F.desde && m.fecha <= F.hasta);
    const ent = per.filter((m) => m.tipo === "entrada").reduce((t, m) => t + Number(m.cantidad), 0);
    const sal = per.filter((m) => m.tipo === "salida").reduce((t, m) => t + Number(m.cantidad), 0);
    const aj = per.filter((m) => m.tipo === "ajuste").reduce((t, m) => t + Number(m.cantidad), 0);
    const fin = ini + ent - sal + aj;
    return { p, ini, ent, sal, aj, fin, valor: Math.max(0, fin) * Number(p.costo || 0) };
  }).filter((x) => x.p.activo || x.ini || x.ent || x.sal || x.aj || x.fin);
}
function vistaReporte() {
  const T = $("tab"), l = filasReporte();
  const tot = (k) => l.reduce((t, x) => t + x[k], 0), valor = {};
  l.forEach((x) => (valor[x.p.moneda] = (valor[x.p.moneda] || 0) + x.valor));
  T.innerHTML = `<div class="filt card" style="grid-template-columns:repeat(3,minmax(0,1fr)) auto">${selEmp()}<div><label for="qD">Desde</label><input id="qD" type="date" value="${esc(F.desde)}"></div><div><label for="qH">Hasta</label><input id="qH" type="date" value="${esc(F.hasta)}"></div><button class="btn dark" id="xls" type="button">⬇️ Excel</button></div>
   <div class="kpis"><div class="kpi main">Unidades que entraron<b>${esc(cant(tot("ent")))}</b></div><div class="kpi">Unidades que salieron<b>${esc(cant(tot("sal")))}</b></div><div class="kpi">Valor del stock al ${esc(fechaLinda(F.hasta))}<b>${Object.keys(valor).length ? Object.entries(valor).map(([m, v]) => esc(fmt(v, m))).join(" + ") : esc(fmt(0))}</b></div></div>
   ${l.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Producto</th><th>Empresa</th><th class="num">Al inicio</th><th class="num">Entradas</th><th class="num">Salidas</th><th class="num">Ajustes</th><th class="num">Al final</th><th class="num">Valor</th></tr></thead><tbody>
   ${l.map((x) => `<tr><td><b>${esc(x.p.nombre)}</b><div class="mut">${esc([x.p.codigo, x.p.unidad].filter(Boolean).join(" · "))}</div></td><td>${esc(nomEmp(x.p.empresa_id))}</td><td class="num">${esc(cant(x.ini))}</td><td class="num" style="color:#137a3a">${x.ent ? "+" + esc(cant(x.ent)) : "—"}</td><td class="num" style="color:#c0260a">${x.sal ? "−" + esc(cant(x.sal)) : "—"}</td><td class="num">${x.aj ? (x.aj > 0 ? "+" : "") + esc(cant(x.aj)) : "—"}</td><td class="num"><b>${esc(cant(x.fin))}</b> <span class="mut">${esc(x.p.unidad || "")}</span></td><td class="num">${esc(fmt(x.valor, x.p.moneda))}</td></tr>`).join("")}
   </tbody></table></div>` : '<p class="mut">No hay productos con estos filtros.</p>'}`;
  onEmp(vistaReporte);
  $("qD").onchange = () => { F.desde = $("qD").value || F.desde; vistaReporte(); };
  $("qH").onchange = () => { F.hasta = $("qH").value || F.hasta; vistaReporte(); };
  $("xls").onclick = async () => {
    if (!window.ExcelJS) return toast("No se pudo cargar el generador de Excel.");
    const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet("Unidades");
    ws.columns = [30, 12, 22, 10, 12, 12, 12, 12, 12, 16].map((width) => ({ width }));
    ws.addRow([`Stock en unidades · ${F.empresa ? nomEmp(F.empresa) : "todas las empresas"} · del ${fechaLinda(F.desde)} al ${fechaLinda(F.hasta)}`]).font = { bold: true, size: 14 };
    const h = ws.addRow(["Producto", "Código", "Empresa", "Unidad", "Al inicio", "Entradas", "Salidas", "Ajustes", "Al final", "Valor (último costo)"]);
    h.eachCell((c) => { c.font = { bold: true, color: { argb: "FFFFFFFF" } }; c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1B7F4B" } }; });
    filasReporte().forEach((x) => { const r = ws.addRow([x.p.nombre, x.p.codigo || "", nomEmp(x.p.empresa_id), x.p.unidad || "", x.ini, x.ent, x.sal, x.aj, x.fin, x.valor]); [5, 6, 7, 8, 9].forEach((i) => (r.getCell(i).numFmt = "#,##0.###")); r.getCell(10).numFmt = "#,##0.00"; });
    const buf = await wb.xlsx.writeBuffer(), a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    a.download = `stock-unidades-${F.desde}-al-${F.hasta}.xlsx`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
}

/* ------------------------------ COMPRADO Y VENDIDO (detalle de facturas, NO toca el stock) ------------------------------ */
let fitems = null;
async function vistaFacturado() {
  const T = $("tab");
  if (!fitems) {
    T.innerHTML = '<div class="leyendo"><span class="spin"></span>Sumando el detalle de las facturas…</div>';
    const r = await sb.from("factura_items").select("id,cantidad,precio_unit,descripcion,codigo,unidad,producto_id,factura_prov_id,factura_venta_id,facturas_prov(fecha,empresa_id,estado,tipo,numero,proveedor_id,moneda,iva),facturas_venta(fecha,empresa_id,estado,tipo,punto_venta,numero,cliente_id,moneda,iva)").is("remito_venta_id", null).limit(100000);
    if (r.error) { T.innerHTML = '<p class="mut">No pude leer el detalle de las facturas.</p>'; return; }
    fitems = r.data || [];
  }
  const misE = misEmpresas().map((e) => e.id);
  // IVA de cada línea: el IVA de la factura repartido según el importe de cada línea
  const totLin = {}; fitems.forEach((i) => { const k = i.factura_prov_id || i.factura_venta_id; totLin[k] = (totLin[k] || 0) + (Number(i.cantidad) || 0) * (Number(i.precio_unit) || 0); });
  const l = fitems.map((i) => {
    const fp = i.facturas_prov, fv = i.facturas_venta, f = fp || fv; if (!f) return null;
    if (fp && fp.estado === "rechazada") return null;
    if (fv && (fv.estado === "anulada" || fv.tipo === "Remito")) return null;
    const nc = fv && /^Nota de crédito/i.test(fv.tipo || "");
    const imp = (Number(i.cantidad) || 0) * (Number(i.precio_unit) || 0), tl = totLin[i.factura_prov_id || i.factura_venta_id] || 0;
    return { i, f, compra: !!fp, nc, emp: f.empresa_id, fecha: f.fecha, mon: f.moneda || "ARS", cant: Number(i.cantidad) || 0, imp, iva: tl > 0 ? (Number(f.iva) || 0) * imp / tl : 0 };
  }).filter((x) => x && misE.includes(x.emp) && (!F.empresa || String(x.emp) === F.empresa) && x.fecha >= F.desde && x.fecha <= F.hasta);
  const prodDe = (x) => x.i.producto_id ? prods.find((p) => p.id === x.i.producto_id) : null;
  const clave = (x) => { const p = prodDe(x); return p ? "p" + p.id : "d" + x.emp + "|" + (x.i.descripcion || x.i.codigo || "").trim().toLowerCase(); };
  const g = {};
  l.forEach((x) => {
    const k = clave(x), p = prodDe(x);
    const r = g[k] || (g[k] = { nombre: p ? p.nombre : (x.i.descripcion || x.i.codigo || "Sin descripción"), unidad: p?.unidad || x.i.unidad || "", emp: x.emp, serv: p ? p.contable === false : false, cC: 0, iC: {}, cV: 0, iV: {}, cN: 0, iN: {}, vC: {}, vV: {}, vN: {}, filas: [] });
    const ad = (o) => (o[x.mon] = (o[x.mon] || 0) + x.iva);
    if (x.compra) { r.cC += x.cant; r.iC[x.mon] = (r.iC[x.mon] || 0) + x.imp; ad(r.vC); } else if (x.nc) { r.cN += x.cant; r.iN[x.mon] = (r.iN[x.mon] || 0) + x.imp; ad(r.vN); } else { r.cV += x.cant; r.iV[x.mon] = (r.iV[x.mon] || 0) + x.imp; ad(r.vV); }
    r.filas.push(x);
  });
  const rows = Object.values(g).sort((a, b) => a.nombre.localeCompare(b.nombre));
  rows.forEach((r) => { r.vNeto = {}; [[r.vV, 1], [r.vN, -1], [r.vC, -1]].forEach(([o, sg]) => Object.entries(o).forEach(([m, v]) => (r.vNeto[m] = (r.vNeto[m] || 0) + sg * v))); });
  const netoTxt = (o) => { const e = Object.entries(o).filter(([, v]) => Math.abs(v) > 0.005); return e.length ? e.map(([m, v]) => `<span style="color:${v > 0 ? "#c0260a" : "#1b7a3a"}">${v > 0 ? "a pagar " : "a favor "}${esc(fmt(Math.abs(v), m))}</span>`).join(" + ") : "—"; };
  const plata = (o) => Object.keys(o).length ? Object.entries(o).map(([m, v]) => fmt(v, m)).join(" + ") : "—";
  const suma = (k) => { const o = {}; rows.forEach((r) => Object.entries(r[k]).forEach(([m, v]) => (o[m] = (o[m] || 0) + v))); return o; };
  const nroF = (x) => x.compra ? `${x.f.tipo || "Factura"} ${x.f.numero || ""} · ${(provs.find((p) => p.id === x.f.proveedor_id) || {}).nombre || "proveedor"}` : `${x.f.tipo} ${String(x.f.punto_venta || 0).padStart(5, "0")}-${String(x.f.numero || 0).padStart(8, "0")} · ${(clis.find((c) => c.id === x.f.cliente_id) || {}).nombre || "cliente"}`;
  T.innerHTML = `<div class="filt card" style="grid-template-columns:repeat(3,minmax(0,1fr)) auto">${selEmp()}<div><label for="qD">Desde</label><input id="qD" type="date" value="${esc(F.desde)}"></div><div><label for="qH">Hasta</label><input id="qH" type="date" value="${esc(F.hasta)}"></div><button class="btn dark" id="xls" type="button">⬇️ Excel</button></div>
   <div class="aviso info" style="margin:10px 0">🧾 Suma el detalle de las <b>facturas</b> de compra y de venta, producto por producto. Muestra las <b>unidades</b> y el <b>IVA de cada producto</b> (el IVA de cada factura repartido entre sus líneas): <span style="color:#c0260a">rojo débito</span>, negro crédito. Es solo para mirar: <b>no mueve el stock</b>.</div>
   <div class="kpis"><div class="kpi">Comprado (facturas de proveedores)<b>${esc(plata(suma("iC")))}</b></div><div class="kpi main">Vendido (facturas emitidas)<b>${esc(plata(suma("iV")))}</b></div><div class="kpi">Notas de crédito emitidas<b>${esc(plata(suma("iN")))}</b></div><div class="kpi">IVA crédito (compras)<b style="color:#111">${esc(plata(suma("vC")))}</b></div><div class="kpi">IVA débito (ventas)<b style="color:#c0260a">${esc(plata(suma("vV")))}</b></div></div>
   ${rows.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Producto</th><th>Empresa</th><th class="num">Comprado (unid.)</th><th class="num">IVA crédito</th><th class="num">Vendido (unid.)</th><th class="num" style="color:#c0260a">IVA débito</th><th class="num">NC (unid.)</th><th class="num">Unid. comprado − vendido</th><th class="num">IVA del producto</th></tr></thead><tbody id="fdT">
   ${rows.map((r, k) => `<tr data-k="${k}" style="cursor:pointer"><td><b>${esc(r.nombre)}</b>${r.serv ? ' <span class="badge b-observado">servicio</span>' : ""}<div class="mut">${esc(r.unidad)} · ${r.filas.length} línea${r.filas.length === 1 ? "" : "s"} · tocá para ver</div></td><td>${esc(nomEmp(r.emp))}</td><td class="num"><b style="font-size:16px">${r.cC ? esc(cant(r.cC)) : "—"}</b><div class="mut">${esc(plata(r.iC))}</div></td><td class="num" style="color:#111">${esc(plata(r.vC))}</td><td class="num"><b style="font-size:16px">${r.cV ? esc(cant(r.cV)) : "—"}</b><div class="mut">${esc(plata(r.iV))}</div></td><td class="num" style="color:#c0260a">${esc(plata(r.vV))}</td><td class="num">${r.cN ? esc(cant(r.cN)) : "—"}</td><td class="num"><b style="font-size:16px">${esc(cant(r.cC - r.cV + r.cN))}</b></td><td class="num">${netoTxt(r.vNeto)}</td></tr>
     <tr class="fdDet" data-d="${k}" hidden><td colspan="9"><table style="font-size:14px"><tbody>${r.filas.sort((a, b) => a.fecha.localeCompare(b.fecha)).map((x) => `<tr><td>${esc(fechaLinda(x.fecha))}</td><td>${x.compra ? "🏭 Compra" : x.nc ? "↩️ Nota de crédito" : "💰 Venta"}</td><td>${esc(nroF(x))}</td><td class="num">${esc(cant(x.cant))} unid.</td><td class="num">${esc(fmt(x.imp, x.mon))}</td><td class="num" style="color:${x.compra ? "#111" : "#c0260a"}">IVA ${esc(fmt(x.iva, x.mon))}</td></tr>`).join("")}</tbody></table></td></tr>`).join("")}
   </tbody></table></div>` : '<p class="mut">No hay facturas con detalle de productos en este período.</p>'}`;
  onEmp(vistaFacturado);
  $("qD").onchange = () => { F.desde = $("qD").value || F.desde; vistaFacturado(); };
  $("qH").onchange = () => { F.hasta = $("qH").value || F.hasta; vistaFacturado(); };
  if ($("fdT")) $("fdT").onclick = (e) => { const tr = e.target.closest("tr[data-k]"); if (!tr) return; const d = $("fdT").querySelector(`tr[data-d="${tr.dataset.k}"]`); d.hidden = !d.hidden; };
  $("xls").onclick = async () => {
    if (!window.ExcelJS) return toast("No se pudo cargar el generador de Excel.");
    const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet("Por producto"), wd = wb.addWorksheet("Detalle");
    ws.columns = [32, 22, 10, 14, 18, 16, 14, 18, 16, 10, 16, 18].map((width) => ({ width }));
    ws.addRow([`Comprado y vendido según facturas · ${F.empresa ? nomEmp(F.empresa) : "todas las empresas"} · del ${fechaLinda(F.desde)} al ${fechaLinda(F.hasta)} (no es stock)`]).font = { bold: true, size: 13 };
    const h = ws.addRow(["Producto", "Empresa", "Unidad", "Comprado unid.", "Comprado $", "IVA crédito", "Vendido unid.", "Vendido $", "IVA débito", "NC unid.", "Unid. comprado − vendido", "IVA del producto (+ a pagar / − a favor)"]);
    h.eachCell((c) => { c.font = { bold: true, color: { argb: "FFFFFFFF" } }; c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1B7F4B" } }; });
    const pesos = (o) => Object.entries(o).map(([m, v]) => (m === "ARS" ? "" : m + " ") + v.toFixed(2)).join(" + ");
    rows.forEach((r) => ws.addRow([r.nombre, nomEmp(r.emp), r.unidad, r.cC, pesos(r.iC), pesos(r.vC), r.cV, pesos(r.iV), pesos(r.vV), r.cN, r.cC - r.cV + r.cN, pesos(r.vNeto)]));
    wd.columns = [12, 18, 40, 32, 10, 14, 14, 8].map((width) => ({ width }));
    const h2 = wd.addRow(["Fecha", "Tipo", "Comprobante", "Producto", "Cantidad", "Importe", "IVA", "Moneda"]);
    h2.eachCell((c) => { c.font = { bold: true, color: { argb: "FFFFFFFF" } }; c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1B7F4B" } }; });
    rows.forEach((r) => r.filas.forEach((x) => wd.addRow([x.fecha, x.compra ? "Compra" : x.nc ? "Nota de crédito" : "Venta", nroF(x), r.nombre, x.cant, x.imp, Math.round(x.iva * 100) / 100, x.mon])));
    const buf = await wb.xlsx.writeBuffer(), a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    a.download = `comprado-y-vendido-${F.desde}-al-${F.hasta}.xlsx`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
}

$("salir").onclick = async () => { await sb.auth.signOut(); location.reload(); };
alCambiarSesion(() => { if (!ses) iniciar(); });
iniciar().catch(() => {});

/* ------------------------------ FACTURAS YA CARGADAS → STOCK ------------------------------ */
// Las facturas de proveedores cargadas antes del stock automático no tienen el detalle de productos.
// Gasti vuelve a leer la foto de cada una, saca los productos y los pasa al stock (crea los productos que no existan).
let fviejas = null;
const vjJpeg = (src) => { const k = Math.min(1, 2000 / Math.max(src.width, src.height)), c = document.createElement("canvas"); c.width = Math.round(src.width * k); c.height = Math.round(src.height * k); const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(src, 0, 0, c.width, c.height); return new Promise((r) => c.toBlob(r, "image/jpeg", 0.85)); };
const vjImg = (b) => new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ko; i.src = URL.createObjectURL(b); });
const vjB64 = (b) => new Promise((r) => { const f = new FileReader(); f.onload = () => r(String(f.result).split(",")[1]); f.readAsDataURL(b); });
let vjPdf = null;
async function vjPdfPagina(b) {
  if (!vjPdf) { const u = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/"; await new Promise((ok, ko) => { const s = document.createElement("script"); s.src = u + "pdf.min.js"; s.onload = ok; s.onerror = ko; document.head.appendChild(s); }); vjPdf = window.pdfjsLib; vjPdf.GlobalWorkerOptions.workerSrc = u + "pdf.worker.min.js"; }
  const doc = await vjPdf.getDocument({ data: new Uint8Array(await b.arrayBuffer()), isEvalSupported: false }).promise;
  const pg = await doc.getPage(1), v = pg.getViewport({ scale: 2.2 }), c = document.createElement("canvas"); c.width = v.width; c.height = v.height;
  const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); await pg.render({ canvasContext: x, viewport: v }).promise; return c;
}
const sinProductos = () => { try { return JSON.parse(localStorage.getItem("gasti-fact-sin-prod") || "[]"); } catch { return []; } };
async function cargarViejas() {
  const [f, i] = await Promise.all([sb.from("facturas_prov").select("id,proveedor_id,empresa_id,tipo,numero,fecha,estado,foto_path,oc_id").neq("estado", "rechazada").order("fecha").limit(5000), sb.from("factura_items").select("factura_prov_id").not("factura_prov_id", "is", null).limit(100000)]);
  if (f.error || i.error) return null;
  const con = new Set((i.data || []).map((x) => x.factura_prov_id)), ocConStock = new Set(movs.filter((m) => m.oc_id).map((m) => m.oc_id)), sp = sinProductos();
  return (f.data || []).filter((x) => !con.has(x.id) && !(x.oc_id && ocConStock.has(x.oc_id)) && !sp.includes(x.id) && misEmpresas().some((e) => e.id === x.empresa_id) && puedeCargar(x.empresa_id));
}
async function vistaViejas() {
  const T = $("tab"); T.innerHTML = '<div class="leyendo"><span class="spin"></span>Buscando facturas…</div>';
  fviejas = await cargarViejas();
  if (!fviejas) { T.innerHTML = '<p class="mut">No pude leer las facturas.</p>'; return; }
  const conFoto = fviejas.filter((f) => f.foto_path), sinFoto = fviejas.filter((f) => !f.foto_path);
  const fila = (f) => `<tr data-f="${esc(f.id)}"><td>${esc(fechaLinda(f.fecha))}</td><td>${esc(provs.find((p) => p.id === f.proveedor_id)?.nombre || "")}</td><td>${esc((f.tipo || "") + " " + (f.numero || ""))}</td><td>${esc(nomEmp(f.empresa_id))}</td><td class="vjE">${f.foto_path ? '<span class="mut">Pendiente</span>' : '<span class="mut">Sin foto</span>'}</td></tr>`;
  T.innerHTML = `<div class="card" style="margin-bottom:12px"><h2 style="font-size:20px;margin-top:0">Pasar al stock las facturas ya cargadas</h2>
   <p>Desde ahora cada factura escaneada entra sola al stock. Las que se cargaron antes no tenían el detalle de productos: Gasti vuelve a leer la foto de cada una, saca los productos y cantidades, y las suma al stock con la fecha de la factura. Los productos que no existan se crean solos.</p>
   ${conFoto.length ? `<button class="btn pri" id="vjTodo" type="button">📥 Pasar al stock ${conFoto.length === 1 ? "la factura" : "las " + conFoto.length + " facturas"}</button> <span class="mut" id="vjProg"></span>` : '<p class="mut" style="margin:0">✅ No quedan facturas con foto para pasar al stock.</p>'}
   ${sinFoto.length ? `<p class="mut" style="margin-bottom:0">${sinFoto.length} sin foto: a esas cargales el detalle a mano en 🏭 Proveedores (editar la factura).</p>` : ""}</div>
   ${fviejas.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Fecha</th><th>Proveedor</th><th>Factura</th><th>Empresa</th><th>Resultado</th></tr></thead><tbody>${fviejas.map(fila).join("")}</tbody></table></div>` : ""}`;
  if ($("vjTodo")) $("vjTodo").onclick = async () => {
    $("vjTodo").disabled = true;
    const r = await procesarViejas(conFoto, (f, t) => { const c = T.querySelector(`tr[data-f="${f.id}"] .vjE`); if (c) c.innerHTML = t; }, (n) => { $("vjProg").textContent = `Leyendo ${n} de ${conFoto.length}…`; });
    $("vjProg").textContent = `Listo: ${r.ok} de ${conFoto.length} facturas pasadas al stock (${dec(r.uds)} unidades).`;
    await cargar();
  };
}
// Lee cada factura vieja y le carga el detalle (el stock se mueve solo). Las que fallan se reintentan hasta 2 veces.
const fallas = () => { try { return JSON.parse(localStorage.getItem("gasti-fact-fallas") || "{}"); } catch { return {}; } };
async function procesarViejas(lista, pon = () => {}, prog = () => {}) {
  let ok = 0, n = 0, uds = 0;
  for (const f of lista) {
    n++; prog(n);
    try {
      const d = await sb.storage.from("tickets").download(f.foto_path); if (d.error) throw new Error("no encontré la foto");
      const blob = d.data, esPdf = /pdf/i.test(blob.type) || /\.pdf$/i.test(f.foto_path);
      const jpg = await vjJpeg(esPdf ? await vjPdfPagina(blob) : await vjImg(blob));
      const r = await sb.functions.invoke("leer-ticket", { body: { modo: "factura", imagen: await vjB64(jpg), tipo: "image/jpeg", empresas: empresas.map((e) => e.nombre), cuits: empresas.map((e) => e.cuit).filter(Boolean) } });
      if (r.error || !r.data?.datos) throw new Error("no se pudo leer");
      const nu = facturaEsNuestra(r.data.datos, empresas);
      if (nu) { localStorage.setItem("gasti-fact-sin-prod", JSON.stringify([...sinProductos(), f.id])); pon(f, `<span class="badge b-observado">Es una venta de ${esc(nu.nombre)}</span> <span class="mut">no suma: cargala en 💰 Ventas</span>`); continue; }
      const items = (Array.isArray(r.data.datos.items) ? r.data.datos.items : []).filter((x) => Number(x.cantidad) > 0 && (x.descripcion || x.codigo))
        .map((x) => ({ factura_prov_id: f.id, producto_id: null, descripcion: String(x.descripcion || x.codigo).trim().slice(0, 200), codigo: x.codigo || null, unidad: x.unidad || null, cantidad: Number(x.cantidad), precio_unit: Number(x.precio_unit) || 0, nuevo: x.es_mercaderia !== false }));
      if (!items.length) { localStorage.setItem("gasti-fact-sin-prod", JSON.stringify([...sinProductos(), f.id])); pon(f, '<span class="mut">Sin productos (servicio)</span>'); continue; }
      const { error } = await sb.from("factura_items").insert(items); if (error) throw new Error(error.message.replace(/^.*?: /, ""));
      ok++; uds += items.reduce((t, x) => t + x.cantidad, 0); pon(f, `<span class="badge b-aprobado">✓ ${items.length} producto${items.length === 1 ? "" : "s"}</span>`);
    } catch (e) {
      const fa = fallas(); fa[f.id] = (fa[f.id] || 0) + 1; localStorage.setItem("gasti-fact-fallas", JSON.stringify(fa));
      pon(f, `<span class="badge b-rechazado">No se pudo</span> <span class="mut">${esc(e.message || "")}</span>`);
    }
  }
  return { ok, uds };
}
// Al entrar a Stock, las facturas cargadas antes pasan solas al stock (una sola vez cada una)
async function autoViejas() {
  if (!misEmpresas().some((e) => puedeCargar(e.id))) return;
  const ahora = Date.now(), lock = Number(localStorage.getItem("gasti-viejas-lock") || 0); if (ahora - lock < 10 * 60e3) return;
  const l = ((await cargarViejas()) || []).filter((f) => f.foto_path && (fallas()[f.id] || 0) < 2); if (!l.length) return;
  localStorage.setItem("gasti-viejas-lock", String(ahora));
  toast(`📥 Pasando al stock ${l.length === 1 ? "1 factura cargada" : l.length + " facturas cargadas"} antes del stock automático…`, 5000);
  const r = await procesarViejas(l);
  localStorage.removeItem("gasti-viejas-lock");
  toast(`✅ Listo: ${r.ok} factura${r.ok === 1 ? "" : "s"} sumada${r.ok === 1 ? "" : "s"} al stock (${dec(r.uds)} unidades).`, 6000);
  await cargar(); render();
}
}
