/* Tablero IPC Colombia. Lee data/*.json (generados por `uv run ipc ...`) y dibuja con Chart.js.
   Los textos que vienen de los datos se insertan con textContent, nunca como HTML. */
"use strict";

const TOTAL = "Total Nivel de Ingresos";
const RAIZ = "00000000";
const ETIQUETA_INGRESO = {
  [TOTAL]: "Total", "Pobres": "Pobres", "Vulnerables": "Vulnerables",
  "Clase Media": "Clase media", "Ingresos Altos": "Ingresos altos",
};
// Color fijo por nivel de ingreso (sigue a la entidad, no a su posición)
const SLOT_INGRESO = {
  [TOTAL]: "--series-1", "Pobres": "--series-2", "Vulnerables": "--series-3",
  "Clase Media": "--series-4", "Ingresos Altos": "--series-5",
};
const TRAZO_INGRESO = { "Clase Media": [6, 4] }; // codificación secundaria además del color
const TRAZOS = [[], [6, 4], [2, 3]]; // de la serie 9 en adelante el color se repite con otro trazo
const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const MESES_LARGOS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto",
  "septiembre", "octubre", "noviembre", "diciembre"];
const MEDIDAS = {
  anual: { nombre: "Variación anual (%)", sufijo: " %" },
  mensual: { nombre: "Variación mensual (%)", sufijo: " %" },
  corrido: { nombre: "Variación año corrido (%)", sufijo: " %" },
  indice: { nombre: "Número índice (dic-2018 = 100)", sufijo: "" },
};
// Posiciones en cada fila de ultimo.json (ver src/ipc/exportar_web.py)
const U = { vm: 0, va: 1, vc: 2, va_prev: 3, va_12: 4, w: 5, cm: 6, ca: 7, ct: 8 };

const estado = {
  meta: null,
  ultimo: null,
  ui: {},             // selectores de rubro en cascada por pestaña
  graficos: {},
  r: { ciudad: "nacional", ingreso: TOTAL, rubro: RAIZ, meses: 60 },
  h: { ciudad: "", ingreso: "", rubro: RAIZ, medida: "anual", meses: 0 }, // "" = todas / todos
  c: { ciudad: "nacional", rubro: RAIZ, medida: "anual", meses: 0 },
};

/* ---------- utilidades ---------- */
const $ = (sel) => document.querySelector(sel);
const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const fmt = (x, d = 2) =>
  x == null || Number.isNaN(x) ? "—" : x.toLocaleString("es-CO", { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtSigno = (x, d = 2) => (x == null || Number.isNaN(x) ? "—" : (x > 0 ? "+" : "") + fmt(x, d));
const etiquetaMes = (f) => { const [a, m] = f.split("-"); return `${MESES[+m - 1]} ${a}`; };
const mesLargo = (f) => { const [a, m] = f.split("-"); return `${MESES_LARGOS[+m - 1]} de ${a}`; };
const capital = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const recortar = (t, n = 38) => (t.length > n ? t.slice(0, n - 1) + "…" : t);
const nomIng = (i) => (i === TOTAL ? "Total de ingresos" : ETIQUETA_INGRESO[i]);

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

/** Baja un JSON con reintentos y tiempo límite. no-cache: el navegador revalida (ETag) y nunca
 *  mezcla datos viejos con código nuevo. Si un filtro de red devuelve HTML, falla y reintenta. */
async function cargar(ruta, intentos = 3, cache = "no-cache", avisar = true) {
  for (let n = 1; ; n++) {
    const ctl = new AbortController();
    const reloj = setTimeout(() => ctl.abort(), 20000);
    try {
      const r = await fetch(ruta, { cache, signal: ctl.signal });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) {
      if (n >= intentos) {
        if (avisar) window.IPC_DIAG?.registrar(`No se pudo bajar ${ruta}: ${e.message}`);
        throw new Error(`${ruta}: ${e.message}`);
      }
      await dormir(700 * n);
    } finally {
      clearTimeout(reloj);
    }
  }
}

// Caché de partes: guarda la promesa para no repetir descargas, pero olvida las que fallan
const partesCargadas = new Map();
function cargarParte(ruta) {
  if (!partesCargadas.has(ruta)) {
    partesCargadas.set(ruta, cargar(ruta).catch((e) => { partesCargadas.delete(ruta); throw e; }));
  }
  return partesCargadas.get(ruta);
}
/** Archivo de una serie: "00" (total y divisiones) o los 2 dígitos de su división. */
const parteDe = (cod) => (rubro(cod)[1] <= 1 ? "00" : cod.slice(0, 2));

/* Series: primero la API (Cloudflare D1, functions/api/series.js), que devuelve justo las
 * ciudades y rubros pedidos; si falla, los archivos estáticos por partes. Lo ya bajado queda
 * en memoria por (ciudad, rubro), así que cambiar de nivel de ingreso o de medida no descarga nada. */
const memoria = new Map(); // "ciudad|codigo" -> {ingreso: [índices]}
let usarApi = true;
const llave = (c, k) => `${c}|${k}`;
const alinear = (v, n) => (v.length >= n ? v.slice(0, n) : [...v, ...Array(n - v.length).fill(null)]);

async function desdeApi(ciudades, cods) {
  const url = `api/series?ciudades=${ciudades.join(",")}&rubros=${cods.join(",")}&v=${estado.meta.ultimo}`;
  let r;
  try {
    r = await cargar(url, 2, "default", false); // si falla hay respaldo; v=<último mes> en la URL: el navegador puede reutilizarla
  } catch (e) {
    if (/HTTP 40[45]/.test(e.message)) usarApi = false; // sin API (p. ej. servidor local): no insistir
    throw e;
  }
  const n = estado.meta.fechas.length;
  const nuevas = new Map(ciudades.flatMap((c) => cods.map((k) => [llave(c, k), {}])));
  for (const [c, porIng] of Object.entries(r.datos)) {
    for (const [i, porCod] of Object.entries(porIng)) {
      for (const [k, v] of Object.entries(porCod)) nuevas.get(llave(c, k))[i] = alinear(v, n);
    }
  }
  for (const [k, v] of nuevas) memoria.set(k, v);
}

async function desdePartes(ciudades, cods) {
  const partes = [...new Set(cods.map(parteDe))];
  const nuevas = new Map(ciudades.flatMap((c) => cods.map((k) => [llave(c, k), {}])));
  await Promise.all(ciudades.flatMap((c) => partes
    .filter((p) => ciudadMeta(c).partes.includes(p))
    .map(async (p) => {
      const d = await cargarParte(`data/series/${c}/${p}.json`);
      for (const [i, porCod] of Object.entries(d)) {
        for (const k of cods) if (porCod[k]) nuevas.get(llave(c, k))[i] = porCod[k];
      }
    })));
  for (const [k, v] of nuevas) memoria.set(k, v);
}

/** Números índice {ciudad: {ingreso: {codigo: [...]}}} de las ciudades y rubros pedidos. */
async function indices(ciudades, cods) {
  const faltan = ciudades.filter((c) => cods.some((k) => !memoria.has(llave(c, k))));
  if (faltan.length) {
    const rubrosFaltan = cods.filter((k) => faltan.some((c) => !memoria.has(llave(c, k))));
    try {
      if (!usarApi) throw new Error("API no disponible");
      await desdeApi(faltan, rubrosFaltan);
    } catch (e) {
      console.warn("Uso los archivos estáticos:", e.message);
      await desdePartes(faltan, rubrosFaltan);
    }
  }
  const salida = {};
  for (const c of ciudades) {
    salida[c] = {};
    for (const k of cods) {
      for (const [i, v] of Object.entries(memoria.get(llave(c, k)) || {})) (salida[c][i] ||= {})[k] = v;
    }
  }
  return salida;
}

/* ---------- carga por tarjeta: "Cargando…", error con "Reintentar", y la última petición gana ---------- */
const turnos = {};
async function conCarga(clave, tarjetas, trabajo) {
  const turno = (turnos[clave] = (turnos[clave] || 0) + 1);
  const vigente = () => turno === turnos[clave];
  const reloj = setTimeout(() => vigente() && estadoTarjetas(tarjetas, "cargando"), 150);
  try {
    await trabajo(vigente);
    if (vigente()) estadoTarjetas(tarjetas, null);
  } catch (e) {
    console.error(e);
    window.IPC_DIAG?.registrar(`Falló al dibujar (${clave}): ${e.message}`);
    if (vigente()) estadoTarjetas(tarjetas, "error", () => conCarga(clave, tarjetas, trabajo));
  } finally {
    clearTimeout(reloj);
  }
}
function estadoTarjetas(tarjetas, tipo, reintentar) {
  for (const t of tarjetas) {
    t.querySelector(":scope > .capa-estado")?.remove();
    t.classList.toggle("en-carga", tipo === "cargando");
    if (!tipo) continue;
    const capa = el("div", { class: "capa-estado", role: "status" });
    if (tipo === "cargando") {
      capa.append(el("span", { class: "girador" }), document.createTextNode("Cargando…"));
    } else {
      capa.classList.add("error");
      const b = el("button", { type: "button", class: "boton", text: "Reintentar" });
      b.addEventListener("click", reintentar);
      capa.append(document.createTextNode("No se pudieron cargar los datos. Revise la conexión."), b);
    }
    t.append(capa);
  }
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

/** Tabla genérica: columnas = [{titulo, valor(fila), num?, clase?, color?(fila), estilo?(fila)}] */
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
      if (c.estilo) td.setAttribute("style", c.estilo(f));
      td.append(document.createTextNode(c.valor(f)));
      tr.append(td);
    }
    cuerpo.append(tr);
  }
  t.append(cuerpo);
  contenedor.replaceChildren(t);
}

