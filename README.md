# IPC Colombia: inflación por ciudad, ingreso y gasto

Tablero público del Índice de Precios al Consumidor (IPC) del DANE, base 2018, desagregado por
**ciudad**, **nivel de ingreso** de los hogares y **división / grupo / clase / subclase** de gasto.
Se actualiza solo cada mes.

**👉 Tablero: <https://ipc.andreshoyos.co>**

- **Resumen del mes**: inflación mensual, anual y año corrido; qué rubros explican la inflación;
  lo que más subió y bajó; brechas entre hogares pobres y de ingresos altos, y entre ciudades.
  Todo se filtra por ciudad, nivel de ingreso y rubro.
- **Histórico**: evolución desde 2019 comparando ciudades, niveles de ingreso y los componentes
  del rubro elegido (en cascada), mapa de calor de la variación mensual y descarga en CSV.

## Cómo funciona

```mermaid
flowchart LR
    A[appindices.dane.gov.co<br/>reporte Power BI] -->|descarga automática<br/>tarea programada| B[bronze]
    B --> C[silver<br/>Parquet]
    C -->|DuckDB + SQL| D[gold<br/>variaciones, contribuciones, brechas]
    D --> E[web/data/*.json<br/>resumen del mes]
    D -->|uv run ipc d1| G[(Cloudflare D1<br/>series)]
    G --> H[API /api/series<br/>Pages Functions]
    E --> F[Cloudflare Pages<br/>ipc.andreshoyos.co]
    H --> F
```

1. **Descarga**: appindices no tiene API, pero el reporte de Power BI se alimenta de un servicio
   que se puede consultar igual que lo hace el navegador ([docs/01](docs/01_fuente_y_descarga.md)).
   Solo se piden los datos que el DANE marca como visibles.
2. **Bronze → silver** (pandas): unión, sin duplicados, base dic-2018 = 100 y validaciones.
3. **Gold** (DuckDB, [sql/gold/](sql/gold/)): variaciones, contribuciones con los ponderadores
   oficiales, rankings y brechas.
4. **Web** ([web/](web/)): HTML + JavaScript + Chart.js. El resumen del mes es un JSON estático;
   las series históricas las sirve una API pequeña ([functions/api/series.js](functions/api/series.js))
   que consulta una base **Cloudflare D1** (SQLite en el borde, plan gratuito) y devuelve solo las
   ciudades y rubros pedidos. Si la API no responde, el tablero usa los JSON estáticos por partes
   ([docs/05](docs/05_api_d1.md)).
5. **Automatización**: una tarea programada (launchd, en un Mac en Colombia: appindices no acepta
   conexiones desde los servidores de GitHub Actions) revisa del 5 al 15 de cada mes si hay dato
   nuevo; si lo hay, valida, prueba, hace commit y push, y Cloudflare Pages publica. GitHub Actions
   corre las pruebas en cada push.

Si alguna validación falla (meses faltantes, duplicados, total nacional distinto al publicado,
contribuciones que no suman) no se publica nada.

## Uso local

Requiere [uv](https://docs.astral.sh/uv/).

```bash
uv sync
uv run ipc descargar        # trae los meses que falten y regenera gold y web/data
uv run ipc d1               # sube las series a Cloudflare D1 (requiere `npx wrangler login`)
uv run pytest               # pruebas
npx wrangler pages dev      # tablero + API con D1 local en http://localhost:8788
```

Más comandos y la guía completa en **[docs/00_indice.md](docs/00_indice.md)**.

## Estructura

```
src/ipc/       Python: lector de xlsx, descarga, bronze→silver, gold, exportación web, CLI
sql/gold/      Tablas gold en SQL (DuckDB)
capas/silver/  Serie consolidada en Parquet (versionada; gold se regenera)
referencia/    Ponderadores oficiales del IPC base 2018
web/           El tablero (lo que publica Cloudflare Pages)
functions/     API del tablero (Pages Functions sobre Cloudflare D1)
wrangler.toml  Configuración de Cloudflare Pages y de la base D1
scripts/       Tarea programada de actualización (macOS launchd)
tests/         Pruebas con pytest
docs/          Guías en español
```

## Historia

El proyecto empezó en Databricks Free Edition (notebooks, Unity Catalog, Jobs y tableros AI/BI).
Para tener un tablero público con URL propia y sin depender de un servicio pago, se migró a
DuckDB + GitHub + Cloudflare Pages. La versión de Databricks queda en la etiqueta
[`databricks-final`](../../tree/databricks-final).

## Datos y licencia

Fuente: DANE, IPC base 2018 (<https://appindices.dane.gov.co/>). Este repositorio contiene datos
derivados (serie consolidada y agregados) con atribución al DANE; no redistribuye los archivos
originales. No es un producto oficial del DANE.
