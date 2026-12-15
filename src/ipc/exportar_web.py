"""Gold -> web/data/*.json: los archivos que lee el tablero en el navegador.

- ``meta.json``: fechas, ciudades, niveles de ingreso y el árbol de rubros (división > grupo >
  clase > subclase). Lo carga el tablero al abrir.
- ``resumen.json``: todo lo de la pestaña "Resumen del mes" (KPIs, rankings, contribuciones y
  brechas). También pequeño, se carga al abrir.
- ``series/<ciudad>.json``: números índice de cada rubro y nivel de ingreso, alineados con
  ``meta.fechas``. Se cargan bajo demanda al elegir una ciudad en "Consulta"; las variaciones
  (mensual, anual, año corrido) se calculan en el navegador a partir del índice.
"""

from __future__ import annotations

import json
import re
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


def series(con: duckdb.DuckDBPyConnection, fechas: list[str]) -> dict[str, dict]:
    """{slug_ciudad: {"ciudad": ..., "series": {ingreso: {codigo: [índices]}}}}."""
    df = con.execute("""
        SELECT ciudad, nivel_ingresos, codigo, strftime(fecha, '%Y-%m') AS fecha, numero_indice
        FROM ipc_consulta
    """).df()
    pos = {f: i for i, f in enumerate(fechas)}
    salida = {}
    for ciudad, dc in df.groupby("ciudad", sort=False):
        por_ingreso = {}
        for (ingreso, codigo), g in dc.groupby(["nivel_ingresos", "codigo"], sort=True):
            if g.numero_indice.notna().sum() < MESES_MINIMOS:
                continue
            valores = [None] * len(fechas)
            for f, v in zip(g.fecha, g.numero_indice, strict=True):
                valores[pos[f]] = r(v)
            por_ingreso.setdefault(ingreso, {})[codigo] = valores
        orden = {k: por_ingreso[k] for k in INGRESOS if k in por_ingreso}
        salida[slug(ciudad)] = {"ciudad": nombre_ciudad(ciudad), "series": orden}
    return salida