/** Muestra un mensaje en lugar del gráfico `g-<id>` (o lo quita si mensaje es null). */
function vacio(id, mensaje) {
  const v = $(`#v-${id}`);
  const lienzo = document.getElementById(`g-${id}`)?.parentElement;
  if (mensaje) {
    estado.graficos[`g-${id}`]?.destroy();
    delete estado.graficos[`g-${id}`];
  }
  if (v) { v.hidden = !mensaje; v.textContent = mensaje || ""; }
  if (lienzo) lienzo.classList.toggle("oculto", !!mensaje);
  return !!mensaje;
}

/* ---------- rubros (árbol de la canasta) ---------- */
const rubro = (cod) => estado.meta.rubros[cod]; // [nombre, nivel, padre]
const nombreRubro = (cod) => (cod === RAIZ ? "Total de la canasta" : rubro(cod)[0]);
let HIJOS = null;
function hijos(cod) {
  if (!HIJOS) {
    HIJOS = {};
    for (const [c, [, , p]] of Object.entries(estado.meta.rubros)) if (p) (HIJOS[p] ||= []).push(c);
    for (const l of Object.values(HIJOS)) l.sort(); // por código: "01…" antes que "10…"
  }
  return HIJOS[cod] || [];
}
const subclasesDe = (cod) => (rubro(cod)[1] === 4 ? [cod] : hijos(cod).flatMap(subclasesDe));
const nivelHijos = (cod) => ["divisiones", "grupos", "clases", "subclases"][rubro(cod)[1]] || "componentes";
const nivelHijo = (cod) => ["división", "grupo", "clase", "subclase"][rubro(cod)[1]] || "componente";

/** Rubro de gasto en cascada: División > Grupo > Clase > Subclase. Cada lista ofrece los
 *  hijos de lo elegido en la anterior; el rubro activo es el nivel más profundo elegido. */
const NIVELES_RUBRO = [
  ["División", "Todas (total de la canasta)"], ["Grupo", "Todos los grupos"],
  ["Clase", "Todas las clases"], ["Subclase", "Todas las subclases"],
];
function cascadaRubro(id, valor, alCambiar) {
  const caja = $(`#${id}`);
  const sels = NIVELES_RUBRO.map(([titulo]) => {
    const s = el("select");
    caja.append(el("label", {}, document.createTextNode(titulo), s));
    return s;
  });
  let actual = valor;
  let disponibles = null;
  const ruta = (cod) => { const r = []; for (let c = cod; c && c !== RAIZ; c = rubro(c)[2]) r.unshift(c); return r; };
  const pintar = () => {
    const camino = ruta(actual);
    let padre = RAIZ;
    sels.forEach((s, n) => {
      const opciones = padre ? hijos(padre) : [];
      s.replaceChildren(el("option", { value: "", text: padre ? NIVELES_RUBRO[n][1] : "—" }),
        ...opciones.map((c) => {
          const o = el("option", { value: c, text: rubro(c)[0] });
          if (disponibles && !disponibles.has(c)) o.disabled = true;
          return o;
        }));
      s.disabled = !opciones.length;
      s.value = camino[n] || "";
      padre = camino[n] || null;
    });
  };
  sels.forEach((s, n) => s.addEventListener("change", () => {
    actual = s.value || (n === 0 ? RAIZ : sels[n - 1].value);
    pintar();
    alCambiar(actual);
  }));
  pintar();
  return {
    get valor() { return actual; },
    /** Marca qué rubros tienen dato; si el activo no lo tiene, sube al ancestro más cercano que sí. */
    habilitar(disp) {
      disponibles = disp;
      while (actual !== RAIZ && !disp.has(actual)) actual = rubro(actual)[2] || RAIZ;
      pintar();
      return actual;
    },
  };
}
/** Rubros con dato para una ciudad e ingreso, según el corte del último mes. */
const rubrosCon = (ciudad, ingreso = TOTAL) => new Set(Object.keys(estado.ultimo.datos[ciudad]?.[ingreso] || {}));

