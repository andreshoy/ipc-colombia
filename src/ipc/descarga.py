"""Descarga automática desde appindices.dane.gov.co (reporte de Power BI incrustado).

La página no tiene API propia, pero el reporte de Power BI se alimenta de un servicio que sí se
puede consultar igual que lo hace el navegador:

1. ``GET appindices.dane.gov.co/getembedinfo`` entrega un *embed token* público (dura ~1 hora)
   y la URL del reporte, que trae el clúster de Power BI y el id del reporte.
2. ``GET {cluster}/explore/reports/{id}/modelsAndExploration`` da el id del modelo de datos.
3. ``POST {cluster}/explore/querydata`` ejecuta una consulta semántica (tablas y columnas del
   modelo, filtros) y responde en el formato comprimido "DSR" de Power BI, que se decodifica aquí.

El resultado tiene exactamente las mismas columnas que ``lector.leer_exportacion``, así que el
resto del pipeline no distingue si el dato vino del xlsx exportado a mano o de esta descarga.
Si el DANE cambia el reporte y esto deja de funcionar, queda el plan B: exportar el xlsx a mano
y correr ``uv run ipc agregar archivo.xlsx``.
"""

from __future__ import annotations

import base64
import json
import time
from urllib.parse import parse_qs, urlparse

import pandas as pd
import requests

from ipc import config
from ipc.transformaciones import CLAVE_SERIE, JERARQUIA

EMBED_INFO_URL = config.FUENTE_URL.rstrip("/") + "/getembedinfo"
VENTANA = 30_000  # filas por página (Power BI no entrega más de ~30 mil por consulta)
HEADERS = {"User-Agent": "ipc-colombia (github.com/andreshoy/ipc-colombia)"}

# Columnas del modelo de Power BI que corresponden a cada columna del xlsx exportado
FUENTES = {
    "t": "VW_DIM_TIEMPO",
    "c": "VW_DIM_IPC_CONCEPTO",
    "k": "VWDIM_IPC_CANASTA",
    "g": "VWDIM_IPC_CIUDAD",
    "f": "VWIPC_PAIS_CIUDAD",
}
COLUMNAS = [
    ("anio", "t", "TIE_ANO"),
    ("mes", "t", "TIE_MES"),
    ("nivel_ingresos", "c", "CPT_NOMBRE"),
    ("ciudad", "g", "MUN_NOM"),
    ("nivel_canasta", "k", "CIP_TITULO_NIVEL"),
    ("division", "k", "CIP_N15_NOMBRE_v3"),
    ("grupo", "k", "CIP_N16_NOMBRE_v3"),
    ("clase", "k", "CIP_N17_NOMBRE_v3"),
    ("subclase", "k", "CIP_N18_NOMBRE_v3"),
]
MEDIDA = ("numero_indice", "f", "NUMERO_INDICE")
# El DANE marca como "Restringido" (anonimización estadística) lo que no difunde, p. ej. los
# rubros y niveles de ingreso de las ciudades pequeñas. El reporte no lo muestra y aquí tampoco
# se descarga: toda consulta lleva este filtro.
SOLO_VISIBLE = ("f", "Restriccion_Anonimizacion", ["Visible"])


class DescargaFallida(RuntimeError):
    """appindices o Power BI no respondieron lo esperado (¿cambió el reporte?)."""


# --- Conexión ------------------------------------------------------------------------------


class Sesion:
    """Token, clúster y modelo del reporte; ``consultar`` ejecuta una consulta semántica."""

    def __init__(self, http: requests.Session | None = None):
        self.http = http or requests.Session()
        self.http.headers.update(HEADERS)
        info = self._get_json(EMBED_INFO_URL, headers={"Referer": config.FUENTE_URL})
        embed_url = info["embedReports"][0]["embedUrl"]
        q = parse_qs(urlparse(embed_url).query)
        self.report_id = q["reportId"][0]
        cfg = json.loads(base64.b64decode(q["config"][0] + "==").decode())
        self.cluster = cfg["clusterUrl"].rstrip("/")
        self.auth = {"Authorization": f"EmbedToken {info['embedToken']}"}
        mae = self._get_json(
            f"{self.cluster}/explore/reports/{self.report_id}/modelsAndExploration"
            "?preferReadOnlySession=true",
            headers=self.auth,
        )
        modelo = mae["models"][0]
        self.model_id = modelo["id"]
        self.dataset_id = modelo["dbName"]

    def _get_json(self, url: str, **kw) -> dict:
        r = self.http.get(url, timeout=60, **kw)
        if r.status_code != 200:
            raise DescargaFallida(f"GET {url} -> HTTP {r.status_code}")
        return json.loads(r.content.decode("utf-8-sig"))

    def consultar(self, select: list[dict], where: list[dict]) -> list[list]:
        """Ejecuta la consulta pidiendo páginas hasta traer todas las filas."""
        filas, reinicio = [], None
        while True:
            ventana = {"Count": VENTANA}
            if reinicio:
                ventana["RestartTokens"] = reinicio
            cuerpo = _cuerpo(
                select,
                [*where, _igual(*SOLO_VISIBLE)],
                ventana,
                self.model_id,
                self.dataset_id,
                self.report_id,
            )
            for intento in range(3):
                r = self.http.post(
                    f"{self.cluster}/explore/querydata?synchronous=true",
                    json=cuerpo,
                    headers={**self.auth, "Content-Type": "application/json"},
                    timeout=180,
                )
                if r.status_code == 200:
                    break
                time.sleep(5 * (intento + 1))
            else:
                raise DescargaFallida(f"querydata -> HTTP {r.status_code}: {r.text[:300]}")
            pagina, reinicio = decodificar_dsr(json.loads(r.content.decode("utf-8-sig")))
            filas += pagina
            if not reinicio:
                return filas


