/* Tablero IPC Colombia. Lee data/*.json (generados por `uv run ipc ...`) y dibuja con Chart.js.
   Los textos que vienen de los datos se insertan con textContent, nunca como HTML. */
"use strict";

const TOTAL = "Total Nivel de Ingresos";
const ETIQUETA_INGRESO = {
  [TOTAL]: "Total",
  "Pobres": "Pobres",
  "Vulnerables": "Vulnerables",
  "Clase Media": "Clase media",
  "Ingresos Altos": "Ingresos altos",
};
// Color fijo por nivel de ingreso (sigue a la entidad, no a su posición)
const SLOT_INGRESO = {
  [TOTAL]: "--series-1", "Pobres": "--series-2", "Vulnerables": "--series-3",
  "Clase Media": "--series-4", "Ingresos Altos": "--series-5",
};
// Codificación secundaria (además del color): Clase media punteada
const TRAZO_INGRESO = { "Clase Media": [6, 4] };
const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const MEDIDAS = {
  anual: { nombre: "Variación anual (%)", corto: "anual", decimales: 2 },
  mensual: { nombre: "Variación mensual (%)", corto: "mensual", decimales: 2 },
  corrido: { nombre: "Variación año corrido (%)", corto: "año corrido", decimales: 2 },
  indice: { nombre: "Número índice (dic-2018 = 100)", corto: "índice", decimales: 2 },
};

const estado = {
  meta: null,
  resumen: null,
  series: {},           // caché por ciudad
  graficos: {},
  r: { ingreso: TOTAL, meses: 60 },
  c: { ciudad: "nacional", rubro: "00000000", medida: "anual", meses: 0 },
};

/* ---------- utilidades ---------- */
const $ = (sel) => document.querySelector(sel);
const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const fmt = (x, d = 2) =>
  x == null || Number.isNaN(x) ? "—" : x.toLocaleString("es-CO", { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtSigno = (x, d = 2) => (x == null ? "—" : (x > 0 ? "+" : "") + fmt(x, d));
const etiquetaMes = (f) => { const [a, m] = f.split("-"); return `${MESES[+m - 1]} ${a}`; };
const mesLargo = (f) => {
  const largos = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto",
    "septiembre", "octubre", "noviembre", "diciembre"];
  const [a, m] = f.split("-");
  return `${largos[+m - 1]} de ${a}`;
};

async function cargar(ruta) {
  const r = await fetch(ruta);
  if (!r.ok) throw new Error(`${ruta}: HTTP ${r.status}`);
  return r.json();
}

function el(tag, props = {}, ...hijos) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") n.className = v;
    else if (k === "text") n.textContent = v;
    else n.setAttribute(k, v);
  }
  for (const h of hijos) n.append(h);
  return n;
}

/** Tabla genérica: columnas = [{titulo, valor(fila), num?, clase?, color?(fila)}] */
function tabla(contenedor, columnas, filas) {
  const t = el("table");
  const cab = el("tr");
  for (const c of columnas) cab.append(el("th", { class: c.num ? "num" : "", text: c.titulo }));
  t.append(el("thead", {}, cab));
  const cuerpo = el("tbody");
  for (const f of filas) {
    const tr = el("tr");
    for (const c of columnas) {
      const td = el("td", { class: [c.num ? "num" : "", c.clase || ""].join(" ").trim() });
      if (c.color) td.append(el("span", { class: "marca-color", style: `background:${c.color(f)}` }));
      td.append(document.createTextNode(c.valor(f)));
      tr.append(td);
    }
    cuerpo.append(tr);
  }
  t.append(cuerpo);
  contenedor.replaceChildren(t);
}

/* ---------- Chart.js: estilo común ---------- */
const lineaVertical = {
  id: "lineaVertical",
  afterDatasetsDraw(chart) {
    const act = chart.tooltip?.getActiveElements?.();
    if (!act || !act.length || chart.config.type !== "line") return;
    const x = act[0].element.x;
    const { top, bottom } = chart.chartArea;
    const ctx = chart.ctx;
    ctx.save();
    ctx.strokeStyle = css("--baseline");
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, bottom); ctx.stroke();
    ctx.restore();
  },
};

