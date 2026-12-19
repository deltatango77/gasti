/* Portal del proveedor: carga facturas solo para las empresas a las que provee y ve su estado y pagos */
window.portalProveedor = async function ({ main, perfil, empresas, ses, compartido = null }) {
  document.body.classList.add("prov");
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", "#004225");
  const misEmp = empresas.filter((e) => (perfil.empresas_ver || []).includes(e.id));
  const ESTF = { pendiente: "En revisión", aprobada: "Aprobada para pago", rechazada: "Rechazada", pagada: "Pagada" };
  const BAD = { pendiente: "b-pendiente", aprobada: "b-observado", rechazada: "b-rechazado", pagada: "b-aprobado" };
  const nomEmp = (id) => empresas.find((e) => e.id === id)?.nombre || "";
  const numero = (v) => { let t = String(v || "").trim().replace(/[^\d.,]/g, ""); if (t.includes(",")) t = t.replace(/\./g, "").replace(",", "."); else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, ""); return Number(t) || 0; };
  const saldo = (f) => Math.max(0, Number(f.monto) - Number(f.pagado || 0));
  let foto = null, facts = [], prov = null, ocs = [], ocSel = null, reqs = [], docs = [];
  const OCP = { emitida: "Para entregar", remito: "Remito enviado", facturada: "Falta el remito firmado", op: "Orden de pago emitida", pagada: "Pagada", anulada: "Anulada" };
  const OCB = { emitida: "b-pendiente", remito: "b-observado", facturada: "b-observado", op: "b-aprobado", pagada: "b-aprobado", anulada: "b-rechazado" };
  if (!perfil.proveedor_id || !misEmp.length) { main.innerHTML = '<div class="card"><h2>Falta configurar tu acceso</h2><p>Pedile a administración que te vincule con tu empresa proveedora y con las empresas a las que les facturás.</p></div>'; return; }

  const aJpeg = (src) => { const k = Math.min(1, 2000 / Math.max(src.width, src.height)), c = document.createElement("canvas"); c.width = Math.round(src.width * k); c.height = Math.round(src.height * k); const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(src, 0, 0, c.width, c.height); return new Promise((r) => c.toBlob(r, "image/jpeg", 0.85)); };
  const cargarImg = (f) => new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ko; i.src = URL.createObjectURL(f); });
  const aB64 = (b) => new Promise((r) => { const f = new FileReader(); f.onload = () => r(String(f.result).split(",")[1]); f.readAsDataURL(b); });
  let pdfLib = null;
  const script = (src) => new Promise((ok, ko) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = ko; document.head.appendChild(s); });
  async function pdfPagina(f) {
    if (!pdfLib) { const b = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/"; await script(b + "pdf.min.js"); pdfLib = window.pdfjsLib; pdfLib.GlobalWorkerOptions.workerSrc = b + "pdf.worker.min.js"; }
    const doc = await pdfLib.getDocument({ data: new Uint8Array(await f.arrayBuffer()), isEvalSupported: false }).promise;
    const pg = await doc.getPage(1), v = pg.getViewport({ scale: 2.2 }), c = document.createElement("canvas"); c.width = v.width; c.height = v.height;
    const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); await pg.render({ canvasContext: x, viewport: v }).promise; return c;
  }

  /* Constancia de inscripción de ARCA: sin una vigente no se puede subir una factura */
  const CONST = "Constancia de inscripción del proveedor";
  let constVence = null, constCond = "", constPend = false;
  const soloDig = (x) => String(x || "").replace(/\D/g, "");
  async function cargarConstancia() {
    const [v, d] = await Promise.all([sb.rpc("constancia_vigente", { p: perfil.proveedor_id }), sb.from("docs_proveedor").select("datos,vence,estado").eq("proveedor_id", perfil.proveedor_id).eq("nombre", CONST).neq("estado", "rechazado").order("id", { ascending: false }).limit(1)]);
    constVence = v.error ? "sin-instalar" : v.data || null; constCond = d.data?.[0]?.datos?.condicion_iva || ""; constPend = d.data?.[0]?.estado === "pendiente";
  }
  const diasA = (f) => Math.round((new Date(f + "T12:00:00") - new Date(hoy() + "T12:00:00")) / 864e5);
  function htmlConstancia() {
    if (constVence === "sin-instalar") return "";
    if (!constVence && constPend) return `<div class="aviso">⏳ Tu constancia de ARCA está <b>en revisión</b>. Cuando la empresa la apruebe vas a poder subir facturas (te llega un aviso).</div>`;
    if (!constVence) return `<div class="aviso">📄 Para subir facturas necesitás tu <b>constancia de inscripción de ARCA</b> vigente. <button class="btn sm pri" data-const type="button">Subir constancia</button></div>`;
    const d = diasA(constVence);
    return d <= 7 ? `<div class="aviso">📄 Tu constancia de ARCA vence ${d <= 0 ? "hoy" : "el " + esc(fechaLinda(constVence))}. Subí una nueva para seguir facturando. <button class="btn sm pri" data-const type="button">Subir constancia nueva</button></div>`
      : `<p class="mut">📄 Constancia de ARCA vigente hasta el ${esc(fechaLinda(constVence))}.</p>`;
  }
  function pedirConstancia(pendiente, motivo = "") {
    main.innerHTML = `<div class="card"><h2>Antes de la factura: tu constancia de ARCA</h2>
      <p>${constVence ? "" : "No tenemos una constancia de inscripción vigente tuya. "}Adjuntala una vez y no te la volvemos a pedir hasta que venza.</p>
      <p class="mut">La descargás de ARCA con tu CUIT: <a href="https://seti.afip.gob.ar/padron-puc-constancia-internet/ConsultaConstanciaAction.do" target="_blank" rel="noopener">Constancia de inscripción</a>.</p>
      ${motivo ? `<div class="aviso">${motivo}</div>` : ""}
      <div class="hero"><button class="btn pri" id="kGal" type="button">Subir PDF o foto</button><button class="btn" id="kCam" type="button">📷 Sacar foto</button></div>
      <button class="btn" id="kNo" type="button" style="margin-top:12px">Volver</button></div>`;
    const elegir = (cam) => { const i = document.createElement("input"); i.type = "file"; i.accept = cam ? "image/*" : "image/*,application/pdf"; if (cam) i.setAttribute("capture", "environment"); i.onchange = () => i.files[0] && leerConstancia(i.files[0], pendiente); i.click(); };
    $("kGal").onclick = () => elegir(false); $("kCam").onclick = () => elegir(true); $("kNo").onclick = () => { ocSel = null; inicio(); };
  }
  async function leerConstancia(file, pendiente) {
    main.innerHTML = '<div class="leyendo"><span class="spin"></span>Gasti está revisando la constancia…</div>';
    let img;
    try { img = await aJpeg(/pdf$/i.test(file.type) || /\.pdf$/i.test(file.name) ? await pdfPagina(file) : await cargarImg(file)); } catch { return pedirConstancia(pendiente, "No pude abrir ese archivo."); }
    let d;
    try { const { data, error } = await sb.functions.invoke("leer-ticket", { body: { modo: "constancia", imagen: await aB64(img), tipo: "image/jpeg" } }); if (error || !data?.datos) throw 0; d = data.datos; }
    catch { return pedirConstancia(pendiente, "No pude leer la constancia. Probá con el PDF que descargás de ARCA."); }
    const iso = (x) => /^\d{4}-\d{2}-\d{2}$/.test(x || "");
    const vence = iso(d.vence) ? d.vence : iso(d.fecha_emision) ? new Date(new Date(d.fecha_emision + "T12:00:00").getTime() + 30 * 864e5).toISOString().slice(0, 10) : null;
    const mal = !d.es_constancia ? "Eso no parece una constancia de inscripción de ARCA."
      : prov?.cuit && soloDig(d.cuit) && soloDig(d.cuit) !== soloDig(prov.cuit) ? `La constancia es del CUIT ${esc(d.cuit)}, pero tu empresa figura con el ${esc(prov.cuit)}.`
      : !soloDig(d.cuit) ? "No se lee el CUIT en la constancia."
      : !d.activo ? "La constancia dice que el CUIT no está activo en ARCA. Así no podés facturar."
      : !vence ? "No se lee la fecha de la constancia. Descargá una nueva de ARCA."
      : vence < hoy() ? "Esa constancia ya está vencida. Descargá una nueva de ARCA." : "";
    if (mal) return pedirConstancia(pendiente, "❌ " + mal);
    const path = ses.user.id + "/constancia-" + crypto.randomUUID() + ".jpg";
    const up = await sb.storage.from("tickets").upload(path, img, { contentType: "image/jpeg" });
    if (up.error) return pedirConstancia(pendiente, "No se pudo subir: " + esc(up.error.message));
    const datos = { cuit: d.cuit, razon_social: d.razon_social, condicion_iva: d.condicion_iva, fecha_emision: d.fecha_emision };
    const { data: ins, error } = await sb.from("docs_proveedor").insert({ proveedor_id: perfil.proveedor_id, nombre: CONST, path, archivo: file.name, vence, datos }).select("vence").single();
    if (error) { sb.storage.from("tickets").remove([path]); return pedirConstancia(pendiente, "❌ " + esc(error.message)); }
    await cargarConstancia(); if (!constVence) constPend = true; constCond = constCond || d.condicion_iva || "";
    toast(constVence ? `✅ Constancia OK. Vale hasta el ${fechaLinda(constVence)}.` : "✅ Constancia enviada. La empresa la revisa y te avisamos cuando puedas subir facturas.", 6000);
    if (pendiente && constVence) nueva(pendiente); else inicio();
  }
  /* La letra de la factura tiene que coincidir con la condición de IVA de la constancia */
  function letraMal(tipo) {
    const l = (String(tipo || "").trim().match(/\b([ABCM])$/i) || [])[1]?.toUpperCase(); if (!l || !constCond) return "";
    if (constCond === "Responsable Inscripto" && l === "C") return "Según tu constancia sos Responsable Inscripto: la factura tiene que ser A.";
    if (["Monotributo", "Exento"].includes(constCond) && l !== "C") return `Según tu constancia sos ${constCond}: la factura tiene que ser C.`;
    return "";
  }

  async function inicio() {
    const [p, f] = await Promise.all([sb.from("proveedores").select("*").eq("id", perfil.proveedor_id).maybeSingle(), sb.from("facturas_prov").select("*").eq("proveedor_id", perfil.proveedor_id).order("fecha", { ascending: false }).limit(200)]);
    prov = p.data; facts = f.data || [];
    const [rq, dc] = await Promise.all([sb.from("docs_requeridos").select("*").eq("activo", true).order("orden"), sb.from("docs_proveedor").select("*").eq("proveedor_id", perfil.proveedor_id).order("id", { ascending: false })]);
    reqs = rq.data || []; docs = dc.data || []; await cargarConstancia();
    const o = await sb.from("ordenes_compra").select("*").eq("proveedor_id", perfil.proveedor_id).order("id", { ascending: false }).limit(100);
    ocs = o.data || [];
    const abiertas = facts.filter((x) => ["pendiente", "aprobada"].includes(x.estado));
    const t = {}; abiertas.forEach((x) => (t[x.moneda] = (t[x.moneda] || 0) + saldo(x)));
    const nom = (perfil.nombre || "").split(" ")[0];
    main.innerHTML = `<div class="hola">${GASTI_SVG}<div class="globo">¡Hola${nom ? " " + esc(nom) : ""}! Soy <b>Gasti McCoin</b>, el CFO del grupo. Subí tus facturas para ${esc(misEmp.map((e) => e.nombre).join(", "))} y seguí acá su estado y los pagos.</div></div>
     <div class="tot"><span>${esc(prov?.nombre || "Tu empresa")} · pendiente de cobro</span><b>${Object.keys(t).length ? esc(Object.entries(t).map(([m, v]) => fmt(v, m)).join(" + ")) : esc(fmt(0))}</b></div>
     <div class="hero"><button class="btn pri" id="vCam" type="button">📷 Escanear factura</button><button class="btn" id="vGal" type="button">Subir PDF o foto</button></div>
     ${htmlConstancia()}<div id="notis"></div>
     ${reqs.length ? (() => { const ult = (r) => docs.find((d) => d.doc_id === r.id); const falta = reqs.filter((r) => r.obligatorio && !["aprobado", "pendiente"].includes(ult(r)?.estado)).length;
       return `<h2 style="margin-top:22px">Documentación de tu empresa</h2>${falta ? `<div class="aviso">Te falta subir ${falta} documento${falta > 1 ? "s" : ""} obligatorio${falta > 1 ? "s" : ""}.</div>` : '<p class="mut">¡Gracias! Ya subiste todo lo obligatorio.</p>'}
       ${reqs.map((r) => { const d = ult(r), est = d ? { pendiente: ["En revisión", "b-pendiente"], aprobado: ["Aprobado", "b-aprobado"], rechazado: ["Rechazado", "b-rechazado"] }[d.estado] : null;
         return `<div class="item" style="grid-template-columns:minmax(0,1fr) auto" data-req="${r.id}"><div><b>${esc(r.nombre)}</b>${r.obligatorio ? "" : ' <span class="mut">(opcional)</span>'}<small>${esc(r.detalle || "")}</small>${d?.estado === "rechazado" && d.motivo ? `<small style="color:#c0260a">Motivo: ${esc(d.motivo)}</small>` : ""}${d ? `<small>${esc(d.archivo || "")}</small>` : ""}</div>
           <div class="r">${est ? `<span class="badge ${est[1]}">${est[0]}</span>` : '<span class="badge b-pendiente">Falta</span>'}${d?.estado !== "aprobado" ? `<div><button class="btn sm${d ? "" : " pri"}" style="min-height:32px;margin-top:4px" data-sdoc type="button">${d ? "Subir otro" : "Subir"}</button></div>` : ""}</div></div>`; }).join("")}`; })() : ""}
     ${ocs.length ? `<h2 style="margin-top:22px">Órdenes de compra</h2>
     ${ocs.map((o) => `<div class="item" style="grid-template-columns:minmax(0,1fr) auto" data-oc="${o.id}"><div><b>${esc(o.numero)}</b> · ${esc(nomEmp(o.empresa_id))}<small>${esc(fechaLinda(o.fecha))}${o.entrega ? " · entregar el " + esc(fechaLinda(o.entrega)) : ""}</small><small>${(o.items || []).map((i) => esc(`${i.c} × ${i.d}`)).join(" · ")}</small>${o.op_numero ? `<small>Orden de pago ${esc(o.op_numero)} · ${esc(fmt(o.op_monto, o.moneda))}</small>` : ""}
       <div class="ocb"><button class="btn sm" data-ver="OC" type="button">📄 Ver OC</button>${o.op_numero ? '<button class="btn sm" data-ver="OP" type="button">📄 Orden de pago</button>' : ""}${["emitida", "remito", "facturada"].includes(o.estado) && !o.op_numero ? `<button class="btn sm${!o.remito_path ? " pri" : ""}" data-rem type="button">${o.remito_path ? "Cambiar remito" : "🚚 Subir remito firmado"}</button>` : ""}${!o.factura_id && ["emitida", "remito"].includes(o.estado) ? `<button class="btn sm${o.estado === "remito" ? " pri" : ""}" data-fac type="button">🧾 Subir factura de esta OC</button>` : ""}</div>
       <div class="rech hide" data-remf><input placeholder="N° de remito" data-rn><button class="btn sm" data-rcam type="button">📷 Foto</button><button class="btn sm" data-rgal type="button">Archivo</button></div></div>
       <div class="r"><div class="num">${esc(fmt(o.total, o.moneda))}</div><span class="badge ${OCB[o.estado]}">${esc(OCP[o.estado])}</span></div></div>`).join("")}` : ""}
     <h2 style="margin-top:22px">Mis facturas</h2>
     ${facts.length ? facts.map((x) => `<div class="item" style="grid-template-columns:minmax(0,1fr) auto"><div>${esc([x.tipo, x.numero].filter(Boolean).join(" ") || "Factura")} · ${esc(nomEmp(x.empresa_id))}<small>${esc(fechaLinda(x.fecha))}${x.vencimiento ? " · vence " + esc(fechaLinda(x.vencimiento)) : ""}</small>${x.motivo && x.estado === "rechazada" ? `<small style="color:#c0260a">Motivo: ${esc(x.motivo)}</small>` : ""}</div>
       <div class="r"><div class="num">${esc(fmt(x.monto, x.moneda))}</div><span class="badge ${BAD[x.estado]}">${esc(ESTF[x.estado])}</span>${Number(x.pagado) > 0 && x.estado !== "pagada" ? `<small>Cobrado ${esc(fmt(x.pagado, x.moneda))}</small>` : ""}${Number(x.pagado) > 0 ? `<div><button class="btn sm" style="min-height:30px;margin-top:4px" data-pg="${esc(x.id)}">Ver pagos</button></div>` : ""}${x.estado === "pendiente" && !Number(x.pagado) ? `<div><button class="btn sm" style="min-height:30px;margin-top:4px" data-del="${esc(x.id)}">Borrar</button></div>` : ""}</div></div>`).join("") : '<p class="mut">Todavía no cargaste facturas.</p>'}`;
    $("vCam").onclick = () => { ocSel = null; $("cam").click(); }; $("vGal").onclick = () => { ocSel = null; $("gal").click(); };
    $("cam").onchange = (e) => { nueva(e.target.files[0]); e.target.value = ""; };
    $("gal").onchange = (e) => { nueva(e.target.files[0]); e.target.value = ""; };
    sb.from("avisos").select("*").eq("usuario_id", ses.user.id).eq("leido", false).order("creado", { ascending: false }).limit(10).then(({ data: av }) => {
      if (!av || !av.length || !$("notis")) return;
      $("notis").innerHTML = av.map((a) => `<div class="noti"><span>🔔 ${esc(a.texto)}</span><button class="btn sm" data-av="${a.id}" type="button">Entendido</button></div>`).join("");
      $("notis").onclick = async (e) => { const b = e.target.closest("[data-av]"); if (!b) return; b.closest(".noti").remove(); await sb.from("avisos").update({ leido: true }).eq("id", Number(b.dataset.av)); };
    });
    main.onclick = async (e) => {
      if (e.target.closest("[data-const]")) return pedirConstancia(null);
      const sd = e.target.closest("[data-sdoc]");
      if (sd) {
        const r = reqs.find((x) => x.id === Number(sd.closest("[data-req]").dataset.req));
        const inp = document.createElement("input"); inp.type = "file"; inp.accept = "image/*,application/pdf";
        inp.onchange = async () => {
          const f = inp.files[0]; if (!f) return;
          if (f.size > 15e6) return toast("El archivo es muy grande (máximo 15 MB).");
          sd.disabled = true; sd.textContent = "Subiendo…";
          const ext = (f.name.split(".").pop() || "pdf").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "pdf";
          const path = ses.user.id + "/doc-" + crypto.randomUUID() + "." + ext;
          const up = await sb.storage.from("tickets").upload(path, f, { contentType: f.type || "application/octet-stream" });
          if (up.error) { toast("No se pudo subir: " + up.error.message); return inicio(); }
          const { error } = await sb.from("docs_proveedor").insert({ proveedor_id: perfil.proveedor_id, doc_id: r.id, path, archivo: f.name });
          if (error) { sb.storage.from("tickets").remove([path]); toast("No se pudo guardar: " + error.message); return inicio(); }
          toast("¡Recibido! Lo revisamos y te avisamos.", 4000); inicio();
        };
        return inp.click();
      }
      const it = e.target.closest("[data-oc]"), oc = it && ocs.find((o) => o.id === Number(it.dataset.oc));
      if (oc) {
        const v = e.target.closest("[data-ver]"); if (v) return imprimirOC(oc, { empresa: nomEmp(oc.empresa_id), proveedor: prov || {}, factura: facts.find((f) => f.id === oc.factura_id), tipo: v.dataset.ver });
        if (e.target.closest("[data-rem]")) return it.querySelector("[data-remf]").classList.toggle("hide");
        if (e.target.closest("[data-fac]")) { ocSel = oc; return $("gal").click(); }
        const rc = e.target.closest("[data-rcam],[data-rgal]");
        if (rc) { const inp = document.createElement("input"); inp.type = "file"; inp.accept = rc.dataset.rcam !== undefined ? "image/*" : "image/*,application/pdf"; if (rc.dataset.rcam !== undefined) inp.setAttribute("capture", "environment"); inp.onchange = () => subirRemito(oc, inp.files[0], it.querySelector("[data-rn]").value.trim()); return inp.click(); }
      }
      const pg = e.target.closest("[data-pg]");
      if (pg) { const { data } = await sb.from("pagos_prov").select("*").eq("factura_id", pg.dataset.pg).order("fecha"); const f = facts.find((x) => x.id === pg.dataset.pg); toast((data || []).map((p) => `${fechaLinda(p.fecha)}: ${fmt(p.monto, f.moneda)}${p.medio ? " (" + p.medio + ")" : ""}`).join(" · ") || "Sin pagos", 6000); return; }
      const d = e.target.closest("[data-del]"); if (!d) return;
      if (d.dataset.ok !== "1") { d.dataset.ok = "1"; d.textContent = "¿Seguro?"; return; }
      const { error } = await sb.from("facturas_prov").delete().eq("id", d.dataset.del); if (error) return toast("No se pudo borrar.");
      toast("Factura borrada."); inicio();
    };
  }

  async function subirRemito(oc, file, nro) {
    if (!file) return;
    main.innerHTML = '<div class="leyendo"><span class="spin"></span>Subiendo el remito…</div>';
    try {
      const jpg = await aJpeg(/pdf$/i.test(file.type) || /\.pdf$/i.test(file.name) ? await pdfPagina(file) : await cargarImg(file));
      const path = ses.user.id + "/remito-" + crypto.randomUUID() + ".jpg";
      const up = await sb.storage.from("tickets").upload(path, jpg, { contentType: "image/jpeg" }); if (up.error) throw up.error;
      const { error } = await sb.from("ordenes_compra").update({ remito_path: path, remito_nro: nro || null, remito_fecha: hoy() }).eq("id", oc.id); if (error) throw error;
      toast("¡Remito enviado! Ahora podés subir la factura de esta orden.", 4000);
    } catch (x) { toast("No se pudo subir el remito: " + (x.message || x), 5000); }
    inicio();
  }

  async function nueva(file) {
    if (!file) return;
    await cargarConstancia();
    if (!constVence && constPend) { toast("⏳ Tu constancia está en revisión. Cuando la empresa la apruebe vas a poder subir facturas.", 6000); return inicio(); }
    if (!constVence) return pedirConstancia(file);
    main.innerHTML = '<div class="leyendo"><span class="spin"></span>Preparando la factura…</div>';
    try { foto = await aJpeg(/pdf$/i.test(file.type) || /\.pdf$/i.test(file.name) ? await pdfPagina(file) : await cargarImg(file)); } catch { toast("No pude abrir ese archivo."); return inicio(); }
    const url = URL.createObjectURL(foto);
    main.innerHTML = `<img class="prev" src="${url}" alt="Factura"><div class="leyendo"><span class="spin"></span>Gasti está leyendo la factura…</div>`;
    let d = {}, aviso = "";
    try {
      const { data, error } = await sb.functions.invoke("leer-ticket", { body: { modo: "factura", imagen: await aB64(foto), tipo: "image/jpeg", empresas: misEmp.map((e) => e.nombre) } });
      if (error || !data?.datos) throw error || new Error("sin datos");
      d = data.datos; aviso = d.observaciones || "";
      const n = (d.empresa || "").toLowerCase(); d.empresa_id = n && misEmp.find((e) => e.nombre.toLowerCase() === n || e.nombre.toLowerCase().includes(n) || n.includes(e.nombre.toLowerCase().split(" ").pop()))?.id;
    } catch { aviso = "No pude leer la factura automáticamente. Completala a mano."; }
    if (ocSel) { d.empresa_id = ocSel.empresa_id; if (!d.monto) d.monto = ocSel.total; if (!d.moneda) d.moneda = ocSel.moneda; }
    formulario(d, aviso, url);
  }

  function formulario(d, aviso, url) {
    const iso = (x) => /^\d{4}-\d{2}-\d{2}$/.test(x || "");
    main.innerHTML = `<img class="prev" src="${url}" alt="Factura">${ocSel ? `<div class="aviso info">Factura de la orden de compra <b>${esc(ocSel.numero)}</b> (${esc(fmt(ocSel.total, ocSel.moneda))}).</div>` : ""}${aviso ? `<div class="aviso">${esc(aviso)}</div>` : ""}
     <label for="pEmp">¿A qué empresa le facturás?</label><select id="pEmp"${ocSel ? " disabled" : ""}>${misEmp.map((e) => `<option value="${e.id}"${e.id === d.empresa_id ? " selected" : ""}>${esc(e.nombre)}</option>`).join("")}</select>
     <div class="grid2"><div><label for="pTipo">Tipo</label><input id="pTipo" value="${esc(d.tipo || "")}" placeholder="Factura A"></div><div><label for="pNum">Número</label><input id="pNum" value="${esc(d.numero || "")}" placeholder="0001-00012345"></div>
     <div><label for="pFecha">Fecha</label><input id="pFecha" type="date" value="${esc(iso(d.fecha) ? d.fecha : hoy())}"></div><div><label for="pVto">Vencimiento</label><input id="pVto" type="date" value="${esc(iso(d.vencimiento) ? d.vencimiento : "")}"></div>
     <div><label for="pMonto">Total</label><input id="pMonto" inputmode="decimal" value="${d.monto ? esc(String(d.monto).replace(".", ",")) : ""}"></div><div><label for="pMon">Moneda</label><select id="pMon">${["ARS", "USD"].map((m) => `<option${m === (d.moneda || "ARS") ? " selected" : ""}>${m}</option>`).join("")}</select></div>
     <div><label for="pIva">IVA</label><input id="pIva" inputmode="decimal" value="${d.iva ? esc(String(d.iva).replace(".", ",")) : ""}"></div><div><label for="pCon">Concepto</label><input id="pCon" value="${esc(d.concepto || "")}"></div></div>
     <div style="display:flex;gap:8px;margin-top:16px"><button class="btn pri" id="pOk" style="flex:1">Enviar factura</button><button class="btn" id="pNo">Cancelar</button></div><p class="err" id="pErr"></p>`;
    $("pNo").onclick = () => { foto = null; ocSel = null; inicio(); };
    $("pOk").onclick = async () => {
      const monto = numero($("pMonto").value); if (monto <= 0) return ($("pErr").textContent = "Poné el total.");
      if (!$("pNum").value.trim()) return ($("pErr").textContent = "Poné el número de la factura.");
      const lm = letraMal($("pTipo").value); if (lm) return ($("pErr").textContent = lm);
      if (facts.some((x) => x.numero === $("pNum").value.trim() && x.estado !== "rechazada")) return ($("pErr").textContent = "Ya enviaste una factura con ese número.");
      $("pOk").disabled = true; $("pOk").textContent = "Enviando…";
      const foto_path = ses.user.id + "/prov-" + crypto.randomUUID() + ".jpg";
      const up = await sb.storage.from("tickets").upload(foto_path, foto, { contentType: "image/jpeg" });
      if (up.error) { $("pOk").disabled = false; $("pOk").textContent = "Enviar factura"; return ($("pErr").textContent = "No se pudo subir la imagen."); }
      const { error } = await sb.from("facturas_prov").insert({ proveedor_id: perfil.proveedor_id, empresa_id: Number($("pEmp").value), tipo: $("pTipo").value.trim() || null, numero: $("pNum").value.trim(), fecha: $("pFecha").value || hoy(), vencimiento: $("pVto").value || null, monto, moneda: $("pMon").value, iva: numero($("pIva").value) || null, concepto: $("pCon").value.trim() || null, foto_path, ...(ocSel ? { oc_id: ocSel.id } : {}) });
      if (error) { sb.storage.from("tickets").remove([foto_path]); $("pOk").disabled = false; $("pOk").textContent = "Enviar factura"; return ($("pErr").textContent = "No se pudo enviar: " + error.message); }
      foto = null; ocSel = null; toast("¡Factura enviada! Te avisamos cuando la aprueben o la paguen."); inicio();
    };
  }
  if (compartido) nueva(compartido); else inicio();
};