/* ---------- variaciones a partir del índice ---------- */
function variaciones(indices, fechas, medida) {
  if (!indices) return null;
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
const recorte = (n, meses) => (meses && n > meses ? n - meses : 0);
function primerDato(series) {
  const idx = series.filter(Boolean).map((s) => s.findIndex((v) => v != null)).filter((i) => i >= 0);
  return idx.length ? Math.min(...idx) : 0;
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
  Chart.defaults.animation.duration = 250; // ajustar, no reemplazar: Chart.js guarda ahí sus interpoladores
  const t = Chart.defaults.plugins.tooltip;
  t.backgroundColor = css("--surface-2");
  t.titleColor = css("--text-secondary");
  t.bodyColor = css("--text-primary");
  t.borderColor = css("--border");
  t.borderWidth = 1;
  t.padding = 10;
  t.boxPadding = 4;
  Chart.defaults.plugins.legend.labels.boxHeight = 2;
  Chart.defaults.plugins.legend.labels.boxWidth = 18;
}

function grafico(canvasOId, config) {
  const canvas = typeof canvasOId === "string" ? document.getElementById(canvasOId) : canvasOId;
  estado.graficos[canvas.id]?.destroy();
  config.plugins = [...(config.plugins || []), lineaVertical];
  estado.graficos[canvas.id] = new Chart(canvas, config);
}

function linea(label, datos, color, extra = {}) {
  return {
    label, data: datos, borderColor: color, backgroundColor: color, borderWidth: 2,
    pointRadius: 0, pointHoverRadius: 4, pointHoverBorderWidth: 2,
    pointHoverBorderColor: css("--surface-2"), tension: 0, spanGaps: false, ...extra,
  };
}
const lineaIngreso = (ing, datos) => linea(ETIQUETA_INGRESO[ing], datos, css(SLOT_INGRESO[ing]), {
  borderWidth: ing === TOTAL ? 2.5 : 2, borderDash: TRAZO_INGRESO[ing] || [],
});

function opcionesLinea(sufijo, { leyenda = true, compacto = false } = {}) {
  return {
    interaction: { mode: "index", intersect: false },
    scales: {
      x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkipPadding: compacto ? 30 : 18 } },
      y: {
        grid: { color: css("--gridline") }, border: { display: false },
        ticks: { callback: (v) => fmt(v, 1) + sufijo, maxTicksLimit: compacto ? 4 : 8 },
      },
    },
    plugins: {
      legend: { position: "top", align: "start", display: leyenda },
      tooltip: {
        callbacks: { label: (c) => ` ${fmt(c.parsed.y, 2)}${sufijo}  ${c.dataset.label}` },
        itemSort: (a, b) => b.parsed.y - a.parsed.y,
      },
    },
  };
}

/** Barras horizontales divergentes: sube (rojo) / baja (azul) frente a 0 o a una referencia. */
function barras(id, etiquetas, valores, sufijo, decimales, { referencia = null, nombreRef = "" } = {}) {
  const sube = css("--sube"), baja = css("--baja");
  const ref = {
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
      ctx.fillText(`${nombreRef} ${fmt(referencia)}${sufijo}`, x + 6, top - 6);
      ctx.restore();
    },
  };
  const minimo = Math.min(0, ...valores.filter((v) => v != null));
  grafico(`g-${id}`, {
    type: "bar",
    data: {
      labels: etiquetas,
      datasets: [{
        data: valores,
        backgroundColor: valores.map((v) => (v >= (referencia ?? 0) ? sube : baja)),
        borderRadius: 4, borderSkipped: false, barPercentage: 0.8, categoryPercentage: 0.9, maxBarThickness: 26,
      }],
    },
    options: {
      indexAxis: "y",
      layout: { padding: { top: referencia != null ? 20 : 0 } },
      scales: {
        x: {
          grid: { color: css("--gridline") }, border: { display: false },
          ticks: { callback: (v) => fmt(v, 1) + sufijo, maxRotation: 0, autoSkipPadding: 14 },
          ...(referencia != null && minimo >= 0 ? { min: 0 } : {}),
        },
        y: { grid: { display: false }, ticks: { autoSkip: false, color: css("--text-primary") } },
      },
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: (c) => ` ${fmtSigno(c.parsed.x, decimales)}${sufijo}` } },
      },
    },
    plugins: [ref],
  });
}

/* ============================== RESUMEN DEL MES ============================== */
const datoUltimo = (ciudad, ingreso, cod) => estado.ultimo.datos[ciudad]?.[ingreso]?.[cod];
const val = (fila, campo) => (fila ? fila[U[campo]] ?? null : null);
const ciudadMeta = (id) => estado.meta.ciudades.find((c) => c.id === id);
const nombreCiudad = (id) => ciudadMeta(id).nombre;

function filtrosResumen() {
  const r = estado.r;
  const porCiudad = estado.ultimo.datos[r.ciudad];
  const selIng = $("#r-ingreso");
  for (const op of selIng.options) op.disabled = !porCiudad[op.value];
  if (!porCiudad[r.ingreso]) r.ingreso = TOTAL;
  selIng.value = r.ingreso;
  r.rubro = estado.ui.r.habilitar(rubrosCon(r.ciudad, r.ingreso));
}

async function pintarResumen() {
  filtrosResumen();
  const { ciudad, ingreso, rubro: cod } = estado.r;
  const fecha = estado.ultimo.fecha;
  const d = datoUltimo(ciudad, ingreso, cod);

  $("#r-mes").textContent = capital(mesLargo(fecha));
  $("#r-seleccion").textContent = `${nombreCiudad(ciudad)} · ${nomIng(ingreso)} · ${nombreRubro(cod)}`;

  const aviso = $("#r-aviso");
  const meta = ciudadMeta(ciudad);
  if (!meta.detalle) {
    aviso.hidden = false;
    aviso.textContent = `Para ${meta.nombre} el DANE solo publica el índice total (sin rubros ni niveles de ingreso).`;
  } else if (ciudad !== "nacional" && ingreso !== TOTAL) {
    aviso.hidden = false;
    aviso.textContent = "Por ciudad, los niveles de ingreso son un dato de consulta del DANE, no un dominio oficial de difusión: úselos con cautela.";
  } else aviso.hidden = true;

  const anioPrev = `${+fecha.slice(0, 4) - 1}`;
  const va = val(d, "va"), vaPrev = val(d, "va_prev");
  const kpis = [
    { etiqueta: "Inflación anual", valor: va,
      detalle: vaPrev == null ? "" : `${fmtSigno(va - vaPrev)} p.p. frente al mes anterior (${fmt(vaPrev)} %)` },
    { etiqueta: `Variación de ${MESES_LARGOS[+fecha.slice(5) - 1]}`, valor: val(d, "vm"),
      detalle: "Cambio de precios frente al mes anterior" },
    { etiqueta: "Año corrido", valor: val(d, "vc"), detalle: `Desde diciembre de ${anioPrev}` },
    { etiqueta: "Hace un año", valor: val(d, "va_12"),
      detalle: `Inflación anual en ${etiquetaMes(`${anioPrev}-${fecha.slice(5)}`)}` },
  ];
  $("#kpis").replaceChildren(...kpis.map((k) =>
    el("div", { class: "kpi" },
      el("div", { class: "etiqueta", text: k.etiqueta }),
      el("div", { class: "valor", text: fmt(k.valor) + " %" }),
      el("div", { class: "detalle", text: k.detalle }))));

  pintarComponentes(d);
  pintarSubclases();
  pintarBrechaComponentes();
  pintarCiudades();
  await pintarTendenciaYBrecha();
}