function estiloBase() {
  Chart.defaults.font.family = css("--font-sans") || "system-ui, sans-serif";
  Chart.defaults.font.size = 12;
  Chart.defaults.color = css("--text-secondary");
  Chart.defaults.borderColor = css("--gridline");
  Chart.defaults.maintainAspectRatio = false;
  Chart.defaults.animation = { duration: 250 };
  Chart.defaults.plugins.tooltip.backgroundColor = css("--surface-2");
  Chart.defaults.plugins.tooltip.titleColor = css("--text-secondary");
  Chart.defaults.plugins.tooltip.bodyColor = css("--text-primary");
  Chart.defaults.plugins.tooltip.borderColor = css("--border");
  Chart.defaults.plugins.tooltip.borderWidth = 1;
  Chart.defaults.plugins.tooltip.padding = 10;
  Chart.defaults.plugins.tooltip.boxPadding = 4;
  Chart.defaults.plugins.legend.labels.boxHeight = 2;
  Chart.defaults.plugins.legend.labels.boxWidth = 18;
}

function grafico(id, config) {
  estado.graficos[id]?.destroy();
  config.plugins = [...(config.plugins || []), lineaVertical];
  estado.graficos[id] = new Chart(document.getElementById(id), config);
  return estado.graficos[id];
}

function dataset(ingreso, datos) {
  const color = css(SLOT_INGRESO[ingreso]);
  return {
    label: ETIQUETA_INGRESO[ingreso],
    data: datos,
    borderColor: color,
    backgroundColor: color,
    borderWidth: ingreso === TOTAL ? 2.5 : 2,
    borderDash: TRAZO_INGRESO[ingreso] || [],
    pointRadius: 0,
    pointHoverRadius: 4,
    pointHoverBorderWidth: 2,
    pointHoverBorderColor: css("--surface-2"),
    tension: 0,
    spanGaps: false,
  };
}

function opcionesLinea(sufijo, decimales = 2, extra = {}) {
  return {
    interaction: { mode: "index", intersect: false },
    scales: {
      x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkipPadding: 18 } },
      y: {
        grid: { color: css("--gridline") },
        border: { display: false },
        ticks: { callback: (v) => fmt(v, decimales > 0 ? 1 : 0) + sufijo },
        ...extra.y,
      },
    },
    plugins: {
      legend: { position: "top", align: "start", display: extra.leyenda !== false },
      tooltip: {
        callbacks: { label: (c) => ` ${fmt(c.parsed.y, decimales)}${sufijo}  ${c.dataset.label}` },
        itemSort: (a, b) => b.parsed.y - a.parsed.y,
      },
    },
  };
}

/** Barras horizontales con color divergente (sube = rojo, baja = azul). */
function barrasDivergentes(id, etiquetas, valores, sufijo, decimales, referencia = null) {
  const sube = css("--sube"), baja = css("--baja");
  const anotacion = {
    id: "referencia",
    afterDatasetsDraw(chart) {
      if (referencia == null) return;
      const x = chart.scales.x.getPixelForValue(referencia);
      const { top, bottom } = chart.chartArea;
      const ctx = chart.ctx;
      ctx.save();
      ctx.strokeStyle = css("--text-secondary");
      ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, bottom); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = css("--text-secondary");
      ctx.font = `12px ${css("--font-sans")}`;
      ctx.fillText(`Nacional ${fmt(referencia)}${sufijo}`, x + 6, top - 6);
      ctx.restore();
    },
  };
  return grafico(id, {
    type: "bar",
    data: {
      labels: etiquetas,
      datasets: [{
        data: valores,
        backgroundColor: valores.map((v) => (referencia == null ? v >= 0 : v >= referencia) ? sube : baja),
        borderRadius: 4,
        borderSkipped: false,
        barPercentage: 0.8,
        categoryPercentage: 0.9,
      }],
    },
    options: {
      indexAxis: "y",
      layout: { padding: { top: referencia != null ? 20 : 0 } },
      scales: {
        x: {
          grid: { color: css("--gridline") },
          border: { display: false },
          ticks: { callback: (v) => fmt(v, 1) + sufijo, maxRotation: 0, autoSkipPadding: 14 },
          ...(referencia != null ? { min: 0 } : {}),
        },
        y: { grid: { display: false }, ticks: { autoSkip: false, color: css("--text-primary") } },
      },
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: (c) => ` ${fmtSigno(c.parsed.x, decimales)}${sufijo}` } },
      },
    },
    plugins: [anotacion],
  });
}

