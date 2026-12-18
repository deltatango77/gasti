/* Gasti · Contabilidad: libro diario, asientos automáticos y manuales, sumas y saldos, resultados y balance */
{
$("gs").innerHTML = GASTI_SVG; setTimeout(() => gastiSaludoDelDia().catch(() => {}), 1500);
const main = $("main");
let ses = null, yo = null, empresas = [], plan = [], asis = [], lins = [], tab = new URLSearchParams(location.search).get("tab") || "diario";
const F = { empresa: "", desde: hoy().slice(0, 5) + "01-01", hasta: hoy() };
const nomEmp = (id) => empresas.find((e) => e.id === Number(id))?.nombre || "";
const cuenta = (id) => plan.find((c) => c.id === Number(id)) || {};
const esAdmin = () => yo?.rol === "admin";
const puedeCargar = (emp) => puedeArea(yo, emp, "contable");
const misEmpresas = () => empresasVisibles(yo, empresas);
const numero = (v) => { let t = String(v || "").trim().replace(/[^\d.,]/g, ""); if (t.includes(",")) t = t.replace(/\./g, "").replace(",", "."); else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, ""); return Number(t) || 0; };
const $$ = (v) => fmt(v, "ARS");
const ORIG = { manual: "Manual", venta: "Venta", cobranza: "Cobranza", compra: "Compra", pago: "Pago", gasto: "Gasto", tesoreria: "Tesorería" };
const TIPOS = { activo: "Activo", pasivo: "Pasivo", patrimonio: "Patrimonio neto", ingreso: "Ingresos", egreso: "Egresos" };

async function iniciar() {
  if (!sb) { main.innerHTML = '<div class="card"><p>Falta configurar config.js.</p></div>'; return; }
  const { data } = await sb.auth.getSession(); ses = data.session;
  if (!ses) return montarLogin(main, (s) => { ses = s; iniciar(); });
  $("salir").classList.remove("hide");
  if (necesitaClave(ses)) return crearClave(main, async () => { const r = await sb.auth.getSession(); ses = r.data.session; iniciar(); });
  const { data: p } = await sb.from("perfiles").select("*").eq("id", ses.user.id).maybeSingle(); yo = p;
  if (!yo || !["admin", "gerente", "contadora"].includes(yo.rol)) { main.innerHTML = '<div class="card"><h2>Sin permiso</h2><p>Contabilidad la ven el administrador, los gerentes y la contadora.</p></div>'; return; }
  const e = await sb.from("empresas").select("*").order("id"); empresas = e.data || [];
  F.empresa = String(misEmpresas()[0]?.id || "");
  const pc = await sb.from("plan_cuentas").select("*").order("codigo");
  if (pc.error) { main.innerHTML = '<div class="card"><h2>Falta un paso</h2><p>Para usar Contabilidad hay que correr <b>supabase/contabilidad.sql</b> en Supabase.</p></div>'; return; }
  plan = pc.data || [];
  F.empresa = empresaGuardada(misEmpresas()); await cargar(); render();
  barraEmpresa(misEmpresas(), async (v) => { F.empresa = v; await cargar(); render(); });
}
async function cargar() {
  const a = await sb.from("asientos").select("*").eq("empresa_id", Number(F.empresa)).order("fecha").order("numero").limit(50000);
  asis = a.data || [];
  lins = [];
  const ids = asis.map((x) => x.id);
  for (let i = 0; i < ids.length; i += 300) { const { data } = await sb.from("asiento_lineas").select("*").in("asiento_id", ids.slice(i, i + 300)).limit(100000); lins.push(...(data || [])); }
}
function render() {
  const b = (t, n) => `<button data-t="${t}" class="${tab === t ? "on" : ""}">${n}</button>`;
  main.innerHTML = `<div class="tabs">${b("diario", "Libro diario")}${b("sumas", "Sumas y saldos")}${b("resultados", "Estado de resultados")}${b("balance", "Balance")}${b("plan", "Plan de cuentas")}</div>
   <div class="filt card" style="grid-template-columns:repeat(3,minmax(0,1fr)) auto"><div><label for="qEmp">Empresa</label><select id="qEmp">${misEmpresas().map((e) => `<option value="${e.id}"${String(e.id) === F.empresa ? " selected" : ""}>${esc(e.nombre)}</option>`).join("")}</select></div>
    <div><label for="qD">Desde</label><input id="qD" type="date" value="${esc(F.desde)}"></div><div><label for="qH">Hasta</label><input id="qH" type="date" value="${esc(F.hasta)}"></div><button class="btn dark" id="xls" type="button">⬇️ Excel</button></div><div id="tab"></div>`;
  main.querySelector(".tabs").onclick = (e) => { const t = e.target.dataset.t; if (t) { tab = t; render(); } };
  $("qEmp").onchange = async () => { F.empresa = $("qEmp").value; await cargar(); render(); };
  $("qD").onchange = () => { F.desde = $("qD").value || F.desde; render(); };
  $("qH").onchange = () => { F.hasta = $("qH").value || F.hasta; render(); };
  $("xls").onclick = excel;
  ({ diario: vistaDiario, sumas: vistaSumas, resultados: vistaResultados, balance: vistaBalance, plan: vistaPlan }[tab] || vistaDiario)();
}
const enPer = (a) => a.fecha >= F.desde && a.fecha <= F.hasta;
// Saldos por cuenta: {cuenta_id: [debe, haber]} para los asientos que pasan el filtro
const sumas = (filtro) => { const ok = new Set(asis.filter(filtro).map((a) => a.id)), t = {}; lins.filter((l) => ok.has(l.asiento_id)).forEach((l) => { const x = (t[l.cuenta_id] = t[l.cuenta_id] || [0, 0]); x[0] += Number(l.debe); x[1] += Number(l.haber); }); return t; };
const saldoNat = (c, d, h) => (["activo", "egreso"].includes(c.tipo) ? d - h : h - d);

