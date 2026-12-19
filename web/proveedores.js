/* Gasti · Proveedores: facturas a pagar, vencimientos, pagos y saldos */
{
$("gs").innerHTML = GASTI_SVG; setTimeout(() => gastiSaludoDelDia().catch(() => {}), 1500);
const main = $("main");
let ctasTes = [], productos = [], itemsOk = false;
let ses = null, yo = null, empresas = [], provs = [], facts = [], ocs = [], ocsFalta = false, reqs = [], docs = [], docsFalta = false, urls = {}, tab = new URLSearchParams(location.search).get("tab") || "facturas";
const F = { empresa: "", estado: "abiertas", prov: "" };
const ESTF = { pendiente: "Pendiente", aprobada: "Aprobada", rechazada: "Rechazada", pagada: "Pagada" };
const BADGE = { pendiente: "b-pendiente", aprobada: "b-observado", rechazada: "b-rechazado", pagada: "b-aprobado" };
const bdg = (e) => `<span class="badge ${BADGE[e]}">${esc(ESTF[e] || e)}</span>`;
const nomEmp = (id) => empresas.find((e) => e.id === Number(id))?.nombre || "";
const nomProv = (id) => provs.find((p) => p.id === Number(id))?.nombre || "";
const esAdmin = () => yo?.rol === "admin";
const puedePagar = (emp) => puedeArea(yo, emp, "tesoreria");     // registrar pagos
const puedeCompras = (emp) => puedeArea(yo, emp, "compras");    // facturas, OC, proveedores
const puedeAprobarF = (emp) => puedeArea(yo, emp, "aprobar");  // aprobar facturas y órdenes de pago
const puedeIva = (emp) => puedeArea(yo, emp, "contable");
const misEmpresas = () => empresasVisibles(yo, empresas);
const saldo = (f) => Math.max(0, Number(f.monto) - Number(f.pagado || 0));
const numero = (v) => { let t = String(v || "").trim().replace(/[^\d.,]/g, ""); if (t.includes(",")) t = t.replace(/\./g, "").replace(",", "."); else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, ""); return Number(t) || 0; };
const sumaPorMon = (l, f) => { const t = {}; l.forEach((x) => (t[x.moneda] = (t[x.moneda] || 0) + f(x))); return Object.keys(t).length ? Object.entries(t).map(([m, v]) => fmt(v, m)).join(" + ") : fmt(0); };
const diasA = (d) => Math.round((new Date(d + "T12:00:00") - new Date(hoy() + "T12:00:00")) / 864e5);
const masDias = (d, n) => { const x = new Date(d + "T12:00:00"); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };

async function iniciar() {
  if (!sb) { main.innerHTML = '<div class="card"><p>Falta configurar config.js.</p></div>'; return; }
  const { data } = await sb.auth.getSession(); ses = data.session;
  if (!ses) return montarLogin(main, (s) => { ses = s; iniciar(); });
  $("salir").classList.remove("hide");
  if (necesitaClave(ses)) return crearClave(main, async () => { const r = await sb.auth.getSession(); ses = r.data.session; iniciar(); });
  const { data: p } = await sb.from("perfiles").select("*").eq("id", ses.user.id).maybeSingle(); yo = p;
  if (!yo || !["admin", "gerente", "contadora", "compras", "tesoreria"].includes(yo.rol)) { main.innerHTML = '<div class="card"><h2>Sin permiso</h2><p>Proveedores lo ven el administrador, los gerentes, la contadora, Compras y Tesorería.</p></div>'; return; }
  const e = await sb.from("empresas").select("*").order("id"); empresas = e.data || [];
  F.empresa = FO.empresa = empresaGuardada(misEmpresas());
  await cargar();
  barraEmpresa(misEmpresas(), (v) => { F.empresa = FO.empresa = v; render(); });
  const comp = await tomarCompartido();
  const esRem = new URLSearchParams(location.search).has("remito");
  if (comp && misEmpresas().some((e) => puedeCompras(e.id))) { tab = "facturas"; render(); if (esRem) { let l = null; try { l = JSON.parse(sessionStorage.getItem("gasti-remito-leido") || "null"); } catch {} sessionStorage.removeItem("gasti-remito-leido"); if (l && l.nuestra) l.nuestra = empresas.find((e) => e.id === l.nuestra.id) || null; return remitoArchivo(comp, l); } return nuevaFactura(comp); }
  render();
}
async function cargar() {
  const [p, f] = await Promise.all([sb.from("proveedores").select("*").order("nombre"), sb.from("facturas_prov").select("*").order("vencimiento", { ascending: true, nullsFirst: false }).limit(5000)]);
  if (p.error || f.error) { main.innerHTML = '<div class="card"><h2>Falta un paso</h2><p>Hay que correr el SQL de proveedores en Supabase.</p></div>'; throw new Error("sin tablas"); }
  provs = p.data || []; facts = f.data || [];
  const o = await sb.from("ordenes_compra").select("*").order("id", { ascending: false }).limit(2000);
  ocsFalta = !!o.error; ocs = o.data || [];
  const [rq, dc] = await Promise.all([sb.from("docs_requeridos").select("*").order("orden"), sb.from("docs_proveedor").select("*").order("id", { ascending: false }).limit(5000)]);
  docsFalta = !!(rq.error || dc.error); reqs = rq.data || []; docs = dc.data || [];
  const ct = await sb.from("cuentas_tes").select("*").eq("activa", true).order("nombre"); ctasTes = ct.error ? [] : ct.data || [];
  const [pr, fi] = await Promise.all([sb.from("productos").select("id,empresa_id,nombre,codigo,unidad,costo,precio,activo").order("nombre"), sb.from("factura_items").select("id").limit(1)]);
  productos = pr.error ? [] : pr.data || []; itemsOk = !fi.error;
  const paths = [...facts.map((x) => x.foto_path), ...ocs.map((x) => x.remito_path), ...provs.map((x) => x.constancia_path), ...docs.map((x) => x.path)].filter((x) => x && !urls[x]);
  for (let i = 0; i < paths.length; i += 100) { const { data: s } = await sb.storage.from("tickets").createSignedUrls(paths.slice(i, i + 100), 7200); (s || []).forEach((x) => x.signedUrl && (urls[x.path] = x.signedUrl)); }
}
function render() {
  const b = (t, n) => `<button data-t="${t}" class="${tab === t ? "on" : ""}">${n}</button>`;
  main.innerHTML = `<div class="tabs">${b("facturas", "Facturas a pagar")}${b("compras", "Órdenes de compra")}${b("proveedores", "Proveedores")}${b("iva", "🧾 Control de IVA")}${esAdmin() ? b("arca", "🔌 Conexión ARCA") : ""}</div><div id="tab"></div>`;
  main.querySelector(".tabs").onclick = (e) => { const t = e.target.dataset.t; if (t) { tab = t; render(); } };
  tab === "facturas" ? vistaFacturas() : tab === "iva" ? vistaIva() : tab === "compras" ? vistaCompras() : tab === "arca" ? vistaArca() : vistaProveedores();
}