const recortar = (texto, n = 38) => (texto.length > n ? texto.slice(0, n - 1) + "…" : texto);

/* ---------- Resumen ---------- */
function pintarResumen() {
  const R = estado.resumen;
  const ing = estado.r.ingreso;
  const d = R.ingresos[ing];
  const mes = mesLargo(R.fecha);

  // KPIs
  const cambio = d.anual - d.anual_mes_anterior;
  const kpis = [
    { etiqueta: "Inflación anual", valor: fmt(d.anual) + " %",
      detalle: `${fmtSigno(cambio)} p.p. frente al mes anterior (${fmt(d.anual_mes_anterior)} %)` },
    { etiqueta: `Variación de ${mes.split(" de ")[0]}`, valor: fmt(d.mensual) + " %",
      detalle: "Cambio de precios frente al mes anterior" },
    { etiqueta: "Año corrido", valor: fmt(d.anio_corrido) + " %",
      detalle: `Desde diciembre de ${+R.fecha.slice(0, 4) - 1}` },
    { etiqueta: "Hace un año", valor: fmt(d.anual_hace_un_anio) + " %",
      detalle: `Inflación anual en ${etiquetaMes(`${+R.fecha.slice(0, 4) - 1}-${R.fecha.slice(5)}`)}` },
  ];
  $("#kpis").replaceChildren(...kpis.map((k) =>
    el("div", { class: "kpi" },
      el("div", { class: "etiqueta", text: `${k.etiqueta} · ${ETIQUETA_INGRESO[ing]}` }),
      el("div", { class: "valor", text: k.valor }),
      el("div", { class: "detalle", text: k.detalle }))));

  pintarTendencia();

  // Contribución por división
  const divs = [...d.divisiones].sort((a, b) => b.contribucion - a.contribucion);
  $("#sub-divisiones").textContent =
    `Contribución de cada división a la inflación anual de ${fmt(d.anual)} % (puntos porcentuales).`;
  barrasDivergentes("g-divisiones", divs.map((x) => recortar(x.nombre)), divs.map((x) => x.contribucion), " p.p.", 2);
  tabla($("#t-divisiones"), [
    { titulo: "División", valor: (f) => f.nombre, clase: "nombre" },
    { titulo: "Peso (%)", valor: (f) => fmt(f.peso), num: true },
    { titulo: "Var. anual (%)", valor: (f) => fmt(f.anual), num: true },
    { titulo: "Contribución (p.p.)", valor: (f) => fmt(f.contribucion, 3), num: true },
  ], divs);

  // Subclases que más aportan
  const ap = d.contribucion_anual;
  barrasDivergentes("g-aportes", ap.map((x) => recortar(x.nombre, 30)), ap.map((x) => x.contribucion), " p.p.", 3);
  tabla($("#t-aportes"), [
    { titulo: "Subclase", valor: (f) => f.nombre, clase: "nombre" },
    { titulo: "Var. anual (%)", valor: (f) => fmt(f.anual), num: true },
    { titulo: "Contribución (p.p.)", valor: (f) => fmt(f.contribucion, 3), num: true },
    { titulo: "% de la inflación", valor: (f) => fmt(f.participacion, 1), num: true },
  ], ap);

  const columnasMes = [
    { titulo: "Subclase", valor: (f) => f.nombre, clase: "nombre" },
    { titulo: "Mensual (%)", valor: (f) => fmtSigno(f.mensual), num: true },
    { titulo: "Anual (%)", valor: (f) => fmtSigno(f.anual), num: true },
    { titulo: "Peso (%)", valor: (f) => fmt(f.peso, 2), num: true },
  ];
  tabla($("#t-alzas"), columnasMes, d.alzas_mes);
  tabla($("#t-bajas"), columnasMes, d.bajas_mes);
}

function recorte(fechas, meses) {
  return meses && fechas.length > meses ? fechas.length - meses : 0;
}

