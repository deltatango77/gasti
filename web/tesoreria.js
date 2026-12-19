/* Gasti · Tesorería: cuentas de banco y caja, movimientos y conciliación con el extracto */
{
$("gs").innerHTML = GASTI_SVG; setTimeout(() => gastiSaludoDelDia().catch(() => {}), 1500);
const main = $("main");
let ses = null, yo = null, empresas = [], ctas = [], movs = [], extr = [], tab = new URLSearchParams(location.search).get("tab") || "cuentas";
const F = { empresa: "", cuenta: "", desde: hoy().slice(0, 8) + "01", hasta: hoy() };
const nomEmp = (id) => empresas.find((e) => e.id === Number(id))?.nombre || "";
const cta = (id) => ctas.find((c) => c.id === Number(id)) || {};
const esAdmin = () => yo?.rol === "admin";
const puedeCargar = (emp) => puedeArea(yo, emp, "tesoreria");
const misEmpresas = () => empresasVisibles(yo, empresas);
const numero = (v) => { if (typeof v === "number") return v; let t = String(v || "").trim(), neg = /^\(.*\)$/.test(t) || /^-/.test(t) || /-$/.test(t); t = t.replace(/[^\d.,]/g, ""); if (t.includes(",")) t = t.replace(/\./g, "").replace(",", "."); else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, ""); const n = Number(t) || 0; return neg ? -n : n; };
const dec = (v) => (v ? String(v).replace(".", ",") : "");
const ICON = { banco: "🏦", caja: "💵", billetera: "📱" };
const saldoCta = (c, hasta) => Number(c.saldo_inicial) + movs.filter((m) => m.cuenta_id === c.id && (!hasta || m.fecha <= hasta)).reduce((t, m) => t + (m.tipo === "ingreso" ? 1 : -1) * Number(m.monto), 0);
const ctasVis = () => ctas.filter((c) => misEmpresas().some((e) => e.id === c.empresa_id) && (!F.empresa || String(c.empresa_id) === F.empresa));

async function iniciar() {
  if (!sb) { main.innerHTML = '<div class="card"><p>Falta configurar config.js.</p></div>'; return; }
  const { data } = await sb.auth.getSession(); ses = data.session;
  if (!ses) return montarLogin(main, (s) => { ses = s; iniciar(); });
  $("salir").classList.remove("hide");
  if (necesitaClave(ses)) return crearClave(main, async () => { const r = await sb.auth.getSession(); ses = r.data.session; iniciar(); });
  const { data: p } = await sb.from("perfiles").select("*").eq("id", ses.user.id).maybeSingle(); yo = p;
  if (!yo || !ROLES_ERP.includes(yo.rol)) { main.innerHTML = '<div class="card"><h2>Sin permiso</h2><p>Tesorería la ven el administrador, los gerentes, la contadora y los niveles Compras, Tesorería y Ventas.</p></div>'; return; }
  const e = await sb.from("empresas").select("*").order("id"); empresas = e.data || [];
  F.empresa = empresaGuardada(misEmpresas()); await cargar(); render();
  barraEmpresa(misEmpresas(), (v) => { F.empresa = v; render(); });
}
async function cargar() {
  const [c, m, x] = await Promise.all([sb.from("cuentas_tes").select("*").order("empresa_id").order("nombre"), sb.from("mov_tes").select("*").order("fecha").order("id").limit(50000), sb.from("extracto_tes").select("*").order("fecha").limit(50000)]);
  if (c.error || m.error || x.error) { main.innerHTML = '<div class="card"><h2>Falta un paso</h2><p>Para usar Tesorería hay que correr <b>supabase/tesoreria.sql</b> en Supabase.</p></div>'; throw new Error("sin tablas"); }
  ctas = c.data || []; movs = m.data || []; extr = x.data || [];
  if (F.cuenta && !ctas.some((k) => String(k.id) === F.cuenta)) F.cuenta = "";
}
function render() {
  const b = (t, n) => `<button data-t="${t}" class="${tab === t ? "on" : ""}">${n}</button>`;
  main.innerHTML = `<div class="tabs">${b("cuentas", "Cuentas y saldos")}${b("movs", "Movimientos")}${b("conc", "Conciliación bancaria")}</div><div id="tab"></div>`;
  main.querySelector(".tabs").onclick = (e) => { const t = e.target.dataset.t; if (t) { tab = t; render(); } };
  ({ cuentas: vistaCuentas, movs: vistaMovs, conc: vistaConc }[tab] || vistaCuentas)();
}
const selEmp = () => `<div><label for="qEmp">Empresa</label><select id="qEmp"><option value="">Todas</option>${misEmpresas().map((e) => `<option value="${e.id}"${String(e.id) === F.empresa ? " selected" : ""}>${esc(e.nombre)}</option>`).join("")}</select></div>`;
const selCta = (todas) => `<div><label for="qCta">Cuenta</label><select id="qCta">${todas ? '<option value="">Todas</option>' : ""}${ctasVis().map((c) => `<option value="${c.id}"${String(c.id) === F.cuenta ? " selected" : ""}>${ICON[c.tipo] || ""} ${esc(c.nombre)} · ${esc(nomEmp(c.empresa_id))} (${esc(c.moneda)})</option>`).join("")}</select></div>`;
const onFiltros = (fn) => {
  $("qEmp") && ($("qEmp").onchange = () => { F.empresa = $("qEmp").value; F.cuenta = ""; fn(); });
  $("qCta") && ($("qCta").onchange = () => { F.cuenta = $("qCta").value; fn(); });
  $("qD") && ($("qD").onchange = () => { F.desde = $("qD").value || F.desde; fn(); });
  $("qH") && ($("qH").onchange = () => { F.hasta = $("qH").value || F.hasta; fn(); });
};