const selCuenta = (emp, mon, cls, id) => { const l = ctasTes.filter((c) => c.empresa_id === emp && c.moneda === mon); return l.length ? `<select ${id ? `id="${id}"` : `class="${cls}"`} aria-label="Cuenta" style="max-width:220px;min-height:36px"><option value="">¿De qué cuenta sale?</option>${l.map((c) => `<option value="${c.id}">${c.tipo === "caja" ? "💵" : "🏦"} ${esc(c.nombre)}</option>`).join("")}</select>` : ""; };
/* ------------------------------ CONTROL DE IVA ------------------------------ */
const IV = { emp: "", anio: hoy().slice(0, 4) };
let serieOf = null;
const MESES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
async function dolarOficial() {
  if (serieOf) return true;
  try { const c = JSON.parse(localStorage.getItem("gasti-serie-of") || "null"); if (c && c.dia === hoy()) { serieOf = c.serie; return true; } } catch {}
  const { data, error } = await sb.functions.invoke("leer-ticket", { body: { modo: "serie", casa: "oficial" } });
  if (error || !data?.serie?.length) return false;
  serieOf = data.serie; localStorage.setItem("gasti-serie-of", JSON.stringify({ dia: hoy(), serie: serieOf })); return true;
}
const dolarDia = (f) => { if (!serieOf) return 0; let lo = 0, hi = serieOf.length - 1, r = 0; while (lo <= hi) { const m = (lo + hi) >> 1; if (serieOf[m].f <= f) { r = serieOf[m].v; lo = m + 1; } else hi = m - 1; } return r || serieOf[0].v; };
const daCredito = (tipo) => !/(^|[^a-z])[bc]([^a-z]|$)|ticket/i.test(tipo || "");
// IVA de un año de una empresa, mes a mes, arrastrando el saldo a favor. ini = saldo a favor con que empieza el año (null = lo trae del año anterior)
async function ivaAnio(emp, a, prof = 0) {
  const [g, iv, fv, fp] = await Promise.all([
    sb.from("gastos").select("fecha,empresa_id,iva,moneda,cotizacion,tipo_comprobante,estado").eq("empresa_id", emp).gte("fecha", a + "-01-01").lte("fecha", a + "-12-31").limit(20000),
    sb.from("iva_mensual").select("*").eq("empresa_id", emp).gte("mes", a + "-00").lte("mes", a + "-12"),
    sb.from("facturas_venta").select("fecha,tipo,moneda,cotizacion,iva,estado").eq("empresa_id", emp).gte("fecha", a + "-01-01").lte("fecha", a + "-12-31").limit(20000),
    a === IV.anio ? Promise.resolve({ data: null }) : sb.from("facturas_prov").select("fecha,empresa_id,iva,moneda,tipo,estado").eq("empresa_id", emp).gte("fecha", a + "-01-01").lte("fecha", a + "-12-31").limit(20000),
  ]);
  if (iv.error) return { error: true };
  const ventas = fv.error ? [] : (fv.data || []).filter((x) => x.estado === "emitida" && x.tipo !== "Remito" && Number(x.iva));
  const fs = (fp.data || facts).filter((f) => f.empresa_id === emp && f.fecha?.startsWith(a) && f.estado !== "rechazada" && Number(f.iva) > 0 && daCredito(f.tipo));
  const gs = (g.data || []).filter((x) => x.estado !== "rechazado" && Number(x.iva) > 0 && daCredito(x.tipo_comprobante));
  const hayUSD = fs.some((f) => f.moneda !== "ARS") || gs.some((x) => x.moneda !== "ARS" && !Number(x.cotizacion));
  const okUSD = hayUSD ? await dolarOficial() : true;
  let sinCot = 0;
  const ars = (v, m, f, cot) => { if (m === "ARS") return Number(v); const c = Number(cot) || (m === "USD" ? dolarDia(f) : 0); if (!c) { sinCot++; return 0; } return Number(v) * c; };
  const reg = (m) => (iv.data || []).find((x) => x.mes === m);
  const hayAlgo = (iv.data || []).length || ventas.length || fs.length || gs.length;
  // saldo con que arranca el año: el cargado a mano, o el que dejó el año anterior (hasta 3 años para atrás)
  let ini = reg(a + "-00") ? Number(reg(a + "-00").retenciones) || 0 : null, iniDe = ini === null ? "" : "manual";
  if (ini === null && prof < 3) { const p = await ivaAnio(emp, String(Number(a) - 1), prof + 1); if (!p.error && p.hayAlgo) { ini = p.favor; iniDe = "anterior"; } }
  if (ini === null) ini = 0;
  const ultimo = a === hoy().slice(0, 4) ? Number(hoy().slice(5, 7)) : 12;
  let favor = ini;
  const filas = [];
  for (let i = 1; i <= ultimo; i++) {
    const m = a + "-" + String(i).padStart(2, "0"), r = reg(m);
    const cf = fs.filter((f) => f.fecha.slice(0, 7) === m).reduce((t, f) => t + ars(f.iva, f.moneda, f.fecha, null), 0);
    const cg = gs.filter((x) => x.fecha.slice(0, 7) === m).reduce((t, x) => t + ars(x.iva, x.moneda, x.fecha, x.cotizacion), 0);
    const vs = ventas.filter((x) => x.fecha.slice(0, 7) === m), dv = vs.reduce((t, x) => t + (x.tipo.startsWith("Nota de crédito") ? -1 : 1) * ars(x.iva, x.moneda, x.fecha, x.cotizacion), 0);
    const man = r ? Number(r.debito) : null, deb = dv + (man || 0), ret = r ? Number(r.retenciones) : 0, ant = favor;
    const mesNeto = deb - cf - cg - ret;            // + el mes deja IVA a pagar · − el mes suma saldo a favor
    const res = mesNeto - ant;                       // después de compensar con lo que venía a favor
    favor = res < 0 ? -res : 0;
    filas.push({ m, i, cf, cg, dv, man, deb, ret, ant, mesNeto, res, favor, sinVentas: !vs.length && man === null });
  }
  return { filas, favor, ini, iniDe, reg, okUSD, sinCot, hayAlgo };
}
async function vistaIva() {
  const T = $("tab"), emps = misEmpresas();
  if (!IV.emp || !emps.some((e) => String(e.id) === IV.emp)) IV.emp = String(emps[0]?.id || "");
  T.innerHTML = '<div class="leyendo"><span class="spin"></span>Calculando el IVA…</div>';
  const a = IV.anio, emp = Number(IV.emp);
  const R = await ivaAnio(emp, a);
  if (R.error) { T.innerHTML = '<div class="card"><h2>Falta un paso</h2><p>Para usar el Control de IVA hay que correr <b>supabase/iva.sql</b> en Supabase.</p></div>'; return; }
  const { filas, favor, ini, iniDe, reg, okUSD, sinCot } = R;
  const edita = puedeIva(emp), pesos = (v) => fmt(v, "ARS");
  const act = filas[filas.length - 1], prev = filas[filas.length - 2];
  const resTxt = (f) => f.res > 0 ? `A pagar ${pesos(f.res)}` : `A favor ${pesos(-f.res)}`;
  const kpi = (f) => !f ? "" : `<div class="kpi${f.res > 0 ? " main" : ""}">${MESES[f.i - 1]}<b style="color:${f.res > 0 ? "#c0260a" : "#1b7a3a"}">${esc(resTxt(f))}</b></div>`;
  const signo = (v) => v > 0.005 ? `<b style="color:#c0260a">− ${esc(pesos(v))}</b><div class="mut" style="font-size:12px">resta (debe)</div>` : v < -0.005 ? `<b style="color:#1b7a3a">+ ${esc(pesos(-v))}</b><div class="mut" style="font-size:12px">suma a favor</div>` : '<span class="mut">0</span>';
  const pagarAnio = filas.reduce((t, f) => t + (f.res > 0 ? f.res : 0), 0);
  T.innerHTML = `<div class="filt card" style="grid-template-columns:repeat(2,minmax(0,1fr))"><div><label for="ivE">Empresa</label><select id="ivE">${emps.map((e) => `<option value="${e.id}"${String(e.id) === IV.emp ? " selected" : ""}>${esc(e.nombre)}</option>`).join("")}</select></div>
     <div><label for="ivA">Año</label><select id="ivA">${[0, 1, 2].map((k) => String(Number(hoy().slice(0, 4)) - k)).map((y) => `<option${y === a ? " selected" : ""}>${y}</option>`).join("")}</select></div></div>
   <div class="kpis" style="margin:12px 0"><div class="kpi">Venía a favor (${Number(a) - 1})<b style="color:#1b7a3a">${esc(pesos(ini))}</b></div>${kpi(prev)}${kpi(act)}<div class="kpi">Pagado / a pagar en ${a}<b style="color:${pagarAnio ? "#c0260a" : "inherit"}">${esc(pesos(pagarAnio))}</b></div><div class="kpi main">Acumulado a favor hoy<b>${esc(pesos(favor))}</b></div></div>
   ${!okUSD || sinCot ? '<div class="aviso mal">Hay comprobantes en moneda extranjera sin cotización: no se sumaron. Revisá que la función leer-ticket esté actualizada.</div>' : ""}
   <div class="scroll"><table class="cc ivat" style="font-size:13px"><thead><tr><th>Mes</th><th class="num">IVA crédito: compras</th><th class="num">IVA crédito: gastos</th><th class="num" style="color:#c0260a">IVA débito: ventas Gasti</th><th class="num" style="color:#c0260a">IVA débito: a mano</th><th class="num">Retenc. y percep.</th><th class="num">Resultado del mes</th><th class="num">Saldo anterior</th><th class="num" style="background:#E8F5EE">SALDO</th></tr></thead><tbody>
   ${filas.filter((f, k) => k >= filas.findIndex((x) => x.cf || x.cg || x.dv || x.man !== null || x.ret || x.ant) || k >= filas.length - 2).map((f) => `<tr data-m="${f.m}"><td><b>${MESES[f.i - 1]}</b></td><td class="num" style="color:#111">${esc(pesos(f.cf))}</td><td class="num" style="color:#111">${esc(pesos(f.cg))}</td><td class="num" style="color:#c0260a">${f.dv ? esc(pesos(f.dv)) : ""}</td>
     <td class="num">${edita ? `<input class="ivD" inputmode="decimal" value="${f.man === null ? "" : esc(String(f.man).replace(".", ","))}" placeholder="${f.sinVentas ? "Cargar" : "0"}" aria-label="IVA ventas ${MESES[f.i - 1]}" style="max-width:95px;text-align:right;color:#c0260a;min-height:36px">` : f.man === null ? '<span class="mut">—</span>' : `<span style="color:#c0260a">${esc(pesos(f.man))}</span>`}</td>
     <td class="num">${edita ? `<input class="ivR" inputmode="decimal" value="${f.ret ? esc(String(f.ret).replace(".", ",")) : ""}" placeholder="0" aria-label="Retenciones ${MESES[f.i - 1]}" style="max-width:80px;text-align:right;min-height:36px">` : esc(pesos(f.ret))}</td>
     <td class="num">${signo(f.mesNeto)}</td>
     <td class="num">${f.ant ? `<span style="color:#1b7a3a">+ ${esc(pesos(f.ant))}</span>` : '<span class="mut">0</span>'}</td>
     <td class="num" style="background:#E8F5EE">${f.res > 0.005 ? `<b style="color:#c0260a;font-size:15px">− ${esc(pesos(f.res))}</b><div style="font-size:12px;color:#c0260a">A PAGAR</div>` : `<b style="color:#1b7a3a;font-size:15px">+ ${esc(pesos(-f.res))}</b><div style="font-size:12px;color:#1b7a3a">A FAVOR</div>`}</td></tr>`).join("")}
   </tbody><tfoot><tr style="font-weight:700;border-top:2px solid #333"><td>Total ${a}</td><td class="num" style="color:#111">${esc(pesos(filas.reduce((t, f) => t + f.cf, 0)))}</td><td class="num" style="color:#111">${esc(pesos(filas.reduce((t, f) => t + f.cg, 0)))}</td><td class="num" style="color:#c0260a">${esc(pesos(filas.reduce((t, f) => t + f.dv, 0)))}</td><td class="num" style="color:#c0260a">${esc(pesos(filas.reduce((t, f) => t + (f.man || 0), 0)))}</td><td class="num">${esc(pesos(filas.reduce((t, f) => t + f.ret, 0)))}</td><td class="num">${signo(filas.reduce((t, f) => t + f.mesNeto, 0))}</td><td class="num" style="color:#1b7a3a">${ini ? "+ " + esc(pesos(ini)) : ""}</td><td class="num" style="background:#E8F5EE">${pagarAnio ? `<div style="color:#c0260a">Pagado en el año − ${esc(pesos(pagarAnio))}</div>` : ""}<div style="color:#1b7a3a">Saldo hoy + ${esc(pesos(favor))}</div></td></tr></tfoot></table></div>
   ${act ? `<div class="card" style="margin-top:12px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;border:2px solid ${act.res > 0.005 ? "#c0260a" : "#1b7a3a"}"><div><b style="font-size:18px">SALDO HASTA HOY</b><div class="mut">suma y resta de todos los meses, hasta ${MESES[act.i - 1]} ${a}</div></div><b style="font-size:26px;color:${act.res > 0.005 ? "#c0260a" : "#1b7a3a"}">${act.res > 0.005 ? "A PAGAR − " + esc(pesos(act.res)) : "A FAVOR + " + esc(pesos(-act.res))}</b></div>` : ""}
   <p class="mut" style="font-size:13px"><b>Colores:</b> <span style="color:#c0260a">en rojo el IVA débito</span> (ventas), en negro el IVA crédito (compras y gastos). <b>Cómo se lee:</b> Resultado del mes = IVA crédito (compras + gastos + retenciones) − IVA débito (ventas): en <span style="color:#1b7a3a">verde con +</span> el mes <b>suma</b> a favor, en <span style="color:#c0260a">rojo con −</span> <b>resta</b>. SALDO = saldo anterior + resultado del mes. Si el SALDO da a favor, pasa como saldo anterior al mes siguiente; si da a pagar, se paga y el mes siguiente arranca en 0. El saldo del año anterior se trae solo. IVA compras e IVA gastos salen solos de Gasti (sin rechazados ni comprobantes B, C o tickets; dólares al oficial del día). El IVA de ventas sale de las facturas de venta en Gasti (las notas de crédito restan); lo que no se facturó por Gasti y las retenciones o percepciones se cargan a mano. Es una estimación: la declaración jurada la hace la contadora.</p>`;
  if (act) setTimeout(() => gastiAnimo(act.res > 0.005 ? "preoc" : "fiesta", 4000), 300);
  $("ivE").onchange = () => { IV.emp = $("ivE").value; vistaIva(); };
  $("ivA").onchange = () => { IV.anio = $("ivA").value; vistaIva(); };
  if (!edita) return;
  const guardar = async (mes, campos) => {
    const r = reg(mes) || {};
    const { error } = await sb.from("iva_mensual").upsert({ empresa_id: emp, mes, debito: r.debito ?? 0, retenciones: r.retenciones ?? 0, ...campos });
    if (error) return toast("No se pudo guardar: " + error.message, 5000);
    toast("Guardado."); vistaIva();
  };
  T.querySelectorAll(".ivD,.ivR").forEach((inp) => (inp.onchange = () => {
    const tr = inp.closest("tr"), mes = tr.dataset.m, v = inp.value.trim();
    if (inp.classList.contains("ivD")) {
      if (!v) return sb.from("iva_mensual").delete().eq("empresa_id", emp).eq("mes", mes).then(() => vistaIva());
      return guardar(mes, { debito: numero(v) });
    }
    const d = tr.querySelector(".ivD").value.trim();
    guardar(mes, { retenciones: numero(v), debito: reg(mes)?.debito ?? (d ? numero(d) : 0) });
  }));
}

/* ------------------------------ FACTURAS ------------------------------ */
function filtradas() {
  return facts.filter((f) => (!F.prov || String(f.proveedor_id) === F.prov) && (!F.empresa || String(f.empresa_id) === F.empresa) && (F.estado === "todas" || (F.estado === "abiertas" ? ["pendiente", "aprobada"].includes(f.estado) : f.estado === F.estado)));
}
function listaProvFact() {
  const est = (f) => F.estado === "todas" || (F.estado === "abiertas" ? ["pendiente", "aprobada"].includes(f.estado) : f.estado === F.estado);
  const l = provs.map((p) => { const fs = facts.filter((f) => f.proveedor_id === p.id && (!F.empresa || String(f.empresa_id) === F.empresa)), ab = fs.filter((f) => ["pendiente", "aprobada"].includes(f.estado)); return { p, n: fs.filter(est).length, ab, venc: ab.filter((f) => f.vencimiento && diasA(f.vencimiento) < 0), pend: fs.filter((f) => f.estado === "pendiente").length }; })
    .filter((x) => x.n).sort((a, b) => b.venc.length - a.venc.length || b.ab.length - a.ab.length || a.p.nombre.localeCompare(b.p.nombre));
  return `<h2 style="font-size:22px;margin:16px 0 6px">Buscá el proveedor para ver sus facturas</h2>
   <input id="qBus" placeholder="Nombre o CUIT del proveedor" aria-label="Buscar proveedor" style="margin-bottom:8px">
   ${l.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Proveedor</th><th class="num">Facturas</th><th>Por aprobar</th><th class="num">A pagar</th><th class="num">Vencido</th><th></th></tr></thead><tbody id="provF">
   ${l.map(({ p, n, ab, venc, pend }) => `<tr data-p="${p.id}" data-n="${esc(p.nombre.toLowerCase())}" data-c="${esc((p.cuit || "").replace(/\D/g, ""))}" style="cursor:pointer"><td><b>${esc(p.nombre)}</b><div class="mut">${esc(p.cuit || "")}</div></td><td class="num">${n}</td><td>${pend ? `<span class="badge b-pendiente">${pend} para aprobar</span>` : ""}</td><td class="num"><b>${esc(sumaPorMon(ab, saldo))}</b></td><td class="num"${venc.length ? ' style="color:#c0260a"' : ""}>${venc.length ? esc(sumaPorMon(venc, saldo)) : "—"}</td><td><button class="btn sm" type="button">Ver facturas</button></td></tr>`).join("")}
   </tbody></table></div>` : '<p class="mut">No hay facturas con estos filtros.</p>'}`;
}
function vistaFacturas() {
  const T = $("tab"), cargar = misEmpresas().some((e) => puedeCompras(e.id));
  const abiertas = facts.filter((f) => ["pendiente", "aprobada"].includes(f.estado) && (!F.empresa || String(f.empresa_id) === F.empresa));
  const vencidas = abiertas.filter((f) => f.vencimiento && diasA(f.vencimiento) < 0), semana = abiertas.filter((f) => f.vencimiento && diasA(f.vencimiento) >= 0 && diasA(f.vencimiento) <= 7);
  const l = filtradas();
  T.innerHTML = `${cargar ? `<div class="hero" style="margin-bottom:12px"><button class="btn pri" id="bCam" type="button">📷 Escanear factura</button><button class="btn" id="bGal" type="button">Subir PDF o foto</button></div><div style="margin-bottom:14px;display:flex;gap:8px;flex-wrap:wrap"><button class="btn sm" id="bMan" type="button">Cargar factura a mano</button><button class="btn sm" id="bRem" type="button">🚚 Subir remito (de un proveedor o nuestro)</button></div>` : ""}
   <div class="kpis"><div class="kpi main">A pagar<b>${esc(sumaPorMon(abiertas, saldo))}</b></div><div class="kpi">Vencido<b style="color:${vencidas.length ? "#c0260a" : "inherit"}">${esc(sumaPorMon(vencidas, saldo))}</b></div><div class="kpi">Vence en 7 días<b>${esc(sumaPorMon(semana, saldo))}</b></div></div>
   <div class="filt card" style="grid-template-columns:repeat(2,minmax(0,1fr)) auto">
    <div><label for="qEmp">Empresa</label><select id="qEmp"><option value="">Todas</option>${misEmpresas().map((e) => `<option value="${e.id}"${String(e.id) === F.empresa ? " selected" : ""}>${esc(e.nombre)}</option>`).join("")}</select></div>
    <div><label for="qEst">Mostrar</label><select id="qEst">${Object.entries({ abiertas: "A pagar (pendientes y aprobadas)", pendiente: "Pendientes de aprobar", aprobada: "Aprobadas", pagada: "Pagadas", rechazada: "Rechazadas", todas: "Todas" }).map(([k, v]) => `<option value="${k}"${k === F.estado ? " selected" : ""}>${v}</option>`).join("")}</select></div>
    <button class="btn dark" id="xls" type="button">Excel para la contadora</button></div>
   ${F.prov ? `<div style="display:flex;gap:10px;flex-wrap:wrap;margin:16px 0 6px;align-items:center"><button class="btn sm" id="qVol" type="button">← Todos los proveedores</button><h2 style="font-size:22px;margin:0;flex:1">${esc(nomProv(F.prov))} · facturas (${l.length})</h2><button class="btn sm" id="qFicha" type="button">📂 Ficha</button></div>` : listaProvFact()}
   ${!F.prov ? "" : l.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Factura</th><th>Vence</th><th>Proveedor</th><th>Empresa</th><th>Comprobante</th><th class="num">Total</th><th class="num">Saldo</th><th>Estado</th><th></th></tr></thead><tbody>
   ${l.map((f) => { const d = f.vencimiento ? diasA(f.vencimiento) : null, abierta = ["pendiente", "aprobada"].includes(f.estado), pp = puedePagar(f.empresa_id), pa = puedeAprobarF(f.empresa_id), pc = puedeCompras(f.empresa_id);
     return `<tr data-id="${esc(f.id)}"><td>${f.foto_path && urls[f.foto_path] ? `<img class="thumb" src="${esc(urls[f.foto_path])}" data-z="${esc(urls[f.foto_path])}" alt="Factura">` : '<span class="mut">Sin foto</span>'}</td>
      <td>${f.vencimiento ? esc(fechaLinda(f.vencimiento)) : "—"}${abierta && d !== null ? `<div class="${d < 0 ? "venc" : d <= 7 ? "dup" : "mut"}">${d < 0 ? "Vencida hace " + -d + " días" : d === 0 ? "Vence hoy" : "En " + d + " días"}</div>` : ""}</td>
      <td>${esc(nomProv(f.proveedor_id))}${f.concepto ? `<div class="mut">${esc(f.concepto)}</div>` : ""}</td><td>${esc(nomEmp(f.empresa_id))}</td>
      <td>${esc([f.tipo, f.numero].filter(Boolean).join(" "))}<div class="mut">${esc(fechaLinda(f.fecha))}</div>${f.oc_id ? `<div class="mut">File ${esc(ocs.find((o) => o.id === f.oc_id)?.numero || "")}</div>` : ""}</td>
      <td class="num">${esc(fmt(f.monto, f.moneda))}</td><td class="num"><b>${esc(fmt(saldo(f), f.moneda))}</b></td><td>${bdg(f.estado)}${f.motivo ? `<div class="mut">${esc(f.motivo)}</div>` : ""}</td>
      <td class="wide"><div class="acc">${pa && f.estado === "pendiente" ? '<button class="btn sm" data-a="aprobar">Aprobar</button><button class="btn sm" data-a="rechazar">Rechazar</button>' : ""}${pp && abierta ? '<button class="btn sm pri" data-a="pagar">Registrar pago</button>' : ""}${pa && f.estado === "rechazada" ? '<button class="btn sm" data-a="reabrir">Volver a pendiente</button>' : ""}<button class="btn sm" data-a="pagos">Pagos</button>${pc ? '<button class="btn sm" data-a="editar">Editar</button>' : ""}</div></td></tr>`; }).join("")}
   </tbody></table></div>` : '<p class="mut">No hay facturas con estos filtros.</p>'}`;
  if (!F.prov) {
    $("qBus").oninput = () => { const q = $("qBus").value.trim().toLowerCase(), qd = q.replace(/\D/g, ""); T.querySelectorAll("#provF tr").forEach((tr) => tr.classList.toggle("hide", !!q && !(tr.dataset.n.includes(q) || (qd && tr.dataset.c.includes(qd))))); };
    $("provF")?.addEventListener("click", (e) => { const tr = e.target.closest("tr[data-p]"); if (tr) { F.prov = tr.dataset.p; vistaFacturas(); } });
  } else { $("qVol").onclick = () => { F.prov = ""; vistaFacturas(); }; $("qFicha").onclick = () => fichaProv(provs.find((x) => String(x.id) === F.prov)); }
  $("qEmp").onchange = () => { F.empresa = $("qEmp").value; vistaFacturas(); };
  $("qEst").onchange = () => { F.estado = $("qEst").value; vistaFacturas(); };
  $("xls").onclick = excel;
  if (cargar) { $("bCam").onclick = () => $("pCam").click(); $("bGal").onclick = () => $("pGal").click(); $("bMan").onclick = () => formFactura({}); $("bRem").onclick = () => { const i = document.createElement("input"); i.type = "file"; i.accept = "image/*,application/pdf"; i.onchange = () => i.files[0] && remitoArchivo(i.files[0]); i.click(); }; }
  const tb = T.querySelector("tbody"); if (!tb) return;
  tb.onclick = async (e) => {
    const z = e.target.closest("[data-z]"); if (z) return zoom(z.dataset.z);
    const a = e.target.dataset.a; if (!a) return; const tr = e.target.closest("tr"), f = facts.find((x) => x.id === tr.dataset.id);
    if (a === "aprobar") return estado(f, "aprobada");
    if (a === "reabrir") return estado(f, "pendiente");
    if (a === "editar") return formFactura(f);
    if (a === "pagos") return verPagos(f);
    tr.querySelector(".rech")?.remove();
    const d = document.createElement("div"); d.className = "rech";
    if (a === "rechazar") {
      d.innerHTML = '<input placeholder="Motivo (ej: precio mal facturado)" aria-label="Motivo"><button class="btn sm pri">Rechazar</button>';
      e.target.closest(".acc").after(d); const inp = d.querySelector("input"); inp.focus();
      d.querySelector("button").onclick = () => estado(f, "rechazada", inp.value.trim());
    } else if (a === "pagar") {
      d.style.flexWrap = "wrap";
      d.innerHTML = `<input class="pM" inputmode="decimal" value="${esc(String(saldo(f)).replace(".", ","))}" aria-label="Monto pagado" style="max-width:130px"><select class="pMed" aria-label="Medio" style="max-width:150px;min-height:36px"><option>Transferencia</option><option>Cheque</option><option>E-cheq</option><option>Efectivo</option><option>Tarjeta</option></select><input class="pF" type="date" value="${hoy()}" aria-label="Fecha" style="max-width:150px"><input class="pR" placeholder="Nº de operación o cheque" aria-label="Referencia">${selCuenta(f.empresa_id, f.moneda, "pCta")}<label style="display:flex;gap:6px;align-items:center;margin:0;font-size:14px;color:var(--ink)"><input class="pAnt" type="checkbox" style="width:auto;min-height:0"> Es un anticipo (todavía no llegó la mercadería)</label><button class="btn sm pri">Guardar pago</button>`;
      e.target.closest(".acc").after(d);
      d.querySelector("button").onclick = async () => {
        const monto = numero(d.querySelector(".pM").value); if (monto <= 0) return toast("Poné el monto.");
        const { error } = await sb.from("pagos_prov").insert({ factura_id: f.id, empresa_id: f.empresa_id, monto, medio: d.querySelector(".pMed").value, fecha: d.querySelector(".pF").value || hoy(), referencia: d.querySelector(".pR").value.trim() || (d.querySelector(".pAnt")?.checked ? "Anticipo" : null), anticipo: !!d.querySelector(".pAnt")?.checked, ...(Number(d.querySelector(".pCta")?.value) ? { cuenta_id: Number(d.querySelector(".pCta").value) } : {}) });
        if (error) { if (/ANTICIPO/.test(error.message) && d.querySelector(".pAnt")) d.querySelector(".pAnt").parentElement.style.background = "#fff4e0"; return toast("No se pudo guardar: " + error.message.replace(/^.*?: /, ""), 7000); }
        toast(monto >= saldo(f) ? "Pago registrado. Factura pagada." : d.querySelector(".pAnt")?.checked ? "Anticipo registrado." : "Pago parcial registrado."); await cargar(); vistaFacturas();
      };
    }
  };
}
async function estado(f, est, motivo = null) {
  if (f.estado === "pendiente" && est === "pendiente") return;
  const { error } = await sb.from("facturas_prov").update({ estado: est, motivo: est === "rechazada" ? motivo || null : null, aprobado_por: est === "aprobada" ? ses.user.id : null }).eq("id", f.id);
  if (error) return toast("No se pudo actualizar: " + error.message);
  toast(est === "aprobada" ? "Aprobada para pagar." : est === "rechazada" ? "Rechazada." : "Volvió a pendiente."); await cargar(); vistaFacturas();
}
async function verPagos(f) {
  const { data } = await sb.from("pagos_prov").select("*").eq("factura_id", f.id).order("fecha");
  const ov = document.createElement("div"); ov.className = "prevx"; const pp = puedePagar(f.empresa_id);
  ov.innerHTML = `<div class="prevbox" style="max-width:640px"><div class="prevtop"><h2 style="font-size:22px;flex:1">Pagos · ${esc(nomProv(f.proveedor_id))} ${esc(f.numero || "")}</h2><button class="btn sm" data-x="c" type="button">Cerrar</button></div>
   <p>Total ${esc(fmt(f.monto, f.moneda))} · Pagado ${esc(fmt(f.pagado, f.moneda))} · <b>Saldo ${esc(fmt(saldo(f), f.moneda))}</b></p>
   ${(data || []).length ? `<table><thead><tr><th>Fecha</th><th>Medio</th><th>Referencia</th><th class="num">Monto</th><th></th></tr></thead><tbody>${data.map((p) => `<tr><td>${esc(fechaLinda(p.fecha))}</td><td>${esc(p.medio || "")}</td><td>${esc(p.referencia || "")}</td><td class="num">${esc(fmt(p.monto, f.moneda))}</td><td>${pp ? `<button class="btn sm" data-del="${p.id}" type="button">Anular</button>` : ""}</td></tr>`).join("")}</tbody></table>` : '<p class="mut">Todavía no tiene pagos.</p>'}</div>`;
  ov.onclick = async (e) => {
    if (e.target === ov || e.target.dataset.x) return ov.remove();
    const d = e.target.closest("[data-del]"); if (!d) return;
    if (d.dataset.ok !== "1") { d.dataset.ok = "1"; d.textContent = "¿Seguro?"; return; }
    const { error } = await sb.from("pagos_prov").delete().eq("id", Number(d.dataset.del)); if (error) return toast("No se pudo anular.");
    ov.remove(); toast("Pago anulado."); await cargar(); vistaFacturas();
  };
  document.body.appendChild(ov);
}

/* ---- Escanear o subir una factura ---- */
let foto = null;
function aJpeg(src) { const k = Math.min(1, 2000 / Math.max(src.width, src.height)), c = document.createElement("canvas"); c.width = Math.round(src.width * k); c.height = Math.round(src.height * k); const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(src, 0, 0, c.width, c.height); return new Promise((r) => c.toBlob(r, "image/jpeg", 0.85)); }
let pdfLib = null;
function script(src) { return new Promise((ok, ko) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = ko; document.head.appendChild(s); }); }
async function pdfPagina(f) {
  if (!pdfLib) { const b = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/"; await script(b + "pdf.min.js"); pdfLib = window.pdfjsLib; pdfLib.GlobalWorkerOptions.workerSrc = b + "pdf.worker.min.js"; }
  const doc = await pdfLib.getDocument({ data: new Uint8Array(await f.arrayBuffer()), isEvalSupported: false }).promise;
  const pg = await doc.getPage(1), v = pg.getViewport({ scale: 2.2 }), c = document.createElement("canvas"); c.width = v.width; c.height = v.height;
  const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); await pg.render({ canvasContext: x, viewport: v }).promise; return c;
}
const cargarImg = (f) => new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ko; i.src = URL.createObjectURL(f); });
const aB64 = (b) => new Promise((r) => { const f = new FileReader(); f.onload = () => r(String(f.result).split(",")[1]); f.readAsDataURL(b); });
async function nuevaFactura(file) {
  if (!file) return;
  $("tab").innerHTML = '<div class="leyendo"><span class="spin"></span>Preparando la factura…</div>';
  try { foto = await aJpeg(/pdf$/i.test(file.type) || /\.pdf$/i.test(file.name) ? await pdfPagina(file) : await cargarImg(file)); } catch { toast("No pude abrir ese archivo."); return vistaFacturas(); }
  $("tab").innerHTML = `<img class="prev" src="${URL.createObjectURL(foto)}" alt="Factura"><div class="leyendo"><span class="spin"></span>Gasti está leyendo la factura…</div>`;
  let d = {}, aviso = "";
  try {
    const { data, error } = await sb.functions.invoke("leer-ticket", { body: { modo: "factura", imagen: await aB64(foto), tipo: "image/jpeg", empresas: empresas.map((e) => e.nombre), cuits: empresas.map((e) => e.cuit).filter(Boolean) } });
    if (error || !data?.datos) throw error || new Error("sin datos");
    const x = data.datos; aviso = x.observaciones || "";
    const nuestra = facturaEsNuestra(x, empresas) || (x.clase === "venta_nuestra" ? facturaEsNuestra({ ...x, emitida_por_grupo: true }, empresas) : null);
    if (x.clase === "remito") return despacharRemito(foto);
    if (nuestra && !(await esCompraIgual(nuestra, x))) return;
    if (x.clase === "gasto_personal" && !(await esCompraNoGasto(x, foto))) return;
    const cuit = (x.cuit || "").replace(/\D/g, ""), pr = provs.find((p) => cuit && (p.cuit || "").replace(/\D/g, "") === cuit) || provs.find((p) => x.proveedor && p.nombre.toLowerCase() === x.proveedor.toLowerCase());
    const n = (x.empresa || "").toLowerCase(), em = n && empresas.find((e) => e.nombre.toLowerCase() === n || e.nombre.toLowerCase().includes(n) || n.includes(e.nombre.toLowerCase().split(" ").pop()));
    d = { proveedor_id: pr?.id, _nuevo: pr ? null : { nombre: x.proveedor, cuit: x.cuit, condicion_iva: x.condicion_iva, cbu: x.cbu }, empresa_id: em?.id, tipo: x.tipo, numero: x.numero, fecha: x.fecha, vencimiento: x.vencimiento, moneda: x.moneda || "ARS", monto: x.monto, iva: x.iva, concepto: x.concepto };
    d._items = (Array.isArray(x.items) ? x.items : []).filter((r) => Number(r.cantidad) > 0 && (r.descripcion || r.codigo)).map((r) => ({ descripcion: r.descripcion || r.codigo, codigo: r.codigo || "", unidad: r.unidad || "", cantidad: r.cantidad, precio_unit: r.precio_unit || "", buscar: true }));
  } catch (e) {
    let det = ""; try { det = (await e.context.json()).error; } catch {}
    aviso = "No pude leer la factura automáticamente" + (det ? " (" + det + ")" : "") + ". Completala a mano.";
  }
  formFactura(d, aviso, URL.createObjectURL(foto));
}
// La emitió una de nuestras empresas: es una VENTA. Se ofrece pasarla a Ventas (resuelve true si igual es una compra).
function esCompraIgual(emp, x) {
  return new Promise((ok) => {
    $("tab").innerHTML = `<div class="card" style="max-width:640px"><h2 style="font-size:22px">Esta factura la hizo ${esc(emp.nombre)}</h2>
     <p>El que emite la factura es <b>${esc(emp.nombre)}</b>, una de nuestras empresas${x.receptor ? `, y el cliente es <b>${esc(x.receptor)}</b>` : ""}. O sea que es una <b>factura de venta</b>, no la factura de un proveedor.</p>
     <p class="mut">Las ventas van en 💰 Ventas: suman a cobrar y al IVA ventas. Las de proveedores suman a pagar y al IVA compras. La mercadería entra y sale del stock solo con los remitos.</p>
     <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px"><button class="btn pri" id="vxV" type="button" style="flex:1">💰 Cargarla en Ventas</button><button class="btn" id="vxC" type="button">No, es de un proveedor</button><button class="btn" id="vxN" type="button">Cancelar</button></div></div>`;
    $("vxV").onclick = () => { guardarVentaEscaneada(x, emp); location.href = "ventas.html?escaneada=1"; ok(false); };
    $("vxC").onclick = () => ok(true);
    $("vxN").onclick = () => { vistaFacturas(); ok(false); };
  });
}
// Parece un gasto para rendir (comida, taxi…), no la factura de un proveedor
function esCompraNoGasto(x, img) {
  return new Promise((ok) => {
    $("tab").innerHTML = `<div class="card" style="max-width:640px"><h2 style="font-size:22px">Esto parece un gasto para rendir</h2>
     <p><b>${esc(x.proveedor || "El comprobante")}</b>${x.concepto ? " · " + esc(x.concepto) : ""} parece un <b>gasto personal</b> (comida, taxi, combustible, hotel…), que se rinde como gasto en Gasti, no una factura de proveedor a pagar.</p>
     <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px"><button class="btn pri" id="gxG" type="button" style="flex:1">🧾 Cargarlo como gasto</button><button class="btn" id="gxP" type="button">No, es de un proveedor</button><button class="btn" id="gxN" type="button">Cancelar</button></div></div>`;
    $("gxG").onclick = () => { pasarArchivo(img, "gasto.jpg", "index.html?gasto=1"); ok(false); };
    $("gxP").onclick = () => ok(true);
    $("gxN").onclick = () => { vistaFacturas(); ok(false); };
  });
}
// Remito subido (foto o PDF): Gasti lo lee completo y decide si es de ENTRADA (proveedor → OC → entra al stock) o de SALIDA (nuestro → Ventas)
async function remitoArchivo(file, leido = null) {
  $("tab").innerHTML = '<div class="leyendo"><span class="spin"></span>Preparando el remito…</div>';
  try { foto = await aJpeg(/pdf$/i.test(file.type) || /\.pdf$/i.test(file.name) ? await pdfPagina(file) : await cargarImg(file)); } catch { toast("No pude abrir ese archivo."); return vistaFacturas(); }
  despacharRemito(foto, leido);
}
async function despacharRemito(img, leido = null) {
  $("tab").innerHTML = `<img class="prev" src="${URL.createObjectURL(img)}" alt="Remito"><div class="leyendo"><span class="spin"></span>Gasti está leyendo el remito completo…</div>`;
  let r = leido;
  if (!r) try { r = await gxLeerRemito(img, empresas); } catch { toast("No pude leer el remito: completalo a mano.", 5000); r = { sentido: "no_se", items: [], por: "" }; }
  if (r.nuestra && ["entrada", "salida"].includes(r.sentido)) {
    $("tab").innerHTML = `<img class="prev" src="${URL.createObjectURL(img)}" alt="Remito"><div class="leyendo"><span class="spin"></span>${r.sentido === "entrada" ? "📥 Remito de ENTRADA: cargándolo al stock…" : "📤 Remito de SALIDA: cargándolo…"}</div>`;
    const a = await procesarRemitoAuto(r, img, yo);
    if (a.ok) { await cargar(); $("tab").innerHTML = `<div class="card" style="max-width:760px"><div style="background:${r.sentido === "entrada" ? "#e3f5ea" : "#fde5df"};border-radius:12px;padding:12px 14px">${a.html}</div><details style="margin-top:10px"><summary style="cursor:pointer">Ver todo lo que leyó Gasti</summary>${htmlRemitoLeido(r)}</details><div style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap"><button class="btn pri" id="raVer" type="button">${r.sentido === "entrada" ? "Ver órdenes de compra" : "Listo"}</button></div></div>`; $("raVer").onclick = () => { if (r.sentido === "entrada") { tab = "compras"; render(); } else vistaFacturas(); }; return; }
    toast(a.motivo, 7000);
  }
  if (r.sentido === "salida" && r.nuestra) return remitoNuestro(r.nuestra, remitoAX(r), img, r);
  if (r.sentido === "entrada" || r.nuestra) return remitoEscaneado(remitoAX(r), img, r);
  // No se sabe: que elija
  $("tab").innerHTML = `<div class="card" style="max-width:760px"><img class="prev" src="${URL.createObjectURL(img)}" alt="Remito" style="max-height:260px">${htmlRemitoLeido(r, "no_se")}
   <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px"><button class="btn pri" id="rsE" type="button" style="flex:1">📥 Es de ENTRADA (nos entrega un proveedor)</button><button class="btn pri" id="rsS" type="button" style="flex:1;background:#c0260a;border-color:#c0260a">📤 Es de SALIDA (entregamos nosotros)</button><button class="btn" id="rsN" type="button">Cancelar</button></div></div>`;
  $("rsE").onclick = () => remitoEscaneado(remitoAX(r), img, { ...r, sentido: "entrada" });
  $("rsS").onclick = () => { const e = misEmpresas().find((m) => String(m.id) === F.empresa) || misEmpresas()[0]; remitoNuestro(e, remitoAX(r), img, { ...r, sentido: "salida", nuestra: e, por: "" }); };
  $("rsN").onclick = () => vistaFacturas();
}
// Remito EMITIDO por una de nuestras empresas: es una ENTREGA a un cliente (sale mercadería). Va a Ventas > Remitos de entrega.
function remitoNuestro(emp, x, img, r = null) {
  $("tab").innerHTML = `<div class="card" style="max-width:640px"><h2 style="font-size:22px">🚚 Remito de entrega de ${esc(emp.nombre)}</h2>
   <img class="prev" src="${URL.createObjectURL(img)}" alt="Remito" style="max-height:260px">
   ${r ? htmlRemitoLeido({ ...r, nuestra: emp }, "salida") : `<p>Este remito lo hizo <b>${esc(emp.nombre)}</b>, una de nuestras empresas${x.receptor ? `, para el cliente <b>${esc(x.receptor)}</b>` : ""}. O sea que es una <b>entrega de mercadería a un cliente</b> (sale del stock), no mercadería que recibimos de un proveedor.</p>`}
   <p class="mut">Se carga en 💰 Ventas › Remitos de entrega: si ya estaba hecho en Gasti se le adjunta esta copia firmada; si no, se carga con sus productos y baja el stock.</p>
   <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px"><button class="btn pri" id="rnV" type="button" style="flex:1">🚚 Llevarlo a Remitos de entrega</button><button class="btn" id="rnP" type="button">No, es de ENTRADA (de un proveedor)</button><button class="btn" id="rnN" type="button">Cancelar</button></div></div>`;
  $("rnV").onclick = () => { guardarRemitoEscaneado(x, emp); pasarArchivo(img, "remito.jpg", "ventas.html?tab=remitos&remito=1"); };
  $("rnP").onclick = () => remitoEscaneado(x, img, r ? { ...r, sentido: "entrada", por: "" } : null);
  $("rnN").onclick = () => vistaFacturas();
}
// Remito de un proveedor: se adjunta a su orden de compra (o se crea una) y la mercadería entra al stock
function remitoEscaneado(x, img, r = null) {
  const emps = misEmpresas().filter((e) => puedeCompras(e.id));
  if (!emps.length) { toast("No tenés permiso para cargar remitos."); return vistaFacturas(); }
  const cuit = soloDig(x.cuit), pr = provs.find((p) => cuit && soloDig(p.cuit) === cuit) || provs.find((p) => x.proveedor && p.nombre.toLowerCase() === String(x.proveedor).toLowerCase());
  const n = String(x.empresa || x.receptor || "").toLowerCase(), em = (r && r.nuestra && emps.find((e) => e.id === r.nuestra.id)) || emps.find((e) => n && (e.nombre.toLowerCase() === n || e.nombre.toLowerCase().includes(n) || n.includes(e.nombre.toLowerCase().split(" ").pop())));
  const items = (Array.isArray(x.items) ? x.items : []).filter((r) => Number(r.cantidad) > 0 && (r.descripcion || r.codigo));
  const abiertas = () => ocs.filter((o) => ["emitida", "facturada"].includes(o.estado) && !o.remito_path && emps.some((e) => e.id === o.empresa_id) && (!$("rxProv") || !$("rxProv").value || String(o.proveedor_id) === $("rxProv").value));
  const nomP = (id) => provs.find((p) => p.id === id)?.nombre || "";
  $("tab").innerHTML = `<div class="card" style="max-width:760px"><h2 style="font-size:22px">🚚 Remito de ${esc(x.proveedor || "un proveedor")}</h2>
   <img class="prev" src="${URL.createObjectURL(img)}" alt="Remito" style="max-height:260px">
   ${r ? htmlRemitoLeido(r, "entrada") : `<p class="mut">Es un remito (entrega de mercadería), no una factura. Se adjunta a la orden de compra y la mercadería entra sola al stock.</p>
   ${items.length ? `<div class="scroll"><table class="items"><thead><tr><th>Producto</th><th>Código</th><th>Cantidad</th></tr></thead><tbody>${items.map((r) => `<tr><td>${esc(r.descripcion || "")}</td><td>${esc(r.codigo || "")}</td><td>${esc(String(r.cantidad).replace(".", ","))} ${esc(r.unidad || "")}</td></tr>`).join("")}</tbody></table></div>` : '<p class="mut">No pude leer los productos del remito.</p>'}`}
   <div class="grid2"><div><label for="rxProv">Proveedor</label><select id="rxProv"><option value="">Elegí…</option>${provs.map((p) => `<option value="${p.id}"${pr && pr.id === p.id ? " selected" : ""}>${esc(p.nombre)}</option>`).join("")}</select></div>
   <div><label for="rxNro">N° de remito</label><input id="rxNro" value="${esc(x.numero || "")}"></div>
   <div><label for="rxOc">¿De qué orden de compra es?</label><select id="rxOc"></select></div>
   <div id="rxEmpBox"><label for="rxEmp">Empresa que recibe</label><select id="rxEmp">${emps.map((e) => `<option value="${e.id}"${em && em.id === e.id ? " selected" : ""}>${esc(e.nombre)}</option>`).join("")}</select></div></div>
   ${pr ? "" : '<p class="mut">Si el proveedor no está en la lista, dalo de alta primero (botón Nuevo proveedor).</p>'}
   <div style="display:flex;gap:8px;margin-top:16px;flex-wrap:wrap"><button class="btn pri" id="rxOk" type="button" style="flex:1">Subir remito (entra al stock)</button><button class="btn" id="rxSal" type="button">No, es de SALIDA (lo hicimos nosotros)</button><button class="btn" id="rxNo" type="button">Cancelar</button></div><p class="err" id="rxErr"></p></div>`;
  $("rxSal").onclick = () => { const e = (r && r.nuestra) || misEmpresas().find((m) => String(m.id) === F.empresa) || misEmpresas()[0]; remitoNuestro(e, x, img, r ? { ...r, sentido: "salida", nuestra: e, por: "" } : null); };
  const opts = () => { const l = abiertas(); $("rxOc").innerHTML = l.map((o) => `<option value="${o.id}">${esc(o.numero)} · ${esc(nomP(o.proveedor_id))} · ${esc(nomEmp(o.empresa_id))}</option>`).join("") + `<option value="nueva"${l.length ? "" : " selected"}>➕ No tiene orden de compra: crearla con este remito</option>`; $("rxEmpBox").classList.toggle("hide", $("rxOc").value !== "nueva"); };
  opts(); $("rxProv").onchange = opts; $("rxOc").onchange = () => $("rxEmpBox").classList.toggle("hide", $("rxOc").value !== "nueva");
  $("rxNo").onclick = () => vistaFacturas();
  $("rxOk").onclick = async () => {
    const err = (t) => { $("rxErr").textContent = t; $("rxOk").disabled = false; };
    const proveedor_id = Number($("rxProv").value); if (!proveedor_id) return err("Elegí el proveedor.");
    $("rxOk").disabled = true;
    try {
      let ocId = Number($("rxOc").value) || null;
      if (!ocId) {
        if (!items.length) return err("No pude leer los productos: creá la orden de compra a mano en Órdenes de compra y subí ahí el remito.");
        const it = items.map((r) => ({ d: r.descripcion || r.codigo, c: Number(r.cantidad), p: Number(r.precio_unit) || 0, codigo: r.codigo || "", u: r.unidad || "" }));
        const { data, error } = await sb.from("ordenes_compra").insert({ empresa_id: Number($("rxEmp").value), proveedor_id, moneda: "ARS", condiciones: "Creada desde el remito " + ($("rxNro").value.trim() || ""), items: it, total: it.reduce((t, r) => t + r.c * r.p, 0) }).select().single();
        if (error) throw error; ocId = data.id;
      }
      const path = ses.user.id + "/remito-" + crypto.randomUUID() + ".jpg";
      const up = await sb.storage.from("tickets").upload(path, img, { contentType: "image/jpeg" }); if (up.error) throw up.error;
      const { error } = await sb.from("ordenes_compra").update({ remito_path: path, remito_nro: $("rxNro").value.trim() || null, remito_fecha: x.fecha || hoy() }).eq("id", ocId); if (error) throw error;
      toast("🚚 Remito cargado. La mercadería entró al stock.", 5000); await cargar(); tab = "compras"; render();
    } catch (e) { err("No se pudo subir el remito: " + String(e.message || e).replace(/^.*?: /, "")); }
  };
}
$("pCam").onchange = (e) => { nuevaFactura(e.target.files[0]); e.target.value = ""; };
$("pGal").onchange = (e) => { nuevaFactura(e.target.files[0]); e.target.value = ""; };

