/* Gasti · Stock: productos, entradas (remitos), salidas (ventas), ajustes e inventario por empresa */
{
$("gs").innerHTML = GASTI_SVG;
const main = $("main");
let ses = null, yo = null, empresas = [], prods = [], movs = [], ocs = [], fvs = [], provs = [], tab = new URLSearchParams(location.search).get("tab") || "productos";
const F = { empresa: "", desde: hoy().slice(0, 8) + "01", hasta: hoy(), prod: "" };
const nomEmp = (id) => empresas.find((e) => e.id === Number(id))?.nombre || "";
const prod = (id) => prods.find((p) => p.id === Number(id)) || {};
const esAdmin = () => yo?.rol === "admin";
const puedeCargar = (emp) => esAdmin() || (yo?.rol === "gerente" && (yo.empresas_ver || []).includes(Number(emp)));
const misEmpresas = () => (yo?.rol === "gerente" || yo?.rol === "contadora") && (yo.empresas_ver || []).length ? empresas.filter((e) => yo.empresas_ver.includes(e.id)) : empresas;
const numero = (v) => { let t = String(v || "").trim(), neg = /^-/.test(t); t = t.replace(/[^\d.,]/g, ""); if (t.includes(",")) t = t.replace(/\./g, "").replace(",", "."); else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, ""); const n = Number(t) || 0; return neg ? -n : n; };
const cant = (n) => Number(n).toLocaleString("es-AR", { maximumFractionDigits: 3 });
const dec = (v) => (v ? String(v).replace(".", ",") : "");
const stockDe = (id) => movs.filter((m) => m.producto_id === id).reduce((t, m) => t + (m.tipo === "salida" ? -1 : 1) * Number(m.cantidad), 0);
const prodVis = () => prods.filter((p) => misEmpresas().some((e) => e.id === p.empresa_id) && (!F.empresa || String(p.empresa_id) === F.empresa));
const TIPO = { entrada: ["Entrada", "b-aprobado"], salida: ["Salida", "b-rechazado"], ajuste: ["Ajuste", "b-observado"] };

