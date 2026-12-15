"""Gold contra cifras publicadas por el DANE (oct-2026), sobre el silver versionado en capas/."""

import pytest

from ipc import config, gold

pytestmark = pytest.mark.skipif(not config.SILVER.exists(), reason="falta capas/silver")

OCT_2026 = "2026-10-01"


@pytest.fixture(scope="module")
def con():
    con = gold.conectar()
    filas = gold.construir(con)
    checks = gold.validar_gold(con, filas)
    assert (checks.resultado == "✅").all(), checks.to_string()
    return con


def nacional(con, nivel_ingresos):
    return con.execute(
        """
        SELECT numero_indice, variacion_mensual, variacion_anual, variacion_anio_corrido
        FROM ipc_consulta
        WHERE fecha = ? AND ciudad = 'NACIONAL' AND nivel_canasta = 'Total' AND nivel_ingresos = ?
        """,
        [OCT_2026, nivel_ingresos],
    ).fetchone()


def test_total_nacional_oct_2026(con):
    indice, mensual, anual, corrido = nacional(con, "Total Nivel de Ingresos")
    assert indice == pytest.approx(161.32, abs=0.005)
    assert mensual == pytest.approx(0.20, abs=0.005)
    assert anual == pytest.approx(6.30, abs=0.005)
    assert corrido == pytest.approx(5.94, abs=0.005)


@pytest.mark.parametrize(
    "nivel, anual",
    [("Pobres", 6.34), ("Vulnerables", 6.39), ("Clase Media", 6.33), ("Ingresos Altos", 6.20)],
)
def test_inflacion_anual_por_ingreso(con, nivel, anual):
    assert nacional(con, nivel)[2] == pytest.approx(anual, abs=0.005)


def test_brecha_pobres_vs_altos(con):
    brecha = con.execute(
        """
        SELECT brecha_anual FROM brechas
        WHERE fecha = ? AND tipo = 'pobres_vs_altos' AND nivel_canasta = 'Total'
        """,
        [OCT_2026],
    ).fetchone()[0]
    assert brecha == pytest.approx(0.14, abs=0.005)


def test_tablas_en_orden():
    nombres = [n for n, _ in gold.tablas_gold()]
    assert nombres[:3] == ["ipc_consulta", "contribuciones", "brechas"]


def test_sentencias_d1(con):
    """La carga a D1 cabe en el límite de 100 KB por sentencia y no reescribe series iguales."""
    from ipc import d1

    sql = d1.sentencias(con)
    assert all(len(s.encode()) < 100_000 for s in sql)
    inserciones = [s for s in sql if s.startswith("INSERT INTO serie")]
    assert sum(s.count("),(") + 1 for s in inserciones) > 1000
    assert all("WHERE serie.valores <> excluded.valores" in s for s in inserciones)
