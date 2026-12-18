/* Gasti · Comprobantes: todo lo que se subió, separado por tipo, con ver foto, ir a su lugar y eliminar (deshaciendo lo que movió) */
{
$("gs").innerHTML = GASTI_SVG; setTimeout(() => gastiSaludoDelDia().catch(() => {}), 1500);
const main = $("main");
let ses = null, yo = null, empresas = [], perfiles = [], L = [], cargado = false;
const F = { tipo: new URLSearchParams(location.search).get("tipo") || "", desde: hoy().slice(0, 8) + "01", hasta: hoy(), muertos: false, q: "" };
const misEmpresas = () => empresasVisibles(yo, empresas);
const nomEmp = (id) => empresas.find((e) => e.id === Number(id))?.nombre || "";
const esNC = (t) => /cr[eé]dito/i.test(t || "");
const nroV = (f) => f.numero ? String(f.punto_venta || 0).padStart(5, "0") + "-" + String(f.numero).padStart(8, "0") : "";
// Cada tipo: nombre, ícono, dónde vive en Gasti y qué tipo de borrado usa
const TIPOS = [
  { k: "gasto", s: "Gasto", n: "Gastos", i: "🧾", del: "gasto", link: "admin.html?tab=gastos" },
  { k: "sueldo", s: "Sueldo / honorario", n: "Sueldos y honorarios", i: "👤", del: "gasto", link: "admin.html?tab=gastos" },
  { k: "fv", s: "Factura emitida", n: "Facturas emitidas", i: "💰", del: "venta", link: "ventas.html?tab=facturas" },
  { k: "ncv", s: "NC emitida", n: "Notas de crédito emitidas", i: "↩️", del: "venta", link: "ventas.html?tab=facturas" },
  { k: "fp", s: "Factura recibida", n: "Facturas recibidas", i: "🏭", del: "compra", link: "proveedores.html" },
  { k: "ncp", s: "NC recibida", n: "Notas de crédito recibidas", i: "↪️", del: "compra", link: "proveedores.html" },
  { k: "rs", s: "Remito de salida", n: "Remitos de salida", i: "📤", del: "remito_salida", link: "ventas.html?tab=remitos" },
  { k: "re", s: "Remito de entrada", n: "Remitos de entrada", i: "📥", del: "remito_entrada", link: "proveedores.html?tab=compras" },
  { k: "cob", s: "Cobranza", n: "Cobranzas (cheques y transferencias)", i: "💵", del: "cobranza", link: "ventas.html?tab=cobranzas" }
];
const T = (k) => TIPOS.find((t) => t.k === k);

async function iniciar() {
  if (!sb) { main.innerHTML = '<div class="card"><p>Falta configurar config.js.</p></div>'; return; }
  const { data } = await sb.auth.getSession(); ses = data.session;
  if (!ses) return montarLogin(main, (s) => { ses = s; iniciar(); });
  $("salir").classList.remove("hide");
  if (necesitaClave(ses)) return crearClave(main, async () => { const r = await sb.auth.getSession(); ses = r.data.session; iniciar(); });
  const { data: p } = await sb.from("perfiles").select("*").eq("id", ses.user.id).maybeSingle(); yo = p;
  if (!yo || !ROLES_ERP.includes(yo.rol)) { main.innerHTML = '<div class="card"><h2>Sin permiso</h2><p>Los comprobantes de las empresas los ven el administrador, los gerentes, la contadora y los niveles Compras, Tesorería y Ventas. Tus gastos están en la app.</p></div>'; return; }
  const e = await sb.from("empresas").select("*").order("id"); empresas = e.data || [];
  barraEmpresa(misEmpresas(), () => pintar());
  await cargar();
}

/* Trae todo del período: cada tabla por separado (si una no está instalada, esa parte queda vacía) */
async function cargar() {
  main.innerHTML = '<p class="mut">Juntando los comprobantes…</p>';
  const E = misEmpresas().map((x) => x.id), d0 = F.desde, d1 = F.hasta;
  const t = (q) => q.then((r) => (r.error ? [] : r.data || [])).catch(() => []);
  const [gas, fv, fp, rv, oc, cob, cl, pv, pf] = await Promise.all([
    t(sb.from("gastos").select("id,usuario_id,empresa_id,fecha,comercio,cuit,tipo_comprobante,nro_comprobante,monto,moneda,categoria,estado,motivo,foto_path").gte("fecha", d0).lte("fecha", d1).limit(5000)),
    t(sb.from("facturas_venta").select("*").in("empresa_id", E).gte("fecha", d0).lte("fecha", d1).limit(5000)),
    t(sb.from("facturas_prov").select("id,proveedor_id,empresa_id,tipo,numero,fecha,vencimiento,monto,moneda,pagado,estado,motivo,foto_path").in("empresa_id", E).gte("fecha", d0).lte("fecha", d1).limit(5000)),
    t(sb.from("remitos_venta").select("*").in("empresa_id", E).gte("fecha", d0).lte("fecha", d1).limit(5000)),
    t(sb.from("ordenes_compra").select("*").in("empresa_id", E).not("remito_path", "is", null).gte("remito_fecha", d0).lte("remito_fecha", d1).limit(5000)),
    t(sb.from("cobranzas").select("*").in("empresa_id", E).gte("fecha", d0).lte("fecha", d1).limit(5000)),
    t(sb.from("clientes").select("id,nombre,cuit")), t(sb.from("proveedores").select("id,nombre")), cargado ? Promise.resolve(perfiles) : t(sb.from("perfiles").select("id,nombre"))
  ]);
  perfiles = pf; cargado = true;
  const cli = (id) => cl.find((c) => c.id === Number(id))?.nombre || "", prov = (id) => pv.find((c) => c.id === Number(id))?.nombre || "";
  const fvId = Object.fromEntries(fv.map((f) => [f.id, f]));
  const quien = (id) => perfiles.find((x) => x.id === id)?.nombre || "";
  L = [
    ...gas.filter((g) => E.includes(g.empresa_id)).map((g) => ({ t: g.categoria === "Sueldos y honorarios" ? "sueldo" : "gasto", f: g, fecha: g.fecha, emp: g.empresa_id, quien: g.comercio || "", det: [g.tipo_comprobante, g.nro_comprobante].filter(Boolean).join(" ") + (quien(g.usuario_id) ? ` · cargó ${quien(g.usuario_id)}` : ""), monto: g.monto, mon: g.moneda, est: ESTADOS[g.estado] || g.estado, muerto: g.estado === "rechazado", nota: g.estado === "rechazado" ? g.motivo : "", foto: g.foto_path })),
    ...fv.map((f) => ({ t: esNC(f.tipo) ? "ncv" : "fv", f, fecha: f.fecha, emp: f.empresa_id, quien: cli(f.cliente_id), det: f.tipo === "Remito" ? `A cobrar por la entrega R-${String(f.numero || 0).padStart(8, "0")} (falta la factura)` : `${f.tipo} ${nroV(f)}${f.cae ? " · con CAE" : ""}`, nota: f.control ? (/^Coincide/.test(f.control) ? "✅ " : "⚠️ ") + f.control : "", monto: f.total, mon: f.moneda, est: f.estado === "anulada" ? "Anulada" : esNC(f.tipo) ? "Emitida" : Number(f.cobrado) >= Number(f.total) ? "Cobrada" : Number(f.cobrado) > 0 ? "Cobrada en parte" : "A cobrar", muerto: f.estado === "anulada", foto: f.foto_path })),
    ...fp.map((f) => ({ t: esNC(f.tipo) ? "ncp" : "fp", f, fecha: f.fecha, emp: f.empresa_id, quien: prov(f.proveedor_id), det: [f.tipo, f.numero].filter(Boolean).join(" ") + (f.vencimiento ? " · vence " + fechaLinda(f.vencimiento) : ""), monto: f.monto, mon: f.moneda, est: { pendiente: "A pagar", aprobada: "Aprobada para pago", pagada: "Pagada", rechazada: "Rechazada" }[f.estado] || f.estado, muerto: f.estado === "rechazada", nota: f.estado === "rechazada" ? f.motivo : "", foto: f.foto_path })),
    ...rv.map((r) => ({ t: "rs", f: r, fecha: r.fecha, emp: r.empresa_id, quien: cli(r.cliente_id), det: "R-" + String(r.numero || 0).padStart(8, "0") + (r.nro_papel ? " · papel Nº " + r.nro_papel : "") + (r.firmado_path ? " · ✍️ firmado" : ""), monto: null, est: r.estado === "anulado" ? "Anulado" : "Entregado", muerto: r.estado === "anulado", foto: r.firmado_path })),
    ...oc.map((o) => ({ t: "re", f: o, fecha: o.remito_fecha, emp: o.empresa_id, quien: prov(o.proveedor_id), det: `${o.numero}${o.remito_nro ? " · remito " + o.remito_nro : ""}`, monto: null, est: OC_EST[o.estado] || o.estado, muerto: o.estado === "anulada", nota: o.control ? (/coincide con/.test(o.control) && !/:/.test(o.control) ? "✅ " : "⚠️ ") + o.control : "", foto: o.remito_path })),
    ...cob.map((c) => { const f = fvId[c.factura_id]; return { t: "cob", f: c, fecha: c.fecha, emp: c.empresa_id, quien: f ? cli(f.cliente_id) : c.pago_emisor || "", det: [c.medio, c.pago_banco, c.pago_numero].filter(Boolean).join(" · ") + (f ? ` · paga ${f.tipo} ${nroV(f)}` : ""), monto: c.monto, mon: f?.moneda || "ARS", est: c.pago_fecha_cobro && c.pago_fecha_cobro > hoy() ? "Se cobra el " + fechaLinda(c.pago_fecha_cobro) : "Cobrado", muerto: false, foto: c.foto_path }; })
  ].sort((a, b) => String(b.fecha || "").localeCompare(String(a.fecha || "")));
  pintar();
}

function pintar() {
  const emp = empresaGuardada(misEmpresas()), q = F.q.toLowerCase();
  const base = L.filter((x) => (!emp || String(x.emp) === emp) && (F.muertos || !x.muerto) && (!q || [x.quien, x.det, nomEmp(x.emp)].join(" ").toLowerCase().includes(q)));
  const cuenta = (k) => base.filter((x) => x.t === k).length;
  const l = base.filter((x) => !F.tipo || x.t === F.tipo);
  const total = (k) => { const s = {}; l.filter((x) => x.monto != null).forEach((x) => (s[x.mon || "ARS"] = (s[x.mon || "ARS"] || 0) + Number(x.monto || 0))); return Object.entries(s).map(([m, v]) => fmt(v, m)).join(" + "); };
  main.innerHTML = `<div class="top"><h2>📂 Comprobantes</h2>
    <div><label for="cDes">Desde</label><input id="cDes" type="date" value="${esc(F.desde)}"></div>
    <div><label for="cHas">Hasta</label><input id="cHas" type="date" value="${esc(F.hasta)}"></div>
    <div><label for="cQ">Buscar</label><input id="cQ" placeholder="Cliente, proveedor, número…" value="${esc(F.q)}"></div>
    <label style="display:flex;gap:6px;align-items:center;margin:0 0 10px"><input type="checkbox" id="cMu"${F.muertos ? " checked" : ""} style="width:auto;min-height:0"> Ver eliminados</label></div>
   <div class="tipos" role="toolbar" aria-label="Tipo de comprobante"><button type="button" data-t="" aria-pressed="${!F.tipo}">Todos<span>${base.length}</span></button>${TIPOS.map((t) => `<button type="button" data-t="${t.k}" aria-pressed="${F.tipo === t.k}">${t.i} ${t.n}<span>${cuenta(t.k)}</span></button>`).join("")}</div>
   ${l.length ? `<p class="mut" style="margin:0 0 8px">${l.length} comprobante${l.length === 1 ? "" : "s"}${total() ? " · " + esc(total()) : ""}${F.tipo ? ` · <a href="${esc(T(F.tipo).link)}">Abrir en su pantalla →</a>` : ""}</p>
   <div class="tw"><table><thead><tr><th>Fecha</th><th>Tipo</th><th>Empresa</th><th>De / Para</th><th>Detalle</th><th class="num">Importe</th><th>Estado</th><th></th></tr></thead><tbody>
   ${l.map((x) => `<tr data-i="${L.indexOf(x)}" class="${x.muerto ? "muerto" : ""}"><td>${esc(fechaLinda(x.fecha))}</td><td>${T(x.t).i} ${esc(T(x.t).s)}</td><td>${esc(nomEmp(x.emp))}</td><td>${esc(x.quien)}</td><td>${esc(x.det)}${x.nota ? `<div class="mut">${esc(x.nota)}</div>` : ""}</td><td class="num">${x.monto != null ? esc(fmt(x.monto, x.mon)) : ""}</td><td>${esc(x.est)}</td>
     <td class="acc2">${x.foto ? '<button class="btn sm" data-a="foto" type="button">📷 Ver</button>' : ""}<a class="btn sm" href="${esc(T(x.t).link)}">Abrir</a>${x.muerto ? "" : '<button class="btn sm" data-a="del" type="button">🗑️ Eliminar</button>'}</td></tr>`).join("")}</tbody></table></div>`
   : `<div class="vacio"><p style="margin:0 0 10px">No hay comprobantes${F.tipo ? " de este tipo" : ""} en estas fechas.</p><label class="btn pri" style="cursor:pointer">📷 Subir comprobante<input type="file" accept="image/*,application/pdf" class="hide" id="cSub"></label></div>`}`;
  $("cDes").onchange = () => { F.desde = $("cDes").value || F.desde; cargar(); };
  $("cHas").onchange = () => { F.hasta = $("cHas").value || F.hasta; cargar(); };
  $("cQ").oninput = () => { F.q = $("cQ").value; clearTimeout(window.__cq); window.__cq = setTimeout(() => { pintar(); const c = $("cQ"); c.focus(); c.setSelectionRange(c.value.length, c.value.length); }, 350); };
  $("cMu").onchange = () => { F.muertos = $("cMu").checked; pintar(); };
  if ($("cSub")) $("cSub").onchange = (e) => { const f = e.target.files[0]; if (f) pasarArchivo(f, f.name, "index.html"); };
  main.querySelector(".tipos").onclick = (e) => { const b = e.target.closest("[data-t]"); if (!b) return; F.tipo = b.dataset.t; history.replaceState(null, "", "comprobantes.html" + (F.tipo ? "?tipo=" + F.tipo : "")); pintar(); };
  const tb = main.querySelector("tbody");
  if (tb) tb.onclick = async (e) => {
    const b = e.target.closest("[data-a]"); if (!b) return; const x = L[Number(b.closest("tr").dataset.i)];
    if (b.dataset.a === "foto") { const { data, error } = await sb.storage.from("tickets").createSignedUrl(x.foto, 600); if (error) return toast("No se pudo abrir la foto."); return /\.pdf$/i.test(x.foto) ? window.open(data.signedUrl, "_blank") : zoom(data.signedUrl); }
    const tp = T(x.t), mot = await confirmarEliminar(`${tp.i} ${x.det.split(" · ")[0] || tp.n}${x.quien ? " (" + x.quien + ")" : ""}`, tp.del);
    if (mot === null) return;
    b.disabled = true; b.textContent = "Eliminando…";
    const r = await eliminarComprobante(tp.del, x.f, yo, mot);
    if (!r.ok) { b.disabled = false; b.textContent = "🗑️ Eliminar"; return toast("No se pudo eliminar: " + r.motivo, 7000); }
    toast("Eliminado. " + (QUE_DESHACE[tp.del] || ""), 5000); cargar();
  };
}

$("salir").onclick = async () => { await sb.auth.signOut(); location.reload(); };
iniciar();
}