function pintarTendencia() {
  const R = estado.resumen;
  const fechas = R.ingresos[TOTAL].tendencia.fechas;
  const desde = recorte(fechas, estado.r.meses);
  const labels = fechas.slice(desde).map(etiquetaMes);
  const sets = estado.meta.ingresos.map((ing) => {
    const t = R.ingresos[ing].tendencia;
    const porFecha = Object.fromEntries(t.fechas.map((f, i) => [f, t.anual[i]]));
    return dataset(ing, fechas.slice(desde).map((f) => porFecha[f] ?? null));
  });
  grafico("g-tendencia", { type: "line", data: { labels, datasets: sets }, options: opcionesLinea(" %") });
  tabla($("#t-tendencia"), [
    { titulo: "Mes", valor: (i) => etiquetaMes(fechas[i]) },
    ...estado.meta.ingresos.map((ing, j) => ({
      titulo: ETIQUETA_INGRESO[ing], num: true, valor: (i) => fmt(sets[j].data[i - desde]),
    })),
  ], fechas.map((_, i) => i).slice(desde).reverse());
}

function pintarBrechas() {
  const R = estado.resumen;
  const b = R.brecha_pobres_altos;
  const desde = recorte(b.fechas, 60);
  const color = css("--series-2");
  grafico("g-brecha", {
    type: "line",
    data: {
      labels: b.fechas.slice(desde).map(etiquetaMes),
      datasets: [{
        label: "Pobres − ingresos altos", data: b.valores.slice(desde), borderColor: color,
        backgroundColor: color, borderWidth: 2, pointRadius: 0, pointHoverRadius: 4,
      }],
    },
    options: opcionesLinea(" p.p.", 2, { leyenda: false }),
  });
  tabla($("#t-brecha"), [
    { titulo: "Mes", valor: (i) => etiquetaMes(b.fechas[i]) },
    { titulo: "Brecha (p.p.)", valor: (i) => fmtSigno(b.valores[i]), num: true },
  ], b.fechas.map((_, i) => i).reverse());

  const bd = R.brecha_pobres_altos_divisiones;
  barrasDivergentes("g-brecha-div", bd.map((x) => recortar(x.nombre)), bd.map((x) => x.brecha), " p.p.", 2);
  tabla($("#t-brecha-div"), [
    { titulo: "División", valor: (f) => f.nombre, clase: "nombre" },
    { titulo: "Pobres (%)", valor: (f) => fmt(f.pobres), num: true },
    { titulo: "Ingresos altos (%)", valor: (f) => fmt(f.altos), num: true },
    { titulo: "Brecha (p.p.)", valor: (f) => fmtSigno(f.brecha), num: true },
  ], bd);

  const cs = R.ciudades;
  const nacional = R.ingresos[TOTAL].anual;
  $("#sub-ciudades").textContent =
    `Total de ingresos, ${mesLargo(R.fecha)}. Rojo: por encima del promedio nacional (${fmt(nacional)} %); azul: por debajo.`;
  barrasDivergentes("g-ciudades", cs.map((x) => x.nombre), cs.map((x) => x.anual), " %", 2, nacional);
  tabla($("#t-ciudades"), [
    { titulo: "Ciudad", valor: (f) => f.nombre },
    { titulo: "Anual (%)", valor: (f) => fmt(f.anual), num: true },
    { titulo: "Mensual (%)", valor: (f) => fmt(f.mensual), num: true },
    { titulo: "Diferencia con nacional (p.p.)", valor: (f) => fmtSigno(f.brecha), num: true },
    { titulo: "Cambio vs. mes anterior (p.p.)", valor: (f) => fmtSigno(f.cambio_mes), num: true },
    { titulo: "Cambio vs. hace un año (p.p.)", valor: (f) => fmtSigno(f.cambio_anio), num: true },
  ], cs);
}

/* ---------- Consulta ---------- */
function variaciones(indices, fechas, medida) {
  if (medida === "indice") return indices;
  const pos = Object.fromEntries(fechas.map((f, i) => [f, i]));
  return indices.map((v, i) => {
    let j;
    if (medida === "mensual") j = i - 1;
    else if (medida === "anual") j = i - 12;
    else j = pos[`${+fechas[i].slice(0, 4) - 1}-12`];
    const base = j == null || j < 0 ? null : indices[j];
    return v == null || base == null ? null : 100 * (v / base - 1);
  });
}