function pintarComponentes(d) {
  const { ciudad, ingreso, rubro: cod } = estado.r;
  const nacional = ciudad === "nacional";
  const comp = hijos(cod).map((c) => ({ c, f: datoUltimo(ciudad, ingreso, c) })).filter((x) => x.f && val(x.f, "va") != null);
  const nom = nombreRubro(cod);
  if (vacio("componentes", comp.length ? null : `${nom} no tiene subdivisiones con dato.`)) {
    $("#h-componentes").textContent = "Componentes";
    $("#sub-componentes").textContent = "";
    $("#t-componentes").replaceChildren();
    return;
  }
  // Contribuciones: solo nacional y para hijos del total o de una división (pesos precisos)
  const conContrib = nacional && rubro(cod)[1] <= 1 && comp.every((x) => val(x.f, "ca") != null);
  const filas = comp.map((x) => ({ nombre: nombreRubro(x.c), va: val(x.f, "va"), w: val(x.f, "w"), ca: val(x.f, "ca") }))
    .sort((a, b) => (conContrib ? b.ca - a.ca : b.va - a.va));
  if (conContrib) {
    $("#h-componentes").textContent = cod === RAIZ ? "¿Qué explica la inflación anual?" : `¿Qué explica la variación de ${nom}?`;
    $("#sub-componentes").textContent =
      `Contribución de cada una de sus ${nivelHijos(cod)} a la variación anual de ${fmt(val(d, "va"))} % (puntos porcentuales).`;
    barras("componentes", filas.map((f) => recortar(f.nombre)), filas.map((f) => f.ca), " p.p.", 2);
  } else {
    $("#h-componentes").textContent = `${capital(nivelHijos(cod))} de ${nom}`;
    $("#sub-componentes").textContent = `Variación anual de cada componente (%). Rojo: por encima del rubro (${fmt(val(d, "va"))} %); azul: por debajo.` +
      (nacional ? " Por debajo de las divisiones, los ponderadores publicados no alcanzan para calcular contribuciones."
        : " Las contribuciones solo existen para el nacional (no hay ponderadores por ciudad).");
    barras("componentes", filas.map((f) => recortar(f.nombre)), filas.map((f) => f.va), " %", 2,
      { referencia: val(d, "va"), nombreRef: recortar(nom, 24) });
  }
  tabla($("#t-componentes"), [
    { titulo: "Componente", valor: (f) => f.nombre, clase: "nombre" },
    ...(nacional ? [{ titulo: "Peso (%)", valor: (f) => fmt(f.w), num: true }] : []),
    { titulo: "Var. anual (%)", valor: (f) => fmt(f.va), num: true },
    ...(conContrib ? [{ titulo: "Contribución (p.p.)", valor: (f) => fmt(f.ca, 3), num: true }] : []),
  ], filas);
}

function pintarSubclases() {
  const { ciudad, ingreso, rubro: cod } = estado.r;
  const nacional = ciudad === "nacional";
  const subs = subclasesDe(cod)
    .map((c) => ({ c, f: datoUltimo(ciudad, ingreso, c) }))
    .filter((x) => x.f)
    .map((x) => ({ nombre: nombreRubro(x.c), vm: val(x.f, "vm"), va: val(x.f, "va"), w: val(x.f, "w"), ct: val(x.f, "ct") }));
  const dentro = cod === RAIZ ? "" : ` de ${nombreRubro(cod)}`;

  if (nacional) {
    const top = subs.filter((s) => s.ct != null).sort((a, b) => b.ct - a.ct).slice(0, 10);
    $("#h-aportes").textContent = `Las ${top.length} subclases${dentro} que más aportan`;
    $("#sub-aportes").textContent = `Contribución a la inflación anual${ingreso === TOTAL ? "" : ` de los hogares ${nomIng(ingreso).toLowerCase()}`} (p.p.).`;
    if (!vacio("aportes", top.length ? null : "Sin subclases con dato.")) {
      barras("aportes", top.map((s) => recortar(s.nombre, 30)), top.map((s) => s.ct), " p.p.", 3);
    }
    tabla($("#t-aportes"), [
      { titulo: "Subclase", valor: (f) => f.nombre, clase: "nombre" },
      { titulo: "Peso (%)", valor: (f) => fmt(f.w), num: true },
      { titulo: "Var. anual (%)", valor: (f) => fmt(f.va), num: true },
      { titulo: "Contribución (p.p.)", valor: (f) => fmt(f.ct, 3), num: true },
    ], top);
  } else {
    const top = subs.filter((s) => s.va != null).sort((a, b) => b.va - a.va).slice(0, 10);
    $("#h-aportes").textContent = `Las ${top.length} subclases${dentro} que más subieron en el año`;
    $("#sub-aportes").textContent = "Variación anual (%). Las contribuciones solo existen para el nacional.";
    if (!vacio("aportes", top.length ? null : "Sin subclases con dato.")) {
      barras("aportes", top.map((s) => recortar(s.nombre, 30)), top.map((s) => s.va), " %", 2);
    }
    tabla($("#t-aportes"), [
      { titulo: "Subclase", valor: (f) => f.nombre, clase: "nombre" },
      { titulo: "Var. anual (%)", valor: (f) => fmt(f.va), num: true },
      { titulo: "Var. mensual (%)", valor: (f) => fmt(f.vm), num: true },
    ], top);
  }

  const columnas = [
    { titulo: "Subclase", valor: (f) => f.nombre, clase: "nombre" },
    { titulo: "Mensual (%)", valor: (f) => fmtSigno(f.vm), num: true },
    { titulo: "Anual (%)", valor: (f) => fmtSigno(f.va), num: true },
    ...(nacional ? [{ titulo: "Peso (%)", valor: (f) => fmt(f.w), num: true }] : []),
  ];
  const conMes = subs.filter((s) => s.vm != null);
  const n = Math.min(10, Math.ceil(conMes.length / 2));
  $("#sub-alzas").textContent = `Variación mensual (%) de las subclases${dentro}.`;
  $("#sub-bajas").textContent = `Variación mensual (%) de las subclases${dentro}.`;
  tabla($("#t-alzas"), columnas, [...conMes].sort((a, b) => b.vm - a.vm).slice(0, n));
  tabla($("#t-bajas"), columnas, [...conMes].sort((a, b) => a.vm - b.vm).slice(0, n));
}

function pintarBrechaComponentes() {
  const { ciudad, rubro: cod } = estado.r;
  const comp = hijos(cod);
  const filas = comp.map((c) => {
    const p = val(datoUltimo(ciudad, "Pobres", c), "va");
    const a = val(datoUltimo(ciudad, "Ingresos Altos", c), "va");
    return { nombre: nombreRubro(c), p, a, b: p != null && a != null ? p - a : null };
  }).filter((f) => f.b != null).sort((x, y) => y.b - x.b);
  $("#sub-brecha-comp").textContent = comp.length
    ? `Inflación anual de hogares pobres menos la de ingresos altos, por ${nivelHijo(cod)} de ${nombreRubro(cod)} (p.p.).` : "";
  const msg = !comp.length ? `${nombreRubro(cod)} no tiene subdivisiones.`
    : !filas.length ? `No hay datos por nivel de ingreso para ${nombreCiudad(ciudad)}.` : null;
  if (vacio("brecha-comp", msg)) { $("#t-brecha-comp").replaceChildren(); return; }
  barras("brecha-comp", filas.map((f) => recortar(f.nombre)), filas.map((f) => f.b), " p.p.", 2);
  tabla($("#t-brecha-comp"), [
    { titulo: "Componente", valor: (f) => f.nombre, clase: "nombre" },
    { titulo: "Pobres (%)", valor: (f) => fmt(f.p), num: true },
    { titulo: "Ingresos altos (%)", valor: (f) => fmt(f.a), num: true },
    { titulo: "Brecha (p.p.)", valor: (f) => fmtSigno(f.b), num: true },
  ], filas);
}

