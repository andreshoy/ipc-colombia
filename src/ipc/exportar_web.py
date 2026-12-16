"""Gold -> web/data/*.json: los archivos que lee el tablero en el navegador.

- ``meta.json``: fechas, ciudades, niveles de ingreso y el árbol de rubros (división > grupo >
  clase > subclase). Lo carga el tablero al abrir.
- ``ultimo.json``: corte del último mes para todas las combinaciones de ciudad, nivel de ingreso
  y rubro (variaciones y, en el nacional, pesos y contribuciones). Lo usa "Resumen del mes".
- ``series/<ciudad>/<parte>.json``: números índice por nivel de ingreso y rubro, alineados con
  ``meta.fechas``. La parte ``00`` trae el total y las 12 divisiones; la parte ``07`` (por
  ejemplo) trae los grupos, clases y subclases de la división 07. Así el tablero baja solo lo
  que va a dibujar (~10-60 KB por parte) y no la ciudad entera (~1 MB). Las variaciones
  (mensual, anual, año corrido) se calculan en el navegador a partir del índice.
"""

from __future__ import annotations

import hashlib
import json
import re
import shutil
import unicodedata
from pathlib import Path

import duckdb
import pandas as pd

from ipc import config

TOTAL = "Total Nivel de Ingresos"
INGRESOS = [TOTAL, "Pobres", "Vulnerables", "Clase Media", "Ingresos Altos"]
NIVELES = {"Total": 0, "Division": 1, "Grupo": 2, "Clase": 3, "Subclase": 4}
# Una serie con menos de 13 meses no permite ni una variación anual: no se publica en el tablero
# (p. ej. ciudad x nivel de ingreso, que solo existe desde que se descarga mes a mes)
MESES_MINIMOS = 13


def slug(texto: str) -> str:
    """'BOGOTÁ, D.C.' -> 'bogota-d-c'."""
    t = unicodedata.normalize("NFKD", texto).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", t).strip("-")


def nombre_ciudad(ciudad: str) -> str:
    """'BOGOTÁ, D.C.' -> 'Bogotá, D.C.'; 'NACIONAL' -> 'Nacional'."""
    return ciudad.title() if ciudad.isupper() else ciudad


def r(x, n: int = 2):
    """Redondea y convierte NaN/None en None (null en JSON)."""
    return None if x is None or pd.isna(x) else round(float(x), n)


def _escribir(ruta: Path, datos) -> int:
    ruta.parent.mkdir(parents=True, exist_ok=True)
    texto = json.dumps(datos, ensure_ascii=False, separators=(",", ":"))
    ruta.write_text(texto, encoding="utf-8")
    return len(texto.encode())


def meta(con: duckdb.DuckDBPyConnection) -> dict:
    fechas = [
        f"{f:%Y-%m}"
        for (f,) in con.execute("SELECT DISTINCT fecha FROM ipc_consulta ORDER BY 1").fetchall()
    ]
    ciudades = con.execute("""
        SELECT ciudad, COUNT(DISTINCT codigo) > 1 AS detalle
        FROM ipc_consulta GROUP BY 1
        ORDER BY ciudad <> 'NACIONAL', ciudad = 'Otras areas urbanas', ciudad
    """).fetchall()
    rubros = con.execute("""
        SELECT DISTINCT codigo, nombre, nivel_canasta, division_codigo, grupo_codigo, clase_codigo
        FROM ipc_consulta WHERE ciudad = 'NACIONAL' AND nivel_ingresos = 'Total Nivel de Ingresos'
        ORDER BY codigo
    """).df()
    padre = {
        "Total": lambda f: None,
        "Division": lambda f: "00000000",
        "Grupo": lambda f: f.division_codigo,
        "Clase": lambda f: f.grupo_codigo,
        "Subclase": lambda f: f.clase_codigo,
    }
    return {
        "fuente": "DANE · IPC base dic-2018 = 100",
        "fuente_url": config.FUENTE_URL,
        "ultimo": fechas[-1],
        "fechas": fechas,
        "ingresos": INGRESOS,
        "ciudades": [
            {"id": slug(c), "nombre": nombre_ciudad(c), "detalle": bool(d)} for c, d in ciudades
        ],
        # codigo -> [nombre, nivel (0 Total .. 4 Subclase), codigo del padre]
        "rubros": {
            f.codigo: [f.nombre, NIVELES[f.nivel_canasta], padre[f.nivel_canasta](f)]
            for f in rubros.itertuples()
        },
    }


def parte(codigo: str, nivel_canasta: str) -> str:
    """Parte de una serie: "00" (total y divisiones) o los 2 dígitos de su división."""
    return "00" if nivel_canasta in ("Total", "Division") else codigo[:2]


def series(con: duckdb.DuckDBPyConnection, fechas: list[str]) -> dict[str, dict]:
    """{slug_ciudad: {parte: {ingreso: {codigo: [índices]}}}}."""
    df = con.execute("""
        SELECT ciudad, nivel_ingresos, codigo, nivel_canasta,
               strftime(fecha, '%Y-%m') AS fecha, numero_indice
        FROM ipc_consulta
    """).df()
    pos = {f: i for i, f in enumerate(fechas)}
    salida = {}
    for ciudad, dc in df.groupby("ciudad", sort=False):
        partes: dict[str, dict] = {}
        grupos = dc.groupby(["nivel_ingresos", "codigo", "nivel_canasta"], sort=True)
        for (ingreso, codigo, nivel), g in grupos:
            if g.numero_indice.notna().sum() < MESES_MINIMOS:
                continue
            valores = [None] * len(fechas)
            for f, v in zip(g.fecha, g.numero_indice, strict=True):
                valores[pos[f]] = r(v)
            partes.setdefault(parte(codigo, nivel), {}).setdefault(ingreso, {})[codigo] = valores
        salida[slug(ciudad)] = {
            p: {k: d[k] for k in INGRESOS if k in d} for p, d in sorted(partes.items())
        }
    return salida


