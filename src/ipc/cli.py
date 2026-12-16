"""Línea de comandos: ``uv run ipc <comando>``.

reconstruir          silver desde cero con data/historico + data/mensual, luego gold y web
agregar ARCHIVO...   suma exportaciones nuevas (xlsx) al silver guardado, luego gold y web
descargar            baja de appindices los meses que falten y los suma (automático)
web                  solo regenera gold y web/data a partir del silver guardado
d1 [--solo-archivo]  sube las series a Cloudflare D1 (la base de la API del tablero)
versionar            actualiza en index.html las huellas ?v= de app.js, estilos.css y Chart.js
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from ipc import exportar_web, gold, pipeline


def _gold_y_web() -> None:
    print("\n== Gold (DuckDB)")
    con = gold.ejecutar()
    print("\n== Datos del tablero")
    exportar_web.exportar(con)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="ipc", description="Pipeline del IPC Colombia (DANE)")
    sub = parser.add_subparsers(dest="comando", required=True)
    sub.add_parser("reconstruir", help="silver desde cero con los xlsx de data/")
    p_agregar = sub.add_parser("agregar", help="suma exportaciones xlsx nuevas al silver")
    p_agregar.add_argument("archivos", nargs="+", type=Path)
    p_desc = sub.add_parser("descargar", help="baja de appindices los meses que falten")
    p_desc.add_argument(
        "--hasta", help="último mes a pedir (AAAA-MM); por defecto el mes pasado", default=None
    )
    p_rell = sub.add_parser(
        "rellenar", help="baja de appindices un rango de meses con todas las series visibles"
    )
    p_rell.add_argument("--desde", default="2019-01", help="primer mes (AAAA-MM)")
    p_rell.add_argument("--hasta", default=None, help="último mes (AAAA-MM)")
    sub.add_parser("web", help="regenera gold y web/data desde el silver guardado")
    p_d1 = sub.add_parser("d1", help="sube las series a Cloudflare D1 (API del tablero)")
    p_d1.add_argument(
        "--solo-archivo", action="store_true", help="solo escribe capas/gold/d1.sql, sin subirlo"
    )
    sub.add_parser("versionar", help="actualiza las huellas ?v= de index.html (tras editar web/)")
    args = parser.parse_args(argv)

    if args.comando == "versionar":
        cambio = exportar_web.versionar()
        print("index.html actualizado" if cambio else "index.html ya estaba al día")
        return 0

    if args.comando == "d1":
        from ipc import d1

        print("== Gold (DuckDB)")
        con = gold.ejecutar()
        print("\n== Cloudflare D1")
        ruta = d1.publicar(con, remoto=not args.solo_archivo)
        print(f"SQL en {ruta.relative_to(Path.cwd()) if ruta.is_relative_to(Path.cwd()) else ruta}")
        return 0

    if args.comando == "reconstruir":
        print("== Silver")
        pipeline.reconstruir()
    elif args.comando == "agregar":
        print("== Silver")
        pipeline.agregar(args.archivos)
    elif args.comando == "descargar":
        from ipc import descarga

        print("== Descarga desde appindices")
        nuevo = descarga.meses_nuevos(hasta=args.hasta)
        if nuevo is None:
            print("No hay meses nuevos publicados todavía.")
            return 0
        print("\n== Silver")
        pipeline.agregar_bronze(nuevo)
    elif args.comando == "rellenar":
        from ipc import descarga

        print("== Descarga desde appindices")
        bronze = descarga.rango(args.desde, args.hasta)
        print("\n== Silver")
        pipeline.agregar_bronze(bronze)
    _gold_y_web()
    return 0


if __name__ == "__main__":
    sys.exit(main())