# --- Consulta semántica ---------------------------------------------------------------------


def _columna(fuente: str, propiedad: str) -> dict:
    return {"Column": {"Expression": {"SourceRef": {"Source": fuente}}, "Property": propiedad}}


def _select(fuente: str, propiedad: str, suma: bool = False) -> dict:
    if suma:
        expr = {"Aggregation": {"Expression": _columna(fuente, propiedad), "Function": 0}}
        return {**expr, "Name": f"Sum({fuente}.{propiedad})"}
    return {**_columna(fuente, propiedad), "Name": f"{fuente}.{propiedad}"}


def _igual(fuente: str, propiedad: str, valores: list) -> dict:
    """Filtro ``propiedad IN (valores)``: números como 2026L, textos entre comillas simples."""
    literales = [
        [{"Literal": {"Value": f"{v}L" if isinstance(v, int) else f"'{v}'"}}] for v in valores
    ]
    return {
        "Condition": {"In": {"Expressions": [_columna(fuente, propiedad)], "Values": literales}}
    }


def _cuerpo(select, where, ventana, model_id, dataset_id, report_id) -> dict:
    return {
        "version": "1.0.0",
        "queries": [
            {
                "Query": {
                    "Commands": [
                        {
                            "SemanticQueryDataShapeCommand": {
                                "Query": {
                                    "Version": 2,
                                    "From": [
                                        {"Name": n, "Entity": e, "Type": 0}
                                        for n, e in FUENTES.items()
                                    ],
                                    "Select": select,
                                    "Where": where,
                                },
                                "Binding": {
                                    "Primary": {
                                        "Groupings": [{"Projections": list(range(len(select)))}]
                                    },
                                    "DataReduction": {
                                        "DataVolume": 4,
                                        "Primary": {"Window": ventana},
                                    },
                                    "Version": 1,
                                },
                            }
                        }
                    ]
                },
                "QueryId": "",
                "ApplicationContext": {
                    "DatasetId": dataset_id,
                    "Sources": [{"ReportId": report_id}],
                },
            }
        ],
        "cancelQueries": [],
        "modelId": model_id,
    }


def decodificar_dsr(respuesta: dict) -> tuple[list[list], list | None]:
    """Formato DSR de Power BI -> (filas, tokens para pedir la página siguiente o None).

    Cada fila trae en ``C`` solo los valores que cambian: el bit i de ``R`` indica que la columna i
    repite el valor de la fila anterior y el bit i de ``Ø`` que es nula. Las columnas de texto
    llegan como índices a ``ValueDicts``.
    """
    try:
        resultado = respuesta["results"][0]["result"]
        if "error" in resultado.get("data", {}).get("dsr", {}):
            raise DescargaFallida(f"Power BI respondió con error: {resultado['data']['dsr']}")
        ds = resultado["data"]["dsr"]["DS"][0]
    except (KeyError, IndexError) as e:
        raise DescargaFallida(f"Respuesta inesperada de Power BI: {str(respuesta)[:300]}") from e

    dicts = ds.get("ValueDicts", {})
    filas, anterior, esquema = [], None, None
    for fila in ds.get("PH", [{}])[0].get("DM0", []):
        esquema = fila.get("S", esquema)
        repite, nulos = fila.get("R", 0), fila.get("Ø", 0)
        valores = iter(fila.get("C", []))
        actual = []
        for i, col in enumerate(esquema):
            if repite >> i & 1:
                actual.append(anterior[i])
            elif nulos >> i & 1:
                actual.append(None)
            else:
                v = next(valores)
                if "DN" in col and isinstance(v, int):
                    v = dicts[col["DN"]][v]
                actual.append(v)
        filas.append(actual)
        anterior = actual
    reinicio = ds.get("RT") if not ds.get("IC", True) else None
    return filas, reinicio


# --- Lo que usa el pipeline ------------------------------------------------------------------


def meses_publicados(sesion: Sesion) -> list[pd.Timestamp]:
    """Meses con índice total nacional publicado, en orden."""
    filas = sesion.consultar(
        [_select("t", "TIE_ANO"), _select("t", "TIE_MES"), _select("f", "NUMERO_INDICE", True)],
        [
            _igual("g", "MUN_NOM", ["NACIONAL"]),
            _igual("c", "CPT_NOMBRE", ["Total Nivel de Ingresos"]),
            _igual("k", "CIP_TITULO_NIVEL", ["Total"]),
        ],
    )
    return sorted(pd.Timestamp(year=int(a), month=int(m), day=1) for a, m, v in filas if v)


