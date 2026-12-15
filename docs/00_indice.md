# Guía del proyecto IPC Colombia

| Documento | Qué explica |
|---|---|
| [01 · Fuente y descarga automática](01_fuente_y_descarga.md) | Cómo se obtienen los datos del DANE sin exportar a mano |
| [02 · Plan B: actualizar a mano](02_actualizar_a_mano.md) | Exportar el xlsx de appindices y cargarlo, si la descarga automática falla |
| [03 · Publicar en Cloudflare Pages](03_publicar_cloudflare.md) | Poner el tablero en `ipc.andreshoyos.co` y enlazarlo desde el portafolio |
| [04 · Metodología y ponderadores](04_metodologia_ponderadores.md) | Cómo se agregan subclases, ciudades e ingresos; qué es oficial y qué no |
| [05 · API y base Cloudflare D1](05_api_d1.md) | Cómo se sirven las series históricas: base D1, API y respaldo estático |

## Cómo funciona

```mermaid
flowchart LR
    A[appindices.dane.gov.co<br/>reporte Power BI] -->|uv run ipc descargar<br/>tarea programada, días 5-15| B[bronze<br/>registros del mes]
    X[xlsx exportado a mano<br/>plan B] -->|uv run ipc agregar| B
    B --> C[silver<br/>capas/silver/*.parquet]
    C -->|DuckDB · sql/gold| D[gold<br/>variaciones, contribuciones, brechas]
    D --> E[web/data/*.json]
    D -->|uv run ipc d1| G[(Cloudflare D1)]
    G --> H[/api/series/]
    E --> F[ipc.andreshoyos.co<br/>Cloudflare Pages]
    H --> F
```

## Comandos

```bash
uv sync                       # instalar dependencias
uv run ipc descargar          # trae de appindices los meses que falten y regenera todo
uv run ipc agregar ARCHIVO    # plan B: suma un xlsx exportado a mano
uv run ipc reconstruir        # silver desde cero con data/historico + data/mensual
uv run ipc rellenar --desde 2019-01   # baja de appindices un rango completo (todas las series visibles)
uv run ipc web                # solo regenera gold y web/data
uv run ipc d1                 # sube las series a Cloudflare D1 (la base de la API)
uv run pytest                 # pruebas (incluye cifras oficiales de oct-2026)
python3 -m http.server 8000 --directory web   # ver el tablero en http://localhost:8000
```

Cada comando valida antes de escribir: si algo no cuadra (meses faltantes, duplicados, total
nacional distinto al anexo del DANE, contribuciones que no suman), se detiene sin tocar los datos.