function opcionesRubro() {
  const rubros = estado.meta.rubros;
  const sel = $("#c-rubro");
  const sangria = ["", "", "  ", "    ", "      "];
  sel.replaceChildren();
  let grupo = null;
  for (const [cod, [nombre, nivel]] of Object.entries(rubros)) {
    if (nivel === 0) { sel.append(el("option", { value: cod, text: "Total de la canasta" })); continue; }
    if (nivel === 1) {
      grupo = el("optgroup", { label: nombre });
      sel.append(grupo);
    }
    grupo.append(el("option", { value: cod, text: sangria[nivel] + nombre }));
  }
  sel.value = estado.c.rubro;
}

async function pintarConsulta() {
  const c = estado.c;
  const meta = estado.meta;
  const ciudad = meta.ciudades.find((x) => x.id === c.ciudad);
  $("#c-lienzo").classList.add("cargando");
  if (!estado.series[c.ciudad]) estado.series[c.ciudad] = await cargar(`data/series/${c.ciudad}.json`);
  $("#c-lienzo").classList.remove("cargando");
  const datos = estado.series[c.ciudad].series;

  // Rubros disponibles en la ciudad (las ciudades pequeñas solo tienen el total)
  const disponibles = new Set(Object.keys(datos[TOTAL] || {}));
  for (const op of $("#c-rubro").querySelectorAll("option")) op.disabled = !disponibles.has(op.value);
  if (!disponibles.has(c.rubro)) { c.rubro = "00000000"; $("#c-rubro").value = c.rubro; }

  const fechas = meta.fechas;
  const m = MEDIDAS[c.medida];
  const ingresos = meta.ingresos.filter((ing) => datos[ing]?.[c.rubro]);
  const series = ingresos.map((ing) => variaciones(datos[ing][c.rubro], fechas, c.medida));
  // Empieza en el primer mes con dato (la variación anual no existe en 2019)
  const primero = Math.min(...series.map((s) => s.findIndex((v) => v != null)).filter((i) => i >= 0));
  const desde = Math.max(recorte(fechas, c.meses), Number.isFinite(primero) ? primero : 0);

  const nombreRubro = c.rubro === "00000000" ? "Total de la canasta" : meta.rubros[c.rubro][0];
  $("#c-titulo").textContent = `${nombreRubro} · ${ciudad.nombre}`;
  $("#c-sub").textContent = `${m.nombre}. ` + (ingresos.length > 1
    ? "Haga clic en un nivel de ingreso de la leyenda para ocultarlo o mostrarlo." : "");

  const aviso = $("#c-aviso");
  if (!ciudad.detalle) {
    aviso.hidden = false;
    aviso.textContent = `Para ${ciudad.nombre} el DANE solo publica el índice total (sin rubros ni niveles de ingreso).`;
  } else if (c.ciudad !== "nacional" && ingresos.length > 1) {
    aviso.hidden = false;
    aviso.textContent = "Por ciudad, los niveles de ingreso son un dato de consulta del DANE, no un dominio oficial de difusión: úselos con cautela.";
  } else aviso.hidden = true;

  const sufijo = c.medida === "indice" ? "" : " %";
  grafico("g-consulta", {
    type: "line",
    data: {
      labels: fechas.slice(desde).map(etiquetaMes),
      datasets: ingresos.map((ing, j) => dataset(ing, series[j].slice(desde))),
    },
    options: opcionesLinea(sufijo, m.decimales),
  });

  const filas = fechas.map((_, i) => i).slice(desde).reverse()
    .filter((i) => series.some((s) => s[i] != null));
  tabla($("#t-consulta"), [
    { titulo: "Mes", valor: (i) => etiquetaMes(fechas[i]) },
    ...ingresos.map((ing, j) => ({
      titulo: ETIQUETA_INGRESO[ing], num: true, valor: (i) => fmt(series[j][i], m.decimales),
      color: () => css(SLOT_INGRESO[ing]),
    })),
  ], filas);

  // CSV con todas las medidas de la selección (toda la historia)
  $("#c-csv").onclick = () => {
    const cab = ["fecha", "ciudad", "codigo", "rubro", "nivel_ingresos", "numero_indice",
      "variacion_mensual", "variacion_anual", "variacion_anio_corrido"];
    const lineas = [cab.join(",")];
    for (const ing of ingresos) {
      const idx = datos[ing][c.rubro];
      const vm = variaciones(idx, fechas, "mensual");
      const va = variaciones(idx, fechas, "anual");
      const vc = variaciones(idx, fechas, "corrido");
      fechas.forEach((f, i) => {
        if (idx[i] == null) return;
        const r4 = (x) => (x == null ? "" : x.toFixed(4));
        lineas.push([f, `"${ciudad.nombre}"`, c.rubro, `"${nombreRubro.replaceAll('"', "'")}"`, `"${ing}"`,
          idx[i], r4(vm[i]), r4(va[i]), r4(vc[i])].join(","));
      });
    }
    const blob = new Blob(["﻿" + lineas.join("\n")], { type: "text/csv;charset=utf-8" });
    const a = el("a", { href: URL.createObjectURL(blob), download: `ipc_${c.ciudad}_${c.rubro}.csv` });
    a.click();
    URL.revokeObjectURL(a.href);
  };
}

