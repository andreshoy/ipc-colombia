"""Silver -> gold con DuckDB: ejecuta sql/gold/*.sql en orden y guarda cada tabla en Parquet.

Cada archivo ``NN_nombre.sql`` crea la tabla ``nombre``. DuckDB lee el Parquet de silver y los
CSV de ponderadores directamente, sin servidor ni base de datos que administrar.
"""

from __future__ import annotations

from pathlib import Path

import duckdb
import pandas as pd

from ipc import config

PESOS = ("pobres", "vulnerables", "clase_media", "altos", "total", "peso")


def tablas_gold(carpeta: Path = config.SQL_GOLD) -> list[tuple[str, Path]]:
    """[(nombre_tabla, archivo_sql)] en el orden de ejecución."""
    return [(p.stem.split("_", 1)[1], p) for p in sorted(carpeta.glob("*.sql"))]


def conectar(silver: Path | pd.DataFrame = config.SILVER) -> duckdb.DuckDBPyConnection:
    """Conexión en memoria con ``silver`` y ``ponderadores_*`` listos para consultar."""
    con = duckdb.connect()
    if isinstance(silver, pd.DataFrame):
        con.register("silver_df", silver)
        origen = "silver_df"
    else:
        origen = f"read_parquet('{silver}')"
    # fecha como DATE para que la aritmética de meses (fecha - INTERVAL 1 MONTH) sea exacta
    con.execute(
        f"CREATE TABLE silver AS SELECT * REPLACE (CAST(fecha AS DATE) AS fecha) FROM {origen}"
    )
    for nombre in ("division", "subclase", "ciudad"):
        # Los códigos ("01000000") deben quedar como texto: se lee todo como texto y se
        # convierten solo las columnas de peso
        pdf = pd.read_csv(config.PONDERADORES / f"ponderadores_{nombre}.csv", dtype=str)
        for c in pdf.columns.intersection(PESOS):
            pdf[c] = pdf[c].astype(float)
        con.register(f"_pond_{nombre}", pdf)
        con.execute(f"CREATE TABLE ponderadores_{nombre} AS SELECT * FROM _pond_{nombre}")
    return con


def construir(con: duckdb.DuckDBPyConnection) -> dict[str, int]:
    """Crea las tablas gold en la conexión. Devuelve {tabla: filas}."""
    filas = {}
    for nombre, sql in tablas_gold():
        con.execute(sql.read_text(encoding="utf-8"))
        filas[nombre] = con.execute(f"SELECT COUNT(*) FROM {nombre}").fetchone()[0]
    return filas


def validar_gold(con: duckdb.DuckDBPyConnection, filas: dict[str, int]) -> pd.DataFrame:
    """Chequeos de coherencia de gold. Una fila por chequeo con ✅ o ❌."""
    checks = []

    def check(nombre, ok, detalle):
        checks.append({"chequeo": nombre, "resultado": "✅" if ok else "❌", "detalle": detalle})

    check("Todas las tablas tienen filas", all(filas.values()), str(filas))

    n_silver = con.execute("SELECT COUNT(*) FROM silver").fetchone()[0]
    check(
        "ipc_consulta tiene las mismas filas que silver",
        filas["ipc_consulta"] == n_silver,
        f"{filas['ipc_consulta']:,} vs {n_silver:,}",
    )

    peor = con.execute("""
        SELECT MAX(GREATEST(ABS(suma_anual - total_anual), ABS(suma_mensual - total_mensual)))
        FROM (
          SELECT fecha, nivel_canasta, nivel_ingresos,
                 SUM(contribucion_anual) AS suma_anual, SUM(contribucion_mensual) AS suma_mensual,
                 ANY_VALUE(total_variacion_anual) AS total_anual,
                 ANY_VALUE(total_variacion_mensual) AS total_mensual
          FROM contribuciones
          GROUP BY ALL
        )
    """).fetchone()[0]
    check(
        "Contribuciones suman la variación total",
        peor is not None and peor < 0.05,
        f"diferencia máx {peor:.3f} p.p.",
    )

    n_sub = con.execute("""
        SELECT COUNT(DISTINCT codigo) FROM contribuciones
        WHERE nivel_canasta = 'Subclase' AND fecha = (SELECT MAX(fecha) FROM contribuciones)
    """).fetchone()[0]
    check("188 subclases con peso en el último mes", n_sub == 188, f"{n_sub} subclases")

    # En cascada: los hijos del total y de cada división suman la variación del padre.
    # (En grupos y clases los pesos redondeados a 2 decimales no alcanzan: no se publican.)
    peor_cascada = con.execute("""
        SELECT MAX(ABS(suma - var_padre)) FROM (
          SELECT fecha, nivel_ingresos, padre, SUM(contribucion_anual) AS suma,
                 ANY_VALUE(padre_variacion_anual) AS var_padre
          FROM contribuciones_padre
          WHERE contribucion_anual IS NOT NULL AND nivel_canasta IN ('Division', 'Grupo')
          GROUP BY ALL
        )
    """).fetchone()[0]
    check(
        "Contribuciones en cascada (total y divisiones) suman la variación",
        peor_cascada is not None and peor_cascada < 0.1,
        f"diferencia máx {peor_cascada:.3f} p.p.",
    )
    return pd.DataFrame(checks)


def guardar(con: duckdb.DuckDBPyConnection, carpeta: Path = config.GOLD) -> None:
    carpeta.mkdir(parents=True, exist_ok=True)
    for nombre, _ in tablas_gold():
        con.execute(f"COPY {nombre} TO '{carpeta / nombre}.parquet' (FORMAT parquet)")


def ejecutar(silver: Path | pd.DataFrame = config.SILVER) -> duckdb.DuckDBPyConnection:
    """Construye, valida y guarda gold. Devuelve la conexión para seguir consultando."""
    con = conectar(silver)
    filas = construir(con)
    checks = validar_gold(con, filas)
    print(checks.to_string(index=False))
    if not (checks.resultado == "✅").all():
        raise RuntimeError("Hay validaciones de gold fallidas: revisa la tabla de arriba")
    guardar(con)
    return con