def resumen(con: duckdb.DuckDBPyConnection) -> dict:
    kpi = con.execute("SELECT * FROM resumen_kpi ORDER BY orden_ingreso").df()
    ranking = con.execute("SELECT * FROM resumen_ranking ORDER BY orden_ingreso, codigo").df()
    contrib_div = con.execute("""
        SELECT nivel_ingresos, codigo, nombre, peso, variacion_anual, contribucion_anual,
               contribucion_mensual
        FROM contribuciones
        WHERE nivel_canasta = 'Division' AND fecha = (SELECT MAX(fecha) FROM contribuciones)
        ORDER BY orden_ingreso, codigo
    """).df()
    # Inflación anual nacional por nivel de ingreso, toda la historia (para la línea de tendencia)
    tendencia = con.execute("""
        SELECT nivel_ingresos, strftime(fecha, '%Y-%m') AS fecha, variacion_anual
        FROM ipc_consulta
        WHERE ciudad = 'NACIONAL' AND nivel_canasta = 'Total' AND variacion_anual IS NOT NULL
        ORDER BY orden_ingreso, fecha
    """).df()
    brecha_pa = con.execute("""
        SELECT strftime(fecha, '%Y-%m') AS fecha, brecha_anual
        FROM brechas
        WHERE tipo = 'pobres_vs_altos' AND nivel_canasta = 'Total' AND brecha_anual IS NOT NULL
        ORDER BY fecha
    """).df()
    ciudades = con.execute("""
        SELECT grupo AS ciudad, variacion_anual_grupo, variacion_mensual_grupo, brecha_anual,
               cambio_brecha_vs_mes_anterior, cambio_brecha_vs_anio_anterior
        FROM resumen_brechas
        WHERE tipo = 'ciudad' AND nivel_canasta = 'Total'
        ORDER BY variacion_anual_grupo DESC
    """).df()
    brechas_div = con.execute("""
        SELECT codigo, nombre, brecha_anual, variacion_anual_grupo, variacion_anual_referencia
        FROM resumen_brechas
        WHERE tipo = 'pobres_vs_altos' AND nivel_canasta = 'Division'
        ORDER BY brecha_anual DESC
    """).df()

    def top(g: pd.DataFrame, col: str, n: int = 10) -> list[dict]:
        return [
            {
                "codigo": f.codigo,
                "nombre": f.nombre,
                "division": f.division_nombre,
                "peso": r(f.peso, 3),
                "mensual": r(f.variacion_mensual),
                "anual": r(f.variacion_anual),
                "contribucion": r(f.contribucion_anual, 3),
                "participacion": r(f.participacion_anual, 1),
            }
            for f in g.sort_values(col).head(n).itertuples()
        ]

    por_ingreso = {}
    for ingreso in INGRESOS:
        g = ranking[ranking.nivel_ingresos == ingreso]
        k = kpi[kpi.nivel_ingresos == ingreso].iloc[0]
        d = contrib_div[contrib_div.nivel_ingresos == ingreso]
        t = tendencia[tendencia.nivel_ingresos == ingreso]
        por_ingreso[ingreso] = {
            "indice": r(k.numero_indice),
            "mensual": r(k.variacion_mensual),
            "anual": r(k.variacion_anual),
            "anio_corrido": r(k.variacion_anio_corrido),
            "anual_mes_anterior": r(k.variacion_anual_mes_anterior),
            "anual_hace_un_anio": r(k.variacion_anual_hace_un_anio),
            "alzas_mes": top(g, "rank_mayor_alza_mensual"),
            "bajas_mes": top(g, "rank_mayor_baja_mensual"),
            "contribucion_anual": top(g, "rank_mayor_contribucion_anual"),
            "divisiones": [
                {
                    "codigo": f.codigo,
                    "nombre": f.nombre,
                    "peso": r(f.peso),
                    "anual": r(f.variacion_anual),
                    "contribucion": r(f.contribucion_anual, 3),
                    "contribucion_mensual": r(f.contribucion_mensual, 3),
                }
                for f in d.itertuples()
            ],
            "tendencia": {"fechas": list(t.fecha), "anual": [r(v) for v in t.variacion_anual]},
        }

    return {
        "fecha": f"{kpi.fecha.iloc[0]:%Y-%m}",
        "ingresos": por_ingreso,
        "brecha_pobres_altos": {
            "fechas": list(brecha_pa.fecha),
            "valores": [r(v) for v in brecha_pa.brecha_anual],
        },
        "brecha_pobres_altos_divisiones": [
            {
                "codigo": f.codigo,
                "nombre": f.nombre,
                "brecha": r(f.brecha_anual),
                "pobres": r(f.variacion_anual_grupo),
                "altos": r(f.variacion_anual_referencia),
            }
            for f in brechas_div.itertuples()
        ],
        "ciudades": [
            {
                "id": slug(f.ciudad),
                "nombre": nombre_ciudad(f.ciudad),
                "anual": r(f.variacion_anual_grupo),
                "mensual": r(f.variacion_mensual_grupo),
                "brecha": r(f.brecha_anual),
                "cambio_mes": r(f.cambio_brecha_vs_mes_anterior),
                "cambio_anio": r(f.cambio_brecha_vs_anio_anterior),
            }
            for f in ciudades.itertuples()
        ],
    }


def exportar(con: duckdb.DuckDBPyConnection, carpeta: Path = config.WEB_DATA) -> None:
    m = meta(con)
    tamanos = {"meta.json": _escribir(carpeta / "meta.json", m)}
    tamanos["resumen.json"] = _escribir(carpeta / "resumen.json", resumen(con))
    for s, datos in series(con, m["fechas"]).items():
        tamanos[f"series/{s}.json"] = _escribir(carpeta / "series" / f"{s}.json", datos)
    total = sum(tamanos.values())
    mayor = max(tamanos, key=tamanos.get)
    print(
        f"web/data: {len(tamanos)} archivos, {total / 1e6:.1f} MB "
        f"(mayor: {mayor}, {tamanos[mayor] / 1e3:.0f} KB)"
    )