function pintarCiudades() {
  const { ciudad, ingreso, rubro: cod } = estado.r;
  const filas = estado.meta.ciudades
    .filter((c) => c.id !== "nacional")
    .map((c) => ({ id: c.id, nombre: c.nombre, f: datoUltimo(c.id, ingreso, cod) }))
    .filter((x) => val(x.f, "va") != null)
    .map((x) => ({ ...x, va: val(x.f, "va"), vm: val(x.f, "vm"), va_prev: val(x.f, "va_prev") }))
    .sort((a, b) => b.va - a.va);
  const nac = val(datoUltimo("nacional", ingreso, cod), "va");
  $("#sub-ciudades").textContent =
    `${nombreRubro(cod)} · ${nomIng(ingreso)}. Rojo: por encima del nacional (${fmt(nac)} %); azul: por debajo.` +
    (ciudad !== "nacional" ? " La ciudad elegida aparece marcada con ●." : "") +
    (filas.length < 23 ? ` Solo ciudades con dato publicado (${filas.length}).` : "");
  $("#l-ciudades").style.height = `${Math.max(220, filas.length * 24 + 70)}px`;
  barras("ciudades", filas.map((f) => (f.id === ciudad ? "● " : "") + f.nombre), filas.map((f) => f.va), " %", 2,
    { referencia: nac, nombreRef: "Nacional" });
  tabla($("#t-ciudades"), [
    { titulo: "Ciudad", valor: (f) => f.nombre },
    { titulo: "Anual (%)", valor: (f) => fmt(f.va), num: true },
    { titulo: "Mensual (%)", valor: (f) => fmt(f.vm), num: true },
    { titulo: "Diferencia con nacional (p.p.)", valor: (f) => fmtSigno(nac == null ? null : f.va - nac), num: true },
    { titulo: "Anual mes anterior (%)", valor: (f) => fmt(f.va_prev), num: true },
  ], filas);
}

function pintarTendenciaYBrecha() {
  const tarjetas = ["#g-tendencia", "#g-brecha"].map((x) => $(x).closest(".tarjeta"));
  return conCarga("tendencia", tarjetas, async (vigente) => {
    const { ciudad, rubro: cod, meses } = estado.r;
    const datos = (await indices([ciudad], [cod]))[ciudad];
    if (vigente()) dibujarTendenciaYBrecha(datos, ciudad, cod, meses);
  });
}
function dibujarTendenciaYBrecha(datos, ciudad, cod, meses) {
  const fechas = estado.meta.fechas;
  const ingresos = estado.meta.ingresos.filter((i) => datos[i]?.[cod]);
  const anual = ingresos.map((i) => variaciones(datos[i][cod], fechas, "anual"));
  const desde = Math.max(recorte(fechas.length, meses), primerDato(anual));

  $("#sub-tendencia").textContent = `Variación frente al mismo mes del año anterior (%) · ${nombreCiudad(ciudad)} · ${nombreRubro(cod)}.`;
  if (!vacio("tendencia", ingresos.length ? null : "Sin datos.")) {
    grafico("g-tendencia", {
      type: "line",
      data: { labels: fechas.slice(desde).map(etiquetaMes), datasets: ingresos.map((i, j) => lineaIngreso(i, anual[j].slice(desde))) },
      options: opcionesLinea(" %", { leyenda: ingresos.length > 1 }),
    });
  }
  tabla($("#t-tendencia"), [
    { titulo: "Mes", valor: (i) => etiquetaMes(fechas[i]) },
    ...ingresos.map((ing, j) => ({ titulo: ETIQUETA_INGRESO[ing], num: true, valor: (i) => fmt(anual[j][i]) })),
  ], fechas.map((_, i) => i).slice(desde).reverse());

  // Brecha pobres - altos en el tiempo (últimos 5 años)
  const p = variaciones(datos["Pobres"]?.[cod], fechas, "anual");
  const a = variaciones(datos["Ingresos Altos"]?.[cod], fechas, "anual");
  if (vacio("brecha", p && a ? null : `No hay datos por nivel de ingreso para ${nombreCiudad(ciudad)}${cod === RAIZ ? "" : " en este rubro"}.`)) {
    $("#t-brecha").replaceChildren();
    return;
  }
  const b = p.map((v, i) => (v != null && a[i] != null ? v - a[i] : null));
  const desdeB = Math.max(recorte(fechas.length, 60), primerDato([b]));
  grafico("g-brecha", {
    type: "line",
    data: {
      labels: fechas.slice(desdeB).map(etiquetaMes),
      datasets: [linea("Pobres − ingresos altos", b.slice(desdeB), css("--series-2"))],
    },
    options: opcionesLinea(" p.p.", { leyenda: false }),
  });
  tabla($("#t-brecha"), [
    { titulo: "Mes", valor: (i) => etiquetaMes(fechas[i]) },
    { titulo: "Brecha (p.p.)", valor: (i) => fmtSigno(b[i]), num: true },
  ], fechas.map((_, i) => i).slice(desdeB).reverse());
}

/* ================================ HISTÓRICO ================================ */
/* Tres gráficos del mismo tipo: una línea por elemento (ciudades, niveles de ingreso o
 * componentes del rubro) y la referencia agregada (Nacional, Total de ingresos o el rubro
 * elegido) más gruesa y en el color del texto. Los filtros vacíos significan "todas". */