async function iniciar() {
  if (!sb) { main.innerHTML = '<div class="card"><p>Falta configurar config.js.</p></div>'; return; }
  const { data } = await sb.auth.getSession(); ses = data.session;
  if (!ses) return montarLogin(main, (s) => { ses = s; iniciar(); });
  $("salir").classList.remove("hide");
  if (necesitaClave(ses)) return crearClave(main, async () => { const r = await sb.auth.getSession(); ses = r.data.session; iniciar(); });
  const { data: p } = await sb.from("perfiles").select("*").eq("id", ses.user.id).maybeSingle(); yo = p;
  if (!yo || !["admin", "gerente", "contadora"].includes(yo.rol)) { main.innerHTML = '<div class="card"><h2>Sin permiso</h2><p>Stock lo ven el administrador, los gerentes y la contadora.</p></div>'; return; }
  const e = await sb.from("empresas").select("*").order("id"); empresas = e.data || [];
  if (!F.empresa && misEmpresas().length > 1) { const c = misEmpresas().find((x) => /craso/i.test(x.nombre)); if (c) F.empresa = String(c.id); }
  await cargar(); render();
}
async function cargar() {
  const [p, m] = await Promise.all([sb.from("productos").select("*").order("nombre"), sb.from("mov_stock").select("*").order("fecha").order("id").limit(100000)]);
  if (p.error || m.error) { main.innerHTML = '<div class="card"><h2>Falta un paso</h2><p>Para usar Stock hay que correr <b>supabase/stock.sql</b> en Supabase.</p></div>'; throw new Error("sin tablas"); }
  prods = p.data || []; movs = m.data || [];
  const [o, f, v] = await Promise.all([sb.from("ordenes_compra").select("id,numero,empresa_id,proveedor_id,items,estado,remito_path,remito_fecha,fecha").neq("estado", "anulada").order("id", { ascending: false }).limit(2000), sb.from("facturas_venta").select("id,empresa_id,cliente_id,tipo,punto_venta,numero,fecha,estado").eq("estado", "emitida").order("fecha", { ascending: false }).limit(2000), sb.from("proveedores").select("id,nombre")]);
  ocs = o.data || []; fvs = f.data || []; provs = v.data || [];
}
function render() {
  const b = (t, n) => `<button data-t="${t}" class="${tab === t ? "on" : ""}">${n}</button>`;
  main.innerHTML = `<div class="tabs">${b("productos", "Productos y stock")}${b("movs", "Movimientos")}${b("remitos", "🚚 Ingresar remitos")}${b("inventario", "📋 Inventario")}</div><div id="tab"></div>`;
  main.querySelector(".tabs").onclick = (e) => { const t = e.target.dataset.t; if (t) { tab = t; render(); } };
  ({ productos: vistaProductos, movs: vistaMovs, remitos: vistaRemitos, inventario: vistaInventario }[tab] || vistaProductos)();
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
      <td class="wide"><div class="acc"><button class="btn sm" data-ver type="button">Movimientos</button>${puedeCargar(p.empresa_id) ? '<button class="btn sm" data-ed type="button">Editar</button>' : ""}</div></td></tr>`; }).join("")}</tbody></table></div>` : '<p class="mut">Todavía no hay productos.</p>'}
   ${emps.length ? '<div class="card" style="margin-top:16px" id="pForm"></div>' : ""}`;
  onEmp(vistaProductos);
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
  $("pT")?.addEventListener("click", (e) => { const p = prod(e.target.closest("tr")?.dataset.p); if (e.target.closest("[data-ver]")) { F.prod = String(p.id); tab = "movs"; return render(); } if (e.target.closest("[data-ed]")) { form(p); $("pForm").scrollIntoView({ behavior: "smooth" }); } });
}

/* ------------------------------ MOVIMIENTOS ------------------------------ */
function vistaMovs() {
  const T = $("tab"), ps = prodVis(), carga = ps.some((p) => puedeCargar(p.empresa_id));
  const l = movs.filter((m) => m.fecha >= F.desde && m.fecha <= F.hasta && ps.some((p) => p.id === m.producto_id) && (!F.prod || String(m.producto_id) === F.prod)).reverse();
  T.innerHTML = `<div class="filt card" style="grid-template-columns:repeat(4,minmax(0,1fr))">${selEmp()}<div><label for="qP">Producto</label><select id="qP"><option value="">Todos</option>${ps.map((p) => `<option value="${p.id}"${String(p.id) === F.prod ? " selected" : ""}>${esc(p.nombre)}</option>`).join("")}</select></div><div><label for="qD">Desde</label><input id="qD" type="date" value="${esc(F.desde)}"></div><div><label for="qH">Hasta</label><input id="qH" type="date" value="${esc(F.hasta)}"></div></div>
   ${carga ? '<div style="display:flex;gap:8px;flex-wrap:wrap;margin:12px 0"><button class="btn pri" data-n="entrada" type="button">⬇️ Entrada</button><button class="btn" data-n="salida" type="button">⬆️ Salida</button><button class="btn" data-n="ajuste" type="button">⚖️ Ajuste</button></div><div id="nBox"></div>' : ""}
   ${l.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Fecha</th><th>Producto</th><th>Movimiento</th><th class="num">Cantidad</th><th>Origen</th><th></th></tr></thead><tbody id="mT">
   ${l.map((m) => { const p = prod(m.producto_id), o = ocs.find((x) => x.id === m.oc_id), f = fvs.find((x) => x.id === m.factura_venta_id);
     return `<tr data-m="${m.id}"><td>${esc(fechaLinda(m.fecha))}</td><td><b>${esc(p.nombre || "")}</b><div class="mut">${esc(nomEmp(m.empresa_id))}</div></td><td><span class="badge ${TIPO[m.tipo][1]}">${TIPO[m.tipo][0]}</span></td><td class="num"><b>${m.tipo === "salida" ? "−" : Number(m.cantidad) > 0 ? "+" : ""}${esc(cant(m.tipo === "salida" ? m.cantidad : m.cantidad))}</b> ${esc(p.unidad || "")}</td>
      <td class="mut">${esc([o && "Remito de " + o.numero, f && f.tipo + " " + String(f.punto_venta || 0).padStart(5, "0") + "-" + String(f.numero || "").padStart(8, "0"), m.nota].filter(Boolean).join(" · "))}</td><td>${puedeCargar(m.empresa_id) ? '<button class="btn sm" data-del type="button">Borrar</button>' : ""}</td></tr>`; }).join("")}</tbody></table></div>` : '<p class="mut">No hay movimientos en el período.</p>'}`;
  onEmp(vistaMovs);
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
   <p class="mut">Órdenes de compra con remito firmado que todavía no se ingresaron al stock. Elegí a qué producto corresponde cada ítem y tocá Ingresar.</p>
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

$("salir").onclick = async () => { await sb.auth.signOut(); location.reload(); };
alCambiarSesion(() => { if (!ses) iniciar(); });
iniciar().catch(() => {});
}