function formFactura(d, aviso = "", url = "") {
  const ed = d.id ? d : null; if (!url) foto = ed ? null : foto;
  const emps = misEmpresas().filter((e) => puedeCompras(e.id));
  $("tab").innerHTML = `<div class="card" style="max-width:720px">${url ? `<img class="prev" src="${url}" alt="Factura">` : ""}${aviso ? `<div class="aviso">${esc(aviso)}</div>` : ""}
   <h2 style="font-size:22px">${ed ? "Editar factura" : "Nueva factura de proveedor"}</h2>
   <label for="fProv">Proveedor</label><select id="fProv"><option value="">Elegí…</option>${provs.map((p) => `<option value="${p.id}"${p.id === d.proveedor_id ? " selected" : ""}>${esc(p.nombre)}${p.cuit ? " · " + esc(p.cuit) : ""}</option>`).join("")}<option value="nuevo"${d._nuevo ? " selected" : ""}>➕ Proveedor nuevo…</option></select>
   <div id="nvBox" class="${d._nuevo ? "" : "hide"} cot"><div class="grid2"><div><label for="nvNom">Razón social</label><input id="nvNom" value="${esc(d._nuevo?.nombre || "")}"></div><div><label for="nvCuit">CUIT</label><input id="nvCuit" value="${esc(d._nuevo?.cuit || "")}"></div>
    <div><label for="nvIva">Condición IVA</label><input id="nvIva" value="${esc(d._nuevo?.condicion_iva || "")}" placeholder="Responsable Inscripto"></div><div><label for="nvCbu">CBU o alias</label><input id="nvCbu" value="${esc(d._nuevo?.cbu || "")}"></div></div></div>
   <label for="fEmp">Empresa que paga</label><select id="fEmp">${emps.map((e) => `<option value="${e.id}"${e.id === d.empresa_id ? " selected" : ""}>${esc(e.nombre)}</option>`).join("")}</select>
   <div class="grid2"><div><label for="fTipo">Tipo</label><input id="fTipo" value="${esc(d.tipo || "")}" placeholder="Factura A"></div><div><label for="fNum">Número</label><input id="fNum" value="${esc(d.numero || "")}" placeholder="0001-00012345"></div>
   <div><label for="fFecha">Fecha de la factura</label><input id="fFecha" type="date" value="${esc(/^\d{4}-\d{2}-\d{2}$/.test(d.fecha || "") ? d.fecha : hoy())}"></div><div><label for="fVto">Vencimiento</label><input id="fVto" type="date" value="${esc(/^\d{4}-\d{2}-\d{2}$/.test(d.vencimiento || "") ? d.vencimiento : masDias(/^\d{4}-\d{2}-\d{2}$/.test(d.fecha || "") ? d.fecha : hoy(), 30))}"></div>
   <div><label for="fMonto">Total</label><input id="fMonto" inputmode="decimal" value="${d.monto ? esc(String(d.monto).replace(".", ",")) : ""}"></div><div><label for="fMon">Moneda</label><select id="fMon">${["ARS", "USD", "EUR"].map((m) => `<option${m === (d.moneda || "ARS") ? " selected" : ""}>${m}</option>`).join("")}</select></div>
   <div><label for="fIva">IVA</label><input id="fIva" inputmode="decimal" value="${d.iva ? esc(String(d.iva).replace(".", ",")) : ""}"></div><div><label for="fCon">Concepto</label><input id="fCon" value="${esc(d.concepto || "")}" placeholder="Ej: mantenimiento noviembre"></div></div>
   <div id="fItems"></div>
   <div style="display:flex;gap:8px;margin-top:16px"><button class="btn pri" id="fOk" style="flex:1">Guardar factura</button><button class="btn" id="fNo">Cancelar</button></div><p class="err" id="fErr"></p></div>`;
  $("fProv").onchange = () => $("nvBox").classList.toggle("hide", $("fProv").value !== "nuevo");
  $("fNo").onclick = () => { foto = null; vistaFacturas(); };
  let det = null;
  const armarDet = (items) => { if (!itemsOk || !$("fItems")) return; det = detalleItems($("fItems"), { productos, empresa: () => $("fEmp").value, items, moneda: () => $("fMon").value, bloqueado: ed?.estado === "pagada", nuevos: true, usarTotal: (t) => ($("fMonto").value = String(t).replace(".", ",")) }); };
  if (ed && itemsOk) sb.from("factura_items").select("*").eq("factura_prov_id", ed.id).order("id").then(({ data }) => armarDet(data || [])); else armarDet(d._items || []);
  $("fEmp").onchange = () => det?.refrescar();
  $("fMon").onchange = () => det?.refrescar();
  $("fOk").onclick = async () => {
    const monto = numero($("fMonto").value); if (monto <= 0) return ($("fErr").textContent = "Poné el total.");
    const it = det ? det.leer() : { items: [], cambio: false }; if (it.error) return ($("fErr").textContent = it.error);
    let proveedor_id = Number($("fProv").value) || null;
    if ($("fProv").value === "nuevo") {
      const nombre = $("nvNom").value.trim(); if (!nombre) return ($("fErr").textContent = "Poné la razón social del proveedor.");
      const cbu = $("nvCbu").value.trim(), esCbu = /^\d{22}$/.test(cbu.replace(/\D/g, ""));
      const { data, error } = await sb.from("proveedores").insert({ nombre, cuit: $("nvCuit").value.trim() || null, condicion_iva: $("nvIva").value.trim() || null, cbu: esCbu ? cbu : null, alias: !esCbu && cbu ? cbu : null }).select().single();
      if (error) return ($("fErr").textContent = "No se pudo crear el proveedor: " + (/duplicate|unique/i.test(error.message) ? "ya existe uno con ese CUIT." : error.message));
      provs.push(data); proveedor_id = data.id;
      if (data.cuit) arcaFn({ modo: "consultar", cuit: data.cuit, proveedor_id: data.id }).then((r) => r.estado === "problema" && toast("⚠️ " + data.nombre + " tiene problemas en ARCA: " + r.motivo, 7000));
    }
    if (!proveedor_id) return ($("fErr").textContent = "Elegí el proveedor.");
    $("fOk").disabled = true;
    let foto_path = ed?.foto_path || null;
    if (foto) { foto_path = ses.user.id + "/prov-" + crypto.randomUUID() + ".jpg"; const { error } = await sb.storage.from("tickets").upload(foto_path, foto, { contentType: "image/jpeg" }); if (error) { $("fOk").disabled = false; return ($("fErr").textContent = "No se pudo subir la imagen."); } }
    const datos = { proveedor_id, empresa_id: Number($("fEmp").value), tipo: $("fTipo").value.trim() || null, numero: $("fNum").value.trim() || null, fecha: $("fFecha").value || hoy(), vencimiento: $("fVto").value || null, monto, moneda: $("fMon").value, iva: numero($("fIva").value) || null, concepto: $("fCon").value.trim() || null, foto_path };
    if (!ed) { const dup = facts.find((f) => f.proveedor_id === proveedor_id && datos.numero && f.numero === datos.numero); if (dup && !$("fOk").dataset.ok) { $("fOk").dataset.ok = "1"; $("fOk").disabled = false; $("fOk").textContent = "Guardar igual"; return ($("fErr").textContent = "⚠️ Ya hay una factura de este proveedor con ese número. ¿Es la misma?"); } }
    const { data: guardada, error } = ed ? await sb.from("facturas_prov").update(datos).eq("id", ed.id).select().single() : await sb.from("facturas_prov").insert(datos).select().single();
    if (error) { $("fOk").disabled = false; return ($("fErr").textContent = "No se pudo guardar: " + error.message); }
    let aviso = "";
    if (det && (it.cambio || (!ed && it.items.length))) { const e2 = await guardarItems("factura_prov_id", guardada?.id || ed.id, it.items); if (e2) aviso = " ⚠️ El detalle de productos no se guardó: " + e2.message.replace(/^.*?: /, ""); }
    foto = null; toast((ed ? "Factura actualizada." : "Factura cargada. Queda pendiente de aprobar.") + aviso, aviso ? 8000 : 3000); await cargar(); vistaFacturas();
  };
}

