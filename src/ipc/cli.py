"""Línea de comandos: ``uv run ipc <comando>``.

reconstruir          silver desde cero con data/historico + data/mensual, luego gold y web
agregar ARCHIVO...   suma exportaciones nuevas (xlsx) al silver guardado, luego gold y web
descargar            baja de appindices los meses que falten y los suma (automático)
web                  solo regenera gold y web/data a partir del silver guardado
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
    args = parser.parse_args(argv)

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