/* ------------------------------ CUENTAS ------------------------------ */
function vistaCuentas() {
  const T = $("tab"), emps = misEmpresas().filter((e) => puedeCargar(e.id)), l = ctasVis();
  const tot = {}; l.filter((c) => c.activa).forEach((c) => (tot[c.moneda] = (tot[c.moneda] || 0) + saldoCta(c)));
  const sinConc = movs.filter((m) => !m.conciliado && cta(m.cuenta_id).tipo === "banco" && l.some((c) => c.id === m.cuenta_id)).length;
  T.innerHTML = `<div class="filt card" style="grid-template-columns:minmax(0,1fr)">${selEmp()}</div>
   <div class="kpis"><div class="kpi main">Disponible hoy<b>${Object.keys(tot).length ? Object.entries(tot).map(([m, v]) => esc(fmt(v, m))).join(" + ") : esc(fmt(0))}</b></div><div class="kpi">Cuentas<b>${l.filter((c) => c.activa).length}</b></div><div class="kpi">Movimientos de banco sin conciliar<b>${sinConc}</b></div></div>
   ${l.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Cuenta</th><th>Empresa</th><th>Datos</th><th class="num">Saldo</th><th></th></tr></thead><tbody id="cT">
   ${l.map((c) => `<tr data-c="${c.id}"${c.activa ? "" : ' style="opacity:.5"'}><td><b>${ICON[c.tipo] || ""} ${esc(c.nombre)}</b><div class="mut">${esc(c.tipo)} · ${esc(c.moneda)}${c.activa ? "" : " · cerrada"}</div></td><td>${esc(nomEmp(c.empresa_id))}</td><td class="mut">${esc([c.banco, c.cbu && "CBU " + c.cbu, c.alias && "Alias " + c.alias].filter(Boolean).join(" · "))}</td><td class="num"><b>${esc(fmt(saldoCta(c), c.moneda))}</b></td>
     <td class="wide"><div class="acc"><button class="btn sm" data-ver type="button">Movimientos</button>${puedeCargar(c.empresa_id) ? '<button class="btn sm" data-ed type="button">Editar</button>' : ""}</div></td></tr>`).join("")}</tbody></table></div>`
   : '<p class="mut">Todavía no hay cuentas. Agregá las cuentas de banco y la caja de cada empresa.</p>'}
   ${emps.length ? `<div class="card" style="margin-top:16px" id="cForm"></div>` : ""}`;
  onFiltros(vistaCuentas);
  const form = (c = {}) => {
    $("cForm").innerHTML = `<h2 style="font-size:20px">${c.id ? "Editar cuenta" : "Agregar cuenta"}</h2><div class="grid2">
     <div><label for="kEmp">Empresa</label><select id="kEmp">${emps.map((e) => `<option value="${e.id}"${e.id === c.empresa_id ? " selected" : ""}>${esc(e.nombre)}</option>`).join("")}</select></div>
     <div><label for="kNom">Nombre</label><input id="kNom" value="${esc(c.nombre || "")}" placeholder="Ej: Galicia cuenta corriente"></div>
     <div><label for="kTipo">Tipo</label><select id="kTipo">${["banco", "caja", "billetera"].map((t) => `<option value="${t}"${t === c.tipo ? " selected" : ""}>${ICON[t]} ${t}</option>`).join("")}</select></div>
     <div><label for="kMon">Moneda</label><select id="kMon">${["ARS", "USD", "EUR"].map((m) => `<option${m === (c.moneda || "ARS") ? " selected" : ""}>${m}</option>`).join("")}</select></div>
     <div><label for="kBco">Banco</label><input id="kBco" value="${esc(c.banco || "")}"></div><div><label for="kCbu">CBU</label><input id="kCbu" inputmode="numeric" value="${esc(c.cbu || "")}"></div>
     <div><label for="kSal">Saldo al empezar</label><input id="kSal" inputmode="decimal" value="${esc(dec(c.saldo_inicial))}" placeholder="0"></div><div><label for="kFec">A la fecha</label><input id="kFec" type="date" value="${esc(c.fecha_inicial || hoy())}"></div></div>
     ${c.id ? `<label style="display:flex;gap:8px;align-items:center;margin-top:10px"><input type="checkbox" id="kAct" style="width:20px;height:20px;min-height:0"${c.activa ? " checked" : ""}> Cuenta activa</label>` : ""}
     <div style="display:flex;gap:8px;margin-top:12px"><button class="btn pri" id="kOk" type="button">${c.id ? "Guardar" : "Agregar cuenta"}</button>${c.id ? '<button class="btn" id="kNo" type="button">Cancelar</button>' : ""}</div><p class="err" id="kErr"></p>`;
    if (c.id) $("kNo").onclick = () => form();
    $("kOk").onclick = async () => {
      const nombre = $("kNom").value.trim(); if (!nombre) return ($("kErr").textContent = "Poné un nombre.");
      const fila = { empresa_id: Number($("kEmp").value), nombre, tipo: $("kTipo").value, moneda: $("kMon").value, banco: $("kBco").value.trim() || null, cbu: $("kCbu").value.trim() || null, saldo_inicial: numero($("kSal").value), fecha_inicial: $("kFec").value || hoy() };
      if (c.id) fila.activa = $("kAct").checked;
      const { error } = c.id ? await sb.from("cuentas_tes").update(fila).eq("id", c.id) : await sb.from("cuentas_tes").insert(fila);
      if (error) return ($("kErr").textContent = "No se pudo guardar: " + error.message.replace(/^.*?: /, ""));
      toast("Cuenta guardada."); await cargar(); vistaCuentas();
    };
  };
  if (emps.length) form();
  $("cT")?.addEventListener("click", (e) => { const c = cta(e.target.closest("tr")?.dataset.c); if (e.target.closest("[data-ver]")) { F.cuenta = String(c.id); tab = "movs"; return render(); } if (e.target.closest("[data-ed]")) { form(c); $("cForm").scrollIntoView({ behavior: "smooth" }); } });
}

/* ------------------------------ MOVIMIENTOS ------------------------------ */
function vistaMovs() {
  const T = $("tab");
  if (!F.cuenta && ctasVis().length) F.cuenta = String(ctasVis()[0].id);
  const c = cta(F.cuenta);
  if (!c.id) { T.innerHTML = '<p class="mut">Primero agregá una cuenta en "Cuentas y saldos".</p>'; return; }
  const ant = saldoCta(c, (() => { const d = new Date(F.desde + "T12:00:00"); d.setDate(d.getDate() - 1); return d.toISOString().slice(0, 10); })());
  const l = movs.filter((m) => m.cuenta_id === c.id && m.fecha >= F.desde && m.fecha <= F.hasta), pc = puedeCargar(c.empresa_id);
  let s = ant;
  const ing = l.filter((m) => m.tipo === "ingreso").reduce((t, m) => t + Number(m.monto), 0), egr = l.filter((m) => m.tipo === "egreso").reduce((t, m) => t + Number(m.monto), 0);
  T.innerHTML = `<div class="filt card" style="grid-template-columns:repeat(4,minmax(0,1fr))">${selEmp()}${selCta(false)}<div><label for="qD">Desde</label><input id="qD" type="date" value="${esc(F.desde)}"></div><div><label for="qH">Hasta</label><input id="qH" type="date" value="${esc(F.hasta)}"></div></div>
   <div class="kpis"><div class="kpi main">Saldo al ${esc(fechaLinda(F.hasta))}<b>${esc(fmt(ant + ing - egr, c.moneda))}</b></div><div class="kpi">Entró<b style="color:#1b7a3a">${esc(fmt(ing, c.moneda))}</b></div><div class="kpi">Salió<b style="color:#c0260a">${esc(fmt(egr, c.moneda))}</b></div></div>
   ${pc ? '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px"><button class="btn pri" data-n="ingreso" type="button">➕ Ingreso</button><button class="btn" data-n="egreso" type="button">➖ Egreso</button><button class="btn" data-n="transf" type="button">🔁 Transferir a otra cuenta</button></div><div id="nBox"></div>' : ""}
   <div class="scroll"><table class="cc"><thead><tr><th>Fecha</th><th>Detalle</th><th class="num">Entra</th><th class="num">Sale</th><th class="num">Saldo</th><th></th></tr></thead><tbody id="mT">
   <tr class="mut"><td>${esc(fechaLinda(F.desde))}</td><td>Saldo anterior</td><td></td><td></td><td class="num">${esc(fmt(ant, c.moneda))}</td><td></td></tr>
   ${l.map((m) => { s += (m.tipo === "ingreso" ? 1 : -1) * Number(m.monto); return `<tr data-m="${m.id}"><td>${esc(fechaLinda(m.fecha))}</td><td>${esc(m.descripcion || "")}${m.categoria ? ` <span class="mut">· ${esc(m.categoria)}</span>` : ""}${m.conciliado ? ' <span class="badge b-aprobado">✓ conciliado</span>' : ""}</td><td class="num">${m.tipo === "ingreso" ? esc(fmt(m.monto, c.moneda)) : ""}</td><td class="num">${m.tipo === "egreso" ? esc(fmt(m.monto, c.moneda)) : ""}</td><td class="num"><b>${esc(fmt(s, c.moneda))}</b></td><td>${pc && ["manual", "extracto", "transferencia"].includes(m.origen) && !m.conciliado ? '<button class="btn sm" data-del type="button">Borrar</button>' : ""}</td></tr>`; }).join("")}
   </tbody></table></div><p class="mut" style="font-size:13px">Las cobranzas y los pagos a proveedores entran solos cuando al registrarlos se elige la cuenta.</p>`;
  onFiltros(vistaMovs);
  if (!pc) return;
  T.querySelectorAll("[data-n]").forEach((b) => (b.onclick = () => {
    const k = b.dataset.n, otras = ctas.filter((x) => x.id !== c.id && x.empresa_id === c.empresa_id && x.activa);
    $("nBox").innerHTML = `<div class="card" style="margin-bottom:12px"><div class="grid2">
      <div><label for="nF">Fecha</label><input id="nF" type="date" value="${hoy()}"></div><div><label for="nM">Monto</label><input id="nM" inputmode="decimal"></div>
      ${k === "transf" ? `<div><label for="nC">A la cuenta</label><select id="nC">${otras.map((x) => `<option value="${x.id}">${ICON[x.tipo] || ""} ${esc(x.nombre)} (${esc(x.moneda)})</option>`).join("")}</select></div>` : `<div><label for="nCat">Categoría</label><input id="nCat" list="cats" placeholder="Ej: Comisiones bancarias"><datalist id="cats">${["Comisiones bancarias", "Impuestos", "Sueldos", "Alquiler", "Servicios", "Retiros", "Aportes", "Intereses", "Otros"].map((x) => `<option>${x}</option>`).join("")}</datalist></div>`}
      <div><label for="nD">Detalle</label><input id="nD"></div></div>
      <div style="display:flex;gap:8px;margin-top:10px"><button class="btn pri" id="nOk" type="button">Guardar</button><button class="btn" id="nNo" type="button">Cancelar</button></div><p class="err" id="nErr"></p></div>`;
    if (k === "transf" && !otras.length) $("nErr").textContent = "No hay otra cuenta activa de esta empresa.";
    $("nNo").onclick = () => ($("nBox").innerHTML = "");
    $("nOk").onclick = async () => {
      const monto = numero($("nM").value); if (monto <= 0) return ($("nErr").textContent = "Poné el monto.");
      const base = { fecha: $("nF").value || hoy(), monto, empresa_id: c.empresa_id };
      if (k !== "transf") {
        const { error } = await sb.from("mov_tes").insert({ ...base, cuenta_id: c.id, tipo: k, categoria: $("nCat").value.trim() || null, descripcion: $("nD").value.trim() || null });
        if (error) return ($("nErr").textContent = error.message.replace(/^.*?: /, ""));
      } else {
        const dst = cta($("nC").value); if (!dst.id) return;
        if (dst.moneda !== c.moneda) return ($("nErr").textContent = "Las dos cuentas tienen que ser de la misma moneda.");
        const a = await sb.from("mov_tes").insert({ ...base, cuenta_id: c.id, tipo: "egreso", origen: "transferencia", categoria: "Transferencias", descripcion: "A " + dst.nombre + ($("nD").value.trim() ? " · " + $("nD").value.trim() : "") }).select().single();
        if (a.error) return ($("nErr").textContent = a.error.message.replace(/^.*?: /, ""));
        const z = await sb.from("mov_tes").insert({ ...base, cuenta_id: dst.id, tipo: "ingreso", origen: "transferencia", categoria: "Transferencias", par_id: a.data.id, descripcion: "Desde " + c.nombre + ($("nD").value.trim() ? " · " + $("nD").value.trim() : "") }).select().single();
        if (z.error) { await sb.from("mov_tes").delete().eq("id", a.data.id); return ($("nErr").textContent = z.error.message.replace(/^.*?: /, "")); }
        await sb.from("mov_tes").update({ par_id: z.data.id }).eq("id", a.data.id);
      }
      toast("Movimiento guardado."); await cargar(); vistaMovs();
    };
  }));
  $("mT").onclick = async (e) => {
    if (!e.target.closest("[data-del]")) return;
    const m = movs.find((x) => x.id === Number(e.target.closest("tr").dataset.m));
    const ids = [m.id, ...(m.par_id ? [m.par_id] : [])];
    const { error } = await sb.from("mov_tes").delete().in("id", ids); if (error) return toast(error.message.replace(/^.*?: /, ""), 5000);
    toast(m.par_id ? "Transferencia borrada (las dos cuentas)." : "Movimiento borrado."); await cargar(); vistaMovs();
  };
}

/* ------------------------------ CONCILIACIÓN ------------------------------ */
async function leerExtracto(file) {
  let filas = [];
  if (/\.xlsx$/i.test(file.name)) {
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await file.arrayBuffer());
    wb.worksheets[0].eachRow({ includeEmpty: false }, (r) => filas.push(r.values.slice(1).map((v) => (v && typeof v === "object" && !(v instanceof Date) ? v.result ?? v.text ?? "" : v))));
  } else {
    const txt = await file.text(), sep = (txt.split("\n")[0].match(/;/g) || []).length >= (txt.split("\n")[0].match(/,/g) || []).length ? ";" : ",";
    filas = txt.split(/\r?\n/).filter((x) => x.trim()).map((x) => { const out = []; let cur = "", q = false; for (const ch of x) { if (ch === '"') q = !q; else if (ch === sep && !q) { out.push(cur); cur = ""; } else cur += ch; } out.push(cur); return out.map((v) => v.trim()); });
  }
  const norm = (v) => String(v ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  const h = filas.findIndex((r) => r.some((v) => /fecha/.test(norm(v))));
  if (h < 0) throw new Error("No encontré la columna Fecha en el archivo.");
  const cab = filas[h].map(norm), col = (re) => cab.findIndex((v) => re.test(v));
  const cF = col(/fecha/), cD = col(/concepto|descrip|detalle|movimiento|referencia/), cI = col(/importe|monto/), cDb = col(/debito|debe|egreso/), cCr = col(/credito|haber|ingreso/);
  if (cI < 0 && cDb < 0 && cCr < 0) throw new Error("No encontré la columna Importe (o Débito y Crédito).");
  const fecha = (v) => { if (v instanceof Date) return v.toISOString().slice(0, 10); const t = String(v || "").trim(); let m = t.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/); if (m) return (m[3].length === 2 ? "20" + m[3] : m[3]) + "-" + m[2].padStart(2, "0") + "-" + m[1].padStart(2, "0"); m = t.match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? m[0] : null; };
  const out = [], vistos = {};
  filas.slice(h + 1).forEach((r) => {
    const f = fecha(r[cF]); if (!f) return;
    const monto = cI >= 0 ? numero(r[cI]) : numero(r[cCr]) - Math.abs(numero(r[cDb]));
    if (!monto) return;
    const descripcion = cD >= 0 ? String(r[cD] ?? "").trim().slice(0, 300) : "";
    const k = f + "|" + monto + "|" + descripcion; vistos[k] = (vistos[k] || 0) + 1;
    out.push({ fecha: f, monto: Math.round(monto * 100) / 100, descripcion, n: vistos[k] });
  });
  return out;
}
function vistaConc() {
  const T = $("tab"), bancos = ctasVis().filter((c) => c.tipo !== "caja");
  if (!F.cuenta || !bancos.some((c) => String(c.id) === F.cuenta)) F.cuenta = String(bancos[0]?.id || "");
  const c = cta(F.cuenta);
  if (!c.id) { T.innerHTML = '<p class="mut">Primero agregá una cuenta de banco en "Cuentas y saldos".</p>'; return; }
  const pc = puedeCargar(c.empresa_id);
  const lin = extr.filter((x) => x.cuenta_id === c.id && x.fecha >= F.desde && x.fecha <= F.hasta);
  const libres = movs.filter((m) => m.cuenta_id === c.id && !m.conciliado);
  const firm = (m) => (m.tipo === "ingreso" ? 1 : -1) * Number(m.monto);
  const sugerir = (x) => libres.filter((m) => Math.abs(firm(m) - Number(x.monto)) < 0.01 && Math.abs(diasEntre(m.fecha, x.fecha)) <= 7).sort((a, b) => Math.abs(diasEntre(a.fecha, x.fecha)) - Math.abs(diasEntre(b.fecha, x.fecha)));
  const sinC = lin.filter((x) => !x.mov_id), ok = lin.length - sinC.length;
  const saldoExt = lin.reduce((t, x) => t + Number(x.monto), 0);
  T.innerHTML = `<div class="filt card" style="grid-template-columns:repeat(4,minmax(0,1fr))">${selEmp()}<div><label for="qCta">Cuenta de banco</label><select id="qCta">${bancos.map((k) => `<option value="${k.id}"${String(k.id) === F.cuenta ? " selected" : ""}>${ICON[k.tipo]} ${esc(k.nombre)} · ${esc(nomEmp(k.empresa_id))}</option>`).join("")}</select></div><div><label for="qD">Desde</label><input id="qD" type="date" value="${esc(F.desde)}"></div><div><label for="qH">Hasta</label><input id="qH" type="date" value="${esc(F.hasta)}"></div></div>
   <div class="kpis"><div class="kpi main">Líneas del extracto conciliadas<b>${ok} de ${lin.length}</b></div><div class="kpi">Movimiento neto según el banco<b>${esc(fmt(saldoExt, c.moneda))}</b></div><div class="kpi">Movimientos de Gasti sin conciliar<b>${libres.length}</b></div></div>
   ${pc ? `<div class="card" style="margin-bottom:12px"><b>1. Importá el extracto del banco</b> <span class="mut">(Excel .xlsx o .csv bajado del home banking, con columnas Fecha, Concepto e Importe, o Débito y Crédito)</span>
     <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px"><input type="file" id="xF" accept=".xlsx,.csv,text/csv"><button class="btn pri" id="xOk" type="button">Importar</button><button class="btn" id="xAuto" type="button">⚡ Conciliar automático</button></div><p class="err" id="xErr"></p></div>` : ""}
   <h3 style="margin:10px 0 6px">2. Líneas del extracto</h3>
   ${lin.length ? `<div class="scroll"><table class="cc"><thead><tr><th>Fecha</th><th>Concepto del banco</th><th class="num">Importe</th><th>En Gasti</th></tr></thead><tbody id="xT">
   ${lin.map((x) => { const m = movs.find((y) => y.id === x.mov_id), s = x.mov_id ? [] : sugerir(x);
     return `<tr data-x="${x.id}"><td>${esc(fechaLinda(x.fecha))}</td><td>${esc(x.descripcion || "")}</td><td class="num" style="color:${Number(x.monto) < 0 ? "#c0260a" : "#1b7a3a"}">${esc(fmt(x.monto, c.moneda))}</td>
      <td>${m ? `<span class="badge b-aprobado">✓ ${esc(m.descripcion || "Conciliado")} · ${esc(fechaLinda(m.fecha))}</span>${pc ? ' <button class="btn sm" data-des type="button">Desconciliar</button>' : ""}` : pc ? `<div class="acc" style="justify-content:flex-start">${s.slice(0, 2).map((y) => `<button class="btn sm pri" data-con="${y.id}" type="button">Es: ${esc((y.descripcion || "").slice(0, 40))} (${esc(fechaLinda(y.fecha))})</button>`).join("")}<select class="xOtro" style="max-width:220px;min-height:34px"><option value="">Elegir otro…</option>${libres.filter((y) => Math.sign(firm(y)) === Math.sign(Number(x.monto))).map((y) => `<option value="${y.id}">${esc(fechaLinda(y.fecha))} · ${esc(fmt(y.monto, c.moneda))} · ${esc((y.descripcion || "").slice(0, 30))}</option>`).join("")}</select><button class="btn sm" data-crear type="button">➕ Crear en Gasti</button></div>` : '<span class="badge b-pendiente">Sin conciliar</span>'}</td></tr>`; }).join("")}
   </tbody></table></div>` : '<p class="mut">Todavía no importaste el extracto de este período.</p>'}
   ${libres.length ? `<h3 style="margin:16px 0 6px">Movimientos de Gasti que no aparecen en el extracto</h3><div class="scroll"><table class="cc"><tbody>${libres.filter((m) => m.fecha >= F.desde && m.fecha <= F.hasta).map((m) => `<tr><td>${esc(fechaLinda(m.fecha))}</td><td>${esc(m.descripcion || "")}</td><td class="num">${esc(fmt(firm(m), c.moneda))}</td></tr>`).join("")}</tbody></table></div><p class="mut" style="font-size:13px">Pueden ser cheques que todavía no se cobraron, o algo cargado con otra fecha o monto.</p>` : ""}`;
  onFiltros(vistaConc);
  if (!pc) return;
  $("xOk").onclick = async () => {
    const f = $("xF").files[0]; if (!f) return ($("xErr").textContent = "Elegí el archivo del extracto.");
    $("xOk").disabled = true; $("xErr").textContent = "";
    try {
      const l = await leerExtracto(f); if (!l.length) throw new Error("No encontré movimientos en el archivo.");
      const { error } = await sb.from("extracto_tes").upsert(l.map((x) => ({ ...x, cuenta_id: c.id, empresa_id: c.empresa_id })), { onConflict: "cuenta_id,fecha,monto,descripcion,n", ignoreDuplicates: true });
      if (error) throw new Error(error.message);
      const fs = l.map((x) => x.fecha).sort(); F.desde = fs[0] < F.desde ? fs[0] : F.desde; F.hasta = fs[fs.length - 1] > F.hasta ? fs[fs.length - 1] : F.hasta;
      toast(l.length + " líneas importadas (las repetidas se saltean)."); await cargar(); vistaConc();
    } catch (e) { $("xOk").disabled = false; $("xErr").textContent = e.message; }
  };
  $("xAuto").onclick = async () => {
    const usados = new Set(); let n = 0;
    for (const x of sinC) { const m = sugerir(x).find((y) => !usados.has(y.id)); if (!m) continue; usados.add(m.id); const { error } = await sb.from("extracto_tes").update({ mov_id: m.id }).eq("id", x.id); if (!error) n++; }
    toast(n ? n + " líneas conciliadas solas." : "No encontré coincidencias exactas de importe y fecha.", 4000); await cargar(); vistaConc();
  };
  $("xT")?.addEventListener("click", async (e) => {
    const tr = e.target.closest("tr[data-x]"); if (!tr) return; const x = extr.find((y) => y.id === Number(tr.dataset.x));
    const con = async (mid) => { const { error } = await sb.from("extracto_tes").update({ mov_id: mid }).eq("id", x.id); if (error) return toast(error.message.replace(/^.*?: /, ""), 5000); await cargar(); vistaConc(); };
    if (e.target.closest("[data-con]")) return con(Number(e.target.closest("[data-con]").dataset.con));
    if (e.target.closest("[data-des]")) return con(null);
    if (e.target.closest("[data-crear]")) {
      const { data, error } = await sb.from("mov_tes").insert({ cuenta_id: c.id, empresa_id: c.empresa_id, fecha: x.fecha, tipo: Number(x.monto) < 0 ? "egreso" : "ingreso", monto: Math.abs(Number(x.monto)), descripcion: x.descripcion || "Según extracto", origen: "extracto", categoria: /comis|manten|iva|imp|sellos|deb.*cred/i.test(x.descripcion || "") ? "Comisiones e impuestos bancarios" : null }).select().single();
      if (error) return toast(error.message.replace(/^.*?: /, ""), 5000);
      return con(data.id);
    }
  });
  T.querySelectorAll(".xOtro").forEach((s) => (s.onchange = async () => { if (!s.value) return; const x = extr.find((y) => y.id === Number(s.closest("tr").dataset.x)); const { error } = await sb.from("extracto_tes").update({ mov_id: Number(s.value) }).eq("id", x.id); if (error) return toast(error.message); await cargar(); vistaConc(); }));
}
const diasEntre = (a, b) => Math.round((new Date(a + "T12:00:00") - new Date(b + "T12:00:00")) / 864e5);

$("salir").onclick = async () => { await sb.auth.signOut(); location.reload(); };
alCambiarSesion(() => { if (!ses) iniciar(); });
iniciar().catch(() => {});
}
