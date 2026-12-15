"""Decodificación de respuestas de Power BI (sin red: respuesta real recortada)."""

import pandas as pd

from ipc.descarga import a_formato_lector, decodificar_dsr


def respuesta(filas, dicts, completa=True, rt=None):
    ds = {"N": "DS0", "PH": [{"DM0": filas}], "IC": completa, "ValueDicts": dicts}
    if rt:
        ds["RT"] = rt
    return {"results": [{"result": {"data": {"dsr": {"DS": [ds]}}}}]}


ESQUEMA = [
    {"N": "G0", "T": 3},
    {"N": "G1", "T": 3},
    {"N": "G2", "T": 1, "DN": "D0"},
    {"N": "G3", "T": 1, "DN": "D1"},
    {"N": "M0", "T": 3},
]


def test_repeticiones_nulos_y_diccionarios():
    r = respuesta(
        [
            {"S": ESQUEMA, "C": [2026, 10, 0, 0, 164.92]},
            {"C": [1, 198.39], "R": 0b0111},  # repite año, mes e ingreso
            {"C": [1, 1], "R": 0b0011, "Ø": 0b10000},  # repite año y mes; medida nula
            {"C": [155.2], "R": 0b1111},  # repite todo menos la medida
        ],
        {"D0": ["Pobres", "Ingresos Altos"], "D1": ["NACIONAL", "CALI"]},
    )
    filas, reinicio = decodificar_dsr(r)
    assert filas == [
        [2026, 10, "Pobres", "NACIONAL", 164.92],
        [2026, 10, "Pobres", "CALI", 198.39],
        [2026, 10, "Ingresos Altos", "CALI", None],
        [2026, 10, "Ingresos Altos", "CALI", 155.2],
    ]
    assert reinicio is None


def test_pagina_incompleta_devuelve_tokens():
    r = respuesta([{"S": ESQUEMA[:1], "C": [2026]}], {}, completa=False, rt=[["2026D"]])
    assert decodificar_dsr(r)[1] == [["2026D"]]


def test_formato_lector():
    df = pd.DataFrame(
        [
            [2026, 10, "Pobres", "NACIONAL", "Total", "", "", "", "", 164.92],
            [
                2026,
                10,
                "Pobres",
                "NACIONAL",
                "Subclase",
                "01000000 - Alimentos",
                "01100000 - Alimentos",
                "01110000 - Pan Y Cereales",
                "01110100 - Arroz",
                155.2,
            ],
        ],  # fmt: skip
        columns=[
            "anio",
            "mes",
            "nivel_ingresos",
            "ciudad",
            "nivel_canasta",
            "division",
            "grupo",
            "clase",
            "subclase",
            "numero_indice",
        ],  # fmt: skip
    )
    out = a_formato_lector(df)
    assert out.loc[0, "fecha"] == pd.Timestamp("2026-10-01")
    assert out.loc[0, "division_codigo"] is None or pd.isna(out.loc[0, "division_codigo"])
    assert out.loc[1, "subclase_codigo"] == "01110100"
    assert out.loc[1, "subclase_nombre"] == "Arroz"