def descargar_mes(sesion: Sesion, fecha: pd.Timestamp) -> pd.DataFrame:
    """Todo el mes (ciudades x niveles de ingreso x rubros) con las columnas del lector."""
    select = [_select(f, p) for _, f, p in COLUMNAS] + [_select(MEDIDA[1], MEDIDA[2], True)]
    filas = sesion.consultar(
        select, [_igual("t", "TIE_ANO", [fecha.year]), _igual("t", "TIE_MES", [fecha.month])]
    )
    df = pd.DataFrame(filas, columns=[c for c, _, _ in COLUMNAS] + [MEDIDA[0]])
    return a_formato_lector(df)


def a_formato_lector(df: pd.DataFrame) -> pd.DataFrame:
    """Mismas columnas y tipos que ``lector.leer_exportacion``."""
    df = df.copy()
    df["anio"] = df["anio"].astype(int)
    df["mes"] = df["mes"].astype(int)
    df["fecha"] = pd.to_datetime(dict(year=df["anio"], month=df["mes"], day=1))
    for nivel in JERARQUIA:
        texto = df.pop(nivel).replace("", None)
        partes = texto.str.split(" - ", n=1, expand=True).reindex(columns=[0, 1])
        df[f"{nivel}_codigo"] = partes[0].str.strip()
        df[f"{nivel}_nombre"] = partes[1].str.strip()
    df["numero_indice"] = pd.to_numeric(df["numero_indice"], errors="coerce")
    return df.dropna(subset=["numero_indice"]).reset_index(drop=True)


def meses_nuevos(hasta: str | None = None) -> pd.DataFrame | None:
    """Bronze con los meses publicados que aún no están en silver (o None si no hay).

    Solo se conservan las series que ya existen en silver (mismo alcance que la exportación
    manual): una serie que aparece por primera vez no tendría base ni variaciones.
    """
    from ipc.pipeline import leer_silver
    from ipc.transformaciones import preparar_bronze

    silver = leer_silver()
    ultimo = silver["fecha"].max()
    sesion = Sesion()
    publicados = meses_publicados(sesion)
    print(f"Silver llega a {ultimo:%Y-%m}; appindices publica hasta {publicados[-1]:%Y-%m}")
    limite = pd.Timestamp(hasta + "-01") if hasta else publicados[-1]
    faltan = [f for f in publicados if ultimo < f <= limite]
    if not faltan:
        return None

    series = silver[CLAVE_SERIE].drop_duplicates()
    partes = []
    for fecha in faltan:
        df = descargar_mes(sesion, fecha)
        bronze = preparar_bronze(df, f"appindices_{fecha:%Y_%m}", pd.Timestamp.now())
        bronze["codigo"] = _codigo(bronze)
        clave = bronze.merge(series, on=CLAVE_SERIE, how="inner")
        print(f"  {fecha:%Y-%m}: {len(df):,} filas descargadas, {len(clave):,} de series conocidas")
        partes.append(clave.drop(columns="codigo"))
    return pd.concat(partes, ignore_index=True)


def rango(desde: str, hasta: str | None = None) -> pd.DataFrame:
    """Bronze con todos los meses entre ``desde`` y ``hasta`` (AAAA-MM), todas las series visibles.

    A diferencia de ``meses_nuevos`` no se limita a las series que ya existen: sirve para
    rellenar el histórico de series que la exportación manual no traía (ciudad x nivel de ingreso).
    """
    from ipc.transformaciones import preparar_bronze

    sesion = Sesion()
    publicados = meses_publicados(sesion)
    inicio = pd.Timestamp(desde + "-01")
    fin = pd.Timestamp(hasta + "-01") if hasta else publicados[-1]
    meses = [f for f in publicados if inicio <= f <= fin]
    print(f"Descargando {len(meses)} meses: {meses[0]:%Y-%m} -> {meses[-1]:%Y-%m}")
    partes = []
    for i, fecha in enumerate(meses):
        if i and i % 30 == 0:
            sesion = Sesion()  # el embed token vence en ~1 hora
        df = descargar_mes(sesion, fecha)
        partes.append(preparar_bronze(df, f"appindices_{fecha:%Y_%m}", pd.Timestamp.now()))
        print(f"  {fecha:%Y-%m}: {len(df):,} filas")
    return pd.concat(partes, ignore_index=True)


def _codigo(bronze: pd.DataFrame) -> pd.Series:
    """Código del rubro según su nivel de canasta (como en ``construir_silver``)."""
    codigo = pd.Series("00000000", index=bronze.index)
    for nivel in JERARQUIA:
        m = bronze["nivel_canasta"].str.lower() == nivel
        codigo[m] = bronze.loc[m, f"{nivel}_codigo"]
    return codigo