/** Color y trazo fijos por posición: 8 colores, luego se repiten con raya y con punto. */
const estiloPosicion = (i) => ({ color: css(`--series-${(i % 8) + 1}`), dash: TRAZOS[Math.floor(i / 8) % 3] });
const conAlfa = (c, a) => (/^#[0-9a-f]{6}$/i.test(c) ? c + a : c);

/** Gráfico de líneas comparadas con una referencia, y su tabla. */
function graficoComparado(id, { series, referencia, sufijo, fechas, meses, decimales = 2 }) {
  const todas = [referencia?.valores, ...series.map((x) => x.valores)].filter(Boolean);
  const desde = Math.max(recorte(fechas.length, meses), primerDato(todas));
  const datasets = [];
  if (referencia?.valores) {
    datasets.push(linea(`${referencia.nombre} (referencia)`, referencia.valores.slice(desde), css("--text-primary"),
      { borderWidth: 3.5, order: -1, esReferencia: true }));
  }
  for (const x of series) {
    datasets.push(linea(x.nombre, x.valores.slice(desde), x.color, { borderDash: x.dash || [], borderWidth: 1.75 }));
  }
  const op = opcionesLinea(sufijo, { leyenda: datasets.length > 1 });
  const leyenda = op.plugins.legend;
  // Muestra en la leyenda una raya con el mismo trazo (continuo, rayado o punteado) de la serie
  leyenda.labels = {
    boxWidth: 28, boxHeight: 0,
    generateLabels: (chart) => Chart.defaults.plugins.legend.labels.generateLabels(chart).map((it) => {
      const d = chart.data.datasets[it.datasetIndex];
      return { ...it, lineWidth: d.esReferencia ? 3.5 : 2, lineDash: d.borderDash || [], strokeStyle: d.borderColor };
    }),
  };
  // Al pasar por la leyenda se resalta esa línea (las demás se atenúan); la referencia no se atenúa
  leyenda.onHover = (e, item, l) => {
    l.chart.data.datasets.forEach((d, k) => {
      d.colorBase ||= d.borderColor;
      d.borderColor = k === item.datasetIndex || d.esReferencia ? d.colorBase : conAlfa(d.colorBase, "30");
    });
    l.chart.update("none");
  };
  leyenda.onLeave = (e, item, l) => {
    for (const d of l.chart.data.datasets) if (d.colorBase) d.borderColor = d.colorBase;
    l.chart.update("none");
  };
  grafico(`g-${id}`, { type: "line", data: { labels: fechas.slice(desde).map(etiquetaMes), datasets }, options: op });

  const columnas = [referencia?.valores ? { titulo: referencia.nombre, v: referencia.valores } : null,
    ...series.map((x) => ({ titulo: x.nombre, v: x.valores }))].filter(Boolean);
  tabla($(`#t-${id}`), [
    { titulo: "Mes", valor: (k) => etiquetaMes(fechas[k]) },
    ...columnas.map((c) => ({ titulo: c.titulo, num: true, valor: (k) => fmt(c.v[k], decimales) })),
  ], fechas.map((_, k) => k).slice(desde).reverse().filter((k) => columnas.some((c) => c.v[k] != null)));
}

/** Qué fija cada gráfico: la ciudad y el nivel elegidos; sin elección, el agregado
 *  (Nacional y Total de ingresos). Los filtros son de opción única a propósito: combinar
 *  varias ciudades o niveles exigiría ponderaciones que el DANE no publica. */
function referenciasHistorico() {
  const h = estado.h;
  return { refCiudad: h.ciudad || "nacional", refIngreso: h.ingreso || TOTAL };
}

/** Niveles de ingreso con dato en la ciudad elegida (las ciudades pequeñas solo tienen el total). */
function filtrosHistorico() {
  const h = estado.h;
  const porCiudad = estado.ultimo.datos[h.ciudad || "nacional"] || {};
  const sel = $("#h-ingreso");
  for (const op of sel.options) op.disabled = !!op.value && !porCiudad[op.value];
  if (h.ingreso && !porCiudad[h.ingreso]) h.ingreso = "";
  sel.value = h.ingreso;
}

function pintarHistorico() {
  const h = estado.h;
  filtrosHistorico();
  const { refCiudad, refIngreso } = referenciasHistorico();
  h.rubro = estado.ui.h.habilitar(rubrosCon(refCiudad, refIngreso));
  const cod = h.rubro;
  // Ciudades del gráfico por ciudad: la elegida, o todas las que tienen dato de ese rubro
  const ciudades = h.ciudad ? [h.ciudad]
    : estado.meta.ciudades.map((c) => c.id).filter((c) => rubrosCon(c, refIngreso).has(cod));
  const tarjetas = [...document.querySelectorAll("#panel-historico .tarjeta")];
  return conCarga("historico", tarjetas, async (vigente) => {
    const [porCiudad, detalle] = await Promise.all([
      indices([...new Set(["nacional", ...ciudades])], [cod]),
      indices([refCiudad], [cod, ...hijos(cod)]),
    ]);
    for (const [i, porCod] of Object.entries(detalle[refCiudad])) {
      Object.assign(((porCiudad[refCiudad] ||= {})[i] ||= {}), porCod);
    }
    if (vigente()) dibujarHistorico(porCiudad, ciudades);
  });
}

function dibujarHistorico(datos, ciudadesLinea) {
  const h = estado.h;
  const meta = estado.meta;
  const fechas = meta.fechas;
  const med = MEDIDAS[h.medida];
  const { refCiudad, refIngreso } = referenciasHistorico();
  const cod = h.rubro;
  const nom = nombreRubro(cod);
  const s = (ciudad, ingreso, c, medida = h.medida) => variaciones(datos[ciudad]?.[ingreso]?.[c], fechas, medida);
  const comun = { sufijo: med.sufijo, fechas, meses: h.meses };
  const avisos = [];
  const usadas = []; // series de los tres gráficos, para el CSV

  const nota = [];
  if (!h.ciudad) nota.push("Sin ciudad elegida, los gráficos por nivel de ingreso y por rubro muestran el Nacional.");
  if (!h.ingreso) nota.push("Sin nivel de ingreso elegido, los gráficos por ciudad y por rubro usan el total de ingresos.");
  $("#h-referencia").textContent = nota.join(" ");
  const conIngresos = Object.keys(estado.ultimo.datos[refCiudad] || {}).length > 1;
  if (refCiudad !== "nacional" && conIngresos) {
    avisos.push("Por ciudad, los niveles de ingreso son un dato de consulta del DANE, no un dominio oficial de difusión.");
  }

  // 1. Por ciudad: una línea por ciudad; referencia Nacional
  const idsCiudades = meta.ciudades.map((c) => c.id).filter((c) => c !== "nacional");
  const lineasC = ciudadesLinea.filter((c) => c !== "nacional");
  const conDato = lineasC.filter((c) => s(c, refIngreso, cod));
  const sinDato = lineasC.filter((c) => !conDato.includes(c));
  if (sinDato.length && h.ciudad) avisos.push(`Sin dato de ${nom} (${nomIng(refIngreso)}) para: ${sinDato.map(nombreCiudad).join(", ")}.`);
  const refNacional = s("nacional", refIngreso, cod);
  $("#h-t-ciudades").textContent = conDato.length === 1 ? `Por ciudad: ${nombreCiudad(conDato[0])}` : `Por ciudad (${conDato.length})`;
  $("#h-s-ciudades").textContent = `${med.nombre} · ${nom} · ${nomIng(refIngreso)}. Línea gruesa: Nacional (referencia). Pase el mouse por la leyenda para resaltar una ciudad; haga clic para ocultarla.`;
  graficoComparado("h-ciudades", {
    ...comun,
    referencia: { nombre: "Nacional", valores: refNacional },
    series: conDato.map((c) => ({ nombre: nombreCiudad(c), valores: s(c, refIngreso, cod), ...estiloPosicion(idsCiudades.indexOf(c)) })),
  });
  usadas.push(["nacional", refIngreso, cod], ...conDato.map((c) => [c, refIngreso, cod]));

  // 2. Por nivel de ingreso: una línea por nivel; referencia Total de ingresos
  const lineasI = h.ingreso ? [h.ingreso] : meta.ingresos.filter((i) => i !== TOTAL);
  const ingresos = meta.ingresos.filter((i) => lineasI.includes(i) && s(refCiudad, i, cod));
  $("#h-s-ingresos").textContent = `${med.nombre} · ${nombreCiudad(refCiudad)} · ${nom}. Línea gruesa: total de ingresos (referencia).`
    + (lineasI.length && !ingresos.length ? ` No hay datos por nivel de ingreso para ${nombreCiudad(refCiudad)}.` : "");
  graficoComparado("h-ingresos", {
    ...comun,
    referencia: { nombre: "Total de ingresos", valores: s(refCiudad, TOTAL, cod) },
    series: ingresos.map((i) => ({ nombre: ETIQUETA_INGRESO[i], valores: s(refCiudad, i, cod), color: css(SLOT_INGRESO[i]), dash: TRAZO_INGRESO[i] })),
  });
  usadas.push([refCiudad, TOTAL, cod], ...ingresos.map((i) => [refCiudad, i, cod]));

  // 3. Por rubro: los componentes del rubro elegido (divisiones, grupos, clases o subclases);
  //    referencia el rubro elegido
  const hermanos = hijos(cod);
  const comp = hermanos.filter((c) => s(refCiudad, refIngreso, c));
  $("#h-t-rubros").textContent = comp.length
    ? `Por rubro: ${nivelHijos(cod)} de ${cod === RAIZ ? "la canasta" : nom} (${comp.length})` : "Por rubro";
  $("#h-s-rubros").textContent = `${med.nombre} · ${nombreCiudad(refCiudad)} · ${nomIng(refIngreso)}. Línea gruesa: ${nom} (referencia).`
    + (comp.length ? " Elija una división, grupo o clase en el filtro para bajar un nivel."
      : ` ${nom} no tiene subdivisiones con dato: elija un rubro más agregado para comparar.`);
  graficoComparado("h-rubros", {
    ...comun,
    referencia: { nombre: nom, valores: s(refCiudad, refIngreso, cod) },
    series: comp.map((c) => ({ nombre: nombreRubro(c), valores: s(refCiudad, refIngreso, c), ...estiloPosicion(hermanos.indexOf(c)) })),
  });
  usadas.push([refCiudad, refIngreso, cod], ...comp.map((c) => [refCiudad, refIngreso, c]));

  // 4. Mapa de calor de la variación mensual (año x mes)
  $("#h-s-calor").textContent = `Variación mensual (%) · ${nombreCiudad(refCiudad)} · ${nomIng(refIngreso)} · ${nom}. Rojo: subió; azul: bajó.`;
  pintarCalor(s(refCiudad, refIngreso, cod, "mensual"), fechas);

  // 5. CSV con todas las series de los tres gráficos (sin repetir)
  $("#h-csv").onclick = () => {
    const cab = ["fecha", "ciudad", "nivel_ingresos", "codigo", "rubro", "numero_indice",
      "variacion_mensual", "variacion_anual", "variacion_anio_corrido"];
    const q = (t) => `"${String(t).replaceAll('"', "'")}"`;
    const r4 = (x) => (x == null ? "" : x.toFixed(4));
    const lineas = [cab.join(",")];
    const vistas = new Set();
    for (const [c, i, k] of usadas) {
      const clave = `${c}|${i}|${k}`;
      const idx = datos[c]?.[i]?.[k];
      if (!idx || vistas.has(clave)) continue;
      vistas.add(clave);
      const [vm, va, vc] = ["mensual", "anual", "corrido"].map((m) => variaciones(idx, fechas, m));
      fechas.forEach((f, n) => {
        if (idx[n] == null) return;
        lineas.push([f, q(nombreCiudad(c)), q(i), k, q(nombreRubro(k)), idx[n], r4(vm[n]), r4(va[n]), r4(vc[n])].join(","));
      });
    }
    const blob = new Blob(["﻿" + lineas.join("\n")], { type: "text/csv;charset=utf-8" });
    const a = el("a", { href: URL.createObjectURL(blob), download: `ipc_historico_${cod}.csv` });
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const aviso = $("#h-aviso");
  aviso.hidden = !avisos.length;
  aviso.textContent = avisos.join(" ");
}

function pintarCalor(vm, fechas) {
  const cont = $("#t-calor");
  if (!vm) { cont.replaceChildren(el("p", { class: "vacio", text: "Sin datos." })); return; }
  const anios = [...new Set(fechas.slice(1).map((f) => f.slice(0, 4)))].reverse();
  const abs = vm.filter((v) => v != null).map(Math.abs).sort((a, b) => a - b);
  const tope = abs[Math.floor(abs.length * 0.95)] || 1; // los extremos se saturan
  const color = (v) => {
    if (v == null) return "";
    const t = Math.min(1, Math.abs(v) / tope);
    return `background: color-mix(in oklab, var(${v >= 0 ? "--sube" : "--baja"}) ${Math.round(t * 100)}%, var(--neutro));` +
      (t > 0.6 ? "color:#fff;" : "");
  };
  const pos = Object.fromEntries(fechas.map((f, i) => [f, i]));
  const filas = anios.map((a) => ({ a, v: MESES.map((_, m) => vm[pos[`${a}-${String(m + 1).padStart(2, "0")}`]] ?? null) }));
  tabla(cont, [
    { titulo: "Año", valor: (f) => f.a },
    ...MESES.map((m, k) => ({
      titulo: m, clase: "celda",
      valor: (f) => (f.v[k] == null ? "" : fmt(f.v[k], 1)),
      estilo: (f) => color(f.v[k]),
    })),
  ], filas);
  cont.append(el("div", { class: "leyenda-calor" },
    document.createTextNode(`−${fmt(tope, 1)} %`),
    el("span", { class: "rampa", style: "background: linear-gradient(90deg, var(--baja), var(--neutro), var(--sube));" }),
    document.createTextNode(`+${fmt(tope, 1)} % o más`)));
}

/* ================================ controles ================================ */
/* ---------- Consulta: una ciudad y un rubro, todos los niveles de ingreso ---------- */
function pintarConsulta() {
  const c = estado.c;
  // Rubros disponibles en la ciudad (las ciudades pequeñas solo tienen el total)
  c.rubro = estado.ui.c.habilitar(rubrosCon(c.ciudad));
  const tarjetas = [...document.querySelectorAll("#panel-consulta .tarjeta")];
  return conCarga("consulta", tarjetas, async (vigente) => {
    const datos = (await indices([c.ciudad], [c.rubro]))[c.ciudad];
    if (vigente()) dibujarConsulta(datos);
  });
}
function dibujarConsulta(datos) {
  const c = estado.c;
  const fechas = estado.meta.fechas;
  const ciudad = ciudadMeta(c.ciudad);

  const m = MEDIDAS[c.medida];
  const ingresos = estado.meta.ingresos.filter((i) => datos[i]?.[c.rubro]);
  const series = ingresos.map((i) => variaciones(datos[i][c.rubro], fechas, c.medida));
  const desde = Math.max(recorte(fechas.length, c.meses), primerDato(series));
  const nom = nombreRubro(c.rubro);

  $("#c-titulo").textContent = `${nom} · ${ciudad.nombre}`;
  $("#c-sub").textContent = `${m.nombre}.` + (ingresos.length > 1
    ? " Haga clic en un nivel de ingreso de la leyenda para ocultarlo o mostrarlo." : "");

  const aviso = $("#c-aviso");
  if (!ciudad.detalle) {
    aviso.hidden = false;
    aviso.textContent = `Para ${ciudad.nombre} el DANE solo publica el índice total (sin rubros ni niveles de ingreso).`;
  } else if (c.ciudad !== "nacional" && ingresos.length > 1) {
    aviso.hidden = false;
    aviso.textContent = "Por ciudad, los niveles de ingreso son un dato de consulta del DANE, no un dominio oficial de difusión: úselos con cautela.";
  } else aviso.hidden = true;

  grafico("g-consulta", {
    type: "line",
    data: {
      labels: fechas.slice(desde).map(etiquetaMes),
      datasets: ingresos.map((i, j) => lineaIngreso(i, series[j].slice(desde))),
    },
    options: opcionesLinea(m.sufijo, { leyenda: ingresos.length > 1 }),
  });

  const filas = fechas.map((_, k) => k).slice(desde).reverse().filter((k) => series.some((s) => s[k] != null));
  tabla($("#t-consulta"), [
    { titulo: "Mes", valor: (k) => etiquetaMes(fechas[k]) },
    ...ingresos.map((i, j) => ({
      titulo: ETIQUETA_INGRESO[i], num: true, valor: (k) => fmt(series[j][k], 2),
      color: () => css(SLOT_INGRESO[i]),
    })),
  ], filas);

  // CSV con todas las medidas de la selección (toda la historia)
  $("#c-csv").onclick = () => {
    const cab = ["fecha", "ciudad", "codigo", "rubro", "nivel_ingresos", "numero_indice",
      "variacion_mensual", "variacion_anual", "variacion_anio_corrido"];
    const q = (t) => `"${String(t).replaceAll('"', "'")}"`;
    const r4 = (x) => (x == null ? "" : x.toFixed(4));
    const lineas = [cab.join(",")];
    for (const i of ingresos) {
      const idx = datos[i][c.rubro];
      const [vm, va, vc] = ["mensual", "anual", "corrido"].map((x) => variaciones(idx, fechas, x));
      fechas.forEach((f, k) => {
        if (idx[k] == null) return;
        lineas.push([f, q(ciudad.nombre), c.rubro, q(nom), q(i), idx[k], r4(vm[k]), r4(va[k]), r4(vc[k])].join(","));
      });
    }
    const blob = new Blob(["\ufeff" + lineas.join("\n")], { type: "text/csv;charset=utf-8" });
    const a = el("a", { href: URL.createObjectURL(blob), download: `ipc_${c.ciudad}_${c.rubro}.csv` });
    a.click();
    URL.revokeObjectURL(a.href);
  };
}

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
    const hash = { "tab-historico": "#historico", "tab-consulta": "#consulta" }[tab.id] || "";
    history.replaceState(null, "", location.pathname + location.search + hash);
    if (!estado.meta) return; // los datos aún cargan: iniciar() pinta el panel visible
    if (tab.id === "tab-historico" && !estado.graficos["g-h-ciudades"]) pintarHistorico();
    if (tab.id === "tab-consulta" && !estado.graficos["g-consulta"]) pintarConsulta();
  };
  for (const t of tabs) t.addEventListener("click", () => mostrar(t));
  if (location.hash === "#historico") mostrar($("#tab-historico"));
  if (location.hash === "#consulta") mostrar($("#tab-consulta"));
}

