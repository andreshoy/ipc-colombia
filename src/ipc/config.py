"""Configuración central del proyecto IPC: fuente, rutas locales y dimensiones esperadas."""

from pathlib import Path

# --- Fuente de datos ---------------------------------------------------------
# Consulta dinámica del IPC base 2018 (reporte Power BI embebido).
FUENTE_URL = "https://appindices.dane.gov.co/"
GUIA_USUARIO_URL = "https://appindices.dane.gov.co/resources/pdf/guia_de_usuario.pdf"
ANIO_INICIO = 2018

# --- Rutas -------------------------------------------------------------------
RAIZ = Path(__file__).resolve().parents[2]

# Exportaciones crudas del DANE (no se versionan: data/ está en .gitignore)
CARPETA_DATOS = RAIZ / "data"
CARPETA_HISTORICO = CARPETA_DATOS / "historico"  # carga inicial por tramos
CARPETA_MENSUAL = CARPETA_DATOS / "mensual"  # un archivo por mes nuevo
CARPETA_ANEXOS = CARPETA_DATOS / "referencia"  # anexos oficiales para validar (opcional)

# Capas procesadas. Silver se versiona (es la serie consolidada, permite actualizar mes a mes
# sin los xlsx); gold se regenera siempre a partir de silver y no se versiona.
CARPETA_CAPAS = RAIZ / "capas"
SILVER = CARPETA_CAPAS / "silver" / "ipc_indices.parquet"
GOLD = CARPETA_CAPAS / "gold"  # un .parquet por tabla gold

PONDERADORES = RAIZ / "referencia"  # ponderadores_{division,subclase,ciudad}.csv
SQL_GOLD = RAIZ / "sql" / "gold"
WEB_DATA = RAIZ / "web" / "data"

# --- Dimensiones esperadas en la exportación de appindices -------------------
NIVELES_INGRESO = ["Total", "Ingresos Altos", "Clase Media", "Vulnerables", "Pobres"]
NIVELES_CANASTA = ["Total", "División", "Grupo", "Clase", "Subclase"]