/* ------------------------------ PROVEEDORES ------------------------------ */
function vistaProveedores() {
  const T = $("tab"), edita = esAdmin() || ["gerente", "compras"].includes(yo.rol);
  const fila = (p) => { const ab = facts.filter((f) => f.proveedor_id === p.id && ["pendiente", "aprobada"].includes(f.estado)); return { p, ab, deuda: sumaPorMon(ab, saldo), nAb: ab.length }; };
  const l = provs.map(fila).sort((a, b) => b.nAb - a.nAb || a.p.nombre.localeCompare(b.p.nombre));
  const empsAlta = misEmpresas().filter((e) => puedeCompras(e.id));
  T.innerHTML = `${edita ? `<div class="card" style="margin-bottom:16px"><h2 style="font-size:20px">Agregar proveedor</h2>
    <p class="mut" style="margin-top:0">Poné el CUIT: Gasti busca en ARCA, completa los datos y guarda la constancia. Con el mail, le mandamos una invitación para que suba la documentación de su empresa.</p>
    <div class="grid2"><div><label for="aCuit">CUIT</label><div style="display:flex;gap:6px"><input id="aCuit" inputmode="numeric" placeholder="30-12345678-9"><button class="btn sm" id="aArca" type="button" style="white-space:nowrap">🔎 Buscar en ARCA</button></div><div class="mut" style="font-size:13px;margin-top:4px">¿ARCA no responde? <a href="#" id="aWeb">🌐 Abrir constancia en ARCA</a> y subí el PDF: <input id="aConst" type="file" accept="application/pdf,image/*" style="font-size:13px;max-width:220px"></div></div>
    <div><label for="aNom">Razón social</label><input id="aNom" placeholder="Se completa sola desde ARCA"></div>
    <div><label for="aMail">Mail del proveedor (para la invitación)</label><input id="aMail" type="email" placeholder="administracion@proveedor.com"></div>
    <div><label>Empresas a las que provee</label><div class="chks">${empsAlta.map((e) => `<label><input type="checkbox" class="aEmp" value="${e.id}"${empsAlta.length === 1 ? " checked" : ""}> ${esc(e.nombre)}</label>`).join("")}</div></div></div>
    <div id="aRes"></div>
    <details style="margin-top:10px"><summary class="mut" style="cursor:pointer">Más datos (opcional)</summary><div class="grid2">
    <div><label for="aIva">Condición IVA</label><select id="aIva"><option>Responsable Inscripto</option><option>Monotributo</option><option>Exento</option><option>Consumidor final</option></select></div>${esAdmin() ? '<div><label for="aCbu">CBU</label><input id="aCbu" inputmode="numeric"></div><div><label for="aAli">Alias</label><input id="aAli"></div>' : ""}
    <div><label for="aCon">Contacto (nombre o teléfono)</label><input id="aCon"></div></div></details>
    <div style="margin-top:12px"><button class="btn pri" id="aOk" type="button">Agregar e invitar</button></div><p class="err" id="aErr"></p></div>` : ""}
   ${esAdmin() && !docsFalta ? `<details class="card" style="margin-bottom:16px"><summary style="cursor:pointer;font-weight:600">📋 Documentos que se le piden a los proveedores (${reqs.filter((r) => r.activo).length})</summary><div id="reqEd"></div></details>` : ""}
   ${l.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Proveedor</th><th>CUIT</th><th>Documentación</th><th>ARCA</th><th class="num">Facturas abiertas</th><th class="num">Saldo</th><th></th></tr></thead><tbody id="provTb">
   ${l.map(({ p, deuda, nAb }) => `<tr data-p="${p.id}"><td><b>${esc(p.nombre)}</b><div class="mut">${esc(p.condicion_iva || "")}</div>${p.email ? `<div class="mut">${esc(p.email)}${p.invitado ? " · invitado" : ""}</div>` : ""}</td><td>${esc(p.cuit || "")}</td>
     <td class="wide">${chipDocs(p)}</td>
     <td class="wide">${chipArca(p)}<div class="acc" style="justify-content:flex-start;margin-top:4px">${linkConst(p, "Constancia")}${edita && p.cuit ? `<button class="btn sm" data-arca="${p.id}" type="button">🔄 Consultar</button>` : ""}${esAdmin() && p.arca_estado === "problema" ? `<button class="btn sm" data-exc="${p.id}" type="button">${p.arca_forzado_motivo ? "Quitar excepción" : "Autorizar excepción"}</button>` : ""}</div></td>
     <td class="num">${nAb}</td><td class="num"><b>${esc(deuda)}</b></td><td><button class="btn sm" data-ficha="${p.id}" type="button">📂 Ficha</button></td></tr>`).join("")}
   </tbody></table></div>` : '<p class="mut">Todavía no hay proveedores. Agregalos con el CUIT, o se crean solos al escanear una factura.</p>'}`;
  if (esAdmin() && !docsFalta) editorReqs();
  $("provTb")?.addEventListener("click", async (e) => {
    const fi = e.target.closest("[data-ficha]"); if (fi) return fichaProv(provs.find((x) => x.id === Number(fi.dataset.ficha)));
    const c = e.target.closest("[data-arca]");
    if (c) { const p = provs.find((x) => x.id === Number(c.dataset.arca)); c.disabled = true; c.textContent = "Consultando…"; const r = await arcaFn({ modo: "consultar", cuit: p.cuit, proveedor_id: p.id }); toast(textoArca(r), 6000); await cargar(); return vistaProveedores(); }
    const x = e.target.closest("[data-exc]"); if (!x) return;
    const p = provs.find((y) => y.id === Number(x.dataset.exc));
    if (p.arca_forzado_motivo) { const { error } = await sb.from("proveedores").update({ arca_forzado_motivo: null }).eq("id", p.id); if (error) return toast(error.message); toast("Excepción quitada."); await cargar(); return vistaProveedores(); }
    if (x.nextElementSibling?.classList.contains("rech")) return;
    const d = document.createElement("div"); d.className = "rech"; d.innerHTML = '<input placeholder="Motivo de la excepción (queda registrado)"><button class="btn sm pri" type="button">Autorizar</button>'; x.after(d); d.querySelector("input").focus();
    d.querySelector("button").onclick = async () => { const { error } = await sb.from("proveedores").update({ arca_forzado_motivo: d.querySelector("input").value.trim() }).eq("id", p.id); if (error) return toast(error.message.replace(/^.*?: /, ""), 5000); toast("Excepción autorizada y registrada."); await cargar(); vistaProveedores(); };
  });
  if (!edita) return;
  let buscado = "";
  const buscar = async () => {
    const cuit = $("aCuit").value.trim(); if (!cuit) return ($("aErr").textContent = "Poné el CUIT.");
    buscado = cuit.replace(/\D/g, "");
    $("aArca").disabled = true; $("aArca").textContent = "Buscando…"; $("aErr").textContent = "";
    const previa = await arcaFn({ modo: "consultar", cuit });
    $("aArca").disabled = false; $("aArca").textContent = "🔎 Buscar en ARCA";
    const d = previa.datos;
    if (d?.razon_social) $("aNom").value = d.razon_social;
    if (d?.condicion_iva) { const o = [...$("aIva").options].find((x) => x.text.startsWith(d.condicion_iva.split(" ")[0])); if (o) $("aIva").value = o.value; }
    const ya = provs.find((p) => (p.cuit || "").replace(/\D/g, "") === buscado);
    $("aRes").innerHTML = `${ya ? `<div class="aviso">Ese CUIT ya está cargado: <b>${esc(ya.nombre)}</b>.</div>` : ""}<div class="aviso${previa.estado === "ok" ? " ok" : previa.estado === "error" ? "" : " mal"}" style="margin-top:12px">${previa.estado === "ok" ? "✅ ARCA: sin observaciones." : previa.estado === "problema" ? "⛔ Con problemas en ARCA: " + esc(previa.motivo) + ". Se puede agregar, pero no se le van a poder emitir órdenes de compra ni de pago." : "⚠️ " + esc(previa.motivo) + (previa.sin_config ? " Mientras tanto, escribí la razón social a mano." : "")}${d ? `<div style="margin-top:6px;font-size:14px">${esc([d.razon_social, d.condicion_iva + (d.monotributo ? " " + d.monotributo : ""), d.domicilio].filter(Boolean).join(" · "))}${d.actividades?.length ? "<br>Actividad: " + esc(d.actividades[0].nombre) : ""}</div>` : ""}</div>`;
  };
  $("aArca").onclick = buscar;
  $("aWeb").onclick = (ev) => { ev.preventDefault(); abrirConstancia($("aCuit").value); };
  $("aCuit").oninput = () => { const c = $("aCuit").value.replace(/\D/g, ""); if (c.length === 11 && c !== buscado) buscar(); };
  $("aOk").onclick = async () => {
    const nombre = $("aNom").value.trim(), cuit = $("aCuit").value.trim() || null, email = $("aMail").value.trim().toLowerCase();
    const emps = [...document.querySelectorAll(".aEmp:checked")].map((x) => Number(x.value));
    if (!nombre) return ($("aErr").textContent = cuit ? "Tocá Buscar en ARCA o escribí la razón social." : "Poné el CUIT.");
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return ($("aErr").textContent = "Revisá el mail.");
    if (email && !emps.length) return ($("aErr").textContent = "Marcá a qué empresas les provee.");
    $("aOk").disabled = true; $("aOk").textContent = "Guardando…";
    const datos = { nombre, cuit, email: email || null, condicion_iva: $("aIva").value, contacto: $("aCon").value.trim() || null };
    if (esAdmin()) { datos.cbu = $("aCbu").value.trim() || null; datos.alias = $("aAli").value.trim() || null; }
    const { data, error } = await sb.from("proveedores").insert(datos).select().single();
    if (error) { $("aOk").disabled = false; $("aOk").textContent = "Agregar e invitar"; return ($("aErr").textContent = /duplicate|unique/i.test(error.message) ? "Ya existe un proveedor con ese CUIT." : "No se pudo guardar: " + error.message); }
    const msgs = ["Proveedor agregado."];
    const archConst = $("aConst").files[0];
    if (archConst) { $("aOk").textContent = "Subiendo la constancia…"; msgs.push(await subirDoc(data, null, archConst, CONST_NOM) ? "📄 Constancia guardada." : "⚠️ No se pudo subir la constancia."); }
    else if (cuit) { $("aOk").textContent = "Guardando la constancia…"; const r = await arcaFn({ modo: "consultar", cuit, proveedor_id: data.id }); msgs.push(textoArca(r)); }
    if (email) { $("aOk").textContent = "Mandando la invitación…"; const r = await arcaFn({ modo: "invitar", proveedor_id: data.id, email, empresas: emps }); msgs.push(r.ok ? "✉️ Invitación enviada a " + email + "." : "⚠️ " + (r.error || r.motivo || "No se pudo mandar la invitación.")); }
    toast(msgs.join(" "), 8000);
    await cargar(); vistaProveedores();
  };
}

/* ------------------------------ DOCUMENTACIÓN ------------------------------ */
const DOCE = { pendiente: ["Para revisar", "b-pendiente"], aprobado: ["Aprobado", "b-aprobado"], rechazado: ["Rechazado", "b-rechazado"] };
const docsDe = (id) => docs.filter((d) => d.proveedor_id === id);
function estadoDocs(p) {
  const mios = docsDe(p.id), act = reqs.filter((r) => r.activo);
  const ult = (r) => mios.filter((d) => d.doc_id === r.id).sort((a, b) => b.id - a.id)[0];
  const lista = act.map((r) => ({ r, d: ult(r) }));
  return { lista, otros: mios.filter((d) => !d.doc_id || !act.some((r) => r.id === d.doc_id)), oblig: lista.filter((x) => x.r.obligatorio), revisar: mios.filter((d) => d.estado === "pendiente").length };
}
function chipDocs(p) {
  if (docsFalta) return '<span class="mut">—</span>';
  const e = estadoDocs(p), ok = e.oblig.filter((x) => x.d?.estado === "aprobado").length;
  return `<span class="badge ${ok === e.oblig.length ? "b-aprobado" : "b-pendiente"}">${ok} de ${e.oblig.length} obligatorios</span>${e.revisar ? `<div class="dup">${e.revisar} para revisar</div>` : ""}`;
}
function editorReqs() {
  const el = $("reqEd"); if (!el) return;
  el.innerHTML = `<table style="margin-top:10px"><thead><tr><th>Documento</th><th>Detalle para el proveedor</th><th>Obligatorio</th><th>Se pide</th><th></th></tr></thead><tbody>
   ${reqs.map((r) => `<tr data-r="${r.id}"><td><input class="rN" value="${esc(r.nombre)}"></td><td><input class="rD" value="${esc(r.detalle || "")}"></td><td><input type="checkbox" class="rO"${r.obligatorio ? " checked" : ""}></td><td><input type="checkbox" class="rA"${r.activo ? " checked" : ""}></td><td><button class="btn sm rG" type="button">Guardar</button></td></tr>`).join("")}
   <tr><td><input id="rNn" placeholder="Nuevo documento"></td><td><input id="rNd" placeholder="Qué tiene que subir"></td><td><input type="checkbox" id="rNo" checked></td><td></td><td><button class="btn sm pri" id="rNok" type="button">Agregar</button></td></tr></tbody></table>`;
  el.onclick = async (e) => {
    if (e.target.id === "rNok") {
      const nombre = $("rNn").value.trim(); if (!nombre) return toast("Poné el nombre del documento.");
      const { error } = await sb.from("docs_requeridos").insert({ nombre, detalle: $("rNd").value.trim() || null, obligatorio: $("rNo").checked, orden: reqs.length + 1 });
      if (error) return toast(error.message); toast("Documento agregado."); await cargar(); vistaProveedores(); document.querySelector("#reqEd")?.closest("details")?.setAttribute("open", "");
      return;
    }
    const g = e.target.closest(".rG"); if (!g) return; const tr = g.closest("tr");
    const { error } = await sb.from("docs_requeridos").update({ nombre: tr.querySelector(".rN").value.trim(), detalle: tr.querySelector(".rD").value.trim() || null, obligatorio: tr.querySelector(".rO").checked, activo: tr.querySelector(".rA").checked }).eq("id", Number(tr.dataset.r));
    if (error) return toast(error.message); toast("Guardado."); await cargar();
  };
}
const CONST_NOM = "Constancia de inscripción ARCA", URL_CONST = "https://seti.afip.gob.ar/padron-puc-constancia-internet/ConsultaConstanciaAction.do";
const constManual = (p) => docsFalta ? null : docsDe(p.id).filter((d) => !d.doc_id && d.nombre === CONST_NOM && d.estado !== "rechazado").sort((a, b) => b.id - a.id)[0];
async function abrirConstancia(cuit) {
  const c = (cuit || "").replace(/\D/g, "");
  window.open(URL_CONST, "_blank", "noopener");
  if (c.length !== 11) return toast("Se abrió la página de ARCA. Poné el CUIT, resolvé el captcha y bajá el PDF.", 7000);
  try { await navigator.clipboard.writeText(c); toast("CUIT " + c + " copiado. En ARCA pegalo, resolvé el captcha y bajá el PDF. Después subilo acá.", 8000); }
  catch { toast("En ARCA poné el CUIT " + c + ", resolvé el captcha y bajá el PDF. Después subilo acá.", 8000); }
}
const linkConst = (p, txt) => { if (p.constancia_path && urls[p.constancia_path]) return `<a class="btn sm" href="${esc(urls[p.constancia_path])}" target="_blank" rel="noopener">📄 ${txt}</a>`; const m = constManual(p); return m && urls[m.path] ? `<a class="btn sm" href="${esc(urls[m.path])}" target="_blank" rel="noopener">📄 ${txt} (${esc(new Date(m.creado).toLocaleDateString("es-AR"))})</a>` : ""; };
async function subirDoc(prov, req, file, nombre) {
  if (!file) return false;
  if (file.size > 15e6) { toast("El archivo es muy grande (máximo 15 MB)."); return false; }
  const ext = (file.name.split(".").pop() || "pdf").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "pdf";
  const path = ses.user.id + "/doc-" + crypto.randomUUID() + "." + ext;
  const up = await sb.storage.from("tickets").upload(path, file, { contentType: file.type || "application/octet-stream" });
  if (up.error) { toast("No se pudo subir: " + up.error.message); return false; }
  const { error } = await sb.from("docs_proveedor").insert({ proveedor_id: prov.id, doc_id: req?.id || null, nombre: req ? null : nombre || file.name, path, archivo: file.name, estado: esAdmin() ? "aprobado" : "pendiente" });
  if (error) { sb.storage.from("tickets").remove([path]); toast("No se pudo guardar: " + error.message); return false; }
  return true;
}
// La constancia que sube el proveedor la revisan admin, gerente o compras (el resto de los documentos, el admin)
const CONST_PROV = "Constancia de inscripción del proveedor";
const esConstProv = (d) => d?.nombre === CONST_PROV && !d.doc_id;
const revisa = (d) => esAdmin() || (esConstProv(d) && ["gerente", "compras"].includes(yo?.rol));
function fichaProv(p) {
  if (!p) return;
  document.querySelector(".prevx")?.remove();
  const edita = esAdmin() || ["gerente", "compras"].includes(yo.rol), e = docsFalta ? null : estadoDocs(p);
  const empsInv = misEmpresas().filter((x) => puedeCompras(x.id));
  const ov = document.createElement("div"); ov.className = "prevx";
  const fDoc = (r, d) => `<div class="paso${d?.estado === "aprobado" ? " ok" : ""}" data-req="${r ? r.id : ""}" data-doc="${d ? d.id : ""}"><div class="pn">${d?.estado === "aprobado" ? "✓" : d ? "…" : r?.obligatorio ? "!" : "·"}</div><div style="flex:1">
     <b>${esc(r ? r.nombre : d.nombre || d.archivo || "Documento")}</b>${r && !r.obligatorio ? ' <span class="mut">(opcional)</span>' : ""}
     ${d ? `<div class="mut"><span class="badge ${DOCE[d.estado][1]}">${DOCE[d.estado][0]}</span> ${esc(d.archivo || "")} · ${esc(new Date(d.creado).toLocaleDateString("es-AR"))}${d.motivo ? " · " + esc(d.motivo) : ""}</div>` : `<div class="mut">${r?.obligatorio ? "Falta" : "No subido"}${r?.detalle ? " · " + esc(r.detalle) : ""}</div>`}
     <div class="acc" style="justify-content:flex-start">${d && urls[d.path] ? `<a class="btn sm" href="${esc(urls[d.path])}" target="_blank" rel="noopener">Ver</a>` : ""}
     ${d && revisa(d) && d.estado !== "aprobado" ? (esConstProv(d) ? `<label class="mut" style="font-size:13px">Vence <input type="date" data-vence value="${esc(d.vence || "")}" style="width:auto"></label>` : "") + '<button class="btn sm pri" data-ap type="button">Aprobar</button>' : ""}${d && revisa(d) && d.estado === "pendiente" ? '<button class="btn sm" data-re type="button">Rechazar</button>' : ""}
     ${edita && r ? '<button class="btn sm" data-sub type="button">Subir yo</button>' : ""}</div></div></div>`;
  ov.innerHTML = `<div class="prevbox" style="max-width:760px"><div class="prevtop"><div style="flex:1"><h2 style="margin:0">${esc(p.nombre)}</h2><div class="mut">${esc([p.cuit && "CUIT " + p.cuit, p.condicion_iva, p.domicilio].filter(Boolean).join(" · "))}</div></div><button class="btn sm" data-vfac type="button">🧾 Ver facturas</button><button class="btn" data-x type="button">Cerrar</button></div>
   <div style="overflow:auto">
   <div class="card" style="margin-bottom:10px">${chipArca(p)} ${linkConst(p, "Constancia de inscripción")}
     ${edita ? `<div class="acc" style="justify-content:flex-start;margin-top:6px"><button class="btn sm" data-cweb type="button">🌐 Abrir constancia en ARCA</button><button class="btn sm" data-csub type="button">📤 Subir constancia (PDF)</button></div><div class="mut" style="font-size:13px">Sin conexión con ARCA: abrí la página, resolvé el captcha, bajá el PDF y subilo. Queda guardado con la fecha.</div>` : ""}
     <div style="margin-top:8px"><b>Datos de pago:</b> ${p.cbu ? "CBU " + esc(p.cbu) : "sin CBU"}${p.alias ? " · Alias " + esc(p.alias) : ""} <span class="mut">(los carga y cambia solo el administrador)</span></div>
     ${esAdmin() ? `<div class="rech"><input id="pCbu" inputmode="numeric" placeholder="CBU (22 números)" value="${esc(p.cbu || "")}"><input id="pAli" placeholder="Alias" value="${esc(p.alias || "")}"><button class="btn sm" data-pago type="button">Guardar</button></div>` : ""}</div>
   ${edita ? `<div class="card" style="margin-bottom:10px"><b>Acceso del proveedor al Área Proveedores</b>
     <div class="mut">${p.invitado ? "Invitado el " + esc(new Date(p.invitado).toLocaleDateString("es-AR")) + " a " + esc(p.email) : p.email ? "Todavía no se le mandó la invitación." : "Sin mail cargado."}</div>
     <div class="grid2" style="margin-top:6px"><div><label for="iMail">Mail</label><input id="iMail" type="email" value="${esc(p.email || "")}"></div><div><label>Empresas a las que provee</label><div class="chks">${empsInv.map((x) => `<label><input type="checkbox" class="iEmp" value="${x.id}" checked> ${esc(x.nombre)}</label>`).join("")}</div></div></div>
     <button class="btn sm pri" data-inv type="button" style="margin-top:8px">✉️ ${p.invitado ? "Reenviar invitación" : "Mandar invitación"}</button></div>` : ""}
   <div class="tabs" style="margin:14px 0 6px"><button class="on" data-ft="docs" type="button">Documentación</button><button data-ft="cc" type="button">Cuenta corriente</button><button data-ft="hist" type="button">Historial</button></div>
   <div id="ftDocs">${e ? `${e.lista.map(({ r, d }) => fDoc(r, d)).join("")}${e.otros.map((d) => fDoc(null, d)).join("")}` : '<p class="mut">Falta correr documentos.sql en Supabase.</p>'}</div><div id="ftOtro" class="hide"></div>
   </div><p class="err" id="fErr2"></p></div>`;
  document.body.appendChild(ov);
  const re = async (msg) => { if (msg) toast(msg, 4000); await cargar(); if (tab === "proveedores") vistaProveedores(); fichaProv(provs.find((x) => x.id === p.id)); };
  ov.onclick = async (ev) => {
    if (ev.target === ov || ev.target.closest("[data-x]")) return ov.remove();
    const ft = ev.target.closest("[data-ft]");
    if (ft) {
      ov.querySelectorAll("[data-ft]").forEach((b) => b.classList.toggle("on", b === ft));
      ov.querySelector("#ftDocs").classList.toggle("hide", ft.dataset.ft !== "docs");
      const o = ov.querySelector("#ftOtro"); o.classList.toggle("hide", ft.dataset.ft === "docs");
      if (ft.dataset.ft === "cc") cuentaCorriente(p, o); else if (ft.dataset.ft === "hist") historialProv(p, o);
      return;
    }
    if (ev.target.closest("[data-vfac]")) { ov.remove(); F.prov = String(p.id); tab = "facturas"; return render(); }
    if (ev.target.closest("[data-cweb]")) return abrirConstancia(p.cuit);
    if (ev.target.closest("[data-csub]")) { const inp = document.createElement("input"); inp.type = "file"; inp.accept = "application/pdf,image/*"; inp.onchange = async () => { if (await subirDoc(p, null, inp.files[0], CONST_NOM)) re("📄 Constancia guardada con fecha de hoy."); }; return inp.click(); }
    if (ev.target.closest("[data-inv]")) {
      const email = ov.querySelector("#iMail").value.trim().toLowerCase(), emps = [...ov.querySelectorAll(".iEmp:checked")].map((x) => Number(x.value));
      ev.target.disabled = true; const r = await arcaFn({ modo: "invitar", proveedor_id: p.id, email, empresas: emps }); ev.target.disabled = false;
      if (!r.ok) return (ov.querySelector("#fErr2").textContent = r.error || r.motivo);
      return re("✉️ Invitación enviada a " + email + ".");
    }
    if (ev.target.closest("[data-pago]")) {
      const cbu = ov.querySelector("#pCbu").value.replace(/\D/g, ""); if (cbu && cbu.length !== 22) return (ov.querySelector("#fErr2").textContent = "El CBU tiene 22 números.");
      const { error } = await sb.from("proveedores").update({ cbu: cbu || null, alias: ov.querySelector("#pAli").value.trim() || null }).eq("id", p.id);
      return error ? (ov.querySelector("#fErr2").textContent = error.message) : re("Datos de pago guardados.");
    }
    const box = ev.target.closest("[data-req],[data-doc]"); if (!box) return;
    const req = reqs.find((x) => x.id === Number(box.dataset.req)), d = docs.find((x) => x.id === Number(box.dataset.doc));
    if (ev.target.closest("[data-sub]")) { const inp = document.createElement("input"); inp.type = "file"; inp.accept = "image/*,application/pdf"; inp.onchange = async () => { if (await subirDoc(p, req, inp.files[0])) re("Documento cargado."); }; return inp.click(); }
    if (ev.target.closest("[data-ap]")) {
      const cambio = { estado: "aprobado", motivo: null };
      if (esConstProv(d)) { const v = box.querySelector("[data-vence]")?.value; if (!v) return toast("Poné hasta cuándo vale la constancia (fijate la fecha en el PDF)."); cambio.vence = v; }
      const { error } = await sb.from("docs_proveedor").update(cambio).eq("id", d.id); if (error) return toast(error.message.replace(/^.*?: /, ""));
      if (/cbu/i.test(req?.nombre || "") && !p.cbu) toast("Aprobado. Acordate de cargar el CBU en la ficha (solo el admin).", 5000);
      return re("Aprobado.");
    }
    const rj = ev.target.closest("[data-re]");
    if (rj) {
      if (box.querySelector(".rech")) return;
      const x = document.createElement("div"); x.className = "rech"; x.innerHTML = '<input placeholder="Motivo (le llega al proveedor)"><button class="btn sm pri" type="button">Rechazar</button>'; rj.closest(".acc").after(x); x.querySelector("input").focus();
      x.querySelector("button").onclick = async () => { const motivo = x.querySelector("input").value.trim(); if (!motivo) return toast("Escribí el motivo."); const { error } = await sb.from("docs_proveedor").update({ estado: "rechazado", motivo }).eq("id", d.id); if (error) return toast(error.message); re("Rechazado. Le avisamos al proveedor."); };
    }
  };
}

/* ------------------------------ CUENTA CORRIENTE E HISTORIAL ------------------------------ */
async function movimientosProv(p) {
  const fs = facts.filter((f) => f.proveedor_id === p.id && f.estado !== "rechazada");
  let pagos = [];
  if (fs.length) { const { data } = await sb.from("pagos_prov").select("*").in("factura_id", fs.map((f) => f.id)); pagos = (data || []).filter((x) => fs.some((f) => f.id === x.factura_id)); }
  const os = ocs.filter((o) => o.proveedor_id === p.id && o.estado !== "anulada");
  const comp = (f) => [f.tipo, f.numero].filter(Boolean).join(" ") || "Factura";
  const mov = [];
  fs.forEach((f) => mov.push({ fecha: f.fecha, empresa_id: f.empresa_id, moneda: f.moneda, tipo: "Factura", detalle: comp(f) + (f.concepto ? " · " + f.concepto : ""), haber: Number(f.monto), debe: 0, entregado: 0 }));
  pagos.forEach((x) => { const f = fs.find((y) => y.id === x.factura_id), o = os.find((y) => y.factura_id === x.factura_id); mov.push({ fecha: x.fecha, empresa_id: f.empresa_id, moneda: f.moneda, tipo: "Pago", detalle: ["Pago de " + comp(f), o?.op_numero, x.medio, x.referencia].filter(Boolean).join(" · "), haber: 0, debe: Number(x.monto), entregado: 0 }); });
  os.filter((o) => o.remito_path).forEach((o) => mov.push({ fecha: o.remito_fecha || o.fecha, empresa_id: o.empresa_id, moneda: o.moneda, tipo: "Remito", detalle: "Entrega" + (o.remito_nro ? " remito " + o.remito_nro : "") + " · " + o.numero, haber: 0, debe: 0, entregado: Number(o.total) }));
  mov.sort((a, b) => (a.fecha || "").localeCompare(b.fecha || "") || ({ Remito: 0, Factura: 1, Pago: 2 }[a.tipo] - { Remito: 0, Factura: 1, Pago: 2 }[b.tipo]));
  return { mov, pagos, fs, os };
}
async function cuentaCorriente(p, el) {
  el.innerHTML = '<div class="leyendo"><span class="spin"></span>Armando la cuenta corriente…</div>';
  const { mov, os } = await movimientosProv(p);
  const F2 = el._f || (el._f = { desde: "", hasta: hoy(), emp: "" });
  const pinta = () => {
    const base = mov.filter((m) => !F2.emp || String(m.empresa_id) === F2.emp);
    const monedas = [...new Set(base.map((m) => m.moneda))].sort();
    const sinFac = os.filter((o) => o.remito_path && !o.factura_id && (!F2.emp || String(o.empresa_id) === F2.emp));
    el.innerHTML = `<div class="filt" style="grid-template-columns:repeat(3,minmax(0,1fr)) auto"><div><label for="ccD">Desde</label><input id="ccD" type="date" value="${esc(F2.desde)}"></div><div><label for="ccH">Hasta</label><input id="ccH" type="date" value="${esc(F2.hasta)}"></div>
      <div><label for="ccE">Empresa</label><select id="ccE"><option value="">Todas</option>${misEmpresas().map((e) => `<option value="${e.id}"${String(e.id) === F2.emp ? " selected" : ""}>${esc(e.nombre)}</option>`).join("")}</select></div><button class="btn sm" id="ccX" type="button">⬇️ Excel</button></div>
      ${sinFac.length ? `<div class="aviso">Mercadería entregada sin facturar: ${esc(sumaPorMon(sinFac.map((o) => ({ moneda: o.moneda, v: Number(o.total) })), (x) => x.v))} (${sinFac.map((o) => esc(o.numero)).join(", ")})</div>` : ""}
      ${monedas.length ? monedas.map((m) => {
        const todos = base.filter((x) => x.moneda === m), ant = todos.filter((x) => F2.desde && x.fecha < F2.desde), l = todos.filter((x) => (!F2.desde || x.fecha >= F2.desde) && (!F2.hasta || x.fecha <= F2.hasta));
        let sal = ant.reduce((t, x) => t + x.haber - x.debe, 0);
        const tH = l.reduce((t, x) => t + x.haber, 0), tD = l.reduce((t, x) => t + x.debe, 0), tE = l.reduce((t, x) => t + x.entregado, 0);
        return `<h3 style="margin:16px 0 6px">Cuenta en ${esc(m)}</h3><div class="scroll"><table class="cc"><thead><tr><th>Fecha</th><th>Empresa</th><th>Movimiento</th><th class="num">Entregado</th><th class="num">Facturado</th><th class="num">Pagado</th><th class="num">Saldo</th></tr></thead><tbody>
          ${F2.desde ? `<tr class="mut"><td>${esc(fechaLinda(F2.desde))}</td><td></td><td>Saldo anterior</td><td></td><td></td><td></td><td class="num">${esc(fmt(sal, m))}</td></tr>` : ""}
          ${l.map((x) => { sal += x.haber - x.debe; return `<tr><td>${esc(fechaLinda(x.fecha))}</td><td>${esc(nomEmp(x.empresa_id))}</td><td><b>${x.tipo}</b> ${esc(x.detalle)}</td><td class="num">${x.entregado ? esc(fmt(x.entregado, m)) : ""}</td><td class="num">${x.haber ? esc(fmt(x.haber, m)) : ""}</td><td class="num">${x.debe ? esc(fmt(x.debe, m)) : ""}</td><td class="num"><b>${esc(fmt(sal, m))}</b></td></tr>`; }).join("")}
          <tr class="tot"><td colspan="3">Totales del período</td><td class="num">${esc(fmt(tE, m))}</td><td class="num">${esc(fmt(tH, m))}</td><td class="num">${esc(fmt(tD, m))}</td><td class="num">${esc(fmt(sal, m))}</td></tr></tbody></table></div>`;
      }).join("") : '<p class="mut">Todavía no hay movimientos con este proveedor.</p>'}
      <p class="mut" style="font-size:13px">Saldo = lo facturado menos lo pagado (lo que se le debe al proveedor). "Entregado" es el valor de la mercadería recibida con remito, según la orden de compra.</p>`;
    el.querySelector("#ccD").onchange = (e) => { F2.desde = e.target.value; pinta(); };
    el.querySelector("#ccH").onchange = (e) => { F2.hasta = e.target.value; pinta(); };
    el.querySelector("#ccE").onchange = (e) => { F2.emp = e.target.value; pinta(); };
    el.querySelector("#ccX").onclick = () => excelCC(p, base, F2);
  };
  pinta();
}
async function excelCC(p, base, F2) {
  if (!window.ExcelJS) return toast("No se pudo cargar el generador de Excel.");
  const wb = new ExcelJS.Workbook(), fmtN = "#,##0.00";
  const res = wb.addWorksheet("Resumen", { properties: { tabColor: { argb: "FF1F5FD6" } } });
  res.columns = [26, 10, 16, 16, 16, 16].map((w) => ({ width: w }));
  res.addRow([`Cuenta corriente · ${p.nombre}${p.cuit ? " · CUIT " + p.cuit : ""}`]).font = { bold: true, size: 14 };
  res.addRow([`Período: ${F2.desde ? fechaLinda(F2.desde) : "desde el inicio"} al ${fechaLinda(F2.hasta || hoy())}`]); res.addRow([]);
  const h = res.addRow(["Empresa", "Moneda", "Entregado", "Facturado", "Pagado", "Saldo"]); h.eachCell((c, n) => { c.font = { bold: true }; c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF" + COLC[n - 1] } }; });
  const enP = (x) => (!F2.desde || x.fecha >= F2.desde) && (!F2.hasta || x.fecha <= F2.hasta);
  const g = {}; base.forEach((x) => { const k = x.empresa_id + "|" + x.moneda, t = (g[k] = g[k] || [0, 0, 0, 0]); if (!F2.hasta || x.fecha <= F2.hasta) t[3] += x.haber - x.debe; if (enP(x)) { t[0] += x.entregado; t[1] += x.haber; t[2] += x.debe; } });
  Object.entries(g).forEach(([k, v]) => { const [e, m] = k.split("|"); const r = res.addRow([nomEmp(e), m, ...v]); r.eachCell((c, n) => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF" + colorEmp(e)[1] } }; if (n >= 3) c.numFmt = fmtN; }); });
  [...new Set(base.map((x) => x.moneda))].forEach((m) => {
    const ws = wb.addWorksheet("Movimientos " + m); ws.columns = [12, 22, 10, 50, 16, 16, 16, 16].map((w) => ({ width: w }));
    const hh = ws.addRow(["Fecha", "Empresa", "Tipo", "Detalle", "Entregado", "Facturado", "Pagado", "Saldo"]); hh.eachCell((c, n) => { c.font = { bold: true }; c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF" + COLC[(n - 1) % COLC.length] } }; });
    const todos = base.filter((x) => x.moneda === m); let sal = todos.filter((x) => F2.desde && x.fecha < F2.desde).reduce((t, x) => t + x.haber - x.debe, 0);
    if (F2.desde) ws.addRow([F2.desde, "", "", "Saldo anterior", "", "", "", sal]).getCell(8).numFmt = fmtN;
    todos.filter(enP).forEach((x) => { sal += x.haber - x.debe; const r = ws.addRow([x.fecha, nomEmp(x.empresa_id), x.tipo, x.detalle, x.entregado || null, x.haber || null, x.debe || null, sal]); r.eachCell((c, n) => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF" + colorEmp(x.empresa_id)[1] } }; if (n >= 5) c.numFmt = fmtN; }); });
    ws.views = [{ state: "frozen", ySplit: 1 }];
  });
  const blob = new Blob([await wb.xlsx.writeBuffer()], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `cuenta-corriente-${(p.nombre || "proveedor").replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-${hoy()}.xlsx`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
async function historialProv(p, el) {
  el.innerHTML = '<div class="leyendo"><span class="spin"></span>Buscando el historial…</div>';
  const { pagos, fs, os } = await movimientosProv(p);
  const ar = await sb.from("arca_consultas").select("*").eq("proveedor_id", p.id);
  const ev = [], comp = (f) => [f.tipo, f.numero].filter(Boolean).join(" ") || "Factura";
  os.forEach((o) => {
    ev.push({ t: o.creado || o.fecha, i: "🛒", x: `Orden de compra ${o.numero} (${nomEmp(o.empresa_id)}, ${fmt(o.total, o.moneda)})${o.origen === "factura" ? " generada desde la factura" : ""}` });
    if (o.remito_path) ev.push({ t: o.remito_fecha || o.fecha, i: "🚚", x: `Remito firmado${o.remito_nro ? " N° " + o.remito_nro : ""} de ${o.numero}` });
    if (o.op_numero) ev.push({ t: o.op_fecha, i: "📄", x: `Orden de pago ${o.op_numero} por ${fmt(o.op_monto, o.moneda)}${o.op_auto ? " (automática)" : ""}${o.op_aprobada ? " · aprobada" : " · pendiente de aprobación"}` });
    if (o.estado === "anulada") ev.push({ t: o.fecha, i: "✖️", x: `${o.numero} anulada` });
  });
  facts.filter((f) => f.proveedor_id === p.id).forEach((f) => ev.push({ t: f.creado || f.fecha, i: "🧾", x: `${comp(f)} · ${nomEmp(f.empresa_id)} · ${fmt(f.monto, f.moneda)} · ${ESTF[f.estado] || f.estado}${f.motivo ? " (" + f.motivo + ")" : ""}` }));
  pagos.forEach((x) => { const f = fs.find((y) => y.id === x.factura_id); ev.push({ t: x.creado || x.fecha, i: "💸", x: `Pago de ${fmt(x.monto, f?.moneda)} · ${f ? comp(f) : ""}${x.medio ? " · " + x.medio : ""}${x.referencia ? " · " + x.referencia : ""}` }); });
  docsDe(p.id).forEach((d) => { const r = reqs.find((y) => y.id === d.doc_id); ev.push({ t: d.creado, i: "📎", x: `${r ? r.nombre : d.nombre || d.archivo} · ${DOCE[d.estado][0]}${d.motivo ? " (" + d.motivo + ")" : ""}` }); });
  (ar.data || []).forEach((a) => ev.push({ t: a.creado, i: "🔎", x: `ARCA: ${a.resultado === "ok" ? "sin observaciones" : a.resultado === "excepcion" ? a.motivo : "con problemas · " + (a.motivo || "")}` }));
  if (p.invitado) ev.push({ t: p.invitado, i: "✉️", x: "Invitación al Área Proveedores enviada a " + (p.email || "") });
  if (p.creado) ev.push({ t: p.creado, i: "➕", x: "Alta del proveedor" });
  ev.sort((a, b) => String(b.t || "").localeCompare(String(a.t || "")));
  el.innerHTML = ev.length ? `<div class="hist">${ev.map((e) => `<div class="hrow"><span>${e.i}</span><div>${esc(e.x)}</div><small class="mut">${esc(new Date(String(e.t).length <= 10 ? e.t + "T12:00:00" : e.t).toLocaleDateString("es-AR"))}</small></div>`).join("")}</div>` : '<p class="mut">Sin movimientos todavía.</p>';
}

/* ------------------------------ ARCA ------------------------------ */
// arcaFn está en common.js
const textoArca = (r) => r.estado === "ok" ? "✅ ARCA sin observaciones, constancia guardada." : r.estado === "problema" ? "⛔ Con problemas en ARCA: " + r.motivo : "⚠️ " + r.motivo;
const chipArca = (p) => p.arca_estado === "ok" ? `<span class="badge b-aprobado">✓ ARCA OK</span><div class="mut">${esc(new Date(p.arca_fecha).toLocaleDateString("es-AR"))}</div>`
  : p.arca_estado === "problema" ? `<span class="badge b-rechazado">Con problemas en ARCA</span><div class="venc">${esc(p.arca_motivo || "")}</div>${p.arca_forzado_motivo ? `<div class="mut">Excepción del admin: ${esc(p.arca_forzado_motivo)}</div>` : ""}`
  : '<span class="mut">Sin consultar</span>';
const bloqueado = (id) => { const p = provDe(id); return p.arca_estado === "problema" && !p.arca_forzado_motivo; };

async function vistaArca() {
  const T = $("tab");
  T.innerHTML = '<div class="leyendo"><span class="spin"></span>Viendo la conexión con ARCA…</div>';
  const st = await arcaFn({ modo: "estado" });
  if (st.estado === "error") { T.innerHTML = `<div class="card"><h2>Falta un paso</h2><p>${esc(st.motivo)}</p><p>Hay que correr <b>supabase/arca.sql</b> y crear la función <b>arca</b> en Supabase.</p></div>`; return; }
  const paso = (n, ok, t, c) => `<div class="paso${ok ? " ok" : ""}"><div class="pn">${ok ? "✓" : n}</div><div style="flex:1"><b>${t}</b>${c}</div></div>`;
  T.innerHTML = `<div class="card" style="max-width:820px"><h2 style="font-size:22px">Conexión de Gasti con ARCA</h2>
   <p class="mut">Sirve para traer la constancia de inscripción de cada proveedor con solo poner el CUIT. ${st.tiene_cert ? `<b>Estado: conectado</b> (${st.entorno === "homologacion" ? "ambiente de prueba" : "producción"}, CUIT ${esc(st.cuit)}, certificado vence el ${esc(new Date(st.cert_vence).toLocaleDateString("es-AR"))}).` : "<b>Estado: sin conectar.</b>"}</p>
   ${paso(1, st.tiene_csr, "Generar el pedido de certificado", `<div class="grid2" style="margin-top:6px"><div><label for="kCuit">CUIT con el que entrás a ARCA</label><input id="kCuit" value="${esc(st.cuit)}" placeholder="20-12345678-9"></div><div><label for="kOrg">Nombre (empresa o persona)</label><input id="kOrg" placeholder="Grupo Cibus"></div>
     <div><label for="kAli">Nombre del certificado</label><input id="kAli" value="${esc(st.alias || "gasti")}"></div><div><label for="kEnt">Ambiente</label><select id="kEnt"><option value="produccion"${st.entorno !== "homologacion" ? " selected" : ""}>Producción (datos reales)</option><option value="homologacion"${st.entorno === "homologacion" ? " selected" : ""}>Prueba (homologación)</option></select></div></div>
     <div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap"><button class="btn pri sm" id="kGen" type="button">${st.tiene_csr ? "Generar uno nuevo" : "Generar pedido"}</button>${st.csr ? '<button class="btn sm" id="kBaj" type="button">⬇️ Bajar gasti.csr</button>' : ""}</div>
     <p class="mut">La clave privada se crea y se guarda adentro de Supabase. No sale de ahí ni la tenés que copiar en ningún lado.</p>`)}
   ${paso(2, st.tiene_cert, "Subir el pedido a ARCA y bajar el certificado", `<div class="mut">En ARCA, entrá con tu clave fiscal a <b>Administración de Certificados Digitales</b>, agregá un alias "${esc(st.alias || "gasti")}", subí el archivo <b>gasti.csr</b> y descargá el certificado (.crt). Después, en <b>Administrador de Relaciones de Clave Fiscal</b>, agregá el servicio <b>Consulta de Padrón Constancia de Inscripción</b> (ws_sr_constancia_inscripcion) y elegí como representante ese certificado. Te guío paso a paso en el chat.</div>`)}
   ${paso(3, st.tiene_cert, "Subir acá el certificado de ARCA", `<div style="margin-top:6px"><input type="file" id="kCrt" accept=".crt,.pem,.cer,.txt" style="min-height:0"></div>`)}
   ${paso(4, false, "Probar con un CUIT", `<div class="rech"><input id="kPru" placeholder="CUIT a consultar"><button class="btn sm" id="kOk" type="button">Consultar</button></div><div id="kRes"></div>`)}
   <p class="err" id="kErr"></p></div>`;
  const err = (t) => ($("kErr").textContent = t);
  const bajar = (txt) => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([txt], { type: "application/pkcs10" })); a.download = "gasti.csr"; document.body.appendChild(a); a.click(); a.remove(); };
  if ($("kBaj")) $("kBaj").onclick = () => bajar(st.csr);
  $("kGen").onclick = async () => {
    if (st.tiene_cert && $("kGen").dataset.ok !== "1") { $("kGen").dataset.ok = "1"; $("kGen").textContent = "¿Seguro? El certificado actual deja de servir"; return; }
    $("kGen").disabled = true; $("kGen").textContent = "Generando…";
    const r = await arcaFn({ modo: "preparar", cuit: $("kCuit").value, organizacion: $("kOrg").value.trim() || "Gasti", alias: $("kAli").value.trim(), entorno: $("kEnt").value });
    if (!r.csr) { $("kGen").disabled = false; $("kGen").textContent = "Generar pedido"; return err(r.error || r.motivo || "No se pudo generar."); }
    bajar(r.csr); toast("Listo: se bajó gasti.csr. Ahora subilo en ARCA.", 5000); vistaArca();
  };
  $("kCrt").onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    const r = await arcaFn({ modo: "certificado", pem: await f.text() });
    if (!r.ok) return err(r.error || r.motivo || "No se pudo guardar el certificado.");
    toast("Certificado guardado. ¡Gasti ya está conectado con ARCA!", 5000); vistaArca();
  };
  $("kOk").onclick = async () => {
    $("kOk").disabled = true; const r = await arcaFn({ modo: "consultar", cuit: $("kPru").value }); $("kOk").disabled = false;
    $("kRes").innerHTML = `<div class="aviso${r.estado === "ok" ? " ok" : r.estado === "problema" ? " mal" : ""}" style="margin-top:8px">${esc(textoArca(r).replace(", constancia guardada", ""))}${r.datos ? `<div style="font-size:14px;margin-top:4px">${esc([r.datos.razon_social, r.datos.condicion_iva, r.datos.domicilio].filter(Boolean).join(" · "))}</div>` : ""}</div>`;
  };
}

/* ------------------------------ ÓRDENES DE COMPRA ------------------------------
   Circuito: orden de compra → remito → factura → orden de pago → pago. */
const FO = { empresa: "", estado: "abiertas" };
const pasoChips = (oc) => oc.estado === "anulada" ? '<span class="badge b-rechazado">Anulada</span>'
  : `<span class="pasos">${OC_PASOS.map((p, i) => `<i class="${OC_PASOS.indexOf(oc.estado) >= i ? "ok" : ""}" title="${esc(OC_EST[p])}"></i>`).join("")}</span> <small>${esc(OC_EST[oc.estado])}</small>`;
const provDe = (id) => provs.find((p) => p.id === Number(id)) || {};
const facDe = (oc) => oc.factura_id ? facts.find((f) => f.id === oc.factura_id) : null;

function vistaCompras() {
  const T = $("tab"), emite = misEmpresas().some((e) => puedeCompras(e.id));
  if (ocsFalta) { T.innerHTML = '<div class="card"><h2>Falta un paso</h2><p>Hay que correr <b>supabase/compras.sql</b> en Supabase para activar las órdenes de compra.</p></div>'; return; }
  const l = ocs.filter((o) => (!FO.empresa || String(o.empresa_id) === FO.empresa) && (FO.estado === "todas" || (FO.estado === "abiertas" ? !["pagada", "anulada"].includes(o.estado) : o.estado === FO.estado)));
  const cuenta = (e) => ocs.filter((o) => o.estado === e).length;
  T.innerHTML = `<div class="kpis"><div class="kpi main">Esperando remito<b>${cuenta("emitida")}</b></div><div class="kpi">Para facturar<b>${cuenta("remito")}</b></div><div class="kpi">Órdenes de pago por aprobar<b>${ocs.filter((o) => o.op_numero && !o.op_aprobada).length}</b></div></div>
   <div class="filt" style="grid-template-columns:repeat(2,minmax(0,1fr)) auto auto"><div><label for="oEmp">Empresa</label><select id="oEmp"><option value="">Todas</option>${misEmpresas().map((e) => `<option value="${e.id}"${String(e.id) === FO.empresa ? " selected" : ""}>${esc(e.nombre)}</option>`).join("")}</select></div>
   <div><label for="oEst">Estado</label><select id="oEst">${[["abiertas", "En curso"], ["todas", "Todas"], ...Object.entries(OC_EST)].map(([v, n]) => `<option value="${v}"${v === FO.estado ? " selected" : ""}>${esc(n)}</option>`).join("")}</select></div>
   ${emite ? '<button class="btn pri" id="oNueva" type="button">➕ Nueva orden de compra</button>' : "<span></span>"}<span></span></div>
   ${l.length ? `<div class="scroll" style="margin-top:14px"><table class="stack"><thead><tr><th>File</th><th>Fecha</th><th>Proveedor</th><th>Empresa</th><th class="num">Total</th><th>Estado</th><th></th></tr></thead><tbody>
   ${l.map((o) => `<tr data-o="${o.id}"><td><b>${esc(o.numero)}</b>${o.origen === "factura" ? '<div class="mut">🧾 desde factura</div>' : ""}${o.op_numero ? `<div class="${o.op_aprobada ? "mut" : "dup"}">${esc(o.op_numero)}${o.op_aprobada ? "" : " · por aprobar"}</div>` : ""}</td><td>${esc(fechaLinda(o.fecha))}</td><td>${esc(nomProv(o.proveedor_id))}</td><td>${esc(nomEmp(o.empresa_id))}</td><td class="num">${esc(fmt(o.total, o.moneda))}</td><td>${pasoChips(o)}</td><td><button class="btn sm" data-ab="${o.id}" type="button">Abrir</button></td></tr>`).join("")}
   </tbody></table></div>` : '<p class="mut" style="margin-top:14px">No hay órdenes de compra con estos filtros.</p>'}`;
  $("oEmp").onchange = (e) => { FO.empresa = e.target.value; vistaCompras(); };
  $("oEst").onchange = (e) => { FO.estado = e.target.value; vistaCompras(); };
  if (emite) $("oNueva").onclick = () => formOC();
  T.querySelector("tbody")?.addEventListener("click", (e) => { const b = e.target.closest("[data-ab]"); if (b) detalleOC(ocs.find((o) => o.id === Number(b.dataset.ab))); });
}

function formOC() {
  const emps = misEmpresas().filter((e) => puedeCompras(e.id));
  const T = $("tab");
  T.innerHTML = `<div class="card" style="max-width:860px"><h2 style="font-size:22px">Nueva orden de compra</h2>
   <div class="grid2"><div><label for="nEmp">Empresa que compra</label><select id="nEmp">${emps.map((e) => `<option value="${e.id}"${String(e.id) === FO.empresa ? " selected" : ""}>${esc(e.nombre)}</option>`).join("")}</select></div>
   <div><label for="nProv">Proveedor</label><select id="nProv"><option value="">Elegí…</option>${provs.map((p) => `<option value="${p.id}"${bloqueado(p.id) ? " disabled" : ""}>${esc(p.nombre)}${p.cuit ? " · " + esc(p.cuit) : ""}${bloqueado(p.id) ? " · ⛔ con problemas en ARCA" : ""}</option>`).join("")}</select></div>
   <div><label for="nEnt">Fecha de entrega</label><input id="nEnt" type="date"></div><div><label for="nMon">Moneda</label><select id="nMon"><option>ARS</option><option>USD</option></select></div></div>
   <label>Ítems</label><div class="scroll"><table class="items"><thead><tr><th>Descripción</th><th style="width:90px">Cantidad</th><th style="width:140px">Precio unitario</th><th class="num" style="width:130px">Subtotal</th><th style="width:40px"></th></tr></thead><tbody id="nIt"></tbody></table></div>
   <div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px"><button class="btn sm" id="nMas" type="button">+ Agregar ítem</button><b id="nTot" style="font-size:20px"></b></div>
   <label for="nCond">Condiciones</label><input id="nCond" value="Pago a 30 días de recibida la factura. Entregar con remito.">
   <div style="display:flex;gap:8px;margin-top:16px"><button class="btn pri" id="nOk" type="button" style="flex:1">Emitir orden de compra</button><button class="btn" id="nNo" type="button">Cancelar</button></div><p class="err" id="nErr"></p>
   ${provs.length ? "" : '<p class="mut">Primero agregá un proveedor en la pestaña Proveedores.</p>'}</div>`;
  const fila = () => { const tr = document.createElement("tr"); tr.innerHTML = '<td><input class="iD" placeholder="Producto o servicio"></td><td><input class="iC" inputmode="decimal" value="1"></td><td><input class="iP" inputmode="decimal" placeholder="0,00"></td><td class="num iS"></td><td><button class="btn sm iX" type="button" aria-label="Quitar">✕</button></td>'; $("nIt").appendChild(tr); };
  const leer = () => [...$("nIt").rows].map((r) => ({ d: r.querySelector(".iD").value.trim(), c: numero(r.querySelector(".iC").value), p: numero(r.querySelector(".iP").value), r }));
  const calc = () => { const m = $("nMon").value; let t = 0; leer().forEach((i) => { const s = i.c * i.p; t += s; i.r.querySelector(".iS").textContent = s ? fmt(s, m) : ""; }); $("nTot").textContent = "Total " + fmt(t, m); return t; };
  fila(); calc();
  $("nMas").onclick = () => { fila(); calc(); };
  $("nIt").oninput = calc; $("nMon").onchange = calc;
  $("nIt").onclick = (e) => { if (e.target.closest(".iX") && $("nIt").rows.length > 1) { e.target.closest("tr").remove(); calc(); } };
  $("nNo").onclick = () => vistaCompras();
  $("nOk").onclick = async () => {
    const items = leer().filter((i) => i.d || i.p).map(({ d, c, p }) => ({ d, c, p }));
    if (!$("nProv").value) return ($("nErr").textContent = "Elegí el proveedor.");
    if (!items.length || items.some((i) => !i.d || i.c <= 0 || i.p <= 0)) return ($("nErr").textContent = "Cada ítem necesita descripción, cantidad y precio.");
    const total = Math.round(items.reduce((s, i) => s + i.c * i.p, 0) * 100) / 100;
    $("nOk").disabled = true; $("nOk").textContent = "Emitiendo…";
    const { data, error } = await sb.from("ordenes_compra").insert({ empresa_id: Number($("nEmp").value), proveedor_id: Number($("nProv").value), entrega: $("nEnt").value || null, moneda: $("nMon").value, condiciones: $("nCond").value.trim() || null, items, total }).select().single();
    if (error) { $("nOk").disabled = false; $("nOk").textContent = "Emitir orden de compra"; return ($("nErr").textContent = "No se pudo emitir: " + error.message); }
    toast(`Orden ${data.numero} emitida. Le avisamos al proveedor.`, 4000);
    await cargar(); vistaCompras(); detalleOC(ocs.find((o) => o.id === data.id));
  };
}

function detalleOC(oc) {
  if (!oc) return;
  document.querySelector(".prevx")?.remove();
  const pp = puedePagar(oc.empresa_id), pa = puedeAprobarF(oc.empresa_id), pc = puedeCompras(oc.empresa_id), pr = provDe(oc.proveedor_id), fac = facDe(oc), anulada = oc.estado === "anulada";
  const libres = facts.filter((f) => f.proveedor_id === oc.proveedor_id && f.empresa_id === oc.empresa_id && !f.oc_id && f.estado !== "rechazada");
  const docArgs = { empresa: nomEmp(oc.empresa_id), proveedor: pr, factura: fac };
  const paso = (n, t, cuerpo, ok) => `<div class="paso${ok ? " ok" : ""}"><div class="pn">${ok ? "✓" : n}</div><div style="flex:1"><b>${t}</b>${cuerpo}</div></div>`;
  const ov = document.createElement("div"); ov.className = "prevx";
  ov.innerHTML = `<div class="prevbox" style="max-width:760px"><div class="prevtop"><div style="flex:1"><h2 style="margin:0">File ${esc(oc.numero)}</h2><div class="mut">${esc(nomProv(oc.proveedor_id))} · ${esc(nomEmp(oc.empresa_id))} · ${esc(fmt(oc.total, oc.moneda))}${oc.origen === "factura" ? " · 🧾 generada desde la factura" : ""}</div></div><button class="btn" data-x type="button">Cerrar</button></div>
   <div style="overflow:auto">
   ${anulada ? '<div class="aviso">Esta orden está anulada.</div>' : ""}
   ${paso(1, "Orden de compra emitida", `<div class="mut">${esc(fechaLinda(oc.fecha))}${oc.entrega ? " · entrega " + esc(fechaLinda(oc.entrega)) : ""}</div><div class="mut">${(oc.items || []).map((i) => esc(`${i.c} × ${i.d}`)).join(" · ")}</div><button class="btn sm" data-doc="OC" type="button">📄 Ver / imprimir OC</button>`, true)}
   ${paso(2, "Remito", oc.remito_path ? `<div class="mut">${esc(oc.remito_nro ? "N° " + oc.remito_nro + " · " : "")}${esc(fechaLinda(oc.remito_fecha))}</div><button class="btn sm" data-z="${esc(urls[oc.remito_path] || "")}" type="button">🖼 Ver remito</button>${oc.control ? `<div style="margin-top:6px;padding:6px 8px;border-radius:8px;background:${/:/.test(oc.control) ? "#fff4e0" : "#e3f5ea"};font-size:13px">${/:/.test(oc.control) ? "⚠️" : "✅"} ${esc(oc.control)}</div>` : ""}`
     : `<div class="mut">Lo sube el proveedor desde el Área Proveedores.</div>${pc && !anulada ? '<div class="rech"><input id="dRn" placeholder="N° de remito (opcional)"><button class="btn sm" data-rem type="button">Subir remito yo</button></div>' : ""}`, !!oc.remito_path)}
   ${paso(3, "Factura", fac ? `<div class="mut">${esc([fac.tipo, fac.numero].filter(Boolean).join(" ") || "Factura")} · ${esc(fmt(fac.monto, fac.moneda))} · ${esc(ESTF[fac.estado])}${Number(fac.pagado) ? " · pagado " + esc(fmt(fac.pagado, fac.moneda)) : ""}</div>${fac.foto_path && urls[fac.foto_path] ? `<button class="btn sm" data-z="${esc(urls[fac.foto_path])}" type="button">🖼 Ver factura</button>` : ""}`
     : `<div class="mut">La sube el proveedor indicando esta OC, o la vinculás acá.</div>${pc && !anulada && libres.length ? `<div class="rech"><select id="dFac">${libres.map((f) => `<option value="${f.id}">${esc([f.tipo, f.numero].filter(Boolean).join(" ") || "Factura")} · ${esc(fmt(f.monto, f.moneda))} · ${esc(fechaLinda(f.fecha))}</option>`).join("")}</select><button class="btn sm" data-vin type="button">Vincular</button></div>` : ""}`, !!fac)}
   ${paso(4, "Orden de pago", oc.op_numero && !oc.op_aprobada ? `<div class="aviso">⏳ ${esc(oc.op_numero)} por ${esc(fmt(oc.op_monto, fac?.moneda || oc.moneda))}: se generó sola con el remito firmado y está <b>pendiente de aprobación</b>.</div><div class="acc" style="justify-content:flex-start;margin-top:6px"><button class="btn sm" data-doc="OP" type="button">📄 Ver OP</button>${pa && !bloqueado(oc.proveedor_id) ? '<button class="btn pri sm" data-apop type="button">✅ Aprobar orden de pago</button>' : ""}</div>`
     : oc.op_numero ? `<div class="mut">${esc(oc.op_numero)} · ${esc(fechaLinda(oc.op_fecha))} · ${esc(oc.op_medio || "")} · ${esc(fmt(oc.op_monto, fac?.moneda || oc.moneda))}</div><button class="btn sm" data-doc="OP" type="button">📄 Ver / imprimir OP</button>`
     : !fac ? '<div class="mut">Se habilita cuando está la factura.</div>'
     : pc && !anulada ? `<div class="grid2" style="margin-top:6px"><div><label for="dMonto">Importe</label><input id="dMonto" inputmode="decimal" value="${esc(String(saldo(fac)).replace(".", ","))}"></div><div><label for="dMed">Medio</label><select id="dMed"><option>Transferencia</option><option>Cheque</option><option>E-cheq</option><option>Efectivo</option><option>Tarjeta</option></select></div></div>
        <label for="dNota">Nota (opcional)</label><input id="dNota" placeholder="Retenciones, cuenta, etc."><div style="margin-top:8px"><button class="btn pri sm" data-op type="button">Generar orden de pago</button></div>${!pa ? '<p class="mut">La orden de pago queda para que la apruebe el gerente o el administrador.</p>' : fac.estado === "pendiente" ? '<p class="mut">Al generarla, la factura queda aprobada.</p>' : ""}`
     : '<div class="mut">La emite Compras, el gerente o el administrador de la empresa.</div>', !!oc.op_numero)}
   ${paso(5, "Pago", oc.estado === "pagada" ? `<div class="mut">Pagada${fac ? " · " + esc(fmt(fac.pagado, fac.moneda)) : ""}</div>`
     : oc.op_numero && !oc.op_aprobada ? '<div class="mut">Primero hay que aprobar la orden de pago.</div>'
     : oc.op_numero && fac && pp ? `<div class="rech"><input id="dPago" inputmode="decimal" value="${esc(String(saldo(fac)).replace(".", ","))}"><input id="dRef" placeholder="Referencia / N° de transferencia">${selCuenta(fac.empresa_id, fac.moneda, "", "dCta")}<button class="btn pri sm" data-pag type="button">Registrar pago</button></div>${Number(fac.pagado) ? `<div class="mut">Ya pagado ${esc(fmt(fac.pagado, fac.moneda))}, saldo ${esc(fmt(saldo(fac), fac.moneda))}</div>` : ""}`
     : '<div class="mut">Después de la orden de pago.</div>', oc.estado === "pagada")}
   ${bloqueado(oc.proveedor_id) && !oc.op_numero ? `<div class="aviso mal" style="margin-top:12px">⛔ Este proveedor tiene problemas en ARCA (${esc(provDe(oc.proveedor_id).arca_motivo || "")}). No se le puede emitir la orden de pago hasta resolverlo o que el admin autorice una excepción.</div>` : ""}
   ${pc && ["emitida", "remito"].includes(oc.estado) ? '<div style="margin-top:14px;text-align:right"><button class="btn sm" data-anu type="button">Anular orden</button></div>' : ""}
   </div><p class="err" id="dErr"></p></div>`;
  document.body.appendChild(ov);
  const err = (t) => (ov.querySelector("#dErr").textContent = t);
  const listo = async (msg) => { if (msg) toast(msg, 3500); await cargar(); render(); detalleOC(ocs.find((o) => o.id === oc.id)); };
  ov.onclick = async (e) => {
    if (e.target === ov || e.target.closest("[data-x]")) return ov.remove();
    const z = e.target.closest("[data-z]"); if (z) return z.dataset.z ? zoom(z.dataset.z) : toast("No se pudo abrir la imagen.");
    const dc = e.target.closest("[data-doc]"); if (dc) return imprimirOC(oc, { ...docArgs, tipo: dc.dataset.doc });
    if (e.target.closest("[data-rem]")) {
      const inp = document.createElement("input"); inp.type = "file"; inp.accept = "image/*,application/pdf";
      inp.onchange = async () => {
        const f = inp.files[0]; if (!f) return;
        try {
          const jpg = await aJpeg(/pdf$/i.test(f.type) || /\.pdf$/i.test(f.name) ? await pdfPagina(f) : await cargarImg(f));
          const path = ses.user.id + "/remito-" + crypto.randomUUID() + ".jpg";
          const up = await sb.storage.from("tickets").upload(path, jpg, { contentType: "image/jpeg" }); if (up.error) throw up.error;
          const { error } = await sb.from("ordenes_compra").update({ remito_path: path, remito_nro: ov.querySelector("#dRn").value.trim() || null, remito_fecha: hoy() }).eq("id", oc.id); if (error) throw error;
          listo("Remito cargado.");
        } catch (x) { err("No se pudo subir el remito: " + (x.message || x)); }
      };
      return inp.click();
    }
    if (e.target.closest("[data-vin]")) {
      const { error } = await sb.from("facturas_prov").update({ oc_id: oc.id }).eq("id", ov.querySelector("#dFac").value);
      return error ? err("No se pudo vincular: " + error.message) : listo("Factura vinculada al file.");
    }
    const b = e.target.closest("[data-op]");
    if (b) {
      const monto = numero(ov.querySelector("#dMonto").value); if (monto <= 0) return err("Poné el importe.");
      if (monto > saldo(fac) + 0.01) return err("El importe supera el saldo de la factura (" + fmt(saldo(fac), fac.moneda) + ").");
      b.disabled = true;
      if (fac.estado === "pendiente") { const r = await sb.from("facturas_prov").update({ estado: "aprobada", aprobado_por: ses.user.id }).eq("id", fac.id); if (r.error) { b.disabled = false; return err("No se pudo aprobar la factura: " + r.error.message); } }
      const { error } = await sb.from("ordenes_compra").update({ op_fecha: hoy(), op_monto: monto, op_medio: ov.querySelector("#dMed").value, op_nota: ov.querySelector("#dNota").value.trim() || null }).eq("id", oc.id);
      if (error) { b.disabled = false; return err("No se pudo generar: " + error.message); }
      return listo("Orden de pago generada.");
    }
    if (e.target.closest("[data-apop]")) {
      const { error } = await sb.from("ordenes_compra").update({ op_aprobada: true }).eq("id", oc.id);
      return error ? err("No se pudo aprobar: " + error.message) : listo("Orden de pago aprobada. Ya podés registrar el pago.");
    }
    const pg = e.target.closest("[data-pag]");
    if (pg) {
      const monto = numero(ov.querySelector("#dPago").value); if (monto <= 0) return err("Poné el monto pagado.");
      pg.disabled = true;
      const { error } = await sb.from("pagos_prov").insert({ factura_id: fac.id, empresa_id: fac.empresa_id, monto, fecha: hoy(), medio: oc.op_medio, referencia: ov.querySelector("#dRef").value.trim() || oc.op_numero, ...(Number(ov.querySelector("#dCta")?.value) ? { cuenta_id: Number(ov.querySelector("#dCta").value) } : {}) });
      if (error) { pg.disabled = false; return err("No se pudo registrar: " + error.message); }
      return listo(monto >= saldo(fac) - 0.01 ? "¡Pagada! El file quedó cerrado." : "Pago parcial registrado.");
    }
    const an = e.target.closest("[data-anu]");
    if (an) {
      if (an.dataset.ok !== "1") { an.dataset.ok = "1"; an.textContent = "¿Seguro? Tocá de nuevo para anular"; return; }
      const { error } = await sb.from("ordenes_compra").update({ estado: "anulada" }).eq("id", oc.id);
      return error ? err("No se pudo anular: " + error.message) : listo("Orden anulada.");
    }
  };
}

/* ------------------------------ EXCEL ------------------------------ */
const COLC = ["FFD54F", "4FC3F7", "AED581", "FFB74D", "BA68C8", "4DB6AC", "F06292", "90A4AE", "A1887F", "7986CB", "81C784", "E57373", "FF8A65"];
const EMPC = { cibus: ["2E7D32", "E8F5E9"], domus: ["1565C0", "E3F2FD"], craso: ["E65100", "FFF3E0"], picta: ["6A1B9A", "F3E5F5"], viatana: ["00838F", "E0F7FA"] };
const colorEmp = (id) => { const n = nomEmp(id).toLowerCase(), k = Object.keys(EMPC).find((x) => n.includes(x)); return k ? EMPC[k] : ["455A64", "ECEFF1"]; };
/* Excel para la contadora: facturas y pagos del período, con vista previa antes de bajar o enviar */
const XL = { desde: "", hasta: "", emp: "" };
const esTotP = (f) => f.some((v) => typeof v === "string" && v.startsWith("TOTAL"));
function hojasCont(pagos) {
  const enP = (d) => d && d >= XL.desde && d <= XL.hasta, enE = (e) => !XL.emp || String(e) === XL.emp;
  const prov = (id) => provs.find((x) => x.id === Number(id)) || {}, comp = (f) => [f.tipo, f.numero].filter(Boolean).join(" ");
  const ocDe = (f) => ocs.find((o) => o.id === f.oc_id || o.factura_id === f.id);
  const fs = facts.filter((f) => enP(f.fecha) && enE(f.empresa_id) && misEmpresas().some((e) => e.id === f.empresa_id)).sort((x, y) => x.fecha.localeCompare(y.fecha));
  const ps = pagos.map((x) => ({ ...x, f: facts.find((f) => f.id === x.factura_id) })).filter((x) => x.f && enP(x.fecha) && enE(x.f.empresa_id) && misEmpresas().some((e) => e.id === x.f.empresa_id)).sort((x, y) => x.fecha.localeCompare(y.fecha));
  const cab = ["Fecha", "Empresa", "Movimiento", "Proveedor", "CUIT", "Comprobante", "Vence", "Detalle", "Orden de compra", "Orden de pago", "Moneda", "Facturado", "IVA", "Pagado", "Saldo de la factura", "Estado"];
  const anchos = [11, 20, 11, 26, 14, 18, 11, 28, 15, 15, 8, 14, 12, 14, 14, 11], plata = [11, 12, 13, 14];
  const filaF = (f) => { const o = ocDe(f); return { e: f.empresa_id, fecha: f.fecha, r: [f.fecha, nomEmp(f.empresa_id), "Factura", prov(f.proveedor_id).nombre || "", prov(f.proveedor_id).cuit || "", comp(f), f.vencimiento || "", f.concepto || "", o?.numero || "", o?.op_numero || "", f.moneda, Number(f.monto), Number(f.iva) || 0, "", f.estado === "rechazada" ? "" : saldo(f), ESTF[f.estado] || f.estado] }; };
  const filaP = (x) => { const f = x.f, o = ocDe(f); return { e: f.empresa_id, fecha: x.fecha, r: [x.fecha, nomEmp(f.empresa_id), "Pago", prov(f.proveedor_id).nombre || "", prov(f.proveedor_id).cuit || "", comp(f), "", [x.medio, x.referencia].filter(Boolean).join(" · "), o?.numero || "", o?.op_numero || "", f.moneda, "", "", Number(x.monto), "", ""] }; };
  const tot = (lf, lp) => { const t = {}; const z = (m) => (t[m] = t[m] || [0, 0, 0, 0]);
    lf.filter((f) => f.estado !== "rechazada").forEach((f) => { const v = z(f.moneda); v[0] += Number(f.monto); v[1] += Number(f.iva) || 0; v[3] += saldo(f); });
    lp.forEach((x) => (z(x.f.moneda)[2] += Number(x.monto)));
    return Object.entries(t).map(([m, v]) => ({ e: null, r: ["", "", "", "", "", "", "", "TOTAL " + m + " (sin rechazadas)", "", "", m, v[0], v[1], v[2], v[3], ""] })); };
  const hoja = (nombre, lf, lp, extra) => { const l = [...lf.map(filaF), ...lp.map(filaP)].sort((x, y) => x.fecha.localeCompare(y.fecha)); const t = tot(lf, lp); const rows = [cab, ...l.map((x) => x.r), ...t.map((x) => x.r)], em = [null, ...l.map((x) => x.e), ...t.map(() => extra?.empresa || null)]; return { nombre, filas: rows, anchos, cab: 0, plata, emp: (r) => em[r], vacia: !l.length, ...extra }; };
  const per = "del " + fechaLinda(XL.desde) + " al " + fechaLinda(XL.hasta);
  const res = [["Proveedores: facturas y pagos " + per + (XL.emp ? " · " + nomEmp(XL.emp) : "")], ["Generado el " + fechaLinda(hoy()) + ". Cada importe en su moneda original. \"Saldo hoy\" es lo que se le debe hoy al proveedor (todas sus facturas abiertas)."], [], ["Proveedor", "CUIT", "Empresa", "Moneda", "Facturado en el período", "Pagado en el período", "Saldo hoy"]];
  const resE = {}, g = {}, k = (pid, e, m) => pid + "|" + e + "|" + m, z = (x) => (g[x] = g[x] || [0, 0, 0]);
  fs.filter((f) => f.estado !== "rechazada").forEach((f) => (z(k(f.proveedor_id, f.empresa_id, f.moneda))[0] += Number(f.monto)));
  ps.forEach((x) => (z(k(x.f.proveedor_id, x.f.empresa_id, x.f.moneda))[1] += Number(x.monto)));
  Object.keys(g).forEach((x) => { const [pid, e, m] = x.split("|"); g[x][2] = facts.filter((f) => String(f.proveedor_id) === pid && String(f.empresa_id) === e && f.moneda === m && ["pendiente", "aprobada"].includes(f.estado)).reduce((t, f) => t + saldo(f), 0); });
  Object.entries(g).sort(([a], [b]) => (nomEmp(a.split("|")[1]) + nomProv(a.split("|")[0])).localeCompare(nomEmp(b.split("|")[1]) + nomProv(b.split("|")[0]))).forEach(([x, v]) => { const [pid, e, m] = x.split("|"); res.push([nomProv(pid), prov(pid).cuit || "", nomEmp(e), m, ...v]); resE[res.length - 1] = +e; });
  res.push([]); res.push(["Totales por empresa"]);
  const ge = {}; Object.entries(g).forEach(([x, v]) => { const [, e, m] = x.split("|"), q = (ge[e + "|" + m] = ge[e + "|" + m] || [0, 0, 0]); v.forEach((n, i) => (q[i] += n)); });
  Object.entries(ge).forEach(([x, v]) => { const [e, m] = x.split("|"); res.push([nomEmp(e), "", "", m, ...v]); resE[res.length - 1] = +e; });
  const hojas = [{ nombre: "Resumen", filas: res, anchos: [28, 15, 20, 8, 18, 18, 16], cab: 3, plata: [4, 5, 6], emp: (r) => resE[r] }];
  hojas.push(hoja("Facturas", fs, []), hoja("Pagos", [], ps));
  misEmpresas().filter((e) => !XL.emp || String(e.id) === XL.emp).forEach((e) => hojas.push(hoja(e.nombre.slice(0, 31), fs.filter((f) => f.empresa_id === e.id), ps.filter((x) => x.f.empresa_id === e.id), { empresa: e.id })));
  return hojas;
}
const archivoCont = () => `proveedores-${XL.desde}-al-${XL.hasta}${XL.emp ? "-" + nomEmp(XL.emp).toLowerCase().replace(/\s+/g, "-") : ""}.xlsx`;
async function libroCont(hojas) {
  const wb = new window.ExcelJS.Workbook();
  hojas.forEach((s) => {
    const ce = s.empresa ? colorEmp(s.empresa) : null;
    const ws = wb.addWorksheet(s.nombre, { properties: { tabColor: { argb: "FF" + (ce ? ce[0] : "004225") } } });
    ws.columns = s.anchos.map((w) => ({ width: w }));
    const filas = s.filas.length > 1 || s.nombre === "Resumen" ? s.filas : [...s.filas, ["Sin movimientos en el período"]];
    filas.forEach((f, r) => {
      const row = ws.addRow(f);
      if (r === s.cab) { row.eachCell((c, n) => { c.font = { bold: true, color: { argb: "FF111111" } }; c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF" + COLC[(n - 1) % COLC.length] } }; c.border = { bottom: { style: "thin" } }; }); row.height = 22; }
      else if (r > s.cab) {
        const t = esTotP(f), ec = s.emp(r) ? colorEmp(s.emp(r)) : null;
        row.eachCell({ includeEmpty: true }, (c, n) => {
          if (n > f.length) return;
          if (ec) c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF" + (t ? ec[0] : ec[1]) } };
          if (t) c.font = { bold: true, color: { argb: ec ? "FFFFFFFF" : "FF111111" } };
          if (s.plata.includes(n - 1) && typeof c.value === "number") c.numFmt = "#,##0.00";
        });
      } else if (r === 0) row.getCell(1).font = { bold: true, size: 14 };
    });
    ws.views = [{ state: "frozen", ySplit: s.cab + 1 }];
  });
  return new Blob([await wb.xlsx.writeBuffer()], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}
async function excel() {
  if (!window.ExcelJS) return toast("No se pudo cargar el generador de Excel. Revisá tu conexión.");
  if (!XL.desde) { XL.desde = hoy().slice(0, 8) + "01"; XL.hasta = hoy(); }
  XL.emp = F.empresa;
  const { data: pagos, error } = await sb.from("pagos_prov").select("*").order("fecha").limit(10000);
  if (error) return toast("No se pudieron leer los pagos: " + error.message);
  let hojas, i = 0, blobP;
  const rearmar = () => { hojas = hojasCont(pagos || []); i = Math.min(i, hojas.length - 1); blobP = libroCont(hojas); };
  const ov = document.createElement("div"); ov.className = "prevx";
  const pinta = () => {
    const s = hojas[i];
    const celda = (v, c, r) => typeof v === "number" && s.plata.includes(c) && r > s.cab ? `<td class="num">${esc(Number(v).toLocaleString("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }))}</td>` : `<td${typeof v === "number" ? ' class="num"' : ""}>${esc(v ?? "")}</td>`;
    const fondo = (r, t) => { const ec = r > s.cab && s.emp(r) ? colorEmp(s.emp(r)) : null; return ec ? ` style="background:#${t ? ec[0] : ec[1]}${t ? ";color:#fff" : ""}"` : ""; };
    const cuerpo = s.filas.map((f, r) => { const t = esTotP(f); return r === s.cab ? `<tr>${f.map((v, c) => `<th style="background:#${COLC[c % COLC.length]}">${esc(v)}</th>`).join("")}</tr>` : f.length === 1 ? `<tr><td colspan="${s.anchos.length}" style="white-space:normal${r === 0 ? ";font-weight:700;font-size:16px" : ""}">${esc(f[0])}</td></tr>` : `<tr${t ? ' class="tot"' : ""}${fondo(r, t)}>${f.map((v, c) => celda(v, c, r)).join("")}</tr>`; }).join("");
    ov.innerHTML = `<div class="prevbox"><div class="prevtop"><h2 style="font-size:24px;flex:1">Vista previa · ${esc(archivoCont())}</h2><button class="btn sm" data-x="cerrar" type="button">Cerrar</button></div>
     <div class="filt" style="grid-template-columns:repeat(3,minmax(0,1fr))"><div><label for="xD">Desde</label><input id="xD" type="date" value="${esc(XL.desde)}"></div><div><label for="xH">Hasta</label><input id="xH" type="date" value="${esc(XL.hasta)}"></div>
      <div><label for="xE">Empresa</label><select id="xE"><option value="">Todas</option>${misEmpresas().map((e) => `<option value="${e.id}"${String(e.id) === XL.emp ? " selected" : ""}>${esc(e.nombre)}</option>`).join("")}</select></div></div>
     <div class="prevtabs">${hojas.map((h, k) => { const ec = h.empresa ? colorEmp(h.empresa) : null; return `<button type="button" data-h="${k}" class="${k === i ? "on" : ""}" style="${ec ? (k === i ? `background:#${ec[0]};border-color:#${ec[0]};color:#fff` : `border-top:4px solid #${ec[0]}`) : ""}">${esc(h.nombre)}${h.vacia ? " (vacía)" : ""}</button>`; }).join("")}</div>
     <div class="scroll prevtab">${s.vacia ? '<p class="mut" style="padding:12px">Sin movimientos con los filtros elegidos.</p>' : `<table>${cuerpo}</table>`}</div>
     <div class="prevbot"><button class="btn pri" data-x="bajar" type="button">Descargar Excel</button>${navigator.canShare ? '<button class="btn dark" data-x="compartir" type="button">Enviar (WhatsApp, mail…)</button>' : ""}<span class="mut">El archivo trae ${hojas.length} pestañas: ${esc(hojas.map((h) => h.nombre).join(", "))}.</span></div></div>`;
  };
  ov.onchange = (e) => { const id = e.target.id; if (!["xD", "xH", "xE"].includes(id)) return; if (id === "xD") XL.desde = e.target.value || XL.desde; if (id === "xH") XL.hasta = e.target.value || XL.hasta; if (id === "xE") XL.emp = e.target.value; if (XL.desde > XL.hasta) [XL.desde, XL.hasta] = [XL.hasta, XL.desde]; rearmar(); pinta(); };
  ov.onclick = async (e) => {
    if (e.target === ov) return ov.remove();
    const h = e.target.closest("[data-h]"); if (h) { i = +h.dataset.h; return pinta(); }
    const x = e.target.closest("[data-x]")?.dataset.x; if (!x) return;
    if (x === "cerrar") return ov.remove();
    if (x === "bajar") { const b = await blobP; const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = archivoCont(); document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); return; }
    if (x === "compartir") {
      const file = new File([await blobP], archivoCont(), { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      if (!navigator.canShare({ files: [file] })) return toast("Este navegador no permite enviar archivos. Descargalo y adjuntalo.");
      try { await navigator.share({ files: [file], title: archivoCont(), text: "Proveedores: facturas y pagos del " + fechaLinda(XL.desde) + " al " + fechaLinda(XL.hasta) }); } catch (err) { if (err && err.name !== "AbortError") toast("No se pudo enviar. Descargalo y adjuntalo."); }
    }
  };
  rearmar(); pinta(); document.body.appendChild(ov);
}
document.addEventListener("keydown", (e) => { if (e.key === "Escape") document.querySelector(".prevx")?.remove(); });

$("salir").onclick = async () => { await sb.auth.signOut(); location.reload(); };
alCambiarSesion(() => { if (!ses) iniciar(); });
iniciar().catch(() => {});
}