/* ------------------------------ LIBRO DIARIO ------------------------------ */
function vistaDiario() {
  const T = $("tab"), pc = puedeCargar(F.empresa), l = asis.filter(enPer);
  const td = lins.filter((x) => l.some((a) => a.id === x.asiento_id)).reduce((t, x) => [t[0] + Number(x.debe), t[1] + Number(x.haber)], [0, 0]);
  T.innerHTML = `${pc ? `<div class="card" style="margin-bottom:12px"><b>Asientos automáticos</b> <span class="mut">Gasti arma los asientos de ventas, cobranzas, facturas de proveedores, pagos, gastos aprobados y movimientos de tesorería del período. Lo que ya tiene asiento no se repite.</span>
     <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px"><button class="btn pri" id="gen" type="button">⚡ Generar asientos del período</button><button class="btn" id="nuevo" type="button">➕ Asiento manual</button></div><div id="aBox"></div></div>` : ""}
   <div class="kpis"><div class="kpi main">Asientos en el período<b>${l.length}</b></div><div class="kpi">Total debe<b>${esc($$(td[0]))}</b></div><div class="kpi">Total haber<b>${esc($$(td[1]))}</b></div></div>
   ${l.length ? `<div class="scroll"><table class="cc"><thead><tr><th>Nº</th><th>Fecha</th><th>Cuenta</th><th class="num">Debe</th><th class="num">Haber</th><th></th></tr></thead><tbody id="dT">
   ${l.map((a) => { const ls = lins.filter((x) => x.asiento_id === a.id).sort((x, y) => Number(y.debe) - Number(x.debe));
     return `<tr data-a="${a.id}" style="background:var(--card)"><td><b>${a.numero}</b></td><td>${esc(fechaLinda(a.fecha))}</td><td colspan="3"><b>${esc(a.descripcion)}</b> <span class="badge ${a.origen === "manual" ? "b-observado" : "b-aprobado"}">${ORIG[a.origen]}</span></td><td>${pc ? '<button class="btn sm" data-del type="button">Borrar</button>' : ""}</td></tr>
      ${ls.map((x) => `<tr><td></td><td></td><td style="${Number(x.haber) ? "padding-left:32px" : ""}">${esc(cuenta(x.cuenta_id).codigo)} ${esc(cuenta(x.cuenta_id).nombre)}${x.detalle ? ` <span class="mut">· ${esc(x.detalle)}</span>` : ""}</td><td class="num">${Number(x.debe) ? esc($$(x.debe)) : ""}</td><td class="num">${Number(x.haber) ? esc($$(x.haber)) : ""}</td><td></td></tr>`).join("")}`; }).join("")}
   </tbody></table></div>` : '<p class="mut">No hay asientos en el período. Tocá "Generar asientos del período".</p>'}`;
  if (!pc) return;
  $("gen").onclick = async () => {
    $("gen").disabled = true;
    const { data, error } = await sb.rpc("generar_asientos", { emp: Number(F.empresa), desde: F.desde, hasta: F.hasta });
    if (error) { $("gen").disabled = false; return toast("No se pudo: " + error.message.replace(/^.*?: /, ""), 6000); }
    toast(`${data.creados} asientos nuevos.${data.sin_cotizacion ? ` ${data.sin_cotizacion} comprobantes en moneda extranjera sin cotización quedaron afuera.` : ""}`, 6000);
    await cargar(); vistaDiario();
  };
  $("nuevo").onclick = () => formAsiento();
  $("dT")?.addEventListener("click", async (e) => {
    if (!e.target.closest("[data-del]")) return;
    const a = asis.find((x) => x.id === Number(e.target.closest("tr").dataset.a)), tr = e.target.closest("tr");
    if (tr.querySelector(".rech")) return;
    const d = document.createElement("span"); d.className = "rech"; d.innerHTML = `<button class="btn sm pri" type="button">Sí, borrar${a.origen !== "manual" ? " (se puede volver a generar)" : ""}</button>`; e.target.after(d);
    d.querySelector("button").onclick = async () => { const { error } = await sb.from("asientos").delete().eq("id", a.id); if (error) return toast(error.message.replace(/^.*?: /, ""), 5000); toast("Asiento borrado."); await cargar(); vistaDiario(); };
  });
}
function formAsiento() {
  const imp = plan.filter((c) => c.imputable && c.activa);
  const opt = imp.map((c) => `<option value="${c.id}">${esc(c.codigo)} ${esc(c.nombre)}</option>`).join("");
  const fila = () => `<tr><td><select class="lC"><option value="">Cuenta…</option>${opt}</select></td><td><input class="lD" inputmode="decimal"></td><td><input class="lH" inputmode="decimal"></td><td><input class="lX" placeholder="Detalle"></td></tr>`;
  $("aBox").innerHTML = `<div style="margin-top:12px"><div class="grid2"><div><label for="aF">Fecha</label><input id="aF" type="date" value="${hoy()}"></div><div><label for="aDs">Descripción</label><input id="aDs" placeholder="Ej: aporte de capital"></div></div>
   <div class="scroll" style="margin-top:8px"><table class="items"><thead><tr><th>Cuenta</th><th style="width:140px">Debe</th><th style="width:140px">Haber</th><th>Detalle</th></tr></thead><tbody id="aL">${fila()}${fila()}</tbody></table></div>
   <div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px;flex-wrap:wrap;gap:8px"><button class="btn sm" id="aMas" type="button">+ Línea</button><b id="aTot"></b></div>
   <div style="display:flex;gap:8px;margin-top:10px"><button class="btn pri" id="aOk" type="button">Guardar asiento</button><button class="btn" id="aNo" type="button">Cancelar</button></div><p class="err" id="aErr"></p></div>`;
  const tot = () => { let d = 0, h = 0; $("aL").querySelectorAll("tr").forEach((tr) => { d += numero(tr.querySelector(".lD").value); h += numero(tr.querySelector(".lH").value); }); $("aTot").innerHTML = `Debe ${esc($$(d))} · Haber ${esc($$(h))} ${Math.abs(d - h) < 0.01 && d > 0 ? "✅" : `<span style="color:#c0260a">diferencia ${esc($$(d - h))}</span>`}`; return [d, h]; };
  $("aL").oninput = tot; tot();
  $("aMas").onclick = () => $("aL").insertAdjacentHTML("beforeend", fila());
  $("aNo").onclick = () => ($("aBox").innerHTML = "");
  $("aOk").onclick = async () => {
    const [d, h] = tot(), desc = $("aDs").value.trim();
    if (!desc) return ($("aErr").textContent = "Poné una descripción.");
    if (!(d > 0) || Math.abs(d - h) > 0.009) return ($("aErr").textContent = "El debe tiene que ser igual al haber.");
    const ls = [...$("aL").querySelectorAll("tr")].map((tr) => ({ cuenta_id: Number(tr.querySelector(".lC").value), debe: numero(tr.querySelector(".lD").value), haber: numero(tr.querySelector(".lH").value), detalle: tr.querySelector(".lX").value.trim() || null })).filter((x) => x.cuenta_id && (x.debe || x.haber));
    if (ls.some((x) => x.debe && x.haber)) return ($("aErr").textContent = "Cada línea va al debe o al haber, no a los dos.");
    $("aOk").disabled = true;
    const a = await sb.from("asientos").insert({ empresa_id: Number(F.empresa), fecha: $("aF").value || hoy(), descripcion: desc }).select().single();
    if (a.error) { $("aOk").disabled = false; return ($("aErr").textContent = a.error.message.replace(/^.*?: /, "")); }
    const { error } = await sb.from("asiento_lineas").insert(ls.map((x) => ({ ...x, asiento_id: a.data.id })));
    if (error) { await sb.from("asientos").delete().eq("id", a.data.id); $("aOk").disabled = false; return ($("aErr").textContent = error.message.replace(/^.*?: /, "")); }
    toast("Asiento " + a.data.numero + " guardado."); await cargar(); vistaDiario();
  };
}

/* ------------------------------ SUMAS Y SALDOS / RESULTADOS / BALANCE ------------------------------ */
function filasSumas() {
  const t = sumas(enPer);
  return plan.filter((c) => c.imputable && t[c.id]).map((c) => ({ c, d: t[c.id][0], h: t[c.id][1] }));
}
function vistaSumas() {
  const l = filasSumas(), td = l.reduce((t, x) => [t[0] + x.d, t[1] + x.h], [0, 0]);
  $("tab").innerHTML = l.length ? `<div class="scroll"><table class="cc"><thead><tr><th>Código</th><th>Cuenta</th><th class="num">Debe</th><th class="num">Haber</th><th class="num">Saldo deudor</th><th class="num">Saldo acreedor</th></tr></thead><tbody>
   ${l.map(({ c, d, h }) => `<tr><td>${esc(c.codigo)}</td><td>${esc(c.nombre)}</td><td class="num">${esc($$(d))}</td><td class="num">${esc($$(h))}</td><td class="num">${d > h ? esc($$(d - h)) : ""}</td><td class="num">${h > d ? esc($$(h - d)) : ""}</td></tr>`).join("")}
   <tr class="tot"><td></td><td>Totales</td><td class="num">${esc($$(td[0]))}</td><td class="num">${esc($$(td[1]))}</td><td class="num">${esc($$(l.reduce((t, x) => t + Math.max(0, x.d - x.h), 0)))}</td><td class="num">${esc($$(l.reduce((t, x) => t + Math.max(0, x.h - x.d), 0)))}</td></tr></tbody></table></div>
   <p class="mut" style="font-size:13px">${Math.abs(td[0] - td[1]) < 0.01 ? "✅ Debe y haber coinciden." : "⚠️ Debe y haber no coinciden."}</p>` : '<p class="mut">No hay asientos en el período.</p>';
}
function resultado(filtro) { const t = sumas(filtro); let ing = 0, egr = 0; plan.filter((c) => t[c.id]).forEach((c) => { if (c.tipo === "ingreso") ing += t[c.id][1] - t[c.id][0]; if (c.tipo === "egreso") egr += t[c.id][0] - t[c.id][1]; }); return [ing, egr, t]; }
function vistaResultados() {
  const [ing, egr, t] = resultado(enPer);
  const fila = (tipo) => plan.filter((c) => c.tipo === tipo && t[c.id]).map((c) => `<tr><td>${esc(c.codigo)} ${esc(c.nombre)}</td><td class="num">${esc($$(saldoNat(c, t[c.id][0], t[c.id][1])))}</td></tr>`).join("");
  $("tab").innerHTML = `<div class="kpis"><div class="kpi">Ingresos<b style="color:#1b7a3a">${esc($$(ing))}</b></div><div class="kpi">Egresos<b style="color:#c0260a">${esc($$(egr))}</b></div><div class="kpi main">${ing - egr >= 0 ? "Ganancia" : "Pérdida"}<b>${esc($$(Math.abs(ing - egr)))}</b></div></div>
   <div class="scroll"><table class="cc"><tbody><tr style="background:var(--card)"><td><b>Ingresos</b></td><td class="num"><b>${esc($$(ing))}</b></td></tr>${fila("ingreso")}<tr style="background:var(--card)"><td><b>Egresos</b></td><td class="num"><b>${esc($$(egr))}</b></td></tr>${fila("egreso")}
   <tr class="tot"><td>Resultado del período</td><td class="num">${esc($$(ing - egr))}</td></tr></tbody></table></div>
   <p class="mut" style="font-size:13px">Del ${esc(fechaLinda(F.desde))} al ${esc(fechaLinda(F.hasta))}, según los asientos cargados. Es para seguir cómo viene la empresa: el balance oficial lo firma la contadora.</p>`;
}
function vistaBalance() {
  const hasta = (a) => a.fecha <= F.hasta, t = sumas(hasta), [ing, egr] = resultado(hasta);
  const bloque = (tipo) => { const l = plan.filter((c) => c.tipo === tipo && c.imputable && t[c.id]).map((c) => ({ c, s: saldoNat(c, t[c.id][0], t[c.id][1]) })).filter((x) => Math.abs(x.s) > 0.004); return { l, tot: l.reduce((s, x) => s + x.s, 0) }; };
  const A = bloque("activo"), P = bloque("pasivo"), N = bloque("patrimonio"), res = ing - egr;
  const tabla = (tit, b, extra = "") => `<table class="cc"><tbody><tr style="background:var(--card)"><td><b>${tit}</b></td><td class="num"><b>${esc($$(b.tot + (extra ? res : 0)))}</b></td></tr>${b.l.map((x) => `<tr><td>${esc(x.c.codigo)} ${esc(x.c.nombre)}</td><td class="num">${esc($$(x.s))}</td></tr>`).join("")}${extra}</tbody></table>`;
  $("tab").innerHTML = `<p class="mut">Situación al ${esc(fechaLinda(F.hasta))}.</p><div class="cols">
   <div>${tabla("Activo", A)}</div>
   <div>${tabla("Pasivo", P)}<div style="height:12px"></div>${tabla("Patrimonio neto", N, `<tr><td>Resultado del ejercicio (no asignado)</td><td class="num">${esc($$(res))}</td></tr>`)}<table class="cc"><tbody><tr class="tot"><td>Pasivo + Patrimonio neto</td><td class="num">${esc($$(P.tot + N.tot + res))}</td></tr></tbody></table></div></div>
   <p class="mut" style="font-size:13px">${Math.abs(A.tot - (P.tot + N.tot + res)) < 0.01 ? "✅ Activo = Pasivo + Patrimonio neto." : "⚠️ No cierra: revisá los asientos manuales."} Para que el balance refleje todo, cargá un asiento de apertura con los saldos iniciales (capital, bancos, deudas).</p>`;
}

/* ------------------------------ PLAN DE CUENTAS ------------------------------ */
function vistaPlan() {
  const T = $("tab"), ad = esAdmin() || yo.rol === "contadora";
  T.innerHTML = `<div class="scroll"><table class="cc"><thead><tr><th>Código</th><th>Cuenta</th><th>Tipo</th><th>Imputable</th><th></th></tr></thead><tbody id="pT">
   ${plan.map((c) => `<tr data-c="${c.id}"${c.activa ? "" : ' style="opacity:.5"'}><td>${c.imputable ? esc(c.codigo) : `<b>${esc(c.codigo)}</b>`}</td><td>${c.imputable ? esc(c.nombre) : `<b>${esc(c.nombre)}</b>`}</td><td>${esc(TIPOS[c.tipo])}</td><td>${c.imputable ? "Sí" : "—"}</td><td>${ad && c.imputable ? `<button class="btn sm" data-act type="button">${c.activa ? "Desactivar" : "Activar"}</button>` : ""}</td></tr>`).join("")}</tbody></table></div>
   ${ad ? `<div class="card" style="margin-top:12px"><b>Agregar cuenta</b><div class="grid2"><div><label for="nCod">Código</label><input id="nCod" placeholder="Ej: 5.1.05"></div><div><label for="nNom">Nombre</label><input id="nNom"></div><div><label for="nTipo">Tipo</label><select id="nTipo">${Object.entries(TIPOS).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select></div></div><button class="btn pri sm" id="nOk" type="button" style="margin-top:8px">Agregar</button><p class="err" id="nErr"></p></div>` : '<p class="mut">El plan de cuentas lo cambia el administrador.</p>'}`;
  if (!ad) return;
  $("pT").onclick = async (e) => { if (!e.target.closest("[data-act]")) return; const c = cuenta(e.target.closest("tr").dataset.c); const { error } = await sb.from("plan_cuentas").update({ activa: !c.activa }).eq("id", c.id); if (error) return toast(error.message); const r = await sb.from("plan_cuentas").select("*").order("codigo"); plan = r.data || plan; vistaPlan(); };
  $("nOk").onclick = async () => {
    const codigo = $("nCod").value.trim(), nombre = $("nNom").value.trim(); if (!codigo || !nombre) return ($("nErr").textContent = "Poné código y nombre.");
    const { error } = await sb.from("plan_cuentas").insert({ codigo, nombre, tipo: $("nTipo").value });
    if (error) return ($("nErr").textContent = /duplicate|unique/i.test(error.message) ? "Ya existe ese código." : error.message);
    const r = await sb.from("plan_cuentas").select("*").order("codigo"); plan = r.data || plan; toast("Cuenta agregada."); vistaPlan();
  };
}

/* ------------------------------ EXCEL PARA LA CONTADORA ------------------------------ */
async function excel() {
  if (!window.ExcelJS) return toast("No se pudo cargar el generador de Excel.");
  const wb = new ExcelJS.Workbook(), cab = (ws, l) => { const r = ws.addRow(l); r.eachCell((c) => { c.font = { bold: true }; c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFD54F" } }; }); };
  const n2 = "#,##0.00", emp = nomEmp(F.empresa);
  const d = wb.addWorksheet("Libro diario"); d.columns = [8, 12, 40, 14, 40, 16, 16].map((width) => ({ width }));
  d.addRow([`Libro diario · ${emp} · del ${fechaLinda(F.desde)} al ${fechaLinda(F.hasta)}`]).font = { bold: true, size: 14 }; cab(d, ["Nº", "Fecha", "Descripción", "Código", "Cuenta", "Debe", "Haber"]);
  asis.filter(enPer).forEach((a) => lins.filter((x) => x.asiento_id === a.id).sort((x, y) => Number(y.debe) - Number(x.debe)).forEach((x, i) => { const r = d.addRow([i ? "" : a.numero, i ? "" : a.fecha, i ? "" : a.descripcion + " (" + ORIG[a.origen] + ")", cuenta(x.cuenta_id).codigo, cuenta(x.cuenta_id).nombre, Number(x.debe) || null, Number(x.haber) || null]); r.getCell(6).numFmt = n2; r.getCell(7).numFmt = n2; }));
  const s = wb.addWorksheet("Sumas y saldos"); s.columns = [12, 40, 16, 16, 16, 16].map((width) => ({ width }));
  s.addRow([`Sumas y saldos · ${emp} · del ${fechaLinda(F.desde)} al ${fechaLinda(F.hasta)}`]).font = { bold: true, size: 14 }; cab(s, ["Código", "Cuenta", "Debe", "Haber", "Saldo deudor", "Saldo acreedor"]);
  filasSumas().forEach(({ c, d: de, h }) => { const r = s.addRow([c.codigo, c.nombre, de, h, de > h ? de - h : null, h > de ? h - de : null]); [3, 4, 5, 6].forEach((k) => (r.getCell(k).numFmt = n2)); });
  const blob = new Blob([await wb.xlsx.writeBuffer()], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `contabilidad-${emp.toLowerCase().replace(/\s+/g, "-")}-${F.desde}-al-${F.hasta}.xlsx`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

$("salir").onclick = async () => { await sb.auth.signOut(); location.reload(); };
alCambiarSesion(() => { if (!ses) iniciar(); });
iniciar().catch(() => {});
}