/* ---------- controles ---------- */
function segmentado(selector, alCambiar) {
  const grupo = $(selector);
  grupo.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    for (const x of grupo.querySelectorAll("button")) x.setAttribute("aria-pressed", String(x === b));
    alCambiar(+b.dataset.meses);
  });
}

function pestanas() {
  const tabs = document.querySelectorAll('[role="tab"]');
  const mostrar = (tab) => {
    for (const t of tabs) {
      const activo = t === tab;
      t.setAttribute("aria-selected", String(activo));
      document.getElementById(t.getAttribute("aria-controls")).hidden = !activo;
    }
    if (tab.id === "tab-consulta" && !estado.graficos["g-consulta"]) pintarConsulta();
    history.replaceState(null, "", tab.id === "tab-consulta" ? "#consulta" : location.pathname);
  };
  for (const t of tabs) t.addEventListener("click", () => mostrar(t));
  if (location.hash === "#consulta") mostrar($("#tab-consulta"));
}

function pintarTodo() {
  estiloBase();
  pintarResumen();
  pintarBrechas();
  if (!$("#panel-consulta").hidden) pintarConsulta();
}

async function iniciar() {
  try {
    [estado.meta, estado.resumen] = await Promise.all([cargar("data/meta.json"), cargar("data/resumen.json")]);
  } catch (e) {
    $("#corte").textContent = "No se pudieron cargar los datos. Intente de nuevo más tarde.";
    throw e;
  }
  const meta = estado.meta;
  $("#corte").textContent = `Último dato: ${mesLargo(meta.ultimo)} · Fuente: ${meta.fuente}`;

  const selIng = $("#r-ingreso");
  for (const ing of meta.ingresos) selIng.append(el("option", { value: ing, text: ETIQUETA_INGRESO[ing] }));
  selIng.addEventListener("change", () => { estado.r.ingreso = selIng.value; pintarResumen(); });
  segmentado("#r-rango", (m) => { estado.r.meses = m; pintarTendencia(); });

  const selCiudad = $("#c-ciudad");
  for (const c of meta.ciudades) selCiudad.append(el("option", { value: c.id, text: c.nombre }));
  selCiudad.addEventListener("change", () => { estado.c.ciudad = selCiudad.value; pintarConsulta(); });
  opcionesRubro();
  $("#c-rubro").addEventListener("change", (e) => { estado.c.rubro = e.target.value; pintarConsulta(); });
  $("#c-medida").addEventListener("change", (e) => { estado.c.medida = e.target.value; pintarConsulta(); });
  segmentado("#c-rango", (m) => { estado.c.meses = m; pintarConsulta(); });

  pestanas();
  pintarTodo();
  // Modo oscuro: los colores salen de variables CSS, así que se redibuja al cambiar
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", pintarTodo);
}

iniciar();