# Campos de cada serie en ultimo.json (los que no aplican se omiten al final o van en null)
CAMPOS_ULTIMO = ["vm", "va", "vc", "va_prev", "va_12", "w", "cm", "ca", "ct"]


def ultimo(con: duckdb.DuckDBPyConnection) -> dict:
    """Corte del último mes: {ciudad: {ingreso: {codigo: [campos de CAMPOS_ULTIMO]}}}.

    vm/va/vc: variación mensual, anual y año corrido; va_prev y va_12: variación anual del mes
    anterior y de hace un año. Solo nacional: w peso (%), cm/ca contribución mensual/anual al
    rubro padre (solo para hijos del total y de las divisiones, donde los pesos son precisos) y
    ct contribución de la subclase a la inflación total.
    """
    df = con.execute("""
        SELECT c.ciudad, c.nivel_ingresos, c.codigo,
               c.variacion_mensual, c.variacion_anual, c.variacion_anio_corrido,
               c.variacion_anual_mes_anterior, c.variacion_anual_hace_un_anio,
               p.peso,
               IF(p.nivel_canasta IN ('Division', 'Grupo'), c.contribucion_mensual, NULL),
               IF(p.nivel_canasta IN ('Division', 'Grupo'), c.contribucion_anual, NULL),
               c.contribucion_total_anual
        FROM corte_ultimo_mes c
        LEFT JOIN contribuciones_padre p
          ON c.ciudad = 'NACIONAL' AND p.fecha = c.fecha
          AND p.nivel_ingresos = c.nivel_ingresos AND p.codigo = c.codigo
        ORDER BY c.ciudad, c.nivel_ingresos, c.codigo
    """).fetchall()
    fecha = con.execute("SELECT strftime(MAX(fecha), '%Y-%m') FROM corte_ultimo_mes").fetchone()[0]
    decimales = [2, 2, 2, 2, 2, 3, 3, 3, 3]
    datos: dict = {}
    for ciudad, ingreso, codigo, *valores in df:
        fila = [r(v, d) for v, d in zip(valores, decimales, strict=True)]
        while fila and fila[-1] is None:
            fila.pop()
        datos.setdefault(slug(ciudad), {}).setdefault(ingreso, {})[codigo] = fila
    return {"fecha": fecha, "campos": CAMPOS_ULTIMO, "datos": datos}


# Archivos que index.html enlaza con ?v=<huella>. La zona andreshoyos.co hace que el navegador
# guarde JS y CSS 4 horas: con la huella en la URL, un cambio de código nunca se mezcla con una
# copia vieja guardada (la página HTML siempre se revalida).
RECURSOS = ["estilos.css", "vendor/chart.umd.min.js", "app.js"]


def huella(ruta: Path) -> str:
    return hashlib.sha256(ruta.read_bytes()).hexdigest()[:10]


def versionar(web: Path = config.WEB_DATA.parent) -> bool:
    """Pone ?v=<huella del contenido> a los recursos de index.html. True si cambió algo."""
    indice = web / "index.html"
    html = original = indice.read_text(encoding="utf-8")
    for nombre in RECURSOS:
        patron = re.compile(rf'((?:src|href)="){re.escape(nombre)}(\?v=[0-9a-f]*)?"')
        html, n = patron.subn(rf'\g<1>{nombre}?v={huella(web / nombre)}"', html)
        if n != 1:
            raise ValueError(f"index.html debe enlazar {nombre} exactamente una vez (hay {n})")
    if html != original:
        indice.write_text(html, encoding="utf-8")
    return html != original


def exportar(con: duckdb.DuckDBPyConnection, carpeta: Path = config.WEB_DATA) -> None:
    m = meta(con)
    todas = series(con, m["fechas"])
    for c in m["ciudades"]:
        c["partes"] = sorted(todas.get(c["id"], {}))
    tamanos = {"meta.json": _escribir(carpeta / "meta.json", m)}
    tamanos["ultimo.json"] = _escribir(carpeta / "ultimo.json", ultimo(con))
    (carpeta / "resumen.json").unlink(missing_ok=True)
    shutil.rmtree(carpeta / "series", ignore_errors=True)  # sin restos de cortes anteriores
    for s, partes in todas.items():
        for p, datos in partes.items():
            ruta = carpeta / "series" / s / f"{p}.json"
            tamanos[f"series/{s}/{p}.json"] = _escribir(ruta, datos)
    if versionar(carpeta.parent):
        print("index.html: huellas de app.js/estilos.css actualizadas")
    total = sum(tamanos.values())
    mayor = max(tamanos, key=tamanos.get)
    print(
        f"web/data: {len(tamanos)} archivos, {total / 1e6:.1f} MB "
        f"(mayor: {mayor}, {tamanos[mayor] / 1e3:.0f} KB)"
    )
