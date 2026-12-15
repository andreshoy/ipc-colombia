"""Bronze -> silver en local: lee las exportaciones del DANE y guarda la serie consolidada.

- ``reconstruir``: arma silver desde cero con todos los xlsx de ``data/historico`` y
  ``data/mensual`` (carga inicial, o si cambia la lógica de transformación).
- ``agregar``: suma uno o más archivos nuevos al silver ya guardado. Es lo que corre cada mes
  (también en la tarea programada, que no necesita los xlsx históricos).

En ambos casos, si un dato llega repetido gana la carga más reciente (``cargado_en``).
"""

from __future__ import annotations

from collections.abc import Iterable
from pathlib import Path

import pandas as pd

from ipc import config
from ipc.lector import leer_exportacion
from ipc.transformaciones import (
    BASE,
    COLUMNAS_BRONZE,
    construir_silver,
    preparar_bronze,
    validar,
)
from ipc.verificacion import indices_oficiales


class ValidacionFallida(RuntimeError):
    """Algún chequeo de calidad de silver no pasó."""


def leer_bronze(rutas: Iterable[Path], cargado_en: pd.Timestamp | None = None) -> pd.DataFrame:
    """Lee cada archivo y lo deja con las columnas de bronze.

    Si no se da ``cargado_en`` se usa la fecha de modificación de cada archivo, así un archivo
    exportado después gana sobre uno anterior cuando traen el mismo dato.
    """
    partes = []
    for ruta in rutas:
        ruta = Path(ruta)
        cuando = cargado_en or pd.Timestamp(ruta.stat().st_mtime, unit="s")
        df = leer_exportacion(ruta)
        partes.append(preparar_bronze(df, ruta.name, cuando))
        print(f"  {ruta.name}: {len(partes[-1]):,} registros")
    if not partes:
        raise FileNotFoundError("No hay archivos para cargar")
    return pd.concat(partes, ignore_index=True)


def archivos_locales() -> list[Path]:
    """Todos los xlsx de historico y mensual, en orden (histórico primero)."""
    return [
        *sorted(config.CARPETA_HISTORICO.glob("*.xlsx")),
        *sorted(config.CARPETA_MENSUAL.glob("*.xlsx")),
    ]


def oficiales_disponibles() -> dict | None:
    """Índice total nacional del DANE, si hay un anexo descargado en data/referencia."""
    anexos = sorted(config.CARPETA_ANEXOS.glob("anex-IPC-Indices-*.xlsx"))
    return indices_oficiales(anexos[-1]) if anexos else None


def leer_silver(ruta: Path = config.SILVER) -> pd.DataFrame:
    return pd.read_parquet(ruta)


def guardar_silver(silver: pd.DataFrame, ruta: Path = config.SILVER) -> None:
    """Valida y guarda. Si una validación falla no se escribe nada."""
    checks = validar(silver, oficiales_disponibles())
    print(checks.to_string(index=False))
    if not (checks.resultado == "✅").all():
        raise ValidacionFallida("Hay validaciones fallidas: revisa la tabla de arriba")
    ruta.parent.mkdir(parents=True, exist_ok=True)
    silver.to_parquet(ruta, index=False, compression="zstd")
    print(f"Silver guardado: {ruta} ({len(silver):,} registros, hasta {silver.fecha.max():%Y-%m})")


def reconstruir(rutas: Iterable[Path] | None = None) -> pd.DataFrame:
    rutas = list(rutas) if rutas is not None else archivos_locales()
    print(f"Leyendo {len(rutas)} archivos")
    silver = construir_silver(leer_bronze(rutas))
    guardar_silver(silver)
    return silver


def agregar_bronze(nuevo: pd.DataFrame) -> pd.DataFrame:
    """Une registros nuevos (con columnas de bronze) al silver guardado y lo vuelve a guardar."""
    actual = leer_silver()
    antes = actual.fecha.max()
    # Las filas base (dic-2018 = 100) las vuelve a generar construir_silver; si se dejaran, la
    # serie "empezaría" en dic-2018 y no se reconocería como serie con base
    actual = actual[actual.fecha != BASE]
    silver = construir_silver(pd.concat([actual[COLUMNAS_BRONZE], nuevo], ignore_index=True))
    guardar_silver(silver)
    print(f"Último mes: {antes:%Y-%m} -> {silver.fecha.max():%Y-%m}")
    return silver


def agregar(rutas: Iterable[Path]) -> pd.DataFrame:
    return agregar_bronze(leer_bronze(rutas, cargado_en=pd.Timestamp.now()))
