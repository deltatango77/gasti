/* Gasti · Empresa: todo lo de una empresa en una sola pantalla (o de todas juntas), con acceso directo a cada solapa ya filtrada */
{
$("gs").innerHTML = GASTI_SVG; setTimeout(() => gastiSaludoDelDia().catch(() => {}), 1500);
const main = $("main");
let ses = null, yo = null, empresas = [], emp = "", mes = new URLSearchParams(location.search).get("mes") || mesActual(), D = {};
const misEmpresas = () => empresasVisibles(yo, empresas);
const nomEmp = (id) => empresas.find((e) => e.id === Number(id))?.nombre || "";
const pesos = (n) => fmt(n, "ARS");
const ids = () => (emp ? [Number(emp)] : misEmpresas().map((e) => e.id));
const finMes = (m) => { const [a, b] = m.split("-").map(Number); return b === 12 ? `${a + 1}-01-01` : `${a}-${String(b + 1).padStart(2, "0")}-01`; };
const ars = (monto, moneda, cot) => (moneda || "ARS") === "ARS" ? Number(monto) || 0 : cot ? Number(monto) * Number(cot) : null;
const esNC = (t) => /^nota de crédito/i.test(t || "");
const ve = (m) => { const r = yo.rol, todos = ["admin", "gerente", "contadora"].includes(r); return todos || { gastos: true, prov: ["compras", "tesoreria"].includes(r), ventas: ["ventas", "tesoreria"].includes(r), tes: r === "tesoreria", stock: r === "compras", cont: false }[m]; };
const esSueldo = (g) => g.categoria === "Sueldos y honorarios";

async function iniciar() {
  if (!sb) { main.innerHTML = '<div class="card"><p>Falta configurar config.js.</p></div>'; return; }
  const { data } = await sb.auth.getSession(); ses = data.session;
  if (!ses) return montarLogin(main, (s) => { ses = s; iniciar(); });
  $("salir").classList.remove("hide");
  if (necesitaClave(ses)) return crearClave(main, async () => { const r = await sb.auth.getSession(); ses = r.data.session; iniciar(); });
  const { data: p } = await sb.from("perfiles").select("*").eq("id", ses.user.id).maybeSingle(); yo = p;
  if (!yo || !ROLES_ERP.includes(yo.rol)) { main.innerHTML = '<div class="card"><h2>Sin permiso</h2><p>Esta pantalla la ven el administrador, los gerentes, la contadora y los niveles Compras, Tesorería y Ventas.</p></div>'; return; }
  const e = await sb.from("empresas").select("*").order("id"); empresas = e.data || [];
  const q = new URLSearchParams(location.search).get("emp");
  if (q && misEmpresas().some((x) => String(x.id) === q)) localStorage.setItem("gasti-empresa", q);
  emp = misEmpresas().length === 1 ? String(misEmpresas()[0].id) : empresaGuardada(misEmpresas());
  if (misEmpresas().length > 1) barraEmpresa(misEmpresas(), (v) => { emp = v; cargar(); });
  await cargar();
}

/* Trae todo lo de la(s) empresa(s): cada tabla por separado, si alguna no existe esa parte queda vacía */
async function cargar() {
  main.innerHTML = '<p class="mut">Juntando todo…</p>';
  const E = ids(), d0 = mes + "-01", d1 = finMes(mes);
  const t = (q) => q.then((r) => (r.error ? null : r.data || [])).catch(() => null);
  const enE = (tabla, campos = "*") => sb.from(tabla).select(campos).in("empresa_id", E);
  const [fv, cob, fp, pag, gas, ctas, mt, prods, ms, ocs, iva, rem, asi] = await Promise.all([
    t(enE("facturas_venta", "id,empresa_id,cliente_id,tipo,punto_venta,numero,fecha,vencimiento,moneda,cotizacion,iva,total,cobrado,estado,cae").neq("estado", "anulada").limit(20000)),
    t(enE("cobranzas", "id,empresa_id,factura_id,fecha,monto").gte("fecha", d0).lt("fecha", d1)),
    t(enE("facturas_prov", "id,empresa_id,proveedor_id,tipo,numero,fecha,vencimiento,moneda,monto,iva,pagado,estado,concepto").neq("estado", "rechazada").limit(20000)),
    t(enE("pagos_prov", "id,empresa_id,factura_id,fecha,monto").gte("fecha", d0).lt("fecha", d1)),
    t(enE("gastos", "id,empresa_id,usuario_id,fecha,comercio,categoria,monto,moneda,monto_ars,iva,tipo_comprobante,estado").gte("fecha", d0).lt("fecha", d1).neq("estado", "rechazado")),
    t(enE("cuentas_tes").eq("activa", true)),
    t(enE("mov_tes", "id,cuenta_id,empresa_id,fecha,tipo,monto,descripcion,origen").limit(100000)),
    t(enE("productos", "id,empresa_id,nombre,unidad,costo,moneda,stock_min,activo")),
    t(enE("mov_stock", "id,producto_id,empresa_id,fecha,tipo,cantidad").limit(100000)),
    t(enE("ordenes_compra", "id,empresa_id,numero,estado,op_numero,op_auto,op_aprobada,fecha").neq("estado", "anulada").limit(5000)),
    t(enE("iva_mensual").eq("mes", mes)),
    t(enE("remitos_venta", "id,empresa_id,numero,fecha,estado").gte("fecha", d0).lt("fecha", d1)),
    t(enE("asientos", "id,empresa_id,fecha").gte("fecha", d0).lt("fecha", d1)),
  ]);
  const its = fp && fp.length ? await t(sb.from("factura_items").select("factura_prov_id,producto_id").in("factura_prov_id", fp.filter((f) => f.fecha >= d0 && f.fecha < d1).map((f) => f.id).slice(0, 1000))) : [];
  const [cl, pv] = await Promise.all([t(sb.from("clientes").select("id,nombre")), t(sb.from("proveedores").select("id,nombre"))]);
  D = { fv, cob, fp, pag, gas, ctas, mt, prods, ms, ocs, iva, rem, asi, its, cl: cl || [], pv: pv || [], d0, d1 };
  render();
}

function render() {
  const { fv, cob, fp, pag, gas, ctas, mt, prods, ms, ocs, iva, rem, asi, its, cl, pv, d0, d1 } = D;
  const delMes = (l) => (l || []).filter((x) => x.fecha >= d0 && x.fecha < d1);
  const hoyS = hoy();
  // Ventas, compras, gastos y sueldos del mes (en pesos)
  let ventas = 0, ncs = 0, ivaV = 0, otraV = 0;
  for (const f of delMes(fv)) { const v = ars(f.total, f.moneda, f.cotizacion); if (v == null) { otraV++; continue; } const s = esNC(f.tipo) ? -1 : 1; ventas += s * v; if (s < 0) ncs += v; ivaV += s * (ars(f.iva, f.moneda, f.cotizacion) || 0); }
  let compras = 0, conStock = 0, ivaC = 0, otraC = 0; const conProd = new Set((its || []).filter((i) => i.producto_id).map((i) => i.factura_prov_id));
  for (const f of delMes(fp)) { const v = ars(f.monto, f.moneda); if (v == null) { otraC++; continue; } const s = esNC(f.tipo) ? -1 : 1; compras += s * v; if (conProd.has(f.id)) conStock += s * v; if (/ A$|^Factura A|Nota de .* A$/i.test(f.tipo || "")) ivaC += s * (Number(f.iva) || 0); }
  const gArs = (g) => Number(g.monto_ars ?? (g.moneda === "ARS" ? g.monto : 0)) || 0;
  const sueldos = (gas || []).filter(esSueldo).reduce((t, g) => t + gArs(g), 0), gastos = (gas || []).filter((g) => !esSueldo(g)).reduce((t, g) => t + gArs(g), 0);
  ivaC += (gas || []).filter((g) => /A$/i.test(g.tipo_comprobante || "") || Number(g.iva) > 0).reduce((t, g) => t + (Number(g.iva) || 0), 0);
  const resultado = ventas - compras - gastos - sueldos;
  // Plata: a cobrar, a pagar, bancos y caja
  const aCob = (fv || []).filter((f) => !esNC(f.tipo) && f.estado === "emitida").map((f) => ({ ...f, saldo: Number(f.total) - Number(f.cobrado) })).filter((f) => f.saldo > 0.5);
  const aPag = (fp || []).filter((f) => f.estado !== "pagada").map((f) => ({ ...f, saldo: Number(f.monto) - Number(f.pagado) })).filter((f) => f.saldo > 0.5);
  const sumMon = (l) => { const m = {}; l.forEach((f) => (m[f.moneda || "ARS"] = (m[f.moneda || "ARS"] || 0) + f.saldo)); return Object.entries(m).map(([k, v]) => fmt(v, k)).join(" + ") || pesos(0); };
  const venc = (l) => l.filter((f) => f.vencimiento && f.vencimiento < hoyS);
  const saldos = (ctas || []).map((c) => ({ ...c, saldo: Number(c.saldo_inicial) + (mt || []).filter((m) => m.cuenta_id === c.id).reduce((t, m) => t + (m.tipo === "ingreso" ? 1 : -1) * Number(m.monto), 0) }));
  const entMes = delMes(mt).filter((m) => m.tipo === "ingreso").reduce((t, m) => t + Number(m.monto), 0), salMes = delMes(mt).filter((m) => m.tipo === "egreso").reduce((t, m) => t + Number(m.monto), 0);
  // Stock
  const stockDe = (id) => (ms || []).filter((m) => m.producto_id === id).reduce((t, m) => t + (m.tipo === "salida" ? -1 : 1) * Number(m.cantidad), 0);
  const activos = (prods || []).filter((p) => p.activo);
  const valorStock = activos.reduce((t, p) => t + (p.moneda === "ARS" ? Math.max(0, stockDe(p.id)) * Number(p.costo) : 0), 0);
  const bajos = activos.filter((p) => Number(p.stock_min) > 0 && stockDe(p.id) <= Number(p.stock_min));
  const entradas = delMes(ms).filter((m) => m.tipo === "entrada").length, salidas = delMes(ms).filter((m) => m.tipo === "salida").length;
  // IVA
  const ivaManual = (iva || []).reduce((t, r) => t + Number(r.debito || 0), 0), ivaRet = (iva || []).reduce((t, r) => t + Number(r.retenciones || 0), 0);
  const debito = ivaV + ivaManual, ivaSaldo = debito - ivaC - ivaRet;
  // Pendientes
  const gPend = (gas || []).filter((g) => g.estado === "pendiente" || g.estado === "observado").length;
  const opPend = (ocs || []).filter((o) => o.op_numero && o.op_auto && !o.op_aprobada && o.estado !== "pagada").length;
  const ocAb = (ocs || []).filter((o) => ["emitida", "remito"].includes(o.estado)).length;
  const sinAsiento = (asi || []).length === 0 && (delMes(fv).length + delMes(fp).length + (gas || []).length) > 0;

  const nombre = emp ? nomEmp(emp) : "Todas las empresas";
  document.title = "Gasti · " + nombre; $("tit").textContent = "Gasti · " + nombre;
  const col = emp ? tonoEmp(empresas.find((e) => String(e.id) === emp)) : "#111";
  const k = (titulo, val, sub, href, color) => `<a class="kpi" href="${href}"${color ? ` style="border-top:4px solid ${color}"` : ""}>${titulo}<b>${val == null ? "—" : esc(typeof val === "number" ? pesos(val) : val)}</b>${sub ? `<div class="s">${sub}</div>` : ""}</a>`;
  const L = (pag, tab, txt, info, alerta) => `<a href="${pag}${tab ? "?tab=" + tab : ""}">${txt}${info != null && info !== "" ? `<span class="${alerta ? "al" : ""}">${esc(info)}</span>` : ""}</a>`;
  const nada = (l) => l == null;
  const mesTxt = new Date(mes + "-15").toLocaleDateString("es-AR", { month: "long", year: "numeric" });

  // Línea de tiempo integrada del mes
  const cli = (id) => cl.find((c) => c.id === id)?.nombre || "", prv = (id) => pv.find((p) => p.id === id)?.nombre || "";
  const fvId = (id) => (fv || []).find((f) => f.id === id), fpId = (id) => (fp || []).find((f) => f.id === id);
  const ev = [
    ...delMes(fv).map((f) => ({ f: f.fecha, t: esNC(f.tipo) ? "Nota de crédito" : "Venta", c: "#1e8e3e", d: `${f.tipo} ${f.punto_venta ? String(f.punto_venta).padStart(4, "0") + "-" : ""}${f.numero || ""} · ${cli(f.cliente_id)}`, m: fmt((esNC(f.tipo) ? -1 : 1) * f.total, f.moneda), e: f.empresa_id, h: "ventas.html" })),
    ...(cob || []).map((c) => ({ f: c.fecha, t: "Cobranza", c: "#0b8043", d: cli(fvId(c.factura_id)?.cliente_id), m: pesos(c.monto), e: c.empresa_id, h: "ventas.html?tab=cobranzas" })),
    ...delMes(fp).map((f) => ({ f: f.fecha, t: conProd.has(f.id) ? "Compra 📦" : "Compra", c: "#e8710a", d: `${f.tipo || "Factura"} ${f.numero || ""} · ${prv(f.proveedor_id)}`, m: fmt(-f.monto, f.moneda), e: f.empresa_id, h: "proveedores.html" })),
    ...(pag || []).map((p) => ({ f: p.fecha, t: "Pago", c: "#b3261e", d: prv(fpId(p.factura_id)?.proveedor_id), m: pesos(-p.monto), e: p.empresa_id, h: "proveedores.html" })),
    ...(gas || []).map((g) => ({ f: g.fecha, t: esSueldo(g) ? "Sueldo" : "Gasto", c: esSueldo(g) ? "#7b3fbf" : "#1f5fd6", d: `${g.comercio || g.categoria || ""}${g.estado !== "aprobado" ? " (" + (ESTADOS[g.estado] || g.estado) + ")" : ""}`, m: fmt(-g.monto, g.moneda), e: g.empresa_id, h: "admin.html" })),
    ...(rem || []).filter((r) => r.estado !== "anulado").map((r) => ({ f: r.fecha, t: "Remito entrega", c: "#5f6368", d: "R-" + String(r.numero || "").padStart(8, "0"), m: "", e: r.empresa_id, h: "ventas.html?tab=remitos" })),
  ].sort((a, b) => (a.f < b.f ? 1 : -1));

  main.innerHTML = `<div class="top"><h2 style="color:${col}">🏢 ${esc(nombre)}</h2><div><label for="qMes">Mes</label><input type="month" id="qMes" value="${esc(mes)}"></div></div>

  <div class="card sec"><h3>📊 Resultado de ${esc(mesTxt)} <span class="mut" style="font-size:13px;font-weight:400">(en pesos)</span></h3><div class="kpis">
   ${k("💰 Ventas", nada(fv) ? null : ventas, nada(fv) ? "sin datos" : (ncs ? `facturas ${esc(pesos(ventas + ncs))} − NC ${esc(pesos(ncs))}` : "facturas emitidas") + (otraV ? ` · +${otraV} en otra moneda` : ""), "ventas.html", "#1e8e3e")}
   ${k("🏭 Compras", nada(fp) ? null : compras, nada(fp) ? "sin datos" : `📦 con stock ${esc(pesos(conStock))} · sin stock ${esc(pesos(compras - conStock))}` + (otraC ? ` · +${otraC} en otra moneda` : ""), "proveedores.html", "#e8710a")}
   ${k("🧾 Gastos", nada(gas) ? null : gastos, "tickets de empleados", "admin.html", "#1f5fd6")}
   ${k("👥 Sueldos y honorarios", nada(gas) ? null : sueldos, "categoría Sueldos", "admin.html", "#7b3fbf")}
   <div class="kpi main">Resultado<b>${esc(pesos(resultado))}</b><div class="s">ventas − compras − gastos − sueldos</div></div></div></div>

  <div class="card sec"><h3>💵 La plata hoy</h3><div class="kpis">
   ${k("📥 A cobrar", nada(fv) ? null : sumMon(aCob), nada(fv) ? "" : `${aCob.length} factura${aCob.length === 1 ? "" : "s"}${venc(aCob).length ? ` · <span style="color:#c0260a;font-weight:700">${venc(aCob).length} vencida${venc(aCob).length === 1 ? "" : "s"}</span>` : ""}`, "ventas.html", "#1e8e3e")}
   ${k("📤 A pagar", nada(fp) ? null : sumMon(aPag), nada(fp) ? "" : `${aPag.length} factura${aPag.length === 1 ? "" : "s"}${venc(aPag).length ? ` · <span style="color:#c0260a;font-weight:700">${venc(aPag).length} vencida${venc(aPag).length === 1 ? "" : "s"}</span>` : ""}`, "proveedores.html", "#e8710a")}
   ${k("🏦 Bancos y caja", nada(ctas) ? null : (() => { const m = {}; saldos.forEach((c) => (m[c.moneda] = (m[c.moneda] || 0) + c.saldo)); return Object.entries(m).map(([a, b]) => fmt(b, a)).join(" + ") || pesos(0); })(), nada(ctas) ? "sin datos" : saldos.length ? saldos.slice(0, 4).map((c) => `${esc(c.nombre)}: ${esc(fmt(c.saldo, c.moneda))}`).join("<br>") + `<br>en el mes: +${esc(pesos(entMes))} / −${esc(pesos(salMes))}` : "no hay cuentas cargadas", "tesoreria.html", "#0f9d9a")}
   ${k("🧾 IVA del mes", nada(fv) && nada(fp) ? null : ivaSaldo, `débito ${esc(pesos(debito))} − crédito ${esc(pesos(ivaC))}${ivaRet ? ` − retenciones ${esc(pesos(ivaRet))}` : ""}<br>${ivaSaldo >= 0 ? "a pagar (estimado)" : "saldo a favor (estimado)"}`, "proveedores.html?tab=iva", "#5f6368")}
   ${k("📦 Stock", nada(prods) ? null : valorStock, nada(prods) ? "sin datos" : `${activos.length} productos${bajos.length ? ` · <span style="color:#c0260a;font-weight:700">${bajos.length} bajo mínimo</span>` : ""}<br>en el mes: ${entradas} entradas, ${salidas} salidas`, "stock.html", "#795548")}
  </div></div>

  ${gPend || opPend || ocAb || bajos.length || venc(aPag).length || sinAsiento ? `<div class="card sec pend"><h3>⚠️ Para resolver</h3><ul style="margin:0;padding-left:20px">
   ${gPend ? `<li><a href="admin.html">${gPend} gasto${gPend === 1 ? "" : "s"} para aprobar</a></li>` : ""}
   ${opPend ? `<li><a href="proveedores.html?tab=compras">${opPend} orden${opPend === 1 ? "" : "es"} de pago automática${opPend === 1 ? "" : "s"} para aprobar</a></li>` : ""}
   ${ocAb ? `<li><a href="proveedores.html?tab=compras">${ocAb} orden${ocAb === 1 ? "" : "es"} de compra esperando remito o factura</a></li>` : ""}
   ${venc(aPag).length ? `<li><a href="proveedores.html">${venc(aPag).length} factura${venc(aPag).length === 1 ? "" : "s"} de proveedor vencida${venc(aPag).length === 1 ? "" : "s"}</a></li>` : ""}
   ${bajos.length ? `<li><a href="stock.html">Reponer: ${bajos.slice(0, 5).map((p) => esc(p.nombre)).join(", ")}${bajos.length > 5 ? "…" : ""}</a></li>` : ""}
   ${sinAsiento ? `<li><a href="contabilidad.html">Contabilidad: faltan generar los asientos de ${esc(mesTxt)}</a></li>` : ""}
  </ul></div>` : ""}

  <div class="card sec"><h3>🗂️ Todas las solapas${emp ? " de " + esc(nombre) : ""}</h3><p class="mut" style="margin:-4px 0 10px">Cada una se abre ya filtrada por esta empresa.</p><div class="mods">
   ${ve("gastos") ? `<div class="mod"><h4>🧾 Gastos de empleados</h4>${L("admin.html", "gastos", "Gastos", gPend ? gPend + " para aprobar" : (gas || []).length + " en el mes", gPend)}${L("admin.html", "tablero", "📊 Tablero")}${L("admin.html", "cuentas", "Anticipos y viajes")}${L("admin.html", "tarjeta", "💳 Tarjeta")}${yo.rol === "admin" ? L("admin.html", "empleados", "Empleados y empresas") + L("admin.html", "ajustes", "Topes, km y cierres") : ""}</div>` : ""}
   ${ve("prov") ? `<div class="mod"><h4>🏭 Compras y proveedores</h4>${L("proveedores.html", "facturas", "Facturas a pagar", nada(fp) ? "" : sumMon(aPag), venc(aPag).length)}${L("proveedores.html", "compras", "Órdenes de compra", ocAb ? ocAb + " abiertas" : "")}${L("proveedores.html", "proveedores", "Proveedores")}${L("proveedores.html", "iva", "🧾 Control de IVA", nada(fv) && nada(fp) ? "" : pesos(ivaSaldo))}</div>` : ""}
   ${ve("ventas") ? `<div class="mod"><h4>💰 Ventas</h4>${L("ventas.html", "facturas", "Facturas a cobrar", nada(fv) ? "" : sumMon(aCob), venc(aCob).length)}${L("ventas.html", "cobranzas", "Cobranzas", cob ? cob.length + " en el mes" : "")}${L("ventas.html", "remitos", "🚚 Remitos de entrega", rem ? rem.length + " en el mes" : "")}${L("ventas.html", "clientes", "Clientes")}${L("ventas.html", "arca", "🔌 Facturar con ARCA")}</div>` : ""}
   ${ve("tes") ? `<div class="mod"><h4>🏦 Tesorería</h4>${L("tesoreria.html", "cuentas", "Cuentas y saldos", saldos.length ? saldos.length + " cuentas" : "")}${L("tesoreria.html", "movs", "Movimientos")}${L("tesoreria.html", "conc", "Conciliación bancaria", (() => { const n = (mt || []).filter((m) => !m.conciliado).length; return n ? n + " sin conciliar" : ""; })())}</div>` : ""}
   ${ve("stock") ? `<div class="mod"><h4>📦 Stock</h4>${L("stock.html", "productos", "Productos y stock", bajos.length ? bajos.length + " bajo mínimo" : activos.length ? activos.length + " productos" : "", bajos.length)}${L("stock.html", "movs", "Movimientos")}${L("stock.html", "remitos", "🚚 Ingresar remitos")}${L("stock.html", "inventario", "📋 Inventario")}${L("stock.html", "reporte", "📊 Unidades del período")}</div>` : ""}
   ${ve("cont") ? `<div class="mod"><h4>📒 Contabilidad</h4>${L("contabilidad.html", "diario", "Libro diario", asi ? asi.length + " asientos en el mes" : "", sinAsiento)}${L("contabilidad.html", "sumas", "Sumas y saldos")}${L("contabilidad.html", "resultados", "Estado de resultados")}${L("contabilidad.html", "balance", "Balance")}${L("contabilidad.html", "plan", "Plan de cuentas")}</div>` : ""}
  </div></div>

  <div class="card sec"><h3>🔗 Todo lo que pasó en ${esc(mesTxt)} (${ev.length})</h3>
   <p class="mut" style="margin:-4px 0 10px">Ventas, cobranzas, compras, pagos, gastos y remitos juntos. Una venta con productos ya bajó el stock; una cobranza o un pago con cuenta ya está en Tesorería; las compras y ventas ya suman en IVA y Contabilidad las toma al generar asientos.</p>
   ${ev.length ? `<div class="scroll"><table class="stack"><thead><tr><th>Fecha</th><th>Qué</th><th>Detalle</th>${emp ? "" : "<th>Empresa</th>"}<th class="num">Monto</th></tr></thead><tbody>
   ${ev.slice(0, 300).map((x) => `<tr><td>${esc(fechaLinda(x.f))}</td><td><a href="${x.h}" style="text-decoration:none"><span class="chip" style="background:${x.c}">${esc(x.t)}</span></a></td><td class="wide">${esc(x.d)}</td>${emp ? "" : `<td>${esc(nomEmp(x.e))}</td>`}<td class="num">${esc(x.m)}</td></tr>`).join("")}
   </tbody></table></div>${ev.length > 300 ? '<p class="mut">Se muestran los 300 más recientes.</p>' : ""}` : '<p class="mut">No hay movimientos este mes.</p>'}</div>`;
  $("qMes").onchange = () => { if ($("qMes").value) { mes = $("qMes").value; cargar(); } };
}

$("salir").onclick = async () => { await sb.auth.signOut(); location.reload(); };
iniciar();
}