function pintarTodo() {
  estiloBase();
  pintarResumen();
  if (!$("#panel-historico").hidden) pintarHistorico();
  if (!$("#panel-consulta").hidden) pintarConsulta();
}

async function iniciar() {
  pestanas(); // las pestañas responden aunque los datos fallen o tarden
  try {
    [estado.meta, estado.ultimo] = await Promise.all([cargar("data/meta.json"), cargar("data/ultimo.json")]);
  } catch (e) {
    const msg = "No se pudieron cargar los datos. Si está en una red con filtro web (empresa, entidad pública), "
      + "puede que esté bloqueando el sitio; pruebe desde otra red o en ipc-colombia.pages.dev.";
    $("#corte").textContent = msg;
    $("#r-mes").textContent = "Datos no disponibles";
    $("#r-seleccion").textContent = msg;
    throw e;
  }
  const meta = estado.meta;
  $("#corte").textContent = `Último dato: ${mesLargo(meta.ultimo)} · Fuente: ${meta.fuente}`;

  // Selección inicial desde la URL, p. ej. ?ciudad=cali&ingreso=Pobres&rubro=07000000
  const q = new URLSearchParams(location.search);
  const ciudades = (q.get("ciudad") || "").split(",").filter((c) => meta.ciudades.some((x) => x.id === c));
  if (ciudades.length) { estado.r.ciudad = ciudades[0]; if (ciudades[0] !== "nacional") estado.h.ciudad = ciudades[0]; }
  if (meta.ingresos.includes(q.get("ingreso"))) {
    estado.r.ingreso = q.get("ingreso");
    if (q.get("ingreso") !== TOTAL) estado.h.ingreso = q.get("ingreso");
  }
  if (meta.rubros[q.get("rubro")]) { estado.r.rubro = q.get("rubro"); estado.h.rubro = q.get("rubro"); }

  // Resumen del mes
  const rCiudad = $("#r-ciudad");
  for (const c of meta.ciudades) rCiudad.append(el("option", { value: c.id, text: c.nombre }));
  rCiudad.value = estado.r.ciudad;
  rCiudad.addEventListener("change", () => { estado.r.ciudad = rCiudad.value; pintarResumen(); });
  const rIng = $("#r-ingreso");
  for (const i of meta.ingresos) rIng.append(el("option", { value: i, text: ETIQUETA_INGRESO[i] }));
  rIng.addEventListener("change", () => { estado.r.ingreso = rIng.value; pintarResumen(); });
  estado.ui.r = cascadaRubro("r-rubro", estado.r.rubro, (v) => { estado.r.rubro = v; pintarResumen(); });
  segmentado("#r-rango", (m) => { estado.r.meses = m; pintarTendenciaYBrecha(); });

  // Histórico
  // Opción única; la primera opción ("todas") es el agregado: Nacional / Total de ingresos
  const hCiudad = $("#h-ciudad");
  hCiudad.append(el("option", { value: "", text: "Todas las ciudades" }));
  for (const c of meta.ciudades) if (c.id !== "nacional") hCiudad.append(el("option", { value: c.id, text: c.nombre }));
  hCiudad.value = estado.h.ciudad;
  hCiudad.addEventListener("change", () => { estado.h.ciudad = hCiudad.value; pintarHistorico(); });
  const hIng = $("#h-ingreso");
  hIng.append(el("option", { value: "", text: "Todos los niveles" }));
  for (const i of meta.ingresos) if (i !== TOTAL) hIng.append(el("option", { value: i, text: ETIQUETA_INGRESO[i] }));
  hIng.value = estado.h.ingreso;
  hIng.addEventListener("change", () => { estado.h.ingreso = hIng.value; pintarHistorico(); });
  estado.ui.h = cascadaRubro("h-rubro", estado.h.rubro, (v) => { estado.h.rubro = v; pintarHistorico(); });
  $("#h-medida").addEventListener("change", (e) => { estado.h.medida = e.target.value; pintarHistorico(); });
  segmentado("#h-rango", (m) => { estado.h.meses = m; pintarHistorico(); });

  // Consulta
  const cCiudad = $("#c-ciudad");
  for (const c of meta.ciudades) cCiudad.append(el("option", { value: c.id, text: c.nombre }));
  if (ciudades.length) estado.c.ciudad = ciudades[0];
  if (estado.r.rubro) estado.c.rubro = estado.r.rubro;
  cCiudad.value = estado.c.ciudad;
  cCiudad.addEventListener("change", () => { estado.c.ciudad = cCiudad.value; pintarConsulta(); });
  estado.ui.c = cascadaRubro("c-rubro", estado.c.rubro, (v) => { estado.c.rubro = v; pintarConsulta(); });
  $("#c-medida").addEventListener("change", (e) => { estado.c.medida = e.target.value; pintarConsulta(); });
  segmentado("#c-rango", (m) => { estado.c.meses = m; pintarConsulta(); });

  pintarTodo();
  // Modo oscuro: los colores salen de variables CSS, así que se redibuja al cambiar
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", pintarTodo);
  window.IPC_LISTO = true;
}

iniciar();
