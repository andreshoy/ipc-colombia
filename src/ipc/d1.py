"""Gold -> Cloudflare D1: la base que consulta la API del tablero (``functions/api/series.js``).

Una fila por serie (ciudad x nivel de ingreso x rubro) con toda su historia en un arreglo JSON
alineado con ``meta.fechas``: ~22 mil filas en vez de ~2 millones. Importa porque el plan
gratuito de D1 permite 100 mil filas escritas al día, y la carga es un *upsert* que solo
reescribe las series que cambiaron (un mes nuevo cambia todas; repetir la carga, ninguna).

La carga usa ``wrangler d1 execute --remote`` con la sesión de ``wrangler login`` del equipo.
"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

import duckdb

from ipc import config, exportar_web

BASE = "ipc-colombia"
WRANGLER = ["npx", "--yes", "wrangler@4"]
# D1 acepta sentencias de hasta 100 KB: se agrupan filas sin pasar de este tamaño
MAX_SENTENCIA = 90_000

ESQUEMA = """\
CREATE TABLE IF NOT EXISTS serie (
  ciudad  TEXT NOT NULL,   -- slug, p. ej. 'cali'
  codigo  TEXT NOT NULL,   -- rubro de la canasta, 8 dígitos
  ingreso TEXT NOT NULL,   -- 'Total Nivel de Ingresos', 'Pobres', ...
  valores TEXT NOT NULL,   -- JSON: números índice alineados con info.fechas
  PRIMARY KEY (ciudad, codigo, ingreso)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS info (clave TEXT PRIMARY KEY, valor TEXT NOT NULL);
"""


def _texto(s: str) -> str:
    return "'" + s.replace("'", "''") + "'"


def sentencias(con: duckdb.DuckDBPyConnection) -> list[str]:
    m = exportar_web.meta(con)
    filas = []
    for ciudad, partes in exportar_web.series(con, m["fechas"]).items():
        for por_ingreso in partes.values():
            for ingreso, por_codigo in por_ingreso.items():
                for codigo, valores in por_codigo.items():
                    v = json.dumps(valores, separators=(",", ":"))
                    filas.append(f"({_texto(ciudad)},{_texto(codigo)},{_texto(ingreso)},'{v}')")
    cabeza = "INSERT INTO serie (ciudad, codigo, ingreso, valores) VALUES "
    cola = (
        " ON CONFLICT (ciudad, codigo, ingreso) DO UPDATE SET valores = excluded.valores"
        " WHERE serie.valores <> excluded.valores;"
    )
    salida, lote, tam = [ESQUEMA], [], 0
    for f in filas:
        if lote and tam + len(f) > MAX_SENTENCIA:
            salida.append(cabeza + ",".join(lote) + cola)
            lote, tam = [], 0
        lote.append(f)
        tam += len(f) + 1
    if lote:
        salida.append(cabeza + ",".join(lote) + cola)
    info = {"ultimo": m["ultimo"], "fechas": json.dumps(m["fechas"])}
    for clave, valor in info.items():
        salida.append(
            f"INSERT INTO info VALUES ({_texto(clave)}, {_texto(valor)})"
            " ON CONFLICT (clave) DO UPDATE SET valor = excluded.valor;"
        )
    print(f"D1: {len(filas)} series en {len(salida) - 1} sentencias")
    return salida


def publicar(con: duckdb.DuckDBPyConnection, remoto: bool = True) -> Path:
    """Escribe capas/gold/d1.sql y lo ejecuta en D1 (``remoto=False``: solo el archivo)."""
    ruta = config.GOLD / "d1.sql"
    ruta.parent.mkdir(parents=True, exist_ok=True)
    ruta.write_text("\n".join(sentencias(con)) + "\n", encoding="utf-8")
    if remoto:
        subprocess.run(
            [*WRANGLER, "d1", "execute", BASE, "--remote", "--yes", f"--file={ruta}"],
            cwd=config.RAIZ,
            check=True,
        )
    return ruta
